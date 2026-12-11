"""Kodi-independent logic for the Sofa add-on, kept free of xbmc imports so it can be unit tested.

Targets Python 3.8 (the oldest interpreter Kodi 19 ships), so no 3.9+ syntax or stdlib APIs.
"""

import http.client
import json
import os
import re
import threading
import urllib.error
import urllib.request
from datetime import datetime, timezone

MEDIA_TYPES = ("movie", "episode")

# Kodi's scrapers don't agree on unique id keys: the bundled TMDB scraper uses "tmdb", older
# Python scrapers "themoviedb". Map each Sofa id to the keys that may hold it, in order.
ID_KEYS = {
    "tmdb": ("tmdb", "themoviedb"),
    "imdb": ("imdb",),
    "tvdb": ("tvdb", "thetvdb"),
}

# The webhook URL Sofa shows in Settings > Integrations: <origin>/api/webhooks/<64 hex chars>
WEBHOOK_URL = re.compile(r"^https?://[^/\s?#]+(/[^\s?#]*)?/api/webhooks/[0-9a-fA-F]{64}/?$")

# Don't let a broken setup grow the retry queue without bound.
MAX_QUEUE_SIZE = 500

SEND_OK = "ok"
SEND_RETRY = "retry"
SEND_DROP = "drop"


def is_valid_webhook_url(url):
    return bool(url) and WEBHOOK_URL.match(url.strip()) is not None


def pick_ids(unique_ids):
    """Normalize Kodi unique ids ({"tmdb": "27205", "imdb": "tt…"}) to Sofa's keys."""
    ids = {}
    for key, candidates in ID_KEYS.items():
        for candidate in candidates:
            value = unique_ids.get(candidate)
            if value is not None and str(value).strip():
                ids[key] = str(value).strip()
                break
    return ids


def utc_now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_payload(item, watched_at):
    """The JSON body Sofa's Kodi webhook parser expects (`parseKodiPayload` in @sofa/core).

    `item` is the dict PlaybackTracker was started with. For episodes, `ids` must be the
    show's ids, not the episode's: Sofa resolves the show, then finds the episode by number.
    """
    payload = {
        "event": "scrobble",
        "mediaType": item["mediaType"],
        "title": item.get("title") or "",
        "ids": item.get("ids") or {},
        "watchedAt": watched_at,
    }
    if item["mediaType"] == "episode":
        payload["showTitle"] = item.get("showTitle") or ""
        payload["seasonNumber"] = item.get("seasonNumber")
        payload["episodeNumber"] = item.get("episodeNumber")
    return payload


def is_trackable(item):
    if not item or item.get("mediaType") not in MEDIA_TYPES:
        return False
    if item["mediaType"] == "episode":
        season = item.get("seasonNumber")
        episode = item.get("episodeNumber")
        # Kodi reports -1 when a number is unknown. Sofa doesn't track specials (season 0).
        if season is None or episode is None or season < 1 or episode < 1:
            return False
    return True


class PlaybackTracker:
    """Follows the playing item and decides when it counts as watched, at most once per playback."""

    def __init__(self):
        self._lock = threading.Lock()
        self.item = None
        self.position = 0.0
        self.total = 0.0
        self.scrobbled = False

    def start(self, item, total=0.0):
        with self._lock:
            self.item = item if is_trackable(item) else None
            self.position = 0.0
            self.total = float(total or 0)
            self.scrobbled = False

    def update(self, position, total):
        with self._lock:
            if self.item is None:
                return
            self.position = float(position or 0)
            if total:
                self.total = float(total)

    def check(self, threshold):
        """The item to log if playback just crossed `threshold` percent, else None."""
        with self._lock:
            return self._claim(threshold)

    def finish(self, ended, threshold):
        """Playback stopped or ended: the item to log if it hadn't been logged yet, else None."""
        with self._lock:
            if ended and self.item is not None:
                self.position = self.total
            item = self._claim(threshold)
            self.item = None
            return item

    def _claim(self, threshold):
        if self.item is None or self.scrobbled or self.total <= 0:
            return None
        if self.position / self.total * 100 < threshold:
            return None
        self.scrobbled = True
        return self.item


def send_payload(url, payload, user_agent, timeout=10):
    """POST one payload. Returns SEND_OK, SEND_RETRY (worth trying later) or SEND_DROP."""
    request = urllib.request.Request(
        url.strip(),
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": user_agent},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            response.read()
        return SEND_OK
    except urllib.error.HTTPError as err:
        err.close()
        if err.code in (408, 429) or err.code >= 500:
            return SEND_RETRY
        return SEND_DROP
    except (urllib.error.URLError, http.client.HTTPException, OSError, ValueError):
        # Offline, DNS failure, timeout, TLS error, truncated response: keep it for later
        return SEND_RETRY


class PendingQueue:
    """Payloads waiting to be sent, persisted as JSON so they survive Kodi restarts."""

    def __init__(self, path):
        self.path = path
        self._lock = threading.Lock()
        self._items = self._load()

    def __len__(self):
        with self._lock:
            return len(self._items)

    def push(self, payload):
        with self._lock:
            self._items.append(payload)
            del self._items[:-MAX_QUEUE_SIZE]
            self._save()

    def flush(self, send):
        """Send queued payloads in order until one needs a retry.

        Returns (sent, dropped): the payloads Sofa accepted and the ones it refused.
        """
        sent, dropped = [], []
        with self._lock:
            while self._items:
                payload = self._items[0]
                result = send(payload)
                if result == SEND_RETRY:
                    break
                self._items.pop(0)
                (sent if result == SEND_OK else dropped).append(payload)
            if sent or dropped:
                self._save()
        return sent, dropped

    def _load(self):
        try:
            with open(self.path, "r", encoding="utf-8") as f:
                items = json.load(f)
            return items if isinstance(items, list) else []
        except (OSError, ValueError):
            return []

    def _save(self):
        directory = os.path.dirname(self.path)
        if directory:
            os.makedirs(directory, exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self._items, f)
        os.replace(tmp, self.path)
