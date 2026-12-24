"""BACI (CEPII): годовая торговля в кодах ГС 2012 на уровне шести знаков.

Архив весит больше гигабайта, в браузер его не отдать. Скрипт режет его на куски под запросы
конструктора и складывает в папку, которую публикация выкладывает рядом с сайтом.

    python baci.py --check                    версия, если вышла новая; пустая строка, если нет
    python baci.py --out build/baci           скачать архивы и нарезать
    python baci.py --point b.tar --tag baci-202601   записать, где лежат готовые куски
    python baci.py --parquet f.parquet --parquet17 g.parquet --out …   из готовых таблиц (для разработки)
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import shutil
import tarfile
import tempfile
import zipfile
from pathlib import Path

import duckdb
import numpy as np

from common import DATA, REFS, SourceError, close, download, ensure, fetch, published, read_json, today, update_passport, write_json

CHINA, RUSSIA, TAIWAN = 156, 643, 490
PAGE = "https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=37"
FILE = "https://www.cepii.fr/DATA_DOWNLOAD/baci/data/BACI_{hs}_V{v}.zip"
BASE_YEAR = 2012
POINTER = DATA / "baci.json"


def latest_version() -> str:
    """Самая свежая версия, на которую ссылается страница BACI."""
    html = fetch(PAGE).decode("latin-1")
    found = sorted(set(re.findall(r"BACI_HS12_V(\d{6}[a-z]?)", html)))
    if not found:
        raise SourceError("на странице BACI не нашлось ссылки на архив HS12")
    return found[-1]


def countries() -> dict[int, str]:
    with open(REFS / "countries.csv", encoding="utf-8", newline="") as f:
        return {int(r["code"]): r["iso3"] for r in csv.DictReader(f)}


def archive(version: str, hs: str, work: Path) -> Path:
    path = work / f"{hs}.zip"
    download(FILE.format(v=version, hs=hs), path)
    return path


def source(zipped: Path | None, parquet: Path | None, hs: str, work: Path) -> str:
    """SQL, который отдаёт строки t,i,j,k,v,q из архива CEPII или из готового parquet."""
    if parquet:
        return f"select t,i,j,k,v,q from read_parquet('{parquet}')"
    with zipfile.ZipFile(zipped) as z:
        names = [n for n in z.namelist() if re.search(rf"BACI_{hs}_Y\d{{4}}_V\w+\.csv$", n)]
        ensure(len(names) >= 7, f"в архиве BACI {hs} всего {len(names)} годовых файлов")
        for n in names:
            with z.open(n) as s, open(work / Path(n).name, "wb") as d:
                shutil.copyfileobj(s, d, 1 << 22)
    zipped.unlink()
    return (
        "select t,i,j,k,try_cast(trim(v) as double) v,try_cast(trim(q) as double) q "
        f"from read_csv('{work}/BACI_{hs}_Y*.csv',header=true,"
        "columns={'t':'INTEGER','i':'INTEGER','j':'INTEGER','k':'VARCHAR','v':'VARCHAR','q':'VARCHAR'})"
    )


def load(con: duckdb.DuckDBPyConnection, src: str) -> None:
    """В архиве у чисел три знака после запятой. Складываем их точно, иначе округление сумм зависит от порядка строк."""
    con.execute(
        f"""create table b as
        select (t-{BASE_YEAR})::utinyint t, i::usmallint i, j::usmallint j, k::integer k,
               (k::integer//10000)::utinyint h, v::decimal(18,3) v, coalesce(q,0)::decimal(18,3) q
        from ({src}) where v is not null"""
    )


def put(con, sql: str, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    con.execute(f"copy ({sql}) to '{path}' (format parquet, compression zstd, compression_level 12, row_group_size 1000000)")


def slices(con, out: Path, focus: dict[int, str], names: dict[int, str]) -> int:
    """Режет торговлю выбранных стран. Стоимость в тысячах долларов, вес в тоннах."""
    count = 0
    for code, iso in focus.items():
        for flow, me, other in (("x", "i", "j"), ("m", "j", "i")):
            root = out / "f" / iso / flow
            con.execute(f"create or replace temp table s as select k,h,t,{other} p,v,q from b where {me}={code}")
            put(con, "select k,t,round(sum(v))::integer v,round(sum(q))::integer q,count(*)::usmallint n from s group by all having sum(v)>=0.5 order by k,t", root / "products.parquet")
            put(con, "select p,t,round(sum(v))::integer v,count(*)::integer n from s group by all having sum(v)>=0.5 order by p,t", root / "partners.parquet")
            put(con, "select p,h,t,round(sum(v))::integer v,count(*)::usmallint n from s group by all having sum(v)>=0.5 order by h,p,t", root / "partners-hs2.parquet")
            count += 3
            for (h,) in con.execute("select distinct h from s order by 1").fetchall():
                put(con, f"select k,p,t,round(v)::integer v from s where h={h} and v>=0.5 order by k,p,t", root / "h" / f"{h:02d}.parquet")
                count += 1
            for (p,) in con.execute("select distinct p from s order by 1").fetchall():
                put(con, f"select k,t,round(v)::integer v,round(q)::integer q from s where p={p} and v>=0.5 order by k,t", root / "p" / f"{names[p]}.parquet")
                count += 1
    return count


def broad_case(broad: list[dict]) -> str:
    """SQL: номер укрупнённой группы по главе ТН ВЭД."""
    whens = " ".join(
        f"when h in ({','.join(map(str, b['chapters'] if 'chapters' in b else range(b['from'], b['to'] + 1)))}) then {n}"
        for n, b in enumerate(broad)
    )
    return f"(case {whens} end)::utinyint"


def world(con, out: Path, years: list[int], broad: list[dict]) -> int:
    put(con, "select k,t,round(sum(v))::bigint v from b group by all order by k,t", out / "w" / "products.parquet")
    put(con, "select i,h,t,round(sum(v))::integer v from b group by all having sum(v)>=0.5 order by h,i,t", out / "w" / "exporters-hs2.parquet")
    put(con, "select j,h,t,round(sum(v))::integer v from b group by all having sum(v)>=0.5 order by h,j,t", out / "w" / "importers-hs2.parquet")
    for y in years:
        # Здесь не округляем: в логарифмах важны и потоки меньше тысячи долларов
        put(con, f"select i,j,{broad_case(broad)} g,sum(v)::float v from b where t={y - BASE_YEAR} group by all order by i,j,g", out / "w" / "matrix" / f"{y}.parquet")
    return 3 + len(years)


def everyone(con, out: Path, names: dict[int, str], years: list[int], broad: list[dict]) -> int:
    """Все страны мира: товары по четырём знакам и партнёры по укрупнённым группам. Хватает для RCA, сложности и доли на рынке."""
    con.execute(
        """create or replace temp table c4 as
        select c, k4, t, sum(x)::double x, sum(m)::double m from (
          select i c, (k//100)::usmallint k4, t, v x, 0 m from b union all select j, (k//100)::usmallint, t, 0, v from b
        ) group by all"""
    )
    cases = broad_case(broad)
    con.execute(
        f"""create or replace temp table cp as
        select c, p, g, t, sum(x)::double x, sum(m)::double m from (
          select i c, j p, {cases} g, t, v x, 0 m from b union all select j, i, {cases}, t, 0, v from b
        ) group by all"""
    )
    for y in years:
        put(con, f"select c,k4 k,x::float x,m::float m from c4 where t={y - BASE_YEAR} order by c,k", out / "w" / "hs4" / f"{y}.parquet")
    have = [r[0] for r in con.execute("select distinct c from c4 order by 1").fetchall()]
    for c in have:
        put(con, f"select k4 k,t,x::float x,m::float m from c4 where c={c} order by k,t", out / "c" / names[c] / "products.parquet")
        put(con, f"select p,g,t,x::float x,m::float m from cp where c={c} order by g,p,t", out / "c" / names[c] / "partners.parquet")
    return len(years) + 2 * len(have)


def complexity(x: np.ndarray, rows: np.ndarray, cols: np.ndarray) -> np.ndarray:
    """Индекс сложности экономики (Hidalgo, Hausmann 2009) по матрице экспорта «страны × товары».

    Преимущество (RCA не меньше 1) считаем по всей матрице, а сам индекс только для отмеченных стран и товаров.
    Индекс это второй собственный вектор матрицы сходства стран, со знаком в сторону разнообразия экспорта,
    приведённый к среднему 0 и стандартному отклонению 1 (по генеральной совокупности). Остальным странам ставим NaN.
    """
    with np.errstate(divide="ignore", invalid="ignore"):
        rca = (x / x.sum(1, keepdims=True)) / (x.sum(0, keepdims=True) / x.sum())
    has = np.nan_to_num(rca) >= 1
    rows, cols = rows.copy(), cols.copy()
    while True:  # страна без сильных товаров и товар без сильных стран в расчёт войти не могут
        m = has[np.ix_(rows, cols)]
        kc, kp = m.sum(1), m.sum(0)
        if kc.all() and kp.all():
            break
        rows[np.flatnonzero(rows)[kc == 0]] = False
        cols[np.flatnonzero(cols)[kp == 0]] = False
    # Симметричная запись той же матрицы: собственные числа вещественные, вектор возвращаем делением на корень
    s = (m / kp) @ m.T / np.sqrt(np.outer(kc, kc))
    values, vectors = np.linalg.eigh(s)
    ensure(abs(values[-1] - 1) < 1e-9 and values[-1] - values[-2] > 1e-6, "ECI: матрица стран распалась на части")
    v = vectors[:, -2] / np.sqrt(kc)
    if np.corrcoef(v, kc)[0, 1] < 0:
        v = -v
    out = np.full(len(x), np.nan)
    out[rows] = (v - v.mean()) / v.std()
    return out


def panel(con, out: Path, years: list[int], names: dict[int, str]) -> int:
    """Одна строка на страну и год: объёмы и индексы для панельных моделей. Определения расписаны в docs/data.md."""
    con.execute("create or replace temp table px as select c,p,t,sum(x) x,sum(m) m from cp group by all")
    con.execute("create or replace temp table wk as select k4,t,sum(x) w from c4 group by all having sum(x)>0")
    con.execute("create or replace temp table wt as select t,sum(w) w,count(*) n from wk group by all")
    con.execute(
        f"""create or replace temp table partners as
        select c, t, sum(x) x, sum(m) m,
               1e4*sum(x*x)/nullif(sum(x),0)^2 hxp, 1e4*sum(m*m)/nullif(sum(m),0)^2 hmp,
               case when c<>{CHINA} then coalesce(sum(x) filter(where p={CHINA}),0)/nullif(sum(x),0) end cnx,
               case when c<>{CHINA} then coalesce(sum(m) filter(where p={CHINA}),0)/nullif(sum(m),0) end cnm,
               case when c<>{RUSSIA} then coalesce(sum(x) filter(where p={RUSSIA}),0)/nullif(sum(x),0) end rux,
               case when c<>{RUSSIA} then coalesce(sum(m) filter(where p={RUSSIA}),0)/nullif(sum(m),0) end rum
        from px group by c,t"""
    )
    con.execute(
        """create or replace temp table goods as
        with s as (select c4.*, c4.x/nullif(p.x,0) sx, c4.m/nullif(p.m,0) sm from c4 join partners p using (c,t))
        select s.c, s.t, 1e4*sum(sx*sx) hxk, 1e4*sum(sm*sm) hmk,
               ln(any_value(wt.n)) + sum(case when sx>0 then sx*ln(sx) end) txk,
               count(*) filter(where sx/(wk.w/wt.w)>=1) dxk,
               1-sum(abs(s.x-s.m))/nullif(sum(s.x+s.m),0) glw
        from s join wt using (t) left join wk on wk.k4=s.k4 and wk.t=s.t group by s.c, s.t"""
    )
    con.execute("create or replace temp table six as select c,t,count(*) nxk from (select i c,k,t,sum(v) v from b group by all having sum(v)>=1) group by all")

    people = read_json(DATA / "wb" / "SP.POP.TOTL.json")
    con.execute("create or replace temp table eci (c usmallint, t utinyint, eci double)")
    for y in years:
        t = y - BASE_YEAR
        got = con.execute(f"select c,k4,x from c4 where t={t} and x>0").fetchnumpy()
        cs, ci = np.unique(got["c"], return_inverse=True)
        ks, ki = np.unique(got["k4"], return_inverse=True)
        x = np.zeros((len(cs), len(ks)))
        x[ci, ki] = got["x"]
        # Если за последний год населения ещё нет, берём последнее известное: порог в миллион от этого не меняется
        def population(code: int) -> float:
            row = people["v"].get(names[code], [])
            known = [v for v in row[: y - people["from"] + 1] if v is not None]
            return known[-1] if known else 0
        rows = np.array([(c == TAIWAN or population(int(c)) >= 1e6) for c in cs]) & (x.sum(1) >= 1e6)
        value = complexity(x, rows, x.sum(0) >= 1e5)
        ensure(100 < np.isfinite(value).sum() < 180, f"ECI за {y} год: стран {np.isfinite(value).sum()}")
        con.executemany("insert into eci values (?,?,?)", [(int(c), t, float(v)) for c, v in zip(cs, value) if np.isfinite(v)])

    sql = """
        select c, t, p.x::double x, p.m::double m, hxp::float hxp, hmp::float hmp, hxk::float hxk, hmk::float hmk, txk::float txk,
               coalesce(nxk,0)::usmallint nxk, dxk::usmallint dxk, glw::float glw, cnx::float cnx, cnm::float cnm, rux::float rux, rum::float rum, eci::float eci
        from partners p join goods using (c,t) left join six using (c,t) left join eci using (c,t) order by c,t"""
    con.execute(f"create or replace temp table panel as {sql}")
    bad = con.execute(
        """select count(*) from panel where hxp not between 0 and 10001 or hmp not between 0 and 10001 or hxk not between 0 and 10001 or hmk not between 0 and 10001
           or glw not between 0 and 1 or cnx not between 0 and 1 or cnm not between 0 and 1 or rux not between 0 and 1 or rum not between 0 and 1 or txk<-1e-6"""
    ).fetchone()[0]
    ensure(bad == 0, f"в таблице стран {bad} строк с невозможными индексами")
    put(con, "select * from panel order by c,t", out / "w" / "panel.parquet")
    return 1


def other_codes(con, src: str, out: Path, focus: dict[int, str]) -> int:
    """Итоги тех же пар стран в BACI на кодах ГС 2017. По ним видно, насколько цифра зависит от версии кодов."""
    con.execute(f"create or replace temp table alt as select (t-{BASE_YEAR})::utinyint t,i::integer i,j::integer j,sum(v::decimal(18,3)) v from ({src}) group by all")
    for code, iso in focus.items():
        for flow, me, other in (("x", "i", "j"), ("m", "j", "i")):
            put(con, f"select {other}::usmallint p,t,round(v)::integer v from alt where {me}={code} and v>=0.5 order by p,t", out / "f" / iso / flow / "partners-hs17.parquet")
    return 2 * len(focus)


def validate(con, years: list[int], old: dict | None, focus: dict[int, str]) -> dict:
    """Сломанную выгрузку отсекаем здесь: сайт останется на прошлой версии."""
    rows, neg, badk = con.execute("select count(*), count(*) filter(where v<0), count(*) filter(where k<10000) from b").fetchone()
    ensure(neg == 0, f"в BACI {neg} отрицательных стоимостей")
    ensure(rows > 100_000_000, f"в BACI всего {rows} строк, обычно больше 100 млн")
    ensure(years == list(range(years[0], years[-1] + 1)) and years[0] == BASE_YEAR, f"годы идут с пропуском: {years}")
    totals = {int(y) + BASE_YEAR: v for y, v in con.execute("select t, sum(v)/1e6 from b group by t order by t").fetchall()}
    for y, v in totals.items():
        ensure(12_000 < v < 45_000, f"мировая торговля за {y} год {v:.0f} млрд $, такого не бывает")
    have = {r[0] for r in con.execute(f"select distinct i from b where t={years[-1] - BASE_YEAR}").fetchall()}
    lost = [iso for c, iso in focus.items() if c not in have]
    ensure(not lost, f"в последнем году нет экспорта стран: {lost}")
    if old:
        ensure(years[-1] >= old["years"][1], "последний год раньше, чем в прошлой версии")
        for y, v in old["worldBn"].items():
            if int(y) in totals and int(y) < old["years"][1] - 1:
                ensure(close(totals[int(y)], v, 0.08), f"итог за {y} год изменился с {v:.0f} до {totals[int(y)]:.0f} млрд $")
    return {"rows": rows, "worldBn": {str(y): round(v, 1) for y, v in totals.items()}}


def point(tar: Path, tag: str) -> None:
    """Указатель на готовые куски: по нему публикация находит архив и сверяет его сумму."""
    with tarfile.open(tar) as t:
        meta = json.load(t.extractfile("meta.json"))
    with open(tar, "rb") as f:
        sha = hashlib.file_digest(f, "sha256").hexdigest()
    write_json(POINTER, {"version": meta["version"], "tag": tag, "asset": tar.name, "sha256": sha, "bytes": tar.stat().st_size, "built": meta["built"]}, compact=False)
    update_passport("baci", version=meta["version"], released=meta["released"], checked=today(), period=[str(y) for y in meta["years"]], records=meta["rows"])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--point", type=Path)
    ap.add_argument("--tag")
    ap.add_argument("--out", type=Path)
    ap.add_argument("--parquet", type=Path, help="готовая таблица ГС 2012 вместо скачивания")
    ap.add_argument("--parquet17", type=Path, help="готовая таблица ГС 2017 вместо скачивания")
    ap.add_argument("--version")
    ap.add_argument("--memory", default="10GB")
    a = ap.parse_args()

    if a.point:
        point(a.point, a.tag)
        return
    if a.check:
        v, have = latest_version(), read_json(POINTER)
        seen = read_json(DATA / "sources.json", {"sources": {}})["sources"].get("baci", {}).get("released", "")
        print(v if not have or v > have["version"] or published(FILE.format(v=v, hs="HS12")) > seen else "")
        return

    version = a.version or latest_version()
    groups = read_json(DATA / "refs" / "countries.json")
    names = countries()
    by_iso = {v: k for k, v in names.items()}
    focus = {by_iso[i]: i for i in groups["focus"]}
    a.out.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="baci-", dir=a.out.parent) as tmp:
        work = Path(tmp)
        con = duckdb.connect(str(work / "b.duckdb"))
        con.execute(f"set memory_limit='{a.memory}'; set temp_directory='{work}/tmp'")
        load(con, source(None if a.parquet else archive(version, "HS12", work), a.parquet, "HS12", work))
        for f in work.glob("*.csv"):
            f.unlink()
        years = [r[0] + BASE_YEAR for r in con.execute("select distinct t from b order by 1").fetchall()]
        unknown = [r[0] for r in con.execute("select distinct i from b union select distinct j from b").fetchall() if r[0] not in names]
        ensure(not unknown, f"в BACI новые коды стран: {unknown}. Добавьте их в pipeline/refs/countries.csv")
        facts = validate(con, years, None, focus)

        # Режем в соседнюю папку и подменяем в самом конце: недоделанных кусков никто не увидит
        fresh = work / "fresh"
        files = slices(con, fresh, focus, names) + world(con, fresh, years, groups["broad"]) + everyone(con, fresh, names, years, groups["broad"])
        files += panel(con, fresh, years, names)
        files += other_codes(con, source(None if a.parquet17 else archive(version, "HS17", work), a.parquet17, "HS17", work), fresh, focus)
        size = sum(f.stat().st_size for f in fresh.rglob("*.parquet"))
        meta = {
            "version": version,
            "released": published(FILE.format(v=version, hs="HS12")),
            "hs": "HS2012",
            "years": [years[0], years[-1]],
            "baseYear": BASE_YEAR,
            "unit": "тыс. долларов США, вес в тоннах",
            "files": files,
            "bytes": size,
            "built": today(),
            **facts,
        }
        write_json(fresh / "meta.json", meta)
        if a.out.exists():
            os.rename(a.out, work / "old")
        os.rename(fresh, a.out)
        print(f"BACI {version}: {facts['rows']:,} строк, {files} файлов, {size / 1e6:.0f} МБ")


if __name__ == "__main__":
    main()
