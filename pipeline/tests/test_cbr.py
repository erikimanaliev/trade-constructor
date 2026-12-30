"""Ворота для данных Банка России."""
import copy
import datetime as dt
import io
import unittest
from unittest import mock

import openpyxl

import cbr
from common import CheckError, SourceError, month_range


def workdays(start: str, end: str, value) -> list[tuple[str, float]]:
    a, b = dt.date.fromisoformat(start), dt.date.fromisoformat(end)
    all_days = (a + dt.timedelta(days=n) for n in range((b - a).days + 1))
    return [(d.isoformat(), value(d)) for d in all_days if d.weekday() < 5]


class Daily(unittest.TestCase):
    """Ряд по дням: дыру легко не заметить, среднее молча возьмёт последнее известное значение."""

    def setUp(self):
        self.points = workdays("2024-01-01", "2024-03-29", lambda d: 90.0)

    def test_good(self):
        cbr.solid("курс", self.points, dt.date(2024, 3, 31))

    def test_bad(self):
        cut = [p for p in self.points if not "2024-02-01" <= p[0] <= "2024-02-20"]
        for name, points, why in [
            ("дыра", cut, "между 2024-01-31 и 2024-02-21"),
            ("обрезан", self.points[:20], "нет ни одного значения"),
            ("порядок", self.points[::-1], "не по порядку"),
            ("повтор", self.points + self.points[-1:], "повторяются"),
            ("пусто", [], "пустой ответ"),
        ]:
            with self.subTest(name), self.assertRaisesRegex(CheckError, why):
                cbr.solid("курс", points, dt.date(2024, 3, 31))

    def test_monthly_rates(self):
        """До 2010 года часть курсов устанавливали раз в месяц, позже такой перерыв это дыра в данных."""
        cbr.solid("курс", [("2003-01-01", 1.0), ("2003-02-01", 1.0)], dt.date(2003, 2, 28))
        with self.assertRaisesRegex(CheckError, "между 2011-01-01 и 2011-02-01"):
            cbr.solid("курс", [("2011-01-01", 1.0), ("2011-02-01", 1.0)], dt.date(2011, 2, 10))

    def test_old_rubles(self):
        """До 1998 года в долларе было около шести тысяч рублей: тех же денег, что потом шесть."""
        xml = "".join(f'<Record Date="{d}"><Nominal>{n}</Nominal><Value>{v}</Value></Record>' for d, n, v in [("30.12.1997", 1, "5960,0000"), ("01.01.1998", 10, "59,6000")])
        with mock.patch.object(cbr, "fetch", return_value=f"<ValCurs>{xml}</ValCurs>".encode()):
            self.assertEqual(cbr.daily("R01235", "1997-12-30", "1998-01-01"), [("1997-12-30", 5.96), ("1998-01-01", 5.96)])

    def test_average(self):
        """Курс действует до следующего объявления: выходные считаются по пятнице."""
        points = [("2024-02-29", 100.0), ("2024-03-01", 90.0), ("2024-03-16", 60.0)]
        self.assertAlmostEqual(cbr.average(points, dt.date(2024, 3, 1), dt.date(2024, 3, 31)), (15 * 90 + 16 * 60) / 31)
        self.assertIsNone(cbr.average([("2024-03-16", 60.0)], dt.date(2024, 3, 1), dt.date(2024, 3, 31)))


