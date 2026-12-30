"""Ворота BACI на маленькой выдуманной таблице: все страны и товары настоящие, числа нет."""
import json
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import duckdb

import baci
from common import CheckError, read_json

NAMES = baci.countries()
FOCUS = {398: "KAZ", 643: "RUS", 156: "CHN"}
OTHERS = [276, 842, 792]
YEARS = [2012, 2013, 2014]


class Raw(unittest.TestCase):
    """validate: сама выгрузка CEPII."""

    def setUp(self):
        self.con = duckdb.connect()
        self.con.execute("create table b (t utinyint, i usmallint, j usmallint, k integer, h utinyint, v decimal(18,3), q decimal(18,3))")
        for t in range(len(YEARS)):
            for i in [*FOCUS, *OTHERS]:
                for j in [*FOCUS, *OTHERS]:
                    if i != j:
                        self.add(t, i, j)
        p = mock.patch.object(baci, "FEW_ROWS", 10)
        p.start()
        self.addCleanup(p.stop)

    def add(self, t, i, j, k=870323, v=6e8):
        """30 потоков по 600 млрд $: мировая торговля 18 трлн $ в год, как настоящая."""
        self.con.execute("insert into b values (?,?,?,?,?,?,1)", [t, i, j, k, k // 10000, v])

    def check(self):
        years = [r[0] + 2012 for r in self.con.execute("select distinct t from b order by 1").fetchall()]
        return baci.validate(self.con, years, FOCUS, NAMES)

    def stops(self, why):
        with self.assertRaisesRegex(CheckError, why):
            self.check()

    def test_good(self):
        self.assertEqual(self.check(), {"rows": 90, "worldBn": {"2012": 18000.0, "2013": 18000.0, "2014": 18000.0}})

    def test_empty(self):
        self.con.execute("delete from b")
        self.stops("всего 0 строк")

    def test_negative(self):
        self.add(0, 398, 643, k=870322, v=-1)
        self.stops("1 отрицательных")

    def test_self_trade(self):
        self.add(0, 398, 398)
        self.stops("с самой собой")

    def test_twice(self):
        self.add(1, 398, 643)
        self.stops("повторяющихся")

    def test_unknown_codes(self):
        self.add(1, 398, 999, v=1)
        self.stops(r"новые коды стран: \[999\]")

    def test_unknown_goods(self):
        self.add(1, 398, 643, k=870399, v=1)
        self.stops(r"нет в справочнике: \[870399\]")

    def test_year_lost(self):
        self.con.execute("delete from b where t=1")
        self.stops("годы идут с пропуском")

    def test_half_year(self):
        self.con.execute("delete from b where t=2 and i in (276,842,792)")
        self.stops("мировая торговля за 2014 год 9 000 млрд")

    def test_our_country_lost(self):
        self.con.execute("update b set i=804 where t=2 and i=398")
        self.stops("нет экспорта стран: KAZ")


class Long(unittest.TestCase):
    """Длинный ряд: прежние территории и слабые годы."""

    def setUp(self):
        self.con = duckdb.connect()
        self.con.execute("create table b (t utinyint, i usmallint, j usmallint, k integer, h utinyint, v decimal(18,3), q decimal(18,3))")

    def rows(self, *rows):
        self.con.executemany("insert into b values (?,?,?,100119,10,?,1)", rows)

    def test_heirs(self):
        """Бельгию с Люксембургом продолжает Бельгия, прочие территории без страны выпадают."""
        self.rows((0, 58, 643, 5000), (4, 56, 643, 7000), (4, 442, 643, 1000), (0, 643, 891, 3000), (0, 643, 849, 1))
        baci.succeed(self.con)
        self.assertEqual(self.con.execute("select t,i,j,v::integer from b order by t,i").fetchall(), [(0, 56, 643, 5000), (0, 643, 688, 3000), (4, 56, 643, 7000), (4, 442, 643, 1000)])

    def test_both_codes(self):
        self.rows((0, 58, 643, 5000), (0, 56, 643, 7000))
        with self.assertRaisesRegex(CheckError, "встретились в одном году"):
            baci.succeed(self.con)

    def test_nowhere_is_big(self):
        self.rows((0, 643, 398, 5000), (0, 643, 849, 100))
        with self.assertRaisesRegex(CheckError, "слишком много торговли с территориями"):
            baci.succeed(self.con)

    def test_heirs_known(self):
        self.assertTrue(set(baci.HEIRS.values()) <= set(NAMES))
        self.assertFalse(set(baci.HEIRS) & set(NAMES))

    def test_thin(self):
        """Казахстан за 1995 год: 1,3 млрд долларов экспорта в BACI против 5 млрд у ВТО."""
        self.con.execute("create table panel as select 398::usmallint c, 0::utinyint t, 1.3e6::double x, 4e6::double m union all select 276, 0, 1, 1")
        wto = {"from": 1994, "v": {"KAZ": [None, 5e9], "DEU": [None, 5e11]}}
        with mock.patch.object(baci, "read_json", return_value=wto):
            self.assertEqual(baci.thin(self.con, FOCUS, 1995), {"KAZ": {"x": {"1995": 0.26}}})


class Slices(unittest.TestCase):
    """slices: вес есть не у всех записей BACI, и цену нельзя считать по чужой стоимости."""

    def test_weights(self):
        con = duckdb.connect()
        con.execute("create table b (t utinyint, i usmallint, j usmallint, k integer, h utinyint, v decimal(18,3), q decimal(18,3))")
        rows = [(0, 643, 276, 100119, 10, 1000, None), (0, 643, 398, 100119, 10, 350.5, 1000.25), (1, 643, 398, 100119, 10, 0.2, 0.001), (1, 643, 276, 710812, 71, 60, None)]
        con.executemany("insert into b values (?,?,?,?,?,?,?)", rows)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            baci.slices(con, out, {643: "RUS"}, NAMES)
            read = lambda f: [tuple(round(x, 4) for x in r) for r in con.execute(f"select * from '{out}/f/RUS/x/{f}.parquet'").fetchall()]
            self.assertEqual(read("products"), [(100119, 0, 1350.5, 2), (100119, 1, 0.2, 1), (710812, 1, 60, 1)])
            self.assertEqual(read("weights"), [(100119, 0, 350.5, 1000.25, 1000), (100119, 1, 0.2, 0.001, 0), (710812, 1, 0, 0, 60)])
            self.assertEqual(read("p/DEU"), [(100119, 0, 1000, 0), (710812, 1, 60, 0)])
            self.assertEqual(read("p/KAZ"), [(100119, 0, 350.5, 1000.25), (100119, 1, 0.2, 0.001)])


class Versions(unittest.TestCase):
    """compare: новая версия против той, что на сайте. Закрытые годы: 2012 и 2013."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.con = duckdb.connect()
        self.codes = list(NAMES)[:100] + [c for c in FOCUS if c not in list(NAMES)[:100]]
        self.old = self.save("old", {}, [2012, 2015])

    def save(self, name, changes: dict, years, drop=(), world=18000.0) -> Path:
        out = Path(self.tmp.name) / name
        (out / "w").mkdir(parents=True)
        rows = [(c, y - 2012, *(1e7 * changes.get((c, y, f), 1) for f in "xm")) for c in self.codes if c not in drop for y in range(years[0], years[1] + 1)]
        self.con.execute("create or replace table p (c usmallint, t utinyint, x double, m double)")
        self.con.executemany("insert into p values (?,?,?,?)", rows)
        self.con.execute(f"copy p to '{out}/w/panel.parquet' (format parquet)")
        (out / "meta.json").write_text(json.dumps({"years": years, "worldBn": {str(y): world for y in range(years[0], years[1] + 1)}}))
        return out

    def compare(self, *a, **kw):
        baci.compare(self.con, self.old, self.save("new", *a, **kw), FOCUS, NAMES)

    def stops(self, why, *a, **kw):
        with self.assertRaisesRegex(CheckError, why):
            self.compare(*a, **kw)

    def test_good(self):
        """Последние два года CEPII дополняет, поэтому там можно меняться сильно. Как импорт Киргизии в 202601, на 23 %, тоже можно."""
        self.compare({(398, 2015, "x"): 3, (643, 2014, "m"): 0.2, (156, 2012, "m"): 0.77}, [2012, 2016], world=18080.0)

    def test_older(self):
        self.stops("последний год 2014, на сайте уже есть 2015", {}, [2012, 2014])

    def test_world(self):
        self.stops("мировая торговля за .* изменилась больше чем на 3%", {}, [2012, 2016], world=19000.0)

    def test_our_country(self):
        self.stops("сильно изменились старые годы: KAZ, экспорт 2013: было 10.0, стало 20.0", {(398, 2013, "x"): 2}, [2012, 2016])

    def test_country_lost(self):
        self.stops("пропали страны: KAZ", {}, [2012, 2016], drop=(398,))

    def test_many_countries(self):
        other = [c for c in self.codes if c not in FOCUS][:10]
        self.stops("сразу у многих стран: 10 чисел", {(c, 2012, "m"): 1.9 for c in other}, [2012, 2016])


class Pointer(unittest.TestCase):
    def test_point(self):
        with tempfile.TemporaryDirectory() as tmp:
            meta = Path(tmp) / "meta.json"
            meta.write_text(json.dumps({"version": "202701", "built": "2027-01-31"}))
            tar = Path(tmp) / "baci-202701.tar"
            with tarfile.open(tar, "w") as t:
                t.add(meta, "meta.json")
            with mock.patch.object(baci, "POINTER", Path(tmp) / "baci.json"):
                baci.point(tar, "baci-202701")
            got = read_json(Path(tmp) / "baci.json")
            self.assertEqual((got["version"], got["tag"], got["asset"], got["bytes"], len(got["sha256"])), ("202701", "baci-202701", "baci-202701.tar", tar.stat().st_size, 64))


class Newer(unittest.TestCase):
    """Когда собирать заново."""

    def run_update(self, version, file_date, uploaded="", env=None):
        files = {baci.POINTER: {"version": "202601", "tag": "baci-202601", "asset": "baci-202601.tar"},
                 baci.DATA / "sources.json": {"sources": {"baci": {"released": "2026-01-22"}}},
                 baci.BUILD / "baci" / "meta.json": {"released": file_date, "years": [2012, 2025], "rows": 5}}
        with mock.patch.multiple(baci, latest_version=lambda: version, uploaded_version=lambda: uploaded, published=lambda url: file_date,
                                 last_build=lambda p: None, build=mock.DEFAULT, update_passport=mock.DEFAULT) as m, \
                mock.patch.object(baci, "read_json", lambda path, default=None: files[path]), \
                mock.patch.dict("os.environ", env or {}):
            changed = baci.update()
        self.assertEqual(changed, m["build"].called)
        dates = {hs: file_date for hs in ("HS12", "HS17", "HS92")}
        fields = {"version": m["build"].call_args.args[0], "released": file_date, "period": ["2012", "2025"], "records": 5, "archives": dates} if changed else {"archives": dates}
        m["update_passport"].assert_called_once_with("baci", **fields)
        return m["build"].call_args.args[:2] if changed else None

    def test_same(self):
        self.assertIsNone(self.run_update("202601", "2026-01-22"))

    def test_new_version(self):
        self.assertEqual(self.run_update("202701", "2027-01-25"), ("202701", baci.FILE))

    def test_same_number_new_file(self):
        self.assertEqual(self.run_update("202601", "2026-02-10")[0], "202601")

    def test_one_archive_replaced(self):
        """CEPII перевыложил только один из трёх архивов: собираем один раз, а не каждую проверку."""
        for only in ("HS12", "HS17", "HS92"):
            passport = {"released": "2027-01-22", "archives": {hs: "2027-01-22" for hs in ("HS12", "HS17", "HS92")}}
            files = {baci.POINTER: {"version": "202701"}, baci.DATA / "sources.json": {"sources": {"baci": passport}},
                     baci.BUILD / "baci" / "meta.json": {"released": "2027-01-23" if only == "HS12" else "2027-01-22", "years": [2012, 2025], "rows": 5}}
            with self.subTest(only), mock.patch.multiple(baci, latest_version=lambda: "202701", uploaded_version=lambda: "", published=lambda url: "2027-01-23" if f"_{only}_" in url else "2027-01-22",
                                                         last_build=lambda p: None, build=mock.DEFAULT, update_passport=lambda name, **f: passport.update(f)) as m, \
                    mock.patch.object(baci, "read_json", lambda path, default=None: files[path]), mock.patch.dict("os.environ", {}):
                self.assertEqual([baci.update(), baci.update(), baci.update()], [True, False, False])
                self.assertEqual(m["build"].call_count, 1)

    def test_letter(self):
        """202401b новее, чем 202401: так CEPII уже исправлял ошибку."""
        self.assertEqual(self.run_update("202601b", "2026-02-10")[0], "202601b")

    def test_force(self):
        self.assertEqual(self.run_update("202601", "2026-01-22", env={"FORCE": "true"})[0], "202601")

    def test_uploaded_by_hand(self):
        version, url = self.run_update("202601", "2026-01-22", uploaded="202701")
        self.assertEqual((version, "manual-baci" in url), ("202701", True))


if __name__ == "__main__":
    unittest.main()
