import json
import os
import socket
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "service.sofa"))

from resources.lib.sofa.core import (  # noqa: E402
    MAX_QUEUE_SIZE,
    SEND_DROP,
    SEND_OK,
    SEND_RETRY,
    PendingQueue,
    PlaybackTracker,
    build_payload,
    is_valid_webhook_url,
    pick_ids,
    send_payload,
)

TOKEN = "a" * 64
MOVIE = {"mediaType": "movie", "title": "Inception", "ids": {"tmdb": "27205"}}
EPISODE = {
    "mediaType": "episode",
    "title": "Pilot",
    "showTitle": "Breaking Bad",
    "seasonNumber": 1,
    "episodeNumber": 1,
    "ids": {"tvdb": "81189"},
}


class WebhookUrlTest(unittest.TestCase):
    def test_accepts_sofa_webhook_urls(self):
        self.assertTrue(is_valid_webhook_url("https://sofa.example.com/api/webhooks/" + TOKEN))
        self.assertTrue(is_valid_webhook_url("http://192.168.1.5:3000/api/webhooks/" + TOKEN))
        self.assertTrue(is_valid_webhook_url(" https://x.dev/sofa/api/webhooks/" + TOKEN + "/ "))

    def test_rejects_anything_else(self):
        self.assertFalse(is_valid_webhook_url(""))
        self.assertFalse(is_valid_webhook_url("https://sofa.example.com"))
        self.assertFalse(is_valid_webhook_url("https://sofa.example.com/api/webhooks/"))
        self.assertFalse(is_valid_webhook_url("sofa.example.com/api/webhooks/" + TOKEN))
        self.assertFalse(is_valid_webhook_url("https://sofa.example.com/api/lists/" + TOKEN))
        # A query or fragment before the path would send the watch somewhere else.
        self.assertFalse(is_valid_webhook_url("https://other.example?/api/webhooks/" + TOKEN))
        self.assertFalse(is_valid_webhook_url("https://other.example/#/api/webhooks/" + TOKEN))
        self.assertFalse(is_valid_webhook_url("https://other.example/x?y=/api/webhooks/" + TOKEN))
        self.assertFalse(is_valid_webhook_url("https://sofa.example.com/api/webhooks/" + TOKEN[:-1]))
        self.assertFalse(is_valid_webhook_url("https://sofa.example.com/api/webhooks/" + TOKEN + "a"))


class PickIdsTest(unittest.TestCase):
    def test_maps_scraper_keys(self):
        self.assertEqual(
            pick_ids({"themoviedb": "27205", "imdb": "tt1375666", "tvdb": ""}),
            {"tmdb": "27205", "imdb": "tt1375666"},
        )

    def test_prefers_tmdb_key(self):
        self.assertEqual(pick_ids({"tmdb": "1", "themoviedb": "2"}), {"tmdb": "1"})


class BuildPayloadTest(unittest.TestCase):
    def test_movie(self):
        self.assertEqual(
            build_payload(MOVIE, "2026-01-02T03:04:05Z"),
            {
                "event": "scrobble",
                "mediaType": "movie",
                "title": "Inception",
                "ids": {"tmdb": "27205"},
                "watchedAt": "2026-01-02T03:04:05Z",
            },
        )

    def test_episode(self):
        payload = build_payload(EPISODE, "2026-01-02T03:04:05Z")
        self.assertEqual(payload["showTitle"], "Breaking Bad")
        self.assertEqual(payload["seasonNumber"], 1)
        self.assertEqual(payload["episodeNumber"], 1)
        self.assertEqual(payload["ids"], {"tvdb": "81189"})