class Rates(unittest.TestCase):
    def setUp(self):
        self.points = {c: workdays("1996-12-02", "2014-03-31", lambda d: 30 + d.month / 10) for c in cbr.CURRENCIES}
        self.old = cbr.fx_doc(self.points, "2014-02", None)

    def test_good(self):
        doc = cbr.fx_doc(self.points, "2014-03", self.old)
        # 1 и 2 марта 2014 года выходные: действовал курс пятницы, 30,2
        self.assertEqual((doc["to"], doc["cur"]["USD"]["m"][-1]), ("2014-03", round((2 * 30.2 + 29 * 30.3) / 31, 5)))
        self.assertEqual(list(doc["cur"]["USD"]["y"]), [str(y) for y in range(1997, 2014)])
        self.assertEqual((doc["from"], len(doc["cur"]["USD"]["m"])), ("1997-01", 17 * 12 + 3))

    def test_late_currency(self):
        """Туркменский манат появился в списке в 2009 году: до этого пропуск, а не ноль."""
        self.points["TMT"] = [p for p in self.points["TMT"] if p[0] >= "2009-02-02"]
        months = cbr.fx_doc(self.points, "2014-03", None)["cur"]["TMT"]["m"]
        self.assertEqual((months[:145], months[146] > 30), ([None] * 145, True))

    def test_longer_past(self):
        """Прежний файл начинался с 2012 года: месяцы сверяем по датам, а не по порядку."""
        self.old = {**self.old, "from": "2012-01", "cur": {c: {**v, "m": v["m"][180:]} for c, v in self.old["cur"].items()}}
        cbr.fx_doc(self.points, "2014-03", self.old)

    def test_rewritten_past(self):
        self.points["CNY"] = [(d, v * 1.01 if d.startswith("2013-05") else v) for d, v in self.points["CNY"]]
        with self.assertRaisesRegex(CheckError, "курс CNY пересмотрен задним числом: 2013-05"):
            cbr.fx_doc(self.points, "2014-03", self.old)

    def test_cut_tail(self):
        """Файл оборвался внутри последнего месяца: среднее взяло бы курс 18 марта за весь остаток месяца."""
        self.points["USD"] = [p for p in self.points["USD"] if p[0] <= "2014-03-18"]
        with self.assertRaisesRegex(CheckError, "курс USD: ряд обрезан, последнее значение за 2014-03-18"):
            cbr.fx_doc(self.points, "2014-03", self.old)
        # Длинные выходные в конце месяца это не обрыв: в эти дни нет ни одного курса
        self.points["USD"] = workdays("1996-12-02", "2014-03-31", lambda d: 30 + d.month / 10)
        self.points = {code: [p for p in pts if p[0] <= "2014-03-27"] for code, pts in self.points.items()}
        cbr.fx_doc(self.points, "2014-03", self.old)

    def test_days_lost(self):
        """Старый TC362: пропали дни внутри месяца или конец месяца сразу у всех валют. Пауза короткая, и прежняя проверка её не видела."""
        good = copy.deepcopy(self.points)
        some = lambda keep: {code: [p for p in pts if keep(p[0])] for code, pts in good.items()}
        # Осталась неделя декабря: по три дня подряд, паузы короче допустимых
        with self.assertRaisesRegex(CheckError, "за 2013-12 только 7 значений на 22 будних дней"):
            cbr.fx_doc(some(lambda d: not d.startswith("2013-12") or d[-2:] in ("02", "06", "12", "18", "20", "26", "31")), "2014-03", self.old)
        # Четыре последних рабочих дня месяца
        with self.assertRaisesRegex(CheckError, "последнее значение за 2014-02-24, до конца месяца ещё 4 будних дня"):
            cbr.fx_doc(some(lambda d: d <= "2014-02-24"), "2014-02", None)
        # Один день у одной валюты
        self.points["KZT"] = [p for p in good["KZT"] if p[0] != "2014-02-11"]
        with self.assertRaisesRegex(CheckError, "курс KZT: нет значений за дни, когда другие курсы есть: 2014-02-11"):
            cbr.fx_doc(self.points, "2014-03", self.old)
        # Январские каникулы это не пропажа
        cbr.fx_doc(some(lambda d: not "2014-01-01" <= d <= "2014-01-09"), "2014-03", None)

    def test_last_month_corrected(self):
        """Сомнительный последний месяц прошлого выпуска полный ряд исправляет, а более старые месяцы закрыты."""
        good = self.old["cur"]["USD"]["m"][-1]
        self.old["cur"]["USD"]["m"][-1] = good * 1.0885
        self.assertEqual(cbr.fx_doc(self.points, "2014-03", self.old)["cur"]["USD"]["m"][-2], good)
        self.old["cur"]["USD"]["m"][-2] *= 1.0885
        with self.assertRaisesRegex(CheckError, "курс USD пересмотрен задним числом: 2014-01"):
            cbr.fx_doc(self.points, "2014-03", self.old)

    def test_cut(self):
        self.points["KZT"] = [p for p in self.points["KZT"] if p[0] < "2014-03-01"]
        with self.assertRaisesRegex(CheckError, "курс KZT: между 2014-02-28 и 2014-03-31"):
            cbr.fx_doc(self.points, "2014-03", self.old)

    def test_keyrate(self):
        points = workdays("2013-09-17", "2024-03-29", lambda d: 5.5 if d.year < 2014 else 7.5)
        old = cbr.keyrate_doc(points, "2024-02", None)
        doc = cbr.keyrate_doc(points, "2024-03", old)
        self.assertEqual(doc["steps"], [["2013-09-17", 5.5], ["2014-01-01", 7.5]])
        self.assertEqual((doc["m"][0], doc["m"][-1], len(doc["m"])), (5.5, 7.5, len(month_range("2013-10", "2024-03"))))
        for name, bad, why in [
            ("пусто", [], "в таблице 0 строк"),
            ("задним числом", [(d, 9.5 if d.startswith("2015-03") else v) for d, v in points], "задним числом: 2015-03"),
            ("опечатка", [(d, 750 if d == "2023-03-01" else v) for d, v in points], "вне разумных пределов"),
        ]:
            with self.subTest(name), self.assertRaisesRegex(CheckError, why):
                cbr.keyrate_doc(bad, "2024-03", old)

    def test_table(self):
        html = "<tr>\n<td>16.12.2026</td>\n<td>14,25</td>\n</tr><tr><td>15.12.2026</td>\n<td>14,50</td></tr>"
        self.assertEqual(cbr.keyrate_points(html), [("2026-12-15", 14.5), ("2026-12-16", 14.25)])


