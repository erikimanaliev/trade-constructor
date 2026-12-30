"""CEPII MAcMap-HS6: пошлины между парами стран, с учётом соглашений и льгот.

Исходный набор: ставка на каждый товар (6 знаков) для 152 стран-импортёров и 189 экспортёров, специфические
пошлины уже переведены в проценты от цены. Мы берём простое среднее по товарам: одно число на пару и год.
Антидемпинговых, ответных пошлин и санкций в наборе нет.

Срезы есть раз в три года с 2001 по 2019. На сайт идут только 2010, 2013, 2016 и 2019: до 2010 года по СНГ есть
ошибки (в 2007 году Казахстан и Беларусь будто бы берут полную пошлину с России, в 2001 и 2004 Украина с России).

    python macmap.py                     скачать архив (2,7 ГБ) и собрать data/macmap/tariffs.parquet
    python macmap.py --zip Tariffs.zip   из уже скачанного архива

По расписанию смотрим только, не вышла ли новая версия (update): сама она на сайт не попадает.

Лицензия CC BY-NC-SA: указывать источник, не использовать в коммерческих целях, производный файл
распространять на тех же условиях. Если сайт станет платным, этот набор нужно убрать.
"""
from __future__ import annotations

import argparse
import re
import subprocess
import tempfile
from pathlib import Path

import duckdb

from common import DATA, REFS, SourceError, download, ensure, fetch, update_passport

PAGE = "https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=12"
FILE = "https://www.dropbox.com/scl/fi/rfow5essm4b5kt30o0gdx/Tariffs_2001_2019.zip?rlkey=yd3d66fegws2yv58ng0kmlryl&dl=1"
VERSION = "2024-02"
UPDATED = "February 2024"
YEARS = [2010, 2013, 2016, 2019]
PRODUCTS = 5052

# Импортёр и год, где ставки в наборе ошибочны или устарели. Сверено с простой средней ставкой без льгот
# Всемирного банка (TM.TAX.MRCH.SM.FN.ZS) за тот же год или ближайший к нему, она в скобках.
DROP = {
    ("MDA", 2013): "8,9 % (4,5): у химии и пластмасс, группы 28–39, ставка 6,5 % записана как 65 %",
    ("UZB", 2019): "14,8 % (6,5): остались ставки до снижения пошлин",
    ("MDV", 2013): "20,3 % (10,1): остались ставки 2010 года",
    ("MDV", 2016): "20,3 % (12,9): остались ставки 2010 года",
    ("TUN", 2010): "27,0 % (16,5)",
    ("MEX", 2013): "11,5 % (7,7): остались прежние ставки",
    ("SYC", 2013): "10,5 % (2,8)",
    ("SYR", 2019): "16,4 % (10,8)",
    ("LBY", 2019): "0 % (5,2): остались ставки 2010 года",
}
EAEU = {2010: "RUS KAZ BLR", 2013: "RUS KAZ BLR", 2016: "RUS KAZ BLR KGZ ARM", 2019: "RUS KAZ BLR KGZ ARM"}


def update() -> bool:
    found = latest()
    ensure(found == UPDATED, f"у CEPII обновился набор MAcMap: {found}. Сайт собран на версии «{UPDATED}», скрипт pipeline/macmap.py нужно проверить под новую")
    update_passport("macmap")
    print(f"MAcMap: новее {VERSION} ничего нет")
    return False


def latest() -> str:
    text = re.sub(r"<[^>]*>|&nbsp;|\s+", " ", fetch(PAGE).decode("latin-1"))
    m = re.search(r"Last update\s*:\s*([A-Z][a-z]+ \d{4})", text)
    if not m:
        raise SourceError("на странице MAcMap не нашлось даты обновления")
    return m[1]


TABLE = "create table avg_t(e varchar, i varchar, y integer, t double, n integer, full_n integer, y0 integer, y1 integer, codes integer, low double, strange integer)"


def average(con, archive: Path, year: int) -> None:
    """Простое среднее по товарам. Файл года весит 3,6 ГБ, поэтому читаем его прямо из архива."""
    with subprocess.Popen(["unzip", "-p", str(archive), f"Tariffs_2001_2019/mmhs6_{year}.csv"], stdout=subprocess.PIPE) as p:
        con.execute(f"""
            insert into avg_t select e, i, {year}, avg(adv), count(*), count(adv), min(y), max(y), count(distinct hs6), min(adv),
                   count(*) filter (not regexp_full_match(lpad(hs6, 6, '0'), '(0[1-9]|[1-68][0-9]|7[0-689]|9[0-7])[0-9]{{4}}'))
            from read_csv('/dev/fd/{p.stdout.fileno()}', header=true, auto_detect=false, parallel=false, delim=',',
                          columns={{'i':'VARCHAR','e':'VARCHAR','hs6':'VARCHAR','y':'INTEGER','adv':'DOUBLE'}})
            group by grouping sets ((e, i), ())""")
    ensure(p.returncode == 0, f"MAcMap: файл за {year} год не распаковался")


