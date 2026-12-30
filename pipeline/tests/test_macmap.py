"""Ворота MAcMap: одна испорченная строка внутри пары стран не проходит."""
import csv
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

import duckdb

import macmap
from common import CheckError

CODES = ["010110", "270900", "851712"]
PAIRS = [("ALB", "ABW"), ("DEU", "FRA")]


class Row(unittest.TestCase):
    def odd(self, change=None):
        """Крошечный архив из трёх товаров и двух пар. change правит одну строку: (код, пошлина)."""
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "x.csv"
            with open(path, "w", newline="") as f:
                w = csv.writer(f)
                w.writerow(["i", "e", "hs6", "y", "adv"])
                for a, b in PAIRS:
                    for n, k in enumerate(CODES):
                        code, adv = change if change and (a, n) == ("ALB", 0) else (k, 0.0333)
                        w.writerow([a, b, code, 2019, adv])
            with zipfile.ZipFile(Path(tmp) / "a.zip", "w") as z:
                z.write(path, "Tariffs_2001_2019/mmhs6_2019.csv")
            con = duckdb.connect()
            con.execute(macmap.TABLE)
            macmap.average(con, Path(tmp) / "a.zip", 2019)
            with mock.patch.multiple(macmap, PRODUCTS=3, YEARS=(2019,)):
                macmap.every_row(con)
            return con.execute("select e, i, round(t, 6) from avg_t order by 2").fetchall()

    def test_good(self):
        self.assertEqual(self.odd(), [("ABW", "ALB", 0.0333), ("FRA", "DEU", 0.0333)])

    def test_negative(self):
        with self.assertRaisesRegex(CheckError, "отрицательная пошлина -0.5"):
            self.odd(("010110", -0.5))

    def test_unknown_code(self):
        for code in ("999998", "010199", "77010101"):
            with self.subTest(code), self.assertRaisesRegex(CheckError, "кодов товаров"):
                self.odd((code, 0.0333))

    def test_prohibitive_rate(self):
        """Пошлина больше 100 % бывает: её не отвергаем."""
        self.assertAlmostEqual(self.odd(("010110", 2.5))[0][2], (2.5 + 2 * 0.0333) / 3, 5)


if __name__ == "__main__":
    unittest.main()