SHORT = list(cbr.MONTHS)
KINDS = {"rub": "в российских рублях", "unf": "в валютах по перечню недружественных", "oth": "в прочих валютах"}


def shares(months: list[str]) -> dict:
    return {r: {"rub": [50.0 + n for n in range(len(months))], "unf": [30.0] * len(months), "oth": [20.0 - n for n in range(len(months))]} for r in ("Всего", "Азия")}


def structure(months: list[str], data: dict, sheets=("Экспорт (мес.)", "Импорт (мес.)")) -> bytes:
    """Файл cur_str_new.xlsx в миниатюре."""
    book = openpyxl.Workbook()
    book.remove(book.active)
    for title in sheets:
        ws = book.create_sheet(title)
        ws.append(["Валютная структура"])
        ws.append([None, None] + [f"{SHORT[int(m[5:]) - 1]}.{m[2:4]}" for m in months])
        for region, kinds in data.items():
            for n, (kind, values) in enumerate(kinds.items()):
                ws.append([region if n == 0 else None, KINDS[kind], *values])
        ws.append(["Дата последнего обновления: 15 декабря 2026 года."])
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


class Settlement(unittest.TestCase):
    def setUp(self):
        self.months = month_range("2024-01", "2024-12")
        self.data = shares(self.months)
        self.old, self.released = cbr.settlement_doc(structure(self.months[:-1], shares(self.months[:-1])), None)

    def stops(self, why, months=None, **kw):
        with self.assertRaisesRegex(CheckError, why):
            cbr.settlement_doc(structure(months or self.months, self.data, **kw), self.old)

    def test_good(self):
        doc, released = cbr.settlement_doc(structure(self.months, self.data), self.old)
        self.assertEqual((released, doc["x"]["to"], doc["m"]["regions"]["Азия"]["rub"][-1]), ("2026-12-15", "2024-12", 61.0))

    def test_sum(self):
        self.data["Всего"]["rub"][2] += 5
        self.stops("2024-03: доли дают 105.0%")

    def test_region_lost(self):
        del self.data["Азия"]
        self.stops("пропали регионы")

    def test_region_values_lost(self):
        """Регион остался, а числа из него пропали: итог «Всего» этого не видит."""
        for kind in ("rub", "unf", "oth"):
            self.data["Азия"][kind] = [None] * len(self.months)
        self.stops("Азия, 2024-01: нет долей")

    def test_region_swapped(self):
        """Рубли и недружественные валюты поменялись местами только в регионе: сумма долей та же."""
        self.data["Азия"]["rub"], self.data["Азия"]["unf"] = self.data["Азия"]["unf"], self.data["Азия"]["rub"]
        self.stops("Азия: доли за старые месяцы сильно изменились")

    def test_region_revised(self):
        """Обычное уточнение региона проходит."""
        self.data["Азия"]["rub"][1] += 2
        self.data["Азия"]["oth"][1] -= 2
        cbr.settlement_doc(structure(self.months, self.data), self.old)

    def test_month_lost(self):
        self.stops("месяцы идут с пропуском", months=self.months[:3] + self.months[4:])

    def test_shorter(self):
        self.data = shares(self.months[:8])
        self.stops("короче прежнего", months=self.months[:8])

    def test_past_changed(self):
        self.data["Всего"]["rub"][1] += 9
        self.data["Всего"]["oth"][1] -= 9
        self.stops("доли за старые месяцы сильно изменились: 2024-02")

    def test_other_sheets(self):
        self.stops("не нашёл листы", sheets=("Экспорт (мес.)",))


class Sheet:
    def __init__(self, rows):
        self.rows, self.nrows = rows, len(rows)

    def row_values(self, n):
        return self.rows[n]


