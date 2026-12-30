"""Проверка самой автосверки: испорченный ответ сайта обязан дать расхождение. Архивы CEPII для этого не нужны.

python -m unittest discover verify/tests
"""

import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import core
import flows
import formulas
import other
import pandas as pd
import prepare
import run
import simple

NAN = float("nan")


def answer(id="macro", years=(2019, 2020), countries=("KAZ", "ARM"), y=(10.0, 20.0, 1.0, 2.0), **p) -> dict:
    return {"id": id, "p": {"countries": list(countries), "years": list(years), **p}, "axis": [str(x) for x in range(years[0], years[1] + 1)], "rows": [{"id": c, "country": c} for c in countries], "y": list(y)}


TRUTH = {("KAZ", 2019): 10.0, ("KAZ", 2020): 20.0, ("ARM", 2019): 1.0, ("ARM", 2020): 2.0}
get = lambda r, y: TRUTH.get((r, y), NAN)


class Lafay(unittest.TestCase):
    def test_no_trade_is_zero(self):  # TC-252: числа посчитаны на бумаге
        goods = {"x": {"26": 6.0, "27": 4.0, "28": 0.0}, "m": {"26": 0.0, "27": 5.0, "28": 0.0}}

        def T(who, flow, by, *_, **k):
            t = pd.DataFrame({2024: goods[flow]})
            return t if by == "product" else t.sum().to_frame("").T

        with mock.patch.object(flows, "T", T):
            got = flows.calc("lafay", {"years": [2024, 2024], "level": 2}, "ARM")[2024]
        self.assertAlmostEqual(got["26"], 80 / 3)
        self.assertAlmostEqual(got["27"], -80 / 3)
        self.assertEqual(got["28"], 0.0)


class Cells(unittest.TestCase):
    def test_right_answer(self):
        found = core.cells(answer(), get)
        self.assertEqual((len(found), found.checked), (0, 4))

    def test_lost_zero(self):  # TC-276
        found = core.cells(answer(countries=["HKG"], y=[0.0, None]), lambda r, y: 0.0)
        self.assertEqual((len(found), found.checked), (1, 2))

    def test_lost_and_repeated(self):  # TC-294
        gone = answer()
        gone["rows"], gone["y"] = gone["rows"][:1], gone["y"][:2]
        twice = answer()
        twice["rows"], twice["y"] = twice["rows"] + twice["rows"][:1], twice["y"] + twice["y"][:2]
        double = answer(y=[10.0, 10.0, 1.0, 1.0])
        double["axis"] = ["2019", "2019"]
        for name, s in {"страна": gone, "строка дважды": twice, "год дважды": double}.items():
            with self.subTest(name):
                self.assertTrue(core.cells(s, get))

    def test_lost_year(self):
        s = answer(years=(2019, 2021), y=[10.0, 20.0, 30.0, 1.0, 2.0, 3.0])
        full = {**TRUTH, ("KAZ", 2021): 30.0, ("ARM", 2021): 3.0}
        self.assertFalse(core.cells(s, lambda r, y: full.get((r, y), NAN)))
        s["axis"], s["y"] = ["2019", "2021"], [10.0, 30.0, 1.0, 3.0]
        self.assertTrue(core.cells(s, lambda r, y: full.get((r, y), NAN)))

    def test_small_row_beside_big(self):  # TC-278
        s = answer(id="trade", years=(2024, 2024), countries=("KAZ", "ARM"), y=[4e7, 0.0])
        s["axis"] = ["2024"]
        found = core.cells(s, lambda r, y: 4e7 if r == "KAZ" else 0.13)
        self.assertEqual([x[0] for x in found], ["ARM, 2024"])

    def test_columns_blank(self):
        s = {"id": "margins", "p": {}, "cols": ["a"], "rows": [{"id": "KAZ"}], "y": [None]}
        self.assertTrue(core.columns(s, {"KAZ": {"a": 0.0}}))
        self.assertFalse(core.columns(s, {"KAZ": {"a": NAN}}))


class Formula(unittest.TestCase):
    truth = pd.DataFrame([[1.0, 2.0, 3.0]], index=["total"], columns=["2024-01", "2024-02", "2024-03"])

    def compare(self, axis, y):
        return formulas.compare({"axis": axis, "rows": [{"id": "x"}], "y": y}, self.truth.copy())

    def test_axis(self):  # TC-275
        self.assertFalse(self.compare(["2024-01", "2024-02", "2024-03"], [1.0, 2.0, 3.0]))
        self.assertTrue(self.compare(["2024-02", "2024-01", "2024-03"], [2.0, 1.0, 3.0]))
        self.assertTrue(self.compare(["2024-01", "2024-02"], [1.0, 2.0]))
        self.assertTrue(self.compare(["2024-01", "2024-02", "2024-03"], [1.0, None, 3.0]))


