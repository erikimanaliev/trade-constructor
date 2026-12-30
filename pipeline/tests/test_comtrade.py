"""UN Comtrade: лимит лицензии не превышается, неполные ответы не проходят."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import comtrade
from common import DATA, CheckError, SourceError, month_range, read_json
from comtrade import Table


def table(folder: str, months: list[str], per_month: int) -> Table:
    t = Table(Path(folder) / "KAZ.json", months)
    for m in months:
        for n in range(per_month):
            t.put(m, 5_000, "m", "CHN", f"{n:02d}")
    return t


class Limit(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.months = month_range("2021-01", "2026-10")  # 70 месяцев

    def fit(self, limit: int, per_month=10, yearly=100) -> tuple[int, str]:
        t = table(self.tmp.name, self.months, per_month)
        y = table(self.tmp.name, ["2024"], yearly)
        with mock.patch.object(comtrade, "LIMIT", limit):
            return comtrade.within_limit({"KAZ": t}, [y]), t.axis[0]

    def test_fits(self):
        self.assertEqual(self.fit(1000), (800, "2021-01"))

    def test_old_years_go(self):
        self.assertEqual(self.fit(800), (680, "2022-01"))  # ровно предел уже нельзя: нужно строго меньше
        self.assertEqual(self.fit(500), (440, "2024-01"))

    def test_stops(self):
        with self.assertRaisesRegex(CheckError, "набралось 440 записей, а наш предел 440"):
            self.fit(440)

    def test_limit_is_below_licence(self):
        self.assertLess(comtrade.LIMIT, 100_000)

    def test_published_files(self):
        """Считаем числа в самих файлах, которые уходят на сайт."""
        def count(node) -> int:
            return sum(map(count, node.values())) if isinstance(node, dict) else sum(v is not None for v in node)

        folder = DATA / "comtrade"
        files = [*(folder / "monthly").glob("*.json"), folder / "annual.json", folder / "sides.json"]
        records = sum(count(read_json(f)["v"]) for f in files)
        self.assertLess(records, 100_000)
        self.assertEqual(records, read_json(DATA / "sources.json")["sources"]["comtrade"]["records"])


class Gate(unittest.TestCase):
    def test_whole(self):
        comtrade.whole("KAZ", [40, 60], 100)
        comtrade.whole("KAZ", [], None)
        for groups, total in (([40, 50], 100), ([], 100), ([40, 60], None)):
            with self.subTest(groups=groups, total=total), self.assertRaisesRegex(CheckError, "группы товаров дают"):
                comtrade.whole("KAZ", groups, total)

    def test_lost_total(self):
        """В новой версии отчёта нет итога, который в прежней был."""
        t = Table(Path("нет такого файла"), ["2025-01", "2025-02"])
        for flow, who in (("m", "W"), ("x", "W"), ("x", "CHN")):
            t.put("2025-01", 5e6, flow, who, "TOTAL")
        was = t.totals("2025-01")
        t.drop("2025-01")
        t.put("2025-01", 5e6, "m", "W", "TOTAL")
        with self.assertRaises(CheckError):
            comtrade.kept("KAZ", was, t.totals("2025-01"))

    def test_small_value(self):
        """400 долларов это не ноль."""
        t = Table(Path("нет такого файла"), ["2025-01", "2025-02"])
        t.put("2025-01", 400, "x", "CHN", "97")
        t.put("2025-02", 5000, "x", "CHN", "97")
        self.assertEqual((t.get("2025-01", "x", "CHN", "97"), t.get("2025-02", "x", "CHN", "97")), (0.4, 5))

    def test_steady(self):
        old = {"axis": ["2021", "2022", "2023"], "v": {"m": {"W": {"TOTAL": [100, 100, 100]}, "CHN": {"87": [10, 10, 10]}}}}
        good = {("m", "W", "TOTAL"): {"2021": 110, "2022": 90, "2023": 500}, ("m", "CHN", "87"): {"2021": 90}}
        comtrade.steady("KAZ", old, good, ["2021", "2022"])  # 2023 ещё уточняют, а группы товаров меняются сильнее итога
        comtrade.steady("KAZ", None, good, ["2021", "2022"])
        with self.assertRaisesRegex(CheckError, "итог за старые периоды сильно изменился: 2021, 2022"):
            comtrade.steady("KAZ", old, {("m", "W", "TOTAL"): {"2021": 10}}, ["2021", "2022"])


class Monthly(unittest.TestCase):
    """Поддельный сервис: одна страна, три месяца."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dates = {"202401": "2024-03-01", "202402": "2024-04-01", "202403": "2024-05-01"}
        self.cut = ""
        self.asked: list[str] = []
        for p in (mock.patch.object(comtrade, "MONTHLY", {"KAZ": 398}), mock.patch.object(comtrade, "DIR", Path(self.tmp.name)),
                  mock.patch.object(comtrade, "availability", lambda freq, code: self.dates), mock.patch.object(comtrade, "query", self.query)):
            p.start()
            self.addCleanup(p.stop)

    def query(self, freq, reporters, period, cmd, flows, partners):
        self.asked.append(period)
        cells = [("84", 600_000), ("87", 400_000)] if cmd == "AG2" else [("TOTAL", 1_000_000)]
        if cmd == "AG2" and period == self.cut:
            cells = cells[:1]
        return [{"reporterCode": 398, "partnerCode": p, "flowCode": f, "cmdCode": c, "primaryValue": v} for f in flows.split(",") for p in partners for c, v in cells]

    def test_only_new_reports(self):
        tables, last = comtrade.monthly({"KAZ": {"2024-01": "2024-03-01", "2024-02": "раньше"}}, "2024-01")
        self.assertEqual((set(self.asked), last), ({"202402", "202403"}, "2024-05-01"))
        self.assertEqual(tables["KAZ"].cells[("m", "CHN", "87")], {"2024-02": 400, "2024-03": 400})

    def test_cut_answer(self):
        self.cut = "202403"
        with self.assertRaisesRegex(CheckError, "импорт из Китая, 2024-03: группы товаров дают 600"):
            comtrade.monthly({}, "2024-01")

    def test_reports_vanished(self):
        del self.dates["202402"]
        with self.assertRaisesRegex(SourceError, "нет месяцев, которые уже были: 2024-02"):
            comtrade.monthly({"KAZ": {"2024-01": "2024-03-01", "2024-02": "2024-04-01"}}, "2024-01")


