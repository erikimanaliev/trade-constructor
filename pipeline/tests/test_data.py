"""Папка data перед публикацией: у каждого набора есть паспорт, а файлы на месте."""
import re
import unittest

from common import DATA, PASSPORT, REFS, read_json
from schedule import next_check
from update import LOADERS

FILES = {
    "baci": ["baci.json"],
    "wb": ["wb/index.json"],
    "comtrade": ["comtrade/annual.json", "comtrade/sides.json", "refs/reporting.json"],
    "cbr-rates": ["cbr/fx.json", "cbr/keyrate.json"],
    "cbr-settlement": ["cbr/settlement.json"],
    "cbr-trade": ["cbr/trade.json"],
    "gravity": ["gravity/pairs.parquet", "gravity/members.json"],
    "macmap": ["macmap/tariffs.parquet"],
    "brent": ["oil/brent.json"],
}


class Passports(unittest.TestCase):
    def test_passports(self):
        got = read_json(DATA / "sources.json")["sources"]
        self.assertEqual(set(got), set(LOADERS))
        for source, p in got.items():
            with self.subTest(source=source):
                self.assertLessEqual(set(p), set(PASSPORT))
                self.assertTrue({"checked", "next", "period", "records", "enabled"} <= set(p))
                # У набора с ценами Brent даты выпуска нет, а день последней котировки за неё не выдаём
                self.assertEqual(bool(p.get("version") or p.get("released")), source != "brent")
                self.assertLessEqual(p["period"][0], p["period"][1])
                self.assertGreater(p["records"], 0)
                self.assertRegex(p["checked"], r"^20\d\d-\d\d-\d\d$")
                self.assertGreater(next_check(source, p["checked"]), p["checked"])

    def test_files(self):
        for source, files in FILES.items():
            for f in files:
                self.assertGreater((DATA / f).stat().st_size, 100, f"{source}: {f}")
        for code in read_json(DATA / "wb" / "index.json"):
            self.assertTrue((DATA / "wb" / f"{code}.json").exists(), code)

    def test_baci_pointer(self):
        p, passport = read_json(DATA / "baci.json"), read_json(DATA / "sources.json")["sources"]["baci"]
        self.assertEqual(p["version"], passport["version"])
        self.assertTrue(p["tag"].startswith(f"baci-{p['version']}"))
        self.assertEqual(p["asset"], f"{p['tag']}.tar")
        self.assertTrue(re.fullmatch(r"[0-9a-f]{64}", p["sha256"]))

    def test_countries(self):
        """Коды и группы стран, на которые опираются все загрузчики."""
        groups = read_json(REFS / "groups.json")
        known = {c["i"] for c in read_json(DATA / "refs" / "countries.json")["countries"]}
        self.assertEqual(len(groups["focus"]), 11)
        self.assertLessEqual(set(groups["focus"]), known)


if __name__ == "__main__":
    unittest.main()
