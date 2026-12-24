"""CEPII Gravity (версия 202211): расстояния, общая граница, язык, прошлое, торговые соглашения.

Набор не обновлялся с ноября 2022 года, последний год в нём 2021. Расстояния и границы от года почти
не зависят, поэтому берём 2021-й. Торговые соглашения берём за каждый год с 1995 по 2021.
ВВП и население для модели идут из Всемирного банка.

Рядом с парами кладём members.json: с какого года страна в ВТО и кто состоял в Евросоюзе.

    python gravity.py                       скачать архив и собрать data/gravity/pairs.parquet
    python gravity.py --parquet g.parquet   из уже распакованной таблицы (для разработки)

По расписанию смотрим только, не вышла ли новая версия (update). Разбор рассчитан на 202211, поэтому новую
версию сначала смотрит человек, сама она на сайт не попадает.
"""
from __future__ import annotations

import argparse
import re
import tempfile
import zipfile
from pathlib import Path

import duckdb

from common import DATA, REFS, SourceError, download, ensure, fetch, update_passport, write_json

PAGE = "https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=8"
FILE = "https://www.cepii.fr/DATA_DOWNLOAD/gravity/data/Gravity_csv_V{v}.zip"
VERSION = "202211"
YEAR = 2021
FIRST = 1995
# В наборе CEPII членство в ВТО кончается 2021 годом. Позже вступили двое, даты с сайта ВТО:
# https://www.wto.org/english/thewto_e/whatis_e/tif_e/org6_e.htm
WTO_LATER = {"COM": 2024, "TLS": 2024}


def update() -> bool:
    latest = latest_version()
    ensure(latest <= VERSION, f"у CEPII вышла новая версия набора: {latest}. Сайт собран на {VERSION}, скрипт pipeline/gravity.py нужно проверить под новую")
    update_passport("gravity")
    print(f"Gravity: новее {VERSION} ничего нет")
    return False


def heir(iso: str) -> str:
    """Сербию и Черногорию до 2006 года на сайте продолжает Сербия, так же и в BACI."""
    return f"(case when {iso}='SCG' and g.year::int<2006 then 'SRB' else {iso} end)"


def latest_version() -> str:
    found = sorted(set(re.findall(r"Gravity_csv_V(\d{6}[a-z]?)", fetch(PAGE).decode("latin-1"))))
    if not found:
        raise SourceError("на странице Gravity не нашлось ссылки на архив")
    return found[-1]