def every_row(con) -> None:
    """Каждая строка исходного файла: код товара настоящий, пошлина не меньше нуля, у всех пар один список товаров."""
    # Строка без стран это итог по всему файлу: у всех пар список товаров один, поэтому и всего кодов столько же.
    # Незнакомый код в одной паре число её строк не меняет, а здесь он лишний
    for y in YEARS:
        codes, low, strange = con.execute("select codes, low, strange from avg_t where y=? and e is null and i is null", [y]).fetchone()
        ensure(codes == PRODUCTS and strange == 0, f"MAcMap {y}: кодов товаров {codes}, а должно быть {PRODUCTS}, непохожих на коды ГС {strange}")
        ensure(low >= 0, f"MAcMap {y}: есть отрицательная пошлина {low}")
    con.execute("delete from avg_t where e is null and i is null")
    odd = con.execute(f"select count(*) from avg_t where n<>{PRODUCTS} or codes<>n or full_n<>n or y0<>y or y1<>y or not (t between 0 and 1) or low<0").fetchone()[0]
    ensure(odd == 0, f"MAcMap: странных пар {odd}")


def check(con) -> None:
    """Известные вещи, которые обязаны сойтись."""
    def rate(e: str, i: str, y: int) -> float:
        return con.execute("select 100*t from avg_t where e=? and i=? and y=?", [e, i, y]).fetchone()[0]

    every_row(con)
    for y in YEARS:
        rows, imp, exp = con.execute("select count(*), count(distinct i), count(distinct e) from avg_t where y=?", [y]).fetchone()
        ensure((rows, imp, exp) == (152 * 188, 152, 189), f"MAcMap {y}: пар {rows}, импортёров {imp}, экспортёров {exp}")
        union = EAEU[y].split()
        ensure(all(rate(a, b, y) == 0 for a in union for b in union if a != b), f"MAcMap {y}: внутри союза с Россией есть пошлины")
        ensure(rate("DEU", "FRA", y) == 0 and rate("CHN", "DEU", y) == rate("CHN", "POL", y) > 4, f"MAcMap {y}: Евросоюз не похож на таможенный союз")
        ensure(5 < rate("CHN", "RUS", y) < 10, f"MAcMap {y}: пошлина России на китайские товары {rate('CHN', 'RUS', y)}")
    ensure(rate("VNM", "RUS", 2016) > 6 and rate("VNM", "RUS", 2019) < 3, "MAcMap: не видно соглашения ЕАЭС с Вьетнамом")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--zip", type=Path)
    a = ap.parse_args()

    con = duckdb.connect()
    con.execute(TABLE)
    with tempfile.TemporaryDirectory() as tmp:
        archive = a.zip or Path(tmp) / "macmap.zip"
        if not a.zip:
            download(FILE, archive)
        for y in YEARS:
            average(con, archive, y)
    check(con)
    con.execute("create table bad(i varchar, y integer)")
    con.executemany("insert into bad values (?, ?)", list(DROP))
    con.execute(f"create table c as select code::usmallint code, iso3 from read_csv('{REFS / 'countries.csv'}',header=true,all_varchar=true)")
    lost = con.execute("select list(distinct iso) from (select e iso from avg_t union select i from avg_t) where iso not in (select iso3 from c)").fetchone()[0]
    ensure(not lost, f"MAcMap: незнакомые страны {lost}")
    out = DATA / "macmap" / "tariffs.parquet"
    out.parent.mkdir(parents=True, exist_ok=True)
    # i экспортёр, j импортёр, как в парах CEPII Gravity; t проценты
    con.execute(f"""
        copy (select e.code i, j.code j, y::usmallint y, round(100*t, 3)::float t
              from avg_t join c e on e.iso3=avg_t.e join c j on j.iso3=avg_t.i anti join bad on bad.i=avg_t.i and bad.y=avg_t.y
              order by j, y, i) to '{out}' (format parquet, compression zstd, compression_level 12)""")
    n = con.execute(f"select count(*) from '{out}'").fetchone()[0]
    ensure(n == (152 * len(YEARS) - len(DROP)) * 188, f"MAcMap: строк {n}")
    update_passport("macmap", version=VERSION, period=[str(YEARS[0]), str(YEARS[-1])], records=n)
    print(f"MAcMap: {n} строк, {out.stat().st_size / 1e6:.2f} МБ, убрано {len(DROP)} импортёров по годам")


if __name__ == "__main__":
    main()