class PlaybackTrackerTest(unittest.TestCase):
    def test_logs_once_when_crossing_threshold(self):
        tracker = PlaybackTracker()
        tracker.start(MOVIE, 1000)
        tracker.update(899, 1000)
        self.assertIsNone(tracker.check(90))
        tracker.update(900, 1000)
        self.assertEqual(tracker.check(90), MOVIE)
        tracker.update(950, 1000)
        self.assertIsNone(tracker.check(90))
        self.assertIsNone(tracker.finish(True, 90))

    def test_stop_before_threshold_does_not_log(self):
        tracker = PlaybackTracker()
        tracker.start(MOVIE, 1000)
        tracker.update(500, 1000)
        self.assertIsNone(tracker.finish(False, 90))

    def test_stop_after_threshold_logs(self):
        tracker = PlaybackTracker()
        tracker.start(MOVIE, 1000)
        tracker.update(920, 1000)
        self.assertEqual(tracker.finish(False, 90), MOVIE)

    def test_ended_logs_even_without_progress_updates(self):
        tracker = PlaybackTracker()
        tracker.start(EPISODE, 1000)
        self.assertEqual(tracker.finish(True, 90), EPISODE)

    def test_ignores_untrackable_items(self):
        tracker = PlaybackTracker()
        for item in (
            None,
            {"mediaType": "", "title": "Live TV"},
            {"mediaType": "musicvideo", "title": "Song"},
            dict(EPISODE, seasonNumber=-1),
            dict(EPISODE, seasonNumber=0),
            dict(EPISODE, episodeNumber=0),
        ):
            tracker.start(item, 1000)
            self.assertIsNone(tracker.finish(True, 90))

    def test_unknown_duration_never_logs(self):
        tracker = PlaybackTracker()
        tracker.start(MOVIE, 0)
        tracker.update(100, 0)
        self.assertIsNone(tracker.check(90))
        self.assertIsNone(tracker.finish(True, 90))


class PendingQueueTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, "profile", "pending.json")

    def tearDown(self):
        self.dir.cleanup()

    def test_persists_across_instances(self):
        PendingQueue(self.path).push({"title": "A"})
        self.assertEqual(len(PendingQueue(self.path)), 1)

    def test_flush_stops_at_first_retry(self):
        queue = PendingQueue(self.path)
        for title in ("A", "B", "C", "D"):
            queue.push({"title": title})
        results = {"A": SEND_OK, "B": SEND_DROP, "C": SEND_RETRY, "D": SEND_OK}
        sent, dropped = queue.flush(lambda p: results[p["title"]])
        self.assertEqual([p["title"] for p in sent], ["A"])
        self.assertEqual([p["title"] for p in dropped], ["B"])
        reloaded = PendingQueue(self.path)
        self.assertEqual(reloaded.flush(lambda p: SEND_OK)[0], [{"title": "C"}, {"title": "D"}])
        self.assertEqual(len(PendingQueue(self.path)), 0)

    def test_caps_size(self):
        queue = PendingQueue(self.path)
        for i in range(MAX_QUEUE_SIZE + 5):
            queue.push({"i": i})
        self.assertEqual(len(queue), MAX_QUEUE_SIZE)
        sent, _ = queue.flush(lambda p: SEND_OK)
        self.assertEqual(sent[0], {"i": 5})

    def test_ignores_corrupt_file(self):
        os.makedirs(os.path.dirname(self.path))
        with open(self.path, "w") as f:
            f.write("{not json")
        self.assertEqual(len(PendingQueue(self.path)), 0)


class SendPayloadTest(unittest.TestCase):
    def serve(self, status):
        received = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers["Content-Length"])
                received.append((self.path, self.headers, json.loads(self.rfile.read(length))))
                self.send_response(status)
                self.end_headers()
                self.wfile.write(b'{"ok":true}')

            def log_message(self, *args):
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return "http://127.0.0.1:{}/api/webhooks/{}".format(server.server_port, TOKEN), received

    def test_posts_json(self):
        url, received = self.serve(200)
        self.assertEqual(send_payload(url, {"event": "scrobble"}, "Sofa-Kodi/test"), SEND_OK)
        path, headers, body = received[0]
        self.assertEqual(path, "/api/webhooks/" + TOKEN)
        self.assertEqual(headers["Content-Type"], "application/json")
        self.assertEqual(headers["User-Agent"], "Sofa-Kodi/test")
        self.assertEqual(body, {"event": "scrobble"})

    def test_classifies_errors(self):
        for status, expected in ((404, SEND_DROP), (429, SEND_RETRY), (502, SEND_RETRY)):
            url, _ = self.serve(status)
            self.assertEqual(send_payload(url, {}, "Sofa-Kodi/test"), expected, status)

    def test_unreachable_server_retries(self):
        # A port that was just free: nothing listens on it once the socket is closed
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        url = "http://127.0.0.1:{}/api/webhooks/{}".format(port, TOKEN)
        self.assertEqual(send_payload(url, {}, "Sofa-Kodi/test", timeout=2), SEND_RETRY)


if __name__ == "__main__":
    unittest.main()
