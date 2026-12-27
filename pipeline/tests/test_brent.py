"""Ворота для цены нефти."""
import datetime as dt
import unittest

import brent
from common import CheckError


def prices(end: str) -> tuple[list[tuple[str, float]], list[tuple[str, float]]]:
    """Выдуманные цены по дням и их средние по месяцам."""
    day, daily = dt.date(1990, 1, 1), []
    while day.isoformat() <= end:
        if day.weekday() < 5:
            daily.append((day.isoformat(), 20 + day.month / 10 + day.day / 100))
        day += dt.timedelta(days=1)
    months: dict[str, list[float]] = {}
    for d, v in daily:
        months.setdefault(d[:7], []).append(v)
    return [(f"{m}-15", round(sum(v) / len(v), 2)) for m, v in months.items()], daily


def table(rows) -> str:
    return "Date,Price\n" + "".join(f"{d},{v}\n" for d, v in rows)


class Gate(unittest.TestCase):
    def setUp(self):
        self.monthly, self.daily = prices("1991-12-31")
        old, days = prices("1991-10-31")
        self.old = brent.build(table(old), table(days), None)

    def stops(self, why):
        with self.assertRaisesRegex(CheckError, why):
            brent.build(table(self.monthly), table(self.daily), self.old)

    def test_good(self):
        doc = brent.build(table(self.monthly), table(self.daily), self.old)
        self.assertEqual((doc["from"], doc["to"], len(doc["v"])), ("1990-01", "1991-12", 24))

    def test_month_not_over(self):
        # За последний месяц одна котировка: такое среднее ничего не подтверждает, месяц ждёт следующего раза
        self.daily = [(d, v) for d, v in self.daily if d < "1991-12-03"]
        self.monthly[-1] = (self.monthly[-1][0], self.daily[-1][1])
        self.assertEqual(brent.build(table(self.monthly), table(self.daily), self.old)["to"], "1991-11")

    def test_known_month_changed(self):
        # Уже показанный месяц изменился, а дневных цен за него почти нет
        self.daily = [(d, v) for d, v in self.daily if not "1991-10-02" <= d <= "1991-10-31"]
        self.monthly[-3] = (self.monthly[-3][0], self.daily[[d for d, _ in self.daily].index("1991-10-01")][1])
        self.stops("за 1991-10 в дневном файле только 1 цен")

    def test_empty(self):
        self.monthly = []
        self.stops("файл пустой")

    def test_month_missing(self):
        del self.monthly[5]
        self.stops("месяцы идут с пропуском")

    def test_order(self):
        self.daily[3], self.daily[4] = self.daily[4], self.daily[3]
        self.stops("даты идут не по порядку")

    def test_not_like_daily(self):
        self.monthly[3] = (self.monthly[3][0], self.monthly[3][1] * 1.05)
        self.stops("за 1990-04 .* не сходится с дневными")

    def test_old_price_changed(self):
        month = "1990-04"
        self.monthly = [(d, v * 1.1 if d.startswith(month) else v) for d, v in self.monthly]
        self.daily = [(d, v * 1.1 if d.startswith(month) else v) for d, v in self.daily]
        self.stops("изменились цены за старые месяцы: 1990-04")

    def test_shorter(self):
        self.monthly = self.monthly[:20]
        self.stops("кончается на 1991-08, прежний на 1991-10")


if __name__ == "__main__":
    unittest.main()
