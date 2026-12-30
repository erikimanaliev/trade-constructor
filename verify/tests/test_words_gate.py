"""Проверка фраз на настоящих ответах сайта (fixtures/words.json): целые она пропускает, испорченные нет.

Каждая порча здесь из реестра TC379-516: прежняя проверка её не замечала.
"""

import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import words

DATA = json.loads((HERE / "fixtures/words.json").read_text("utf8"))
KEYS = {x["key"] for x in DATA["ru"]["items"]}
MODELS = {
    x["key"]: {"coefs": [len(c["coefs"]) for c in x["model"]["cols"]], "tests": [t["id"] for t in x["model"]["tests"] if not t["id"].startswith("jo")]}
    for x in DATA["ru"]["items"]
    if x.get("model")
}
MODEL, NARROW, ALL, ONE, MUTUAL = "модель:w-hc1", "фразы:forecast-narrow", "фразы:coint-3", "фразы:coint-1", "пропуск:mutual"


class Gate(unittest.TestCase):
    def setUp(self):
        self.d = copy.deepcopy(DATA)
        words.expected = lambda: (KEYS, MODELS)
        try:  # Доли молчащих партнёров считаются по файлам BACI, здесь их нет: подставлены посчитанные
            import words_gaps

            words_gaps.silent_share = lambda *_: ({643: 0.462}, {643: 0.556})
        except ImportError:
            pass
        self.before = set()
        self.before = set(self.bad())

    def item(self, key: str, lang: str = "ru") -> dict:
        at = next(i for i, x in enumerate(DATA["ru"]["items"]) if x["key"] == key)
        return self.d[lang]["items"][at]

    def bad(self) -> list[str]:
        try:
            return [w[0] for row in words.run(self.d["ru"], self.d["en"]) for w in row["worst"] if w[0] not in self.before]
        except words.Wrong as e:
            return [str(e)]

    def swap(self, key: str, *pairs: tuple[str, str, str]) -> None:
        """(язык, что, на что): во всех фразах и замечаниях расчёта, обязательно хотя бы раз"""
        for lang, a, b in pairs:
            x = self.item(key, lang)
            n = 0

            def fix(s):
                nonlocal n
                n += s.count(a)
                return s.replace(a, b)

            x["say"] = [fix(s) for s in x.get("say") or []]
            for o in x.get("notes") or []:
                o["text"] = fix(o["text"])
            if x.get("model"):
                for o in [c for col in x["model"]["cols"] for c in col["coefs"]] + x["model"]["tests"]:
                    if o.get("say"):
                        o["say"] = fix(o["say"])
            self.assertTrue(n, f"в расчёте {key} ({lang}) нет «{a}»")

    def test_real(self):
        self.assertEqual(self.before, set())

    # ---------- TC444: английская фраза о другом ----------

    def test_unit(self):
        coef = next(c for col in self.item(MODEL, "en")["model"]["cols"] for c in col["coefs"] if "%" in (c.get("say") or "") and "lower by" in c["say"])
        coef["say"] = coef["say"].replace("%", " dollars", 1)
        self.assertTrue(self.bad())

    def test_other_variable(self):
        coef = next(c for col in self.item(MODEL, "en")["model"]["cols"] for c in col["coefs"] if "investment" in (c.get("say") or ""))
        coef["say"] = coef["say"].replace("investment", "inflation")
        self.assertTrue(self.bad())

    def test_other_group(self):
        with self.assertRaises(words.Wrong):
            words.twin("После события у выбранных стран торговля в среднем меньше на 35,3 %.", "After the event trade of other countries is on average lower by 35.3%.")
        words.twin("После события у выбранных стран торговля в среднем меньше на 35,3 %.", "After the event trade of the selected countries is on average lower by 35.3%.")

    def test_swapped_countries(self):
        x = self.item(MUTUAL, "en")
        x["say"] = [s.replace("Belarus", "@").replace("China", "Belarus").replace("@", "China") for s in x["say"]]
        self.assertTrue(self.bad())

    def test_lost_column(self):
        self.item(MODEL, "en")["model"]["cols"].pop()
        self.assertTrue(self.bad())

    def test_lost_test(self):
        self.item(MODEL, "en")["model"]["tests"].pop()
        self.assertTrue(self.bad())

    # ---------- TC445: долгосрочная связь ----------

    def test_not_all_three(self):
        for lang, good, said in (("ru", "под вопросом: её видит 1 из трёх тестов.", "есть: «Курс белорусского рубля» и «Курс доллара США» не расходятся надолго, это видят все три теста."), ("en", None, None)):
            x = self.item(ONE, lang)
            if good:
                self.assertIn(good, x["say"][0])
                x["say"][0] = x["say"][0].replace(good, said)
        self.item(ONE, "en")["say"][0] = "There is a long-run link: “exchange rate: Belarusian rouble” and “exchange rate: US dollar” do not drift apart for long, all three tests see it."
        self.assertTrue([w for w in self.bad() if "по-английски" not in w and "видят проверок" in w])

    def test_speed(self):
        self.swap(ALL, ("ru", "примерно 15", "примерно 97"), ("en", "15%", "97%"))
        self.assertTrue(self.bad())

    # ---------- TC446: одинаковая пропажа в обоих языках ----------

    def test_lost_cases(self):
        for lang in ("ru", "en"):
            del self.d[lang]["items"][1:4]
        self.assertTrue(self.bad())

    def test_lost_coefficient_phrase(self):
        for lang in ("ru", "en"):
            self.item(MODEL, lang)["model"]["cols"][0]["coefs"][1]["say"] = ""
        self.assertTrue(self.bad())

    def test_lost_test_everywhere(self):
        for lang in ("ru", "en"):
            self.item(MODEL, lang)["model"]["tests"] = []
        self.assertTrue(self.bad())

    # ---------- TC447: годы пропуска в замечании ----------

    def test_gap_years(self):
        self.swap(MUTUAL, ("ru", "Туркменистаном за 2022–2024 годы", "Туркменистаном за 2019–2021 годы"), ("en", "Turkmenistan for 2022–2024", "Turkmenistan for 2019–2021"))
        self.assertTrue(self.bad())

    def test_gap_year_left_out(self):
        self.swap(MUTUAL, ("ru", "Туркменистаном за 2022–2024 годы", "Туркменистаном за 2023–2024 годы"), ("en", "Turkmenistan for 2022–2024", "Turkmenistan for 2023–2024"))
        self.assertTrue(self.bad())

    # ---------- TC448: отказ без причины ----------

    def refuse(self, key: str, ru: str, en: str) -> None:
        for lang, text in (("ru", ru), ("en", en)):
            x = self.item(key, lang)
            for k in ("say", "notes", "table", "columns"):
                x.pop(k, None)
            x["error"] = text

    def test_refusal_with_data(self):
        self.refuse(MUTUAL, "Сравнивать не с чем: внутренняя ошибка", "Nothing to compare: internal failure")
        self.assertTrue(self.bad())

    def test_refusal_from_another_place(self):
        self.refuse(MUTUAL, self.item("пропуск:corridor")["error"], self.item("пропуск:corridor", "en")["error"])
        self.assertTrue(self.bad())

    def test_refusal_wrong_partner(self):
        x = self.item("пропуск:mapping")
        self.assertIn("Вьетнам", x["error"])
        x["error"] = x["error"].replace("Вьетнам", "Германия")
        self.item("пропуск:mapping", "en")["error"] = self.item("пропуск:mapping", "en")["error"].replace("Vietnam", "Germany")
        self.assertTrue(self.bad())

    # ---------- TC489: ошибки и интервалы прогноза ----------

    def test_forecast_errors(self):
        said = self.item(NARROW)["model"]["tests"][0]["say"].replace("\u00a0", " ")
        self.assertIn("Ошибка модели 10,5 %, простого прогноза 8,6 %", said)
        self.swap(NARROW, ("ru", "10,5", "90,5"), ("ru", "8,6", "40"), ("en", "10.5", "90.5"), ("en", "8.6", "40"))
        self.assertTrue(self.bad())

    def test_forecast_cover(self):
        self.swap(NARROW, ("ru", "от 83 до 89", "от 83 до 99"), ("en", "89%", "99%"))
        self.assertTrue(self.bad())

    def test_forecast_warning(self):
        t = next(t for t in self.item(NARROW)["model"]["tests"] if t["id"] == "cover")
        u = next(t for t in self.item(NARROW, "en")["model"]["tests"] if t["id"] == "cover")
        self.assertIn(" Интервалы слишком узкие", t["say"])
        t["say"] = t["say"].split(" Интервалы слишком узкие")[0]
        u["say"] = u["say"].split(". ")[0] + "."
        self.assertTrue(self.bad())


if __name__ == "__main__":
    unittest.main()
