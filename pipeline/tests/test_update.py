"""Проверка целиком: любая неудача превращается в понятное сообщение, а не в пропавшие данные."""
import contextlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import update
from common import REFS, CheckError, SourceError, read_json

TITLE = "Данные не обновились: Нефть Brent, EIA"
ENV = {"GITHUB_SERVER_URL": "https://github.com", "GITHUB_REPOSITORY": "someone/site", "GITHUB_RUN_ID": "7"}


def fails(error):
    def loader():
        raise error

    return loader


class Status(unittest.TestCase):
    def run_with(self, loader):
        with mock.patch.dict(update.LOADERS, {"brent": loader}), contextlib.redirect_stderr(io.StringIO()):
            return update.run("brent")

    def test_status(self):
        self.assertEqual(self.run_with(lambda: True), ("changed", ""))
        self.assertEqual(self.run_with(lambda: False), ("same", ""))
        for error, why in ((SourceError("сайт молчит"), "Источник не отдал данные. сайт молчит"),
                           (CheckError("пропала страна"), "не прошли проверку. пропала страна"),
                           (IndexError("строка 5"), "источник поменял их вид. IndexError: строка 5")):
            status, reason = self.run_with(fails(error))
            self.assertEqual(status, "failed")
            self.assertIn(why, reason)


class Texts(unittest.TestCase):
    def test_every_source_is_described(self):
        about = read_json(REFS / "sources.json")
        self.assertEqual(set(about), set(update.LOADERS))
        for source, a in about.items():
            self.assertEqual(set(a), {"name", "url", "manual"}, source)

    def test_message(self):
        with mock.patch.object(update, "today", lambda: "2026-12-24"):
            text = update.trouble("brent", "Источник не отдал данные.", {"period": ["1990-01", "2026-11"]}, "https://run", "https://workflow")
        for part in ("Проверка 24 декабря 2026 года не получилась", "Источник не отдал данные.", "Прежние данные, период 1990-01…2026-11",
                     "ещё раз 10 января 2027 года", "[откройте страницу проверки](https://workflow)", "[журнал запуска](https://run)", "Скачивать руками ничего не нужно"):
            self.assertIn(part, text)
        self.assertNotIn("—", text)


@mock.patch.dict(os.environ, ENV)
class Issue(unittest.TestCase):
    """Одно открытое сообщение на источник."""

    def tell(self, status, opened) -> list[tuple[str, ...]]:
        calls = []

        def gh(*args):
            calls.append(args)
            return json.dumps(opened) if args[:2] == ("issue", "list") else ""

        with mock.patch.object(update, "gh", gh):
            update.tell("brent", status, "Источник молчит.")
        return calls[1:]

    def test_open_once(self):
        call = self.tell("failed", [{"number": 3, "title": "Данные не обновились: BACI, CEPII"}])
        self.assertEqual([c[:4] for c in call], [("issue", "create", "--title", TITLE)])

    def test_add_to_open(self):
        call = self.tell("failed", [{"number": 5, "title": TITLE}])
        self.assertEqual([c[:3] for c in call], [("issue", "comment", "5")])

    def test_close(self):
        call = self.tell("same", [{"number": 5, "title": TITLE}, {"number": 3, "title": "Другое"}])
        self.assertEqual([c[:3] for c in call], [("issue", "close", "5")])

    def test_nothing_to_say(self):
        self.assertEqual(self.tell("changed", []), [])


class Main(unittest.TestCase):
    """Что получает workflow."""

    def main(self, loader, enabled=True, source="cbr-trade") -> tuple[dict, bool, bool]:
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            (tmp / "sources.json").write_text(json.dumps({"sources": {source: {"period": ["1990-01", "2026-11"], "enabled": enabled}}}))
            manual = tmp / "trade.xls"
            manual.write_text("")
            env = {**ENV, "GITHUB_OUTPUT": str(tmp / "out"), "GITHUB_STEP_SUMMARY": str(tmp / "summary")}
            with mock.patch.multiple(update, DATA=tmp, MANUAL=tmp, tell=mock.DEFAULT) as m, mock.patch.dict(update.LOADERS, {source: loader}), \
                    mock.patch.dict(os.environ, env), mock.patch("sys.argv", ["update.py", source]), contextlib.redirect_stdout(io.StringIO()):
                update.main()
            out = dict(line.split("=", 1) for line in (tmp / "out").read_text(encoding="utf-8").splitlines())
            return out, manual.exists(), m["tell"].called

    def test_changed(self):
        out, manual, told = self.main(lambda: True)
        self.assertEqual(out, {"status": "changed", "summary": "Банк России: экспорт и импорт товаров: новые данные, период 1990-01…2026-11"})
        self.assertEqual((manual, told), (False, True))  # файл, положенный руками, разобран

    def test_foreign_file(self):
        """Файл, положенный руками для другого источника, остаётся: его ещё никто не прочитал."""
        self.assertTrue(self.main(lambda: True, source="brent")[1])

    def test_failed(self):
        out, manual, told = self.main(fails(SourceError("молчит")))
        self.assertEqual(out["status"], "failed")
        self.assertEqual((manual, told), (True, True))

    def test_off(self):
        out, _, told = self.main(fails(AssertionError("не должны запускать")), enabled=False)
        self.assertEqual((out["status"], told), ("off", False))


if __name__ == "__main__":
    unittest.main()
