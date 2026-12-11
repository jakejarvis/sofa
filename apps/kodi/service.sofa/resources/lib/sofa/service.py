"""Kodi glue: watches playback, and sends finished movies and episodes to Sofa."""

import json
import os
import time

import xbmc
import xbmcaddon
import xbmcgui
import xbmcvfs

from .core import (
    PendingQueue,
    PlaybackTracker,
    build_payload,
    is_valid_webhook_url,
    pick_ids,
    send_payload,
    utc_now_iso,
)

ADDON_ID = "service.sofa"
FLUSH_INTERVAL = 300  # seconds between retries of queued watches


def log(message, level=xbmc.LOGINFO):
    xbmc.log("[{}] {}".format(ADDON_ID, message), level)


class Settings:
    """Read fresh on every use: xbmcaddon.Addon() snapshots settings when it's created."""

    @staticmethod
    def addon():
        return xbmcaddon.Addon(ADDON_ID)

    @classmethod
    def webhook_url(cls):
        return cls.addon().getSettingString("webhook_url").strip()

    @classmethod
    def threshold(cls):
        return cls.addon().getSettingInt("threshold") or 90

    @classmethod
    def notify(cls):
        return cls.addon().getSettingBool("notify")


def localize(string_id):
    return Settings.addon().getLocalizedString(string_id)


def notify(message, error=False):
    icon = xbmcgui.NOTIFICATION_ERROR if error else Settings.addon().getAddonInfo("icon")
    xbmcgui.Dialog().notification("Sofa", message, icon, 5000)


def jsonrpc(method, params):
    request = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
    response = json.loads(xbmc.executeJSONRPC(json.dumps(request)))
    return response.get("result") or {}


def show_unique_ids(episode_dbid):
    """The library show's unique ids for a library episode (Kodi only gives the episode's)."""
    try:
        episode = jsonrpc(
            "VideoLibrary.GetEpisodeDetails",
            {"episodeid": episode_dbid, "properties": ["tvshowid"]},
        ).get("episodedetails", {})
        tvshowid = episode.get("tvshowid", -1)
        if tvshowid < 0:
            return {}
        show = jsonrpc(
            "VideoLibrary.GetTVShowDetails",
            {"tvshowid": tvshowid, "properties": ["uniqueid"]},
        ).get("tvshowdetails", {})
        return show.get("uniqueid") or {}
    except (ValueError, TypeError, AttributeError) as err:
        log("Couldn't look up show ids: {}".format(err), xbmc.LOGWARNING)
        return {}


def movie_unique_ids(tag):
    unique_ids = {key: tag.getUniqueID(key) for key in ("tmdb", "themoviedb", "imdb", "tvdb")}
    imdb_number = tag.getIMDBNumber()
    if not unique_ids.get("imdb") and imdb_number.startswith("tt"):
        unique_ids["imdb"] = imdb_number
    return unique_ids


def read_playing_item(player):
    tag = player.getVideoInfoTag()
    media_type = tag.getMediaType()
    if media_type == "movie":
        return {
            "mediaType": "movie",
            "title": tag.getTitle(),
            "ids": pick_ids(movie_unique_ids(tag)),
        }
    if media_type == "episode":
        dbid = tag.getDbId()
        # Outside the library there's no reliable show id; Sofa falls back to the show title.
        ids = pick_ids(show_unique_ids(dbid)) if dbid > 0 else {}
        return {
            "mediaType": "episode",
            "title": tag.getTitle(),
            "showTitle": tag.getTVShowTitle(),
            "seasonNumber": tag.getSeason(),
            "episodeNumber": tag.getEpisode(),
            "ids": ids,
        }
    return None


class SofaPlayer(xbmc.Player):
    def __init__(self, tracker, on_watched):
        super().__init__()
        self.tracker = tracker
        self.on_watched = on_watched

    def onAVStarted(self):
        # A playlist moving on doesn't always fire onPlayBackEnded: settle the previous item
        # at its last known position first.
        self._finish(ended=False)
        if not self.isPlayingVideo():
            return
        try:
            item = read_playing_item(self)
            total = self.getTotalTime()
        except RuntimeError:
            item, total = None, 0
        self.tracker.start(item, total)
        if self.tracker.item:
            log("Tracking {} \"{}\"".format(item["mediaType"], item["title"]))

    def onPlayBackStopped(self):
        self._finish(ended=False)

    def onPlayBackEnded(self):
        self._finish(ended=True)

    def onPlayBackError(self):
        self.tracker.start(None)

    def _finish(self, ended):
        item = self.tracker.finish(ended, Settings.threshold())
        if item:
            self.on_watched(item)


class Service:
    def __init__(self):
        profile = xbmcvfs.translatePath(Settings.addon().getAddonInfo("profile"))
        self.queue = PendingQueue(os.path.join(profile, "pending.json"))
        self.tracker = PlaybackTracker()
        self.monitor = xbmc.Monitor()
        self.player = SofaPlayer(self.tracker, self.on_watched)
        self.user_agent = "Sofa-Kodi/{}".format(Settings.addon().getAddonInfo("version"))
        self.next_flush = 0.0
        self.warned_url = None  # the setting value we last warned about, to warn only once

    def on_watched(self, item):
        log("Watched {} \"{}\"".format(item["mediaType"], item["title"]))
        self.queue.push(build_payload(item, utc_now_iso()))
        self.next_flush = 0.0

    def flush(self):
        self.next_flush = time.monotonic() + FLUSH_INTERVAL
        url = Settings.webhook_url()
        if not is_valid_webhook_url(url):
            # Keep the queue: the watches go out once the setting is fixed
            if self.warned_url != url:
                self.warned_url = url
                notify(localize(32012) if url else localize(32011), error=bool(url))
            return

        sent, dropped = self.queue.flush(lambda p: send_payload(url, p, self.user_agent))
        titles = [p["title"] for p in sent if p.get("title")]
        if titles and Settings.notify():
            notify(localize(32010) % ", ".join(titles))
        if dropped:
            log("Sofa refused {} watch(es)".format(len(dropped)), xbmc.LOGWARNING)
            notify(localize(32013), error=True)
        if len(self.queue):
            log("{} watch(es) queued; retrying later".format(len(self.queue)))

    def poll_progress(self):
        if self.tracker.item is None or not self.player.isPlayingVideo():
            return
        try:
            self.tracker.update(self.player.getTime(), self.player.getTotalTime())
        except RuntimeError:
            return  # playback ended between the check and the call
        # Log as soon as the threshold is crossed, so watching the credits (or letting the
        # next episode autoplay) still counts.
        item = self.tracker.check(Settings.threshold())
        if item:
            self.on_watched(item)

    def run(self):
        log("Started")
        while not self.monitor.abortRequested():
            self.poll_progress()
            if len(self.queue) and time.monotonic() >= self.next_flush:
                self.flush()
            if self.monitor.waitForAbort(1):
                break
        log("Stopped")


def run():
    Service().run()
