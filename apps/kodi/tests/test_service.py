"""Smoke tests for the Kodi glue, against minimal stand-ins for Kodi's xbmc modules."""

import json
import os
import sys
import tempfile
import types
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "service.sofa"))

PROFILE = tempfile.mkdtemp()
SETTINGS = {"webhook_url": "", "threshold": 90, "notify": True}
NOTIFICATIONS = []
LIBRARY = {
    "VideoLibrary.GetEpisodeDetails": {"episodedetails": {"episodeid": 7, "tvshowid": 3}},
    "VideoLibrary.GetTVShowDetails": {
        "tvshowdetails": {"tvshowid": 3, "uniqueid": {"tmdb": "1396", "tvdb": "81189"}}
    },
}


def install_kodi_stubs():
    xbmc = types.ModuleType("xbmc")
    xbmc.LOGINFO, xbmc.LOGWARNING = 1, 2
    xbmc.log = lambda message, level=1: None
    xbmc.executeJSONRPC = lambda request: json.dumps(
        {"result": LIBRARY.get(json.loads(request)["method"], {})}
    )

    class Player:
        def isPlayingVideo(self):
            return True

    class Monitor:
        def abortRequested(self):
            return False

    xbmc.Player, xbmc.Monitor = Player, Monitor

    xbmcaddon = types.ModuleType("xbmcaddon")

    class Addon:
        def __init__(self, addon_id=None):
            pass

        def getSettingString(self, key):
            return SETTINGS[key]

        def getSettingInt(self, key):
            return SETTINGS[key]

        def getSettingBool(self, key):
            return SETTINGS[key]

        def getAddonInfo(self, key):
            return {"profile": PROFILE, "version": "0.0.0-test", "icon": "icon.png"}[key]

        def getLocalizedString(self, string_id):
            return "Logged to Sofa: %s" if string_id == 32010 else "#{}".format(string_id)

    xbmcaddon.Addon = Addon

    xbmcgui = types.ModuleType("xbmcgui")
    xbmcgui.NOTIFICATION_ERROR = "error"

    class Dialog:
        def notification(self, heading, message, icon, time):
            NOTIFICATIONS.append((message, icon))

    xbmcgui.Dialog = Dialog

    xbmcvfs = types.ModuleType("xbmcvfs")
    xbmcvfs.translatePath = lambda path: path

    sys.modules.update(xbmc=xbmc, xbmcaddon=xbmcaddon, xbmcgui=xbmcgui, xbmcvfs=xbmcvfs)


install_kodi_stubs()

from resources.lib.sofa import service  # noqa: E402
from resources.lib.sofa.core import SEND_OK  # noqa: E402


class FakeTag:
    def __init__(self, **fields):
        self.fields = fields

    def getMediaType(self):
        return self.fields.get("mediatype", "")

    def getTitle(self):
        return self.fields.get("title", "")

    def getTVShowTitle(self):
        return self.fields.get("showtitle", "")

    def getSeason(self):
        return self.fields.get("season", -1)

    def getEpisode(self):
        return self.fields.get("episode", -1)

    def getDbId(self):
        return self.fields.get("dbid", -1)

    def getUniqueID(self, key):
        return self.fields.get("uniqueid", {}).get(key, "")

    def getIMDBNumber(self):
        return self.fields.get("imdbnumber", "")


class FakePlayer:
    def __init__(self, tag):
        self.tag = tag

    def getVideoInfoTag(self):
        return self.tag


class ReadPlayingItemTest(unittest.TestCase):
    def test_movie(self):
        tag = FakeTag(mediatype="movie", title="Inception", imdbnumber="tt1375666",
                      uniqueid={"tmdb": "27205"})
        self.assertEqual(
            service.read_playing_item(FakePlayer(tag)),
            {"mediaType": "movie", "title": "Inception",
             "ids": {"tmdb": "27205", "imdb": "tt1375666"}},
        )

    def test_library_episode_uses_show_ids(self):
        tag = FakeTag(mediatype="episode", title="Pilot", showtitle="Breaking Bad", season=1,
                      episode=1, dbid=7, uniqueid={"tmdb": "62085"})
        item = service.read_playing_item(FakePlayer(tag))
        self.assertEqual(item["ids"], {"tmdb": "1396", "tvdb": "81189"})
        self.assertEqual(item["showTitle"], "Breaking Bad")

    def test_non_library_episode_sends_no_ids(self):
        tag = FakeTag(mediatype="episode", title="Pilot", showtitle="Breaking Bad", season=1,
                      episode=1, uniqueid={"tmdb": "62085"})
        self.assertEqual(service.read_playing_item(FakePlayer(tag))["ids"], {})

    def test_other_media(self):
        self.assertIsNone(service.read_playing_item(FakePlayer(FakeTag(mediatype="song"))))


class ServiceFlushTest(unittest.TestCase):
    def setUp(self):
        NOTIFICATIONS.clear()
        self.sent = []
        self.original_send = service.send_payload
        service.send_payload = lambda url, payload, ua: self.sent.append((url, payload)) or SEND_OK
        self.service = service.Service()

    def tearDown(self):
        service.send_payload = self.original_send
        os.remove(self.service.queue.path)

    def test_queues_until_configured_then_sends(self):
        SETTINGS["webhook_url"] = ""
        self.service.on_watched({"mediaType": "movie", "title": "Inception", "ids": {}})
        self.service.flush()
        self.service.flush()
        self.assertEqual(self.sent, [])
        self.assertEqual(len(NOTIFICATIONS), 1)  # warns once, not on every retry

        url = "https://sofa.example.com/api/webhooks/" + "a" * 64
        SETTINGS["webhook_url"] = url
        self.service.flush()
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(self.sent[0][0], url)
        self.assertEqual(self.sent[0][1]["title"], "Inception")
        self.assertEqual(NOTIFICATIONS[-1][0], "Logged to Sofa: Inception")
        self.assertEqual(len(self.service.queue), 0)


if __name__ == "__main__":
    unittest.main()
