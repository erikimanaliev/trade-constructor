"""Скачивание: обрывы, ошибки сервера, лимиты. Сервер свой, на этом же компьютере, сеть не нужна."""
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

import common
from common import SourceError, download, fetch, fetch_json, moved, published


class Server(BaseHTTPRequestHandler):
    calls: list[str] = []

    def do_GET(self):
        self.calls.append(self.path)
        n = self.calls.count(self.path)
        code, body, headers = {
            "/good": (200, b"12345", {}),
            "/cut": (200, b"12345", {"Content-Length": "500"}),
            "/wakes": (200 if n > 2 else 503, b"[1]", {}),
            "/busy": (429, b"", {"Retry-After": "7200"}),
            "/page": (200, b"<html>", {}),
            "/dated": (200, b"", {"Last-Modified": "Thu, 22 Jan 2026 10:00:00 GMT"}),
        }.get(self.path, (404, b"", {}))
        self.send_response(code)
        for k, v in {"Content-Length": str(len(body)), **headers}.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command == "GET":
            self.wfile.write(body)

    do_HEAD = do_GET

    def log_message(self, *_):
        pass


class Download(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(("127.0.0.1", 0), Server)
        cls.at = f"http://127.0.0.1:{cls.server.server_port}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        Server.calls.clear()
        for p in (mock.patch.object(common.time, "sleep"), mock.patch.dict("os.environ", {"no_proxy": "127.0.0.1", "NO_PROXY": "127.0.0.1"})):
            p.start()
            self.addCleanup(p.stop)

    def test_good(self):
        with tempfile.TemporaryDirectory() as tmp:
            download(f"{self.at}/good", Path(tmp) / "f")
            self.assertEqual((Path(tmp) / "f").read_bytes(), b"12345")

    def test_cut(self):
        with tempfile.TemporaryDirectory() as tmp, self.assertRaisesRegex(SourceError, "5 байт из 500"):
            download(f"{self.at}/cut", Path(tmp) / "f")
        with self.assertRaises(SourceError):
            fetch(f"{self.at}/cut", tries=2)

    def test_waits_for_server(self):
        self.assertEqual(fetch_json(f"{self.at}/wakes"), [1])
        self.assertEqual(len(Server.calls), 3)

    def test_gives_up(self):
        for path, why, calls in (("/missing", "ответ 404", 1), ("/busy", "подождать 120 минут", 1), ("/page", "вместо JSON", 1)):
            Server.calls.clear()
            with self.subTest(path=path), self.assertRaisesRegex(SourceError, why):
                fetch_json(self.at + path)
            self.assertEqual(len(Server.calls), calls)

    def test_file_date(self):
        self.assertEqual(published(f"{self.at}/dated"), "2026-01-22")
        with self.assertRaisesRegex(SourceError, "не сообщил дату"):
            published(f"{self.at}/good")


class Moved(unittest.TestCase):
    def test_moved(self):
        old = {"a": 100, "b": 100, "c": 100, "d": None, "e": 0}
        self.assertEqual(moved(old, {"a": 109, "b": 111, "e": 0}, 0.1), ["b", "c"])
        self.assertEqual(moved(old, {"a": 100, "b": 100, "c": 100, "e": 5}, 0.1), ["e"])
        self.assertEqual(moved(old, {"a": 100, "b": 100, "c": 100, "e": 5}, 0.1, floor=5), [])


if __name__ == "__main__":
    unittest.main()