def members(con) -> dict:
    """Членство в ВТО и Евросоюзе по годам, как его кодирует CEPII: год вступления уже считается целиком."""
    got = con.execute("""
        select o.iso3, min(year::int) filter(where wto_o='1'), max(year::int) filter(where wto_o='1'),
               min(year::int) filter(where eu_o='1'), max(year::int) filter(where eu_o='1')
        from g join c o on g.i=o.code group by 1 order by 1""").fetchall()
    ensure(all(w1 in (None, YEAR) for _, _, w1, _, _ in got), "Gravity: кто-то вышел из ВТО, проверьте вручную")
    wto = {iso: w0 for iso, w0, _, _, _ in got if w0}
    for iso, y in WTO_LATER.items():
        ensure(iso not in wto, f"Gravity: {iso} уже есть в наборе, уберите его из WTO_LATER")
        wto[iso] = y
    eu = [iso for iso, _, _, e0, _ in got if e0]
    since = {iso: e0 for iso, _, _, e0, _ in got if e0 and e0 > FIRST}
    until = {iso: e1 for iso, _, _, _, e1 in got if e1 and e1 < YEAR}
    ensure(150 < len(wto) < 200 and len(eu) == 28 and set(since.values()) == {2004, 2007, 2013} and len(since) == 13 and until == {"GBR": 2019}, f"Gravity: ВТО {len(wto)}, ЕС {len(eu)}, {since}, {until}")
    return {
        "from": FIRST,
        "to": YEAR,
        "wto": dict(sorted(wto.items())),
        "eu": eu,
        "euFrom": since,
        "euTo": until,
        "note": f"По CEPII Gravity: годы {FIRST}–{YEAR}. {FIRST} значит «в этом году или раньше». После {YEAR} года состав Евросоюза не менялся, "
        "в ВТО вступили Коморы и Восточный Тимор (август 2024 года, по сайту ВТО). Великобритания вышла из Евросоюза 31 января 2020 года, последний полный год 2019.",
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--parquet", type=Path)
    a = ap.parse_args()

    con = duckdb.connect()
    with tempfile.TemporaryDirectory() as tmp:
        if a.parquet:
            src = f"read_parquet('{a.parquet}')"
        else:
            z = Path(tmp) / "g.zip"
            download(FILE.format(v=VERSION), z)
            with zipfile.ZipFile(z) as f:
                name = next(n for n in f.namelist() if re.fullmatch(r"(.*/)?Gravity_V\w+\.csv", n))
                f.extract(name, tmp)
            src = f"read_csv('{Path(tmp) / name}',header=true,nullstr=['NA',''],all_varchar=true)"
        out = DATA / "gravity" / "pairs.parquet"
        out.parent.mkdir(parents=True, exist_ok=True)
        con.execute(f"create table c as select code::usmallint code, iso3 from read_csv('{REFS / 'countries.csv'}',header=true,all_varchar=true)")
        # Одна и та же страна бывает записана дважды (Германия до и после 1990 года): нужна существующая
        con.execute(f"""
            create table g as
            select g.*, o.code i, d.code j from {src} g join c o on {heir('g.iso3_o')}=o.iso3 join c d on {heir('g.iso3_d')}=d.iso3
            where g.year::int between {FIRST} and {YEAR} and country_exists_o='1' and country_exists_d='1' and o.code<>d.code""")
        years = [r[0] for r in con.execute("select distinct year::int from g order by 1").fetchall()]
        ensure(years == list(range(FIRST, YEAR + 1)), f"Gravity: годы {years}")
        twice = con.execute("select count(*) from (select 1 from g group by i, j, year having count(*)>1)").fetchone()[0]
        ensure(twice == 0, f"Gravity: страна записана дважды за один год, таких пар {twice}")
        # Год это бит: младший отвечает за первый год, старший за последний
        con.execute(f"""
            create table agreed as
            select i, j, sum(coalesce(fta_wto::bigint,0) * (1::bigint << (year::integer - {FIRST})))::uinteger deals from g group by all""")
        con.execute(f"""
            create table p as
            select i, j,
                   round(dist::double)::integer dist,
                   round(distw_harmonic::double)::integer distw,
                   coalesce(contig::integer,0)::utinyint contig,
                   coalesce(comlang_off::integer,0)::utinyint lang,
                   coalesce(comlang_ethno::integer,0)::utinyint lang9,
                   coalesce(col_dep_ever::integer,0)::utinyint colony,
                   coalesce(comcol::integer,0)::utinyint comcol,
                   coalesce(sibling_ever::integer,0)::utinyint sibling,
                   coalesce(fta_wto::integer,0)::utinyint fta,
                   deals,
                   comrelig::float relig,
                   -- CEPII ставит ноль и там, где правовая система одной из стран неизвестна. Мы оставляем пропуск
                   (case when legal_new_o is null or legal_new_d is null then null else comleg_posttrans::integer end)::utinyint legal
            from g join agreed using (i, j)
            where year='{YEAR}' and dist is not null
            order by i,j""")
        n, countries, low, high = con.execute("select count(*), count(distinct i), min(dist), max(dist) from p").fetchone()
        ensure(n > 45_000 and countries > 210, f"Gravity: пар {n}, стран {countries}")
        ensure(0 < low and high < 20_100, f"Gravity: расстояния от {low} до {high} км")
        dup = con.execute("select count(*) from (select i,j from p group by all having count(*)>1)").fetchone()[0]
        ensure(dup == 0, f"Gravity: повторы пар {dup}")
        asym = con.execute("""select count(*) from p a join p b on a.i=b.j and a.j=b.i
            where a.contig<>b.contig or abs(a.dist-b.dist)>1 or a.deals<>b.deals or a.relig is distinct from b.relig or a.legal is distinct from b.legal""").fetchone()[0]
        ensure(asym == 0, f"Gravity: несимметричных пар {asym}")
        odd = con.execute(f"select count(*) from p where fta<>(deals >> {YEAR - FIRST}) & 1 or relig not between 0 and 1").fetchone()[0]
        ensure(odd == 0, f"Gravity: в {odd} парах соглашения или религия не сходятся")
        deals = con.execute("select count(*) filter(where deals&1=1), count(*) filter(where fta=1), count(relig), count(legal) from p").fetchone()
        ensure(1_500 < deals[0] <= deals[1] < 12_000 and deals[2] > 30_000 and deals[3] > 40_000, f"Gravity: соглашения и сходство стран {deals}")
        blocs = members(con)
        con.execute(f"copy p to '{out}' (format parquet, compression zstd, compression_level 12)")
        write_json(DATA / "gravity" / "members.json", blocs)
        update_passport("gravity", version=VERSION, period=[str(YEAR), str(YEAR)], records=n)
        print(f"Gravity: {n} пар, {countries} стран, {out.stat().st_size/1e6:.2f} МБ; ВТО {len(blocs['wto'])}, ЕС {len(blocs['eu'])}; соглашений {deals[0]} и {deals[1]}, религия {deals[2]}, право {deals[3]}")


if __name__ == "__main__":
    main()
