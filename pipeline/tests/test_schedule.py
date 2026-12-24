"""Дата следующей проверки считается верно, а сами проверки идут после выхода данных."""
import re
import unittest
from datetime import date

from schedule import WORKFLOWS, field, next_check, refresh

SOURCES = ["baci", "wb", "cbr-rates", "cbr-settlement", "cbr-trade", "comtrade", "gravity", "macmap", "brent"]

# Календарь Банка России на 2027 год: https://www.cbr.ru/statistics/indcalendar/
SETTLEMENT = ["2027-01-22", "2027-02-15", "2027-03-17", "2027-04-14", "2027-05-19", "2027-06-15",
              "2027-07-15", "2027-08-16", "2027-09-14", "2027-10-15", "2027-11-15", "2027-12-15"]
TRADE = ["2026-10-12", "2026-11-11", "2026-12-11", "2027-01-22", "2027-02-11", "2027-03-15", "2027-04-12", "2027-05-17", "2027-06-11"]


def days(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


class Schedule(unittest.TestCase):
    def test_field(self):
        self.assertEqual(field("5", 1, 31), {5})
        self.assertEqual(field("5,15", 1, 31), {5, 15})
        self.assertEqual(field("2,4,6-8", 1, 12), {2, 4, 6, 7, 8})
        self.assertEqual(field("*", 1, 12), set(range(1, 13)))

    def test_next_check(self):
        for source, today, want in [
            ("baci", "2026-12-24", "2027-01-23"),
            ("baci", "2027-01-23", "2027-01-31"),  # сам день проверки не считается
            ("baci", "2027-01-31", "2027-02-05"),
            ("baci", "2027-02-15", "2028-01-23"),
            ("comtrade", "2026-12-24", "2027-01-03"),
            ("comtrade", "2027-01-03", "2027-01-24"),
            ("wb", "2026-12-17", "2026-12-22"),
            ("wb", "2026-12-22", "2027-01-29"),
            ("cbr-rates", "2026-12-31", "2027-01-02"),
            ("cbr-settlement", "2027-02-20", "2027-03-18"),
            ("cbr-trade", "2027-12-17", "2028-01-23"),
            ("brent", "2026-12-24", "2027-01-10"),
            ("gravity", "2026-12-24", "2027-01-20"),
            ("macmap", "2026-12-24", "2027-01-21"),
        ]:
            with self.subTest(source=source, today=today):
                self.assertEqual(next_check(source, today), want)

    def test_refresh(self):
        """Перед публикацией: прошедшая дата заменяется, а проверка, которая сегодня ещё впереди, не теряется."""
        def dates(today: str, checked: str) -> str:
            doc = {"sources": {"comtrade": {"checked": checked, "next": "2027-01-03"}}}
            refresh(doc, today)
            return doc["sources"]["comtrade"]["next"]

        self.assertEqual(dates("2027-01-05", "2027-01-03"), "2027-01-24")
        self.assertEqual(dates("2027-01-24", "2027-01-03"), "2027-01-24")
        self.assertEqual(dates("2027-01-24", "2027-01-24"), "2027-02-03")

    def test_after_publication(self):
        """Первая проверка в ближайшие три дня после выхода, запасная ещё через три-четыре."""
        for source, dates in (("cbr-settlement", SETTLEMENT), ("cbr-trade", TRADE)):
            for d in dates:
                with self.subTest(source=source, published=d):
                    first = next_check(source, d)
                    self.assertIn(days(d, first), (1, 2, 3))
                    self.assertIn(days(first, next_check(source, first)), (3, 4))

    def test_not_on_the_hour(self):
        """В начале часа GitHub задерживает расписание сильнее всего."""
        for source in SOURCES:
            for minute in re.findall(r'- cron: "(\d+) ', (WORKFLOWS / f"{source}.yml").read_text(encoding="utf-8")):
                self.assertTrue(5 < int(minute) < 55, f"{source}: минута {minute}")


if __name__ == "__main__":
    unittest.main()