class Annual(unittest.TestCase):
    """Метка годового отчёта теперь со временем, и двоеточие в ней не одно."""

    def run_annual(self, known, dates):
        asked = []

        def query(freq, reporters, period, cmd, flows, partners):
            asked.append(period)
            return [{"reporterCode": r, "partnerCode": 0, "flowCode": f, "cmdCode": "TOTAL", "primaryValue": 1_000_000} for r in reporters for f in flows.split(",")] if cmd == "TOTAL" else []

        with tempfile.TemporaryDirectory() as tmp, mock.patch.multiple(comtrade, ALL={"KAZ": 398, "ARM": 51}, DIR=Path(tmp), FIRST_YEAR=2024, SIDES_FROM=2030, query=query,
                                                                       availability=lambda freq, code: dates.get(code, {})):
            comtrade.annual(known)
        return asked

    def test_second_release(self):
        first = {398: {"2024": "2025-10-09T00:13:57"}, 51: {"2024": "2025-06-01T10:00:00"}}
        known = {"2024": "KAZ:2025-10-09|ARM:2025-06-01"}
        self.assertEqual(set(self.run_annual(known, first)), {"2024"})
        self.assertEqual(self.run_annual(known, first), [])
        again = {**first, 398: {"2024": "2025-10-09T00:13:59"}}
        self.assertEqual(set(self.run_annual(known, again)), {"2024"})
        self.assertIn("KAZ:2025-10-09T00:13:59", known["2024"])

    def reported(self, first, second):
        """Год пришёл дважды: сначала first, потом страна перевыложила отчёт и ответ стал second."""
        with tempfile.TemporaryDirectory() as tmp:
            for stamp, cells in (("2025-10-09", first), ("2025-10-10", second)):
                def query(freq, reporters, period, cmd, flows, partners):
                    return [{"reporterCode": r, "partnerCode": p, "flowCode": f, "cmdCode": "TOTAL", "primaryValue": v} for (r, f, p), v in cells.items()] if cmd == "TOTAL" else []

                with mock.patch.multiple(comtrade, ALL={"KAZ": 398, "ARM": 51}, DIR=Path(tmp), FIRST_YEAR=2024, SIDES_FROM=2030, query=query, availability=lambda freq, code: {"2024": stamp}):
                    (totals, _), _ = comtrade.annual({})
                    totals.save()
        return totals

    def test_partner_lost(self):
        """Ответ ООН пришёл без торговли Казахстана с Арменией, а итоги с миром на месте. Старый TC162."""
        full = {(398, "M", 0): 60_000_000_000, (398, "X", 0): 80_000_000_000, (51, "M", 0): 13_000_000_000, (51, "X", 0): 8_000_000_000,
                (398, "M", 51): 16_690_251.68, (51, "X", 398): 78_808_000, (51, "M", 398): 40_000}
        self.assertEqual(self.reported(full, full).get("2024", "KAZ", "m", "ARM"), 16_690.252)
        for key, name in (((398, "M", 51), "KAZ/m/ARM"), ((51, "X", 398), "ARM/x/KAZ"), ((51, "X", 0), "ARM/x/W")):
            with self.assertRaisesRegex(CheckError, f"пропали итоги, которые уже были: {name}"):
                self.reported(full, {k: v for k, v in full.items() if k != key})
        # Поставка на сорок тысяч долларов может уйти из отчёта при уточнении
        self.reported(full, {k: v for k, v in full.items() if k != (51, "M", 398)})

    def test_report_gone(self):
        known = {"2024": "KAZ:2025-10-09T00:13:57|ARM:2025-06-01T10:00:00"}
        with self.assertRaisesRegex(SourceError, "которые уже были: ARM"):
            self.run_annual(known, {398: {"2024": "2025-10-09T00:13:59"}})


