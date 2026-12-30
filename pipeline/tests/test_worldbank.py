"""Ворота Всемирного банка: сломанный ответ не проходит, обычный пересмотр проходит."""
import copy
import json
import unittest

from common import DATA, CheckError
from worldbank import INDICATORS, check, drop_broken, fault, lost_preferences, parse, same_base

FOCUS = ["KAZ", "RUS"]
YEARS = range(2010, 2025)
CODES = FOCUS + [f"C{n:02d}" for n in range(48)]


def data() -> dict:
    return {iso: {y: 1000.0 + 10 * n + y - 2000 for y in YEARS} for n, iso in enumerate(CODES)}


def file(got: dict) -> dict:
    return {"from": YEARS[0], "to": YEARS[-1], "v": {iso: [v.get(y) for y in YEARS] for iso, v in got.items()}}


class Gate(unittest.TestCase):
    def setUp(self):
        self.new = data()
        self.old = file(data())

    def check(self, need=40, ind="SP.POP.TOTL"):
        check(ind, need, self.new, self.old, FOCUS)

    def stops(self, why, **kw):
        with self.assertRaisesRegex(CheckError, why):
            self.check(**kw)

    def test_same_and_first_time(self):
        self.check()
        check("SP.POP.TOTL", 40, self.new, None, FOCUS)

    def test_new_year_and_usual_revision(self):
        for iso in CODES:
            self.new[iso][2025] = self.new[iso][2024] + 1
        for iso in CODES[2:6]:  # четыре страны из пятидесяти пересчитали весь ряд
            self.new[iso] = {y: v * 1.3 for y, v in self.new[iso].items()}
        for iso in CODES[6:9]:  # трёх стран в этот раз нет
            del self.new[iso]
        self.check()

    def test_empty(self):
        self.new = {}
        self.stops("только по 0 странам")

    def test_lost_our_country(self):
        del self.new["KAZ"]
        self.stops("пропали данные по нашим странам: KAZ")

    def test_lost_many(self):
        for iso in CODES[2:8]:
            del self.new[iso]
        self.stops("пропали 6 стран")

    def test_lost_last_year(self):
        for v in self.new.values():
            del v[2024]
        self.stops("последний год 2023, раньше был 2024")

    def test_shorter(self):
        for v in self.new.values():
            for y in range(2010, 2015):
                del v[y]
        self.stops("значений стало 500, было 750")

    def test_base_year(self):
        for iso in CODES[2:15]:  # после смены года сильно сдвигается примерно четверть значений
            self.new[iso] = {y: v * 1.35 for y, v in self.new[iso].items()}
        self.stops("базовый год")
        same_base("NY.GDP.MKTP.KD", "GDP (constant 2015 US$)", INDICATORS["NY.GDP.MKTP.KD"][1])
        same_base("SP.POP.TOTL", "Population, total", "чел.")
        with self.assertRaisesRegex(CheckError, "сменил базовый год: .*2021.*2015 года"):
            same_base("NY.GDP.MKTP.KD", "GDP (constant 2021 US$)", INDICATORS["NY.GDP.MKTP.KD"][1])

    def test_impossible(self):
        for bad in (lambda v: -v, lambda v: v * 1000):
            self.new = data()
            self.new["KAZ"][2024] = bad(self.new["KAZ"][2024])
            self.stops("отрицательные|невозможные")
        self.new = data()
        self.new["KAZ"][2024] *= 1000
        with self.assertRaisesRegex(CheckError, "KAZ 2024"):
            check("SP.POP.TOTL", 40, self.new, None, FOCUS)

    def test_gdp(self):
        jump = copy.deepcopy(self.new)
        self.new["RUS"] = {y: v * 1.7 for y, v in jump["RUS"].items()}
        self.check()  # одна страна для обычного показателя не повод останавливаться
        self.stops("ВВП за старые годы.*RUS", ind="NY.GDP.MKTP.CD")


