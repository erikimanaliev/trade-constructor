"""Проверка фраз обязана заметить каждую испорченную фразу. Архивы и ответы сайта для этого не нужны."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import words
from words_core import REF

FORMS = {c["i"]: {k: c[k] for k in ("n", "g", "w")} | {"to": f"в {c['n']}"} for c in REF["countries"]}
USD = {"k": "money", "cur": "usd"}


def table(say: str, y, rows=("KAZ",), unit=USD, years=(2019, 2024), dim="country", id="trade", p=None) -> dict:
    labels = [str(t) for t in range(years[0], years[1] + 1)]
    named = [{"id": r, "label": FORMS[r]["n"], "country": r} for r in rows]
    return {"key": id, "id": id, "p": {"countries": list(rows), "years": list(years), **(p or {})}, "say": [say], "notes": [], "table": {"axis": {"kind": "year", "labels": labels}, "dim": dim, "rows": named, "unit": unit, "y": list(y)}}


def model(say: str, beta: float, p: float, term=None, y=None, how="ols", **more) -> dict:
    term = term or {"v": "dist", "ln": True, "label": "Расстояние", "unit": "км"}
    y = y or {"v": "v", "ln": True, "label": "Торговля", "unit": "тыс. $"}
    coef = {"label": "ln(расстояние)", "beta": beta, "p": p, "ci": [beta - 0.1, beta + 0.1], "say": say, "term": term}
    return {"key": "модель", "id": "model", "p": {"data": "pairs"}, "say": [], "notes": [], "model": {"cols": [{"title": "(1)", "method": "МНК", "y": "ln(торговля)", "how": how, "yterm": y, "coefs": [coef]}], "tests": [], **more}}


class Words(unittest.TestCase):
    def right(self, item: dict) -> None:
        for text, _, why in words.check(item, FORMS):
            self.assertIsNone(why, f"{text}: {why}")

    def spoiled(self, make, good: str, *swaps: tuple[str, str]) -> None:
        """Верная фраза проходит, каждая испорченная нет"""
        self.right(make(good))
        for a, b in swaps:
            with self.subTest(f"{a} -> {b}"):
                self.assertIn(a, good)
                self.assertTrue(any(why for _, _, why in words.check(make(good.replace(a, b, 1)), FORMS)))

    def test_one_line(self):
        self.spoiled(
            lambda s: table(s, [10e6, 9e6, 12e6, 15e6, 30e6, 24e6]),
            "В 2024 году 24 млрд $. С 2019 года рост в 2,4 раза (было 10 млрд $), с 2021 года рост в 2 раза. Максимум 30 млрд $ в 2023 году, минимум 9 млрд $ в 2020 году.",
            ("рост", "снижение"), ("2,4", "2,5"), ("24 млрд", "24 млн"), ("24 млрд", "25 млрд"), ("с 2021", "с 2020"), ("Максимум", "Минимум"), ("в 2023", "в 2022"), (" Максимум 30 млрд $ в 2023 году, минимум 9 млрд $ в 2020 году.", ""),
        )  # fmt: skip

    def test_few_countries(self):
        self.spoiled(
            lambda s: table(s, [0.1, 0.1, 0.1, 0.1, 0.1, 0.153, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5], ("KAZ", "ARM"), {"k": "share"}),
            "Казахстан: 15,3 % в 2024 году, с 2019 года рост на 5,3 п. п. Армения: 50 % в 2024 году, с 2019 года почти без изменений.",
            ("Казахстан", "Армения"), ("п. п.", "%"), ("5,3", "5,4"), ("почти без изменений", "рост на 1 п. п"),
        )  # fmt: skip

    def test_leaders(self):
        rows = ("KAZ", "ARM", "RUS", "UZB")
        y = [5e6, 5e6, 5e6, 5e6, 5e6, 7e6, 1e6, 1e6, 3e6, 1e6, 1e6, 2e6, 90e6, 90e6, 90e6, 90e6, 90e6, 60e6, 4e6, 4e6, 4e6, 4e6, 4e6, 4e6]
        self.spoiled(
            lambda s: table(s, y, rows),
            "В 2024 году больше всего: Россия (60 млрд $), Казахстан (7 млрд $) и Узбекистан (4 млрд $). С 2021 года наибольший рост: Казахстан (+2 млрд $), наибольшее снижение: Россия (−30 млрд $) и Армения (−1 млрд $).",
            ("Казахстан (7", "Армения (7"), ("+2", "−2"), ("Россия (−30 млрд $) и Армения (−1 млрд $)", "Армения (−1 млрд $) и Россия (−30 млрд $)"), ("рост: Казахстан", "рост: Узбекистан"), ("С 2021", "С 2022"),
        )  # fmt: skip

    def test_unknown_trade(self):
        self.spoiled(
            lambda s: table(s, [1e6, 1e6, 1e6, 2e6, 2e6, 2e6], ("BLR",)),
            "В 2024 году 2 млрд $. Годы нельзя сравнивать между собой: неизвестна торговля с Россией за 2022–2024 годы.",
            ("с Россией", "с Германией"), ("2022–2024", "2019–2024"), ("годы.", "год."),
        )  # fmt: skip

    def test_silent_gap(self):
        gap = lambda say, **x: words.silent({"key": "пропуск:eci", "id": "eci", "p": {}, "say": [say], **x})[0][2]
        self.assertIsNone(gap("Беларусь: данные неполные, неизвестна торговля с Россией за 2024 год."))
        self.assertIsNone(gap("Последние данные за 2021 год: 0,28."))
        corridor = lambda years, **p: words.silent({"key": "пропуск:corridor", "id": "corridor", "p": {"countries": ["BLR"], "dest": "RUS", "years": [2019, 2024], **p}, "error": f"Ни одна из двух сторон не сообщила: Беларусь: о вывозе в Россию за {years}. Это пропуск в данных, а не нулевая торговля. Возьмите другую страну или другой период."})[0][2]
        self.assertIsNone(corridor("2022–2024"))
        self.assertIsNotNone(corridor("2019–2024"))
        self.assertIsNotNone(corridor("2023–2024"))
        self.assertIsNotNone(gap("", error="Сравнивать не с чем: внутренняя ошибка"))
        self.assertIsNotNone(gap("Беларусь на 34-м месте (ECI 0,78)."))
        self.assertIsNotNone(gap("В 2024 году 3 %. С 2021 года снижение на 2 п. п."))

    def test_own_text(self):
        self.spoiled(
            lambda s: table(s, [0.1, 0.1, 0.1, 0.1, 0.1, 0.42, 0.02, 0.02, 0.02, 0.02, 0.02, 0.042], ("RUS", "CHN"), {"k": "share"}, id="mutual", p={"countries": ["RUS"], "partner": "CHN"}),
            "Торговля друг с другом в 2024 году это 42 % торговли России и 4,2 % торговли Китая. Для России она весит в 10 раз больше, чем для Китая. В 2019 году было 10 % торговли России и 2 % торговли Китая.",
            ("Для России", "Для Китая"), ("в 10 раз", "в 9 раз"), ("больше", "меньше"), ("в 2024", "в 2023"),
        )  # fmt: skip

    def test_coefficient(self):
        self.spoiled(lambda s: model(s, -1.18, 0.001), "Если расстояние больше на 1 %, торговля в среднем меньше на 1,18 % при прочих равных.", ("меньше", "больше"), ("1,18", "1,81"), ("на 1 %", "на 10 %"), ("расстояние", "население"), ("равных.", "равных. Значимо только на уровне 10 %."))
        self.spoiled(lambda s: model(s, -1.18, 0.07), "Если расстояние больше на 1 %, торговля в среднем меньше на 1,18 % при прочих равных. Значимо только на уровне 10 %.", (" Значимо только на уровне 10 %.", ""))
        self.spoiled(lambda s: model(s, -1.18, 0.23), "Связь не доказана: коэффициент при «расстояние» нельзя отличить от нуля (p = 0,23).", ("0,23", "0,32"), ("0,23", "0,02"), ("не доказана", "доказана"))
        self.assertTrue(words.check(model("Связь не доказана: коэффициент при «расстояние» нельзя отличить от нуля (p = 0,02).", -1.18, 0.02), FORMS)[0][2])

    def test_dummy(self):
        rta = {"v": "rta", "label": "Торговое соглашение", "dummy": True, "when": "При действующем торговом соглашении"}
        self.spoiled(lambda s: model(s, 0.3314, 0.001, rta, how="ppml"), "При действующем торговом соглашении торговля в среднем больше на 39,3 % при прочих равных.", ("39,3", "33,1"), ("больше", "меньше"), ("в среднем", "в среднем (геометрическом)"))

    def test_test(self):
        def make(s):
            return model("", 0, 1, tests=[{"id": "hansen", "name": "Тест Хансена", "stat": 3.1, "p": 0.21, "ok": True, "say": s}])

        self.spoiled(make, "Не отвергается: системный метод этому не противоречит.", ("Не отвергается", "Отвергается"))
        self.assertTrue(words.check(make("Новая фраза, которой проверка не знает."), FORMS)[0][2])

    def test_p_near_threshold(self):
        item = lambda s, v: {"key": "p", "id": "p", "say": [s], "values": [v]}
        self.right(item("p = 0,0996", 0.0996))
        self.assertTrue(words.check(item("p = 0,1", 0.0996), FORMS)[0][2])

    def test_english(self):
        ru = "С 2021 года рост на 5,3 %, максимум за весь период. Связь не доказана (p = 0,23)."
        en = "Since 2021 up 5.3%, the highest for the whole period. The link is not proven (p = 0.23)."
        words.twin(ru, en)
        for a, b in (("5.3", "3.5"), ("up", "down"), ("highest", "lowest"), ("not proven", "proven"), ("2021", "2012"), ("link", "связь")):
            with self.subTest(b), self.assertRaises(words.Wrong):
                words.twin(ru, en.replace(a, b))


if __name__ == "__main__":
    unittest.main()
