"""CEPII Gravity (версия 202211): расстояния, общая граница, язык, прошлое, торговые соглашения.

Набор не обновлялся с ноября 2022 года, последний год в нём 2021. Расстояния и границы от года почти
не зависят, поэтому берём 2021-й. ВВП и население для модели идут из Всемирного банка.

    python gravity.py                       скачать архив и собрать data/gravity/pairs.parquet
    python gravity.py --parquet g.parquet   из уже распакованной таблицы (для разработки)
    python gravity.py --check               вышла ли новая версия
"""
from __future__ import annotations

import argparse
import re
import tempfile
import zipfile
from pathlib import Path

import duckdb

from common import DATA, REFS, SourceError, ensure, fetch, read_json, today, update_passport

PAGE = "https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=8"
FILE = "https://www.cepii.fr/DATA_DOWNLOAD/gravity/data/Gravity_csv_V{v}.zip"
YEAR = 2021


def latest_version() -> str:
    found = sorted(set(re.findall(r"Gravity_csv_V(\d{6}[a-z]?)", fetch(PAGE).decode("latin-1"))))
    if not found:
        raise SourceError("на странице Gravity не нашлось ссылки на архив")
    return found[-1]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--parquet", type=Path)
    ap.add_argument("--version", default="202211")
    a = ap.parse_args()
    if a.check:
        v = latest_version()
        have = read_json(DATA / "sources.json", {"sources": {}})["sources"].get("gravity", {}).get("version", "")
        print(v if v > have else "")
        return

    con = duckdb.connect()
    with tempfile.TemporaryDirectory() as tmp:
        if a.parquet:
            src = f"read_parquet('{a.parquet}')"
        else:
            z = Path(tmp) / "g.zip"
            z.write_bytes(fetch(FILE.format(v=a.version), timeout=600))
            with zipfile.ZipFile(z) as f:
                name = next(n for n in f.namelist() if re.fullmatch(r"(.*/)?Gravity_V\w+\.csv", n))
                f.extract(name, tmp)
            src = f"read_csv('{Path(tmp) / name}',header=true,nullstr=['NA',''],all_varchar=true)"
        out = DATA / "gravity" / "pairs.parquet"
        out.parent.mkdir(parents=True, exist_ok=True)
        con.execute(f"create table c as select code::usmallint code, iso3 from read_csv('{REFS / 'countries.csv'}',header=true,all_varchar=true)")
        con.execute(f"""
            create table p as
            select o.code i, d.code j,
                   round(dist::double)::integer dist,
                   round(distw_harmonic::double)::integer distw,
                   coalesce(contig::integer,0)::utinyint contig,
                   coalesce(comlang_off::integer,0)::utinyint lang,
                   coalesce(comlang_ethno::integer,0)::utinyint lang9,
                   coalesce(col_dep_ever::integer,0)::utinyint colony,
                   coalesce(comcol::integer,0)::utinyint comcol,
                   coalesce(sibling_ever::integer,0)::utinyint sibling,
                   coalesce(fta_wto::integer,0)::utinyint fta
            from {src} g join c o on g.iso3_o=o.iso3 join c d on g.iso3_d=d.iso3
            where g.year='{YEAR}' and country_exists_o='1' and country_exists_d='1' and o.code<>d.code and dist is not null
            order by i,j""")
        n, countries, low, high = con.execute("select count(*), count(distinct i), min(dist), max(dist) from p").fetchone()
        ensure(n > 45_000 and countries > 210, f"Gravity: пар {n}, стран {countries}")
        ensure(0 < low and high < 20_100, f"Gravity: расстояния от {low} до {high} км")
        dup = con.execute("select count(*) from (select i,j from p group by all having count(*)>1)").fetchone()[0]
        ensure(dup == 0, f"Gravity: повторы пар {dup}")
        asym = con.execute("select count(*) from p a join p b on a.i=b.j and a.j=b.i where a.contig<>b.contig or abs(a.dist-b.dist)>1").fetchone()[0]
        ensure(asym == 0, f"Gravity: несимметричных пар {asym}")
        con.execute(f"copy p to '{out}' (format parquet, compression zstd, compression_level 12)")
        update_passport("gravity", version=a.version, released="2022-11-01", checked=today(), period=[str(YEAR), str(YEAR)], records=n)
        print(f"Gravity: {n} пар, {countries} стран, {out.stat().st_size/1e6:.2f} МБ")
        print(con.execute("select * from p where i=643 and j in (156,398,112,417,276,842,804)").df().to_string())


if __name__ == "__main__":
    main()