class Trade(unittest.TestCase):
    """Файл trade.xls в миниатюре: 1997–1998 годы, экспорт 40 000, импорт 25 000 в месяц."""

    def setUp(self):
        blank = [""] * 15
        self.month = [blank] * 5 + [["", "", "Экспорт товаров", *[""] * 5, "Импорт товаров", *[""] * 5, "Сальдо торгового баланса"]] + [blank]
        for y in (1997, 1998):
            for name in SHORT:
                self.month.append([float(y), name, 40_000.0, *[""] * 5, 25_000.0, *[""] * 5, 15_000.0])
        self.month.append(["Дата последнего обновления: 11 декабря 2026 года.", *[""] * 14])
        self.year = [blank] * 7 + [[float(y), 480_000.0, *[""] * 5, 300_000.0, *[""] * 5, 180_000.0] for y in (1997, 1998)]
        self.old, _ = self.read(None)

    def read(self, old):
        sheets = {"Ежемесячные": Sheet(self.month), "Годовые": Sheet(self.year)}

        class Book:
            sheet_by_name = staticmethod(sheets.__getitem__)

        return cbr.trade_doc(Book, old)

    def stops(self, why):
        with self.assertRaisesRegex(CheckError, why):
            self.read(self.old)

    def test_good(self):
        doc, released = self.read(self.old)
        self.assertEqual((doc["to"], released, doc["y"]["1998"], len(doc["x"])), ("1998-12", "2026-12-11", [480_000.0, 300_000.0], 24))

    def test_balance_of_month(self):
        # Экспорт и импорт поменялись местами: суммы за год те же, а сальдо нет
        self.month[-2] = [*self.month[-2][:2], 25_000.0, *[""] * 5, 40_000.0, *[""] * 5, 15_000.0]
        self.stops("за 1998-12 сальдо не равно")

    def test_no_balance(self):
        """Старый TC357: сальдо в файле ещё нет, стоит «…». Верные столбцы проходят, переставленные нет."""
        row = self.month[-2]
        self.month[-2] = [*row[:14], "…"]
        self.assertEqual(self.read(self.old)[0]["x"][-1], 40_000.0)
        self.month[-2] = [*row[:2], 25_000.0, *[""] * 5, 40_000.0, *[""] * 5, "…"]
        self.stops("за 1998-12 нет сальдо, а экспорт и импорт похожи на переставленные")

    def test_month_twice(self):
        """Две строки за один месяц. Одинаковые ничего не меняют, а разные значат, что верной мы не знаем."""
        row = self.month[-2]
        self.month.insert(-1, list(row))
        doc, _ = self.read(self.old)
        self.assertEqual(doc["x"][-1], 40_000.0)
        self.month[-2] = [*row[:2], 1_000_000.0, *row[3:14], 975_000.0]
        self.stops("за 1998-12 две разные строки")

    def test_year_gone(self):
        self.year.pop()
        self.stops("нет лет 1998")

    def test_header(self):
        self.month[5] = [""] * 14
        self.stops("изменилась шапка")

    def test_month_lost(self):
        del self.month[12]
        self.stops("месяцы идут с пропуском")

    def test_empty_cell(self):
        self.month[12] = [*self.month[12][:2], "", *self.month[12][3:]]
        self.stops("пустые или отрицательные")

    def test_year_differs(self):
        self.month[12] = [*self.month[12][:2], 60_000.0, *self.month[12][3:14], 35_000.0]
        self.stops("месяцы за 1997 не сходятся с годом")

    def test_past_changed(self):
        self.old = copy.deepcopy(self.old)
        self.old["m"][3] = 19_000.0
        self.stops("импорт за старые месяцы сильно изменился: 1997-04")

    def test_shorter(self):
        self.old["to"] = "1999-02"
        self.stops("новый файл кончается на 1998-12")


class Page(unittest.TestCase):
    def test_dates(self):
        self.assertEqual(cbr.ru_date("Дата последнего обновления: 5 мая 2026 года."), "2026-05-05")
        self.assertEqual(cbr.ru_date("15.12.2026"), "2026-12-15")
        with self.assertRaises(SourceError):
            cbr.ru_date("обновлено недавно")

    def test_link_gone(self):
        with mock.patch.object(cbr, "fetch", return_value=b'<a href="/x/other.xlsx">'), self.assertRaisesRegex(SourceError, "нет ссылки на файл trade.xls"):
            cbr.excel("trade.xls")


if __name__ == "__main__":
    unittest.main()