class Simple(unittest.TestCase):
    def test_unknown_setting(self):  # TC-277
        with self.assertRaisesRegex(NotImplementedError, "products"):
            simple.check(answer(id="potential", products=["27"]))

    def test_penetration_partner(self):
        s = answer(id="import-penetration", years=(2020, 2020), countries=("ARM",), y=[0.3], partners=["RUS"])
        flows = {(2020, "RUS", "ARM"): 30.0, (2020, "CHN", "ARM"): 10.0}
        with mock.patch.multiple(simple, flow=lambda: flows, I=lambda: {(2020, "ARM"): 50.0}, X=lambda: {(2020, "ARM"): 50.0}, g=lambda r, y: 100.0):
            self.assertFalse(simple.check(s))

    def test_memory_is_dropped(self):  # TC-324
        calls = []
        f = simple.memo(lambda: calls.append(1))
        f(), f()
        for clear in core.forget:
            clear()
        f()
        self.assertEqual(len(calls), 2)


class Other(unittest.TestCase):
    def test_key_rate_last_month(self):  # TC-295
        d = {"from": "2024-01", "to": "2024-02", "steps": [["2023-12-18", 16.0], ["2024-02-15", 14.0]], "m": [16.0, 140.0]}
        with mock.patch.object(other, "load", lambda _: d):
            r = other.key_rate()
        self.assertAlmostEqual(r["2024-01"], 16.0)
        self.assertAlmostEqual(r["2024-02"], (14 * 16 + 15 * 14) / 29)

    def fresh(self, variant, countries, y):
        months = [str(p) for p in pd.period_range("2023-01", "2024-12", freq="M")]
        goods = {"TOTAL": [5.0] * 23 + [None], "88": [2.0] + [None] * 23}
        data = {"axis": [months[0], months[-1]], "v": {"m": {"CHN": goods}}}
        rows = [{"id": f"{c}|88" if len(countries) > 1 else "88", "country": c, "item": "88"} for c in countries]
        s = {"id": "fresh", "axis": months, "rows": rows, "y": y * len(countries), "p": {"countries": countries, "years": [2023, 2024], "flow": "m", "partner": "CHN", "by": "product", "variant": variant}}
        with mock.patch.object(other, "load", lambda _: data):
            return other.check(s)

    def test_absent_goods_before_transform(self):  # TC-308: пропуск товара это ноль до суммы и роста, а не после
        self.assertFalse(self.fresh("level", ["UZB"], [2.0] + [0.0] * 22 + [None]))
        self.assertFalse(self.fresh("sum", ["UZB"], [None] * 11 + [2.0] + [0.0] * 11 + [None]))
        self.assertFalse(self.fresh("yoy", ["UZB"], [None] * 12 + [-100.0] + [None] * 11))

    def test_country_and_goods(self):  # TC-309
        right = [2.0] + [0.0] * 22 + [None]
        found = self.fresh("level", ["UZB", "KAZ"], right)
        self.assertEqual((len(found), found.checked), (0, 48))
        self.assertEqual(len(self.fresh("level", ["UZB", "KAZ"], [3.0] + right[1:])), 2)


class Runner(unittest.TestCase):
    def test_no_exports(self):  # TC-270
        self.assertEqual(sum(r["bad"] for r in run.code_rows([], ["a ERR x", "b ERR y"])), 2)
        self.assertEqual(run.code_rows([], [])[0]["bad"], 1)

    def test_methods(self):  # TC-271
        names = lambda *st: [{"name": f"tests/{m}.test.ts", "status": "passed", "assertionResults": [{"fullName": "t", "status": x} for x in st]} for m in run.METHODS]
        self.assertFalse(any(r["bad"] for r in run.method_rows(names("passed"), 0)))
        self.assertTrue(any(r["bad"] for r in run.method_rows(names("passed"), 1)))
        self.assertTrue(any(r["bad"] for r in run.method_rows(names("passed")[1:], 0)))
        rows = run.method_rows(names("passed", "skipped"), 0)
        self.assertEqual((rows[0]["checked"], rows[0]["bad"]), (1, 1))

    def test_report_without_results(self):
        import tempfile

        with tempfile.TemporaryDirectory() as d, mock.patch.multiple(run, WORK=Path(d), OUT=Path(d)), mock.patch("builtins.print"):
            self.assertEqual(run.report([], [], 0), 1)
            (Path(d) / "laws.json").write_text("[]", "utf8")
            self.assertEqual(run.report(["laws"], [], 0), 1)
            (Path(d) / "laws.json").write_text('[{"what": "a", "checked": 1, "bad": 0, "worst": []}]', "utf8")
            self.assertEqual(run.report(["laws"], [], 0), 0)


class Archive(unittest.TestCase):
    def test_version(self):  # TC-273
        good = ["BACI_HS12_Y2012_V202601.csv", "BACI_HS12_Y2013_V202601.csv", "Readme.txt"]
        self.assertEqual(prepare.tables(good, "HS12", "202601"), good[:2])
        for bad in (["BACI_HS12_Y2012_V202501.csv"], good + ["BACI_HS92_Y2012_V202601.csv"], ["Readme.txt"]):
            with self.assertRaises(RuntimeError):
                prepare.tables(bad, "HS12", "202601")


if __name__ == "__main__":
    unittest.main()