class Parse(unittest.TestCase):
    def test_parse(self):
        def row(iso, name, year, value):
            return {"countryiso3code": iso, "country": {"value": name}, "date": str(year), "value": value}

        got = parse([row("KAZ", "Kazakhstan", 2020, 1.123456789), row("KAZ", "Kazakhstan", 2021, None), row("KAZ", "Kazakhstan", 1985, 5),
                     row("WLD", "World", 2020, 9), row("", "Taiwan, China", 2020, 3)], {"KAZ", "TWN"}, {"Taiwan, China": "TWN"})
        self.assertEqual(got, {"KAZ": {2020: 1.123457}, "TWN": {2020: 3}})

    def test_negative_and_zero(self):
        """Чистые инвестиции бывают меньше нуля, а ноль это число. Пропуск не становится нулём."""
        def row(year, value):
            return {"countryiso3code": "RUS", "country": {"value": "Russian Federation"}, "date": str(year), "value": value}

        got = parse([row(2020, 0), row(2021, None), row(2022, -39800000000.5)], {"RUS"}, {})
        self.assertEqual(got, {"RUS": {2020: 0, 2022: -39800000000}})

    def test_broken_tariffs(self):
        rows = {"MDA": {2012: 4.5, 2013: 8.8, 2019: 7}, "USA": {2018: 1.6, 2019: 13.8, 2020: 1.5}, "TKM": {2019: 3}}
        self.assertEqual(drop_broken("TM.TAX.MRCH.WM.AR.ZS", rows), {"MDA": {2012: 4.5}, "USA": {2018: 1.6, 2020: 1.5}})
        free = {"HKG": {2018: 0, 2019: 0, 2020: 0}, "LBY": {2018: 5, 2019: 0, 2020: 5}}
        self.assertEqual(drop_broken("TM.TAX.MRCH.WM.FN.ZS", free), {"HKG": free["HKG"], "LBY": {2018: 5, 2020: 5}})  # Гонконг пошлин не берёт
        self.assertIs(drop_broken("SP.POP.TOTL", rows), rows)
        russia = {"RUS": {2014: 5.4, 2015: 3.1}}
        self.assertEqual(drop_broken("TM.TAX.MRCH.WM.AR.ZS", russia), {"RUS": {2014: 5.4}})
        self.assertEqual(drop_broken("TM.TAX.MRCH.WM.FN.ZS", russia), russia)

    def test_lost_preferences(self):
        mfn = {"KAZ": {2014: 6.58, 2015: 5.62, 2016: 5.39}, "CHN": {2014: 5, 2015: 5, 2016: 5}, "CHL": {2005: 6, 2010: 6, 2015: 6}}
        applied = {"KAZ": {2014: 3.46, 2015: 4.85, 2016: 2.55}, "CHN": {2014: 4.5, 2015: 5, 2016: 4.4}, "CHL": {2005: 1, 2010: 6, 2015: 1}}
        self.assertEqual(lost_preferences({"KGZ": {2003: 4.31, 2006: 3.91}, "USA": {2003: 2}}, {"KGZ": {2003: 4.31, 2006: 1.18}, "USA": {2003: 2}}), {("KGZ", 2003)})
        self.assertEqual(lost_preferences(mfn, applied), {("KAZ", 2015)})  # у Китая льготы малы, у Чили соседние годы далеко


class Broken(unittest.TestCase):
    """Ответ с двумя числами на один год, бесконечность и числа, которых не бывает."""

    @staticmethod
    def row(iso, year, value):
        return {"countryiso3code": iso, "country": {"value": iso}, "date": str(year), "value": value}

    def test_two_values(self):
        same = [self.row("KAZ", 2024, 291_480_274_648.826), self.row("KAZ", 2024, 291_480_274_648.826)]
        self.assertEqual(parse(same, {"KAZ"}, {}), {"KAZ": {2024: 291_480_300_000}})
        for rows in ([self.row("KAZ", 2024, 291.0), self.row("KAZ", 2024, 582.0)], [self.row("KAZ", 2024, 582.0), self.row("KAZ", 2024, 291.0)]):
            with self.assertRaisesRegex(CheckError, "KAZ, 2024 год: в ответе два разных числа"):
                parse(rows, {"KAZ"}, {})

    def test_not_a_number(self):
        for bad in (float("inf"), float("-inf"), float("nan"), "94,7"):
            with self.assertRaisesRegex(CheckError, "USA, 2024 год: вместо числа"):
                parse([self.row("USA", 2024, bad)], {"USA"}, {})

    def test_impossible(self):
        rnd = {"VEN": {2004: 0.18, 2006: 31_741_590_000}, "ISR": {2022: 5.6}}
        self.assertEqual(drop_broken("GB.XPD.RSDV.GD.ZS", rnd), {"VEN": {2004: 0.18}, "ISR": {2022: 5.6}})
        self.assertEqual(fault("GB.XPD.RSDV.GD.ZS", "VEN", 2006, rnd["VEN"]), "scale")

    def test_zero_is_a_gap(self):
        row = {"VEN": {1990: 57.7, 1991: 0, 2011: 0, 2012: 50.8}}
        self.assertEqual(drop_broken("NE.TRD.GNFS.ZS", row), {"VEN": {1990: 57.7, 2012: 50.8}})
        # Природной ренты у стран без ископаемых правда нет
        self.assertEqual(drop_broken("NY.GDP.TOTL.RT.ZS", {"MLT": {2000: 0}}), {"MLT": {2000: 0}})

    def test_published(self):
        """В файлах сайта нет ни одного убранного числа, а причина каждого записана."""
        gone = json.loads((DATA / "wb" / "dropped.json").read_text(encoding="utf-8"))
        for ind, countries in gone.items():
            doc = json.loads((DATA / "wb" / f"{ind}.json").read_text(encoding="utf-8"))
            for iso, years in countries.items():
                for y, (_, why) in years.items():
                    self.assertIn(why, {"year", "lost", "wits", "scale", "zero"})
                    n = int(y) - doc["from"]
                    row = doc["v"].get(iso, [])
                    self.assertTrue(not 0 <= n < len(row) or row[n] is None, f"{ind} {iso} {y}")


if __name__ == "__main__":
    unittest.main()