class Reporting(unittest.TestCase):
    """Кто отчитался и чьих отчётов нет в BACI с кодами 2012 года."""

    def test_old_codes(self):
        def call(url):
            y = url[-4:]
            rows = [(398, "H4"), (417, "H3" if y == "2012" else "H4"), (762, "H2"), (762, "H4")] + [(c, "H5") for c in range(1000, 1150)]
            return {"data": [{"reporterCode": c, "classificationCode": h} for c, h in rows]}

        with mock.patch.object(comtrade, "call", call), mock.patch.object(comtrade, "previous", lambda p: None), mock.patch.object(comtrade, "today", lambda: "2014-05-01"):
            got = comtrade.reporting()
        self.assertEqual(set(got["years"]), {str(y) for y in range(1995, 2014)})
        self.assertIn(417, got["years"]["2012"])  # отчиталась, и это видно
        self.assertEqual(got["old"], {"2012": [417]})  # но в старых кодах; у 762 есть и новые

    def test_later_than_baci(self):
        """Отчёт, который появился после выхода BACI, в BACI не попал. Перевыложенный старый остаётся."""
        def call(path, **q):
            rows = [(c, "2013-05-01") for c in range(1000, 1153)] + [(12, "2026-03-31"), (268, "2026-03-26")]
            return {"data": [{"reporterCode": c, "classificationCode": "H4", "firstReleased": d} for c, d in rows]}

        known = {"years": {"2012": [*range(1000, 1153), 268]}}
        baci = {"sources": {"baci": {"released": "2026-01-22", "period": ["2012", "2024"]}}}
        with mock.patch.object(comtrade, "call", call), mock.patch.object(comtrade, "today", lambda: "2013-05-01"), mock.patch.object(comtrade, "previous", lambda p: None), \
                mock.patch.object(comtrade, "read_json", lambda p, d=None: baci if p.name == "sources.json" else known):
            got = comtrade.reporting()
        self.assertEqual(got["late"]["2012"], [12])
        self.assertNotIn(12, got["years"]["2012"])
        self.assertIn(268, got["years"]["2012"])

    def test_published_file(self):
        told = read_json(DATA / "refs" / "reporting.json")
        for y, late in told["old"].items():
            self.assertTrue(set(late) <= set(told["years"][y]), y)
        for y, late in told["late"].items():
            self.assertFalse(set(late) & set(told["years"][y]), y)
        self.assertTrue({417, 51, 498, 804} <= set(told["old"]["2012"]))  # Кыргызстан, Армения, Молдавия, Украина


if __name__ == "__main__":
    unittest.main()
