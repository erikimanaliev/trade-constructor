"""BACI (CEPII): годовая торговля в кодах ГС 2012 на уровне шести знаков.

Архив весит больше гигабайта, в браузер его не отдать. Скрипт режет его на куски под запросы конструктора.
Куски лежат одним файлом в релизе репозитория, публикация раскладывает их рядом с сайтом.

По расписанию работает update(): если вышла новая версия, собирает куски в build/baci. Дальше baci.yml кладёт их в релиз
и вызывает point: он записывает в data/baci.json, где лежит готовый архив и какая у него контрольная сумма.

    python baci.py --point build/baci-202601.tar --tag baci-202601
    python baci.py --zips папка --version 202601 --out build/baci     собрать из уже скачанных архивов CEPII
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path

import duckdb
import numpy as np

from common import DATA, REFS, ROOT, SourceError, download, ensure, fetch, gh, money, moved, published, read_json, today, update_passport, write_json

CHINA, RUSSIA, TAIWAN = 156, 643, 490
PAGE = "https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=37"
FILE = "https://www.cepii.fr/DATA_DOWNLOAD/baci/data/BACI_{hs}_V{v}.zip"
RELEASES = f"https://github.com/{os.environ.get('GITHUB_REPOSITORY', 'erikimanaliev/trade-constructor')}/releases/download"
BASE_YEAR = 2012
POINTER = DATA / "baci.json"
BUILD = ROOT / "build"
# Насколько может измениться закрытый год при выходе новой версии. Между 202501 и 202601 мировой итог сдвинулся
# не больше чем на 0,5 %, итоги наших стран не больше чем на 23 % (импорт Киргизии), сильнее 40 % изменилось одно число из 3700
WORLD_SHIFT, COUNTRY_SHIFT = 0.03, 0.4
# В версии 202601 142 млн строк, в 202501 было 130 млн
FEW_ROWS = 100_000_000


def latest_version() -> str:
    """Самая свежая версия, на которую ссылается страница BACI."""
    html = fetch(PAGE).decode("latin-1")
    found = sorted(set(re.findall(r"BACI_HS12_V(\d{6}[a-z]?)", html)))
    if not found:
        raise SourceError("на странице BACI не нашлось ссылки на архив HS12")
    return found[-1]


def uploaded_version() -> str:
    """Версия архивов, которые человек скачал сам и приложил к релизу manual-baci. Обычно такого релиза нет."""
    try:
        assets = json.loads(gh("release", "view", "manual-baci", "--json", "assets"))["assets"]
    except (OSError, subprocess.CalledProcessError):
        return ""
    return max((m[1] for a in assets if (m := re.fullmatch(r"BACI_HS12_V(\d{6}[a-z]?)\.zip", a["name"]))), default="")


def countries() -> dict[int, str]:
    with open(REFS / "countries.csv", encoding="utf-8", newline="") as f:
        return {int(r["code"]): r["iso3"] for r in csv.DictReader(f)}


def rows_from(url: str, hs: str, work: Path) -> str:
    """Скачивает архив CEPII и отдаёт SQL, который читает из него строки t,i,j,k,v,q."""
    zipped = work / f"{hs}.zip"
    download(url.format(hs=hs), zipped)
    with zipfile.ZipFile(zipped) as z:
        names = [n for n in z.namelist() if re.search(rf"BACI_{hs}_Y\d{{4}}_V\w+\.csv$", n)]
        ensure(len(names) >= 7, f"в архиве BACI {hs} всего {len(names)} годовых файлов")
        for n in names:
            with z.open(n) as s, open(work / Path(n).name, "wb") as d:
                shutil.copyfileobj(s, d, 1 << 22)
    zipped.unlink()
    return (
        "select t,i,j,k,try_cast(trim(v) as decimal(18,3)) v,try_cast(trim(q) as decimal(18,3)) q "
        f"from read_csv('{work}/BACI_{hs}_Y*.csv',header=true,"
        "columns={'t':'INTEGER','i':'INTEGER','j':'INTEGER','k':'VARCHAR','v':'VARCHAR','q':'VARCHAR'})"
    )


def load(con: duckdb.DuckDBPyConnection, src: str) -> None:
    """В архиве у чисел три знака после запятой. Складываем их точно, иначе округление сумм зависит от порядка строк."""
    con.execute(
        f"""create table b as
        select (t-{BASE_YEAR})::utinyint t, i::usmallint i, j::usmallint j, k::integer k,
               (k::integer//10000)::utinyint h, v, q
        from ({src}) where v is not null"""
    )


def put(con, sql: str, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    con.execute(f"copy ({sql}) to '{path}' (format parquet, compression zstd, compression_level 12, row_group_size 1000000)")


def slices(con, out: Path, focus: dict[int, str], names: dict[int, str]) -> int:
    """Режет торговлю выбранных стран. Стоимость в тысячах долларов, вес в тоннах.

    У части записей BACI веса нет. Цену килограмма считают только по записям с весом, поэтому их стоимость
    лежит отдельно: w со стоимостью и q с весом относятся к одним и тем же записям, u это стоимость остальных.
    Ничего не округляем и мелкие потоки не выбрасываем: иначе число товаров и цены зависели бы от того, из какого куска их взяли.
    """
    count = 0
    for code, iso in focus.items():
        for flow, me, other in (("x", "i", "j"), ("m", "j", "i")):
            root = out / "f" / iso / flow
            con.execute(f"create or replace temp table s as select k,h,t,{other} p,v,q from b where {me}={code}")
            put(con, "select k,t,sum(v)::float v,count(*)::usmallint n from s group by all order by k,t", root / "products.parquet")
            put(
                con,
                """select k,t,coalesce(sum(v) filter(where q>0),0)::float w,coalesce(sum(q),0)::float q,coalesce(sum(v) filter(where q is null or q=0),0)::float u
                from s group by all order by k,t""",
                root / "weights.parquet",
            )
            put(con, "select p,t,sum(v)::float v,count(*)::integer n from s group by all order by p,t", root / "partners.parquet")
            put(con, "select p,h,t,sum(v)::float v,count(*)::usmallint n from s group by all order by h,p,t", root / "partners-hs2.parquet")
            count += 4
            for (h,) in con.execute("select distinct h from s order by 1").fetchall():
                put(con, f"select k,p,t,v::float v from s where h={h} order by k,p,t", root / "h" / f"{h:02d}.parquet")
                count += 1
            for (p,) in con.execute("select distinct p from s order by 1").fetchall():
                put(con, f"select k,t,v::float v,coalesce(q,0)::float q from s where p={p} order by k,t", root / "p" / f"{names[p]}.parquet")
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
    put(con, "select k,t,sum(v)::float v from b group by all order by k,t", out / "w" / "products.parquet")
    put(con, "select i,h,t,sum(v)::float v from b group by all order by h,i,t", out / "w" / "exporters-hs2.parquet")
    put(con, "select j,h,t,sum(v)::float v from b group by all order by h,j,t", out / "w" / "importers-hs2.parquet")
    for y in years:
        put(con, f"select i,j,{broad_case(broad)} g,sum(v)::float v from b where t={y - BASE_YEAR} group by all order by i,j,g", out / "w" / "matrix" / f"{y}.parquet")
    return 3 + len(years)


def everyone(con, out: Path, names: dict[int, str], years: list[int], broad: list[dict]) -> int:
    """Все страны мира: товары по четырём знакам и партнёры по укрупнённым группам. Хватает для RCA, сложности и доли на рынке."""
    con.execute(
        """create or replace temp table c4 as
        select c, k4, t, sum(x)::decimal(18,3) x, sum(m)::decimal(18,3) m from (
          select i c, (k//100)::usmallint k4, t, v x, 0 m from b union all select j, (k//100)::usmallint, t, 0, v from b
        ) group by all"""
    )
    cases = broad_case(broad)
    con.execute(
        f"""create or replace temp table cp as
        select c, p, g, t, sum(x)::decimal(18,3) x, sum(m)::decimal(18,3) m from (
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
        select s.c, s.t, 1e4*sum(sx*sx order by s.k4) hxk, 1e4*sum(sm*sm order by s.k4) hmk,
               ln(any_value(wt.n)) + sum(case when sx>0 then sx*ln(sx) end order by s.k4) txk,
               count(*) filter(where sx/(wk.w/wt.w)>=1) dxk,
               1-sum(abs(s.x-s.m))/nullif(sum(s.x+s.m),0) glw
        from s join wt using (t) left join wk on wk.k4=s.k4 and wk.t=s.t group by s.c, s.t"""
    )
    con.execute("create or replace temp table six as select c,t,count(*) nxk from (select i c,k,t,sum(v) v from b group by all having sum(v)>=1) group by all")

    people = read_json(DATA / "wb" / "SP.POP.TOTL.json")
    con.execute("create or replace temp table eci (c usmallint, t utinyint, eci double)")
    for y in years:
        t = y - BASE_YEAR
        got = con.execute(f"select c,k4,x::double x from c4 where t={t} and x>0 order by c,k4").fetchnumpy()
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
    con.execute(f"create or replace temp table alt as select (t-{BASE_YEAR})::utinyint t,i::integer i,j::integer j,sum(v) v from ({src}) group by all")
    for code, iso in focus.items():
        for flow, me, other in (("x", "i", "j"), ("m", "j", "i")):
            put(con, f"select {other}::usmallint p,t,round(v)::integer v from alt where {me}={code} and v>=0.5 order by p,t", out / "f" / iso / flow / "partners-hs17.parquet")
    return 2 * len(focus)


def validate(con, years: list[int], focus: dict[int, str], names: dict[int, str]) -> dict:
    """Сломанную выгрузку отсекаем здесь: сайт останется на прошлой версии."""
    rows, negative, own = con.execute("select count(*), count(*) filter(where v<0), count(*) filter(where i=j) from b").fetchone()
    ensure(rows > FEW_ROWS, f"в BACI всего {money(rows)} строк, обычно больше 100 млн")
    ensure(negative == 0, f"в BACI {negative} отрицательных стоимостей")
    # Такое уже бывало в версии 202401, CEPII исправил её версией 202401b
    ensure(own == 0, f"в BACI {money(own)} строк торговли страны с самой собой")
    twice = con.execute("select count(*) from (select 1 from b group by t,i,j,k having count(*)>1)").fetchone()[0]
    ensure(twice == 0, f"в BACI {money(twice)} повторяющихся строк")
    codes = {r[0] for r in con.execute("select distinct i from b union select distinct j from b").fetchall()}
    ensure(codes <= set(names), f"в BACI новые коды стран: {sorted(codes - set(names))}. Добавьте их в pipeline/refs/countries.csv")
    with open(REFS / "hs12_codes.csv", encoding="utf-8", newline="") as f:
        goods = {int(r["code"]) for r in csv.DictReader(f)}
    strange = {r[0] for r in con.execute("select distinct k from b").fetchall()} - goods
    ensure(not strange, f"в BACI товары, которых нет в справочнике: {sorted(strange)[:10]}. Добавьте их в pipeline/refs/hs12_codes.csv")
    ensure(years == list(range(BASE_YEAR, years[-1] + 1)), f"годы идут с пропуском: {years}")
    totals = {y + BASE_YEAR: v for y, v in con.execute("select t, sum(v)/1e6 from b group by t order by t").fetchall()}
    for y, v in totals.items():
        ensure(12_000 < v < 45_000, f"мировая торговля за {y} год {money(v)} млрд $, такого не бывает")
    have = {r[0] for r in con.execute(f"select distinct i from b where t={years[-1] - BASE_YEAR}").fetchall()}
    lost = [iso for c, iso in focus.items() if c not in have]
    ensure(not lost, f"в последнем году нет экспорта стран: {', '.join(lost)}")
    return {"rows": rows, "worldBn": {str(y): round(v, 1) for y, v in totals.items()}}


def compare(con, old: Path, fresh: Path, focus: dict[int, str], names: dict[int, str]) -> None:
    """Новая версия против той, что на сайте. Два последних года старой версии CEPII дополняет, остальные меняются слабо."""
    was, now = read_json(old / "meta.json"), read_json(fresh / "meta.json")
    ensure(now["years"][1] >= was["years"][1], f"последний год {now['years'][1]}, на сайте уже есть {was['years'][1]}")
    settled = [y for y in range(was["years"][0], was["years"][1] - 1)]
    bad = moved({y: was["worldBn"][str(y)] for y in settled}, {y: now["worldBn"][str(y)] for y in settled}, WORLD_SHIFT)
    ensure(not bad, f"мировая торговля за {bad} изменилась больше чем на {WORLD_SHIFT:.0%}")

    def sums(folder: Path) -> dict[tuple[int, int, str], float]:
        table = f"read_parquet('{folder}/w/panel.parquet')"
        return {(c, t + BASE_YEAR, f): v for c, t, x, m in con.execute(f"select c,t,x,m from {table}").fetchall() for f, v in (("экспорт", x), ("импорт", m))}

    before, after = sums(old), sums(fresh)
    big = {k: v for k, v in before.items() if k[1] in settled and v >= 1e6}
    gone = sorted({names[c] for c, y, f in big if (c, y, f) not in after})
    ensure(not gone, f"пропали страны: {', '.join(gone)}")
    many = moved(big, after, COUNTRY_SHIFT)
    shifted = [k for k in many if k[0] in focus]
    ensure(not shifted, "сильно изменились старые годы: " + "; ".join(f"{names[c]}, {f} {y}: было {before[c, y, f] / 1e6:.1f}, стало {after[c, y, f] / 1e6:.1f} млрд $" for c, y, f in shifted[:6]))
    ensure(len(many) <= len(big) * 0.01, f"старые годы сильно изменились сразу у многих стран: {len(many)} чисел из {len(big)}")


def build(version: str, url: str, out: Path, old: Path | None, memory: str = "10GB") -> None:
    """Архивы CEPII -> готовые куски в папке out."""
    groups = read_json(REFS / "groups.json")
    names = countries()
    focus = {c: iso for c, iso in names.items() if iso in groups["focus"]}
    url = url.replace("{v}", version)
    out.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="baci-", dir=out.parent) as tmp:
        work = Path(tmp)
        con = duckdb.connect(str(work / "b.duckdb"))
        con.execute(f"set memory_limit='{memory}'; set temp_directory='{work}/tmp'")
        load(con, rows_from(url, "HS12", work))
        for f in work.glob("*.csv"):
            f.unlink()
        years = [r[0] + BASE_YEAR for r in con.execute("select distinct t from b order by 1").fetchall()]
        facts = validate(con, years, focus, names)

        # Режем в соседнюю папку и подменяем в самом конце: недоделанных кусков никто не увидит
        fresh = work / "fresh"
        files = slices(con, fresh, focus, names) + world(con, fresh, years, groups["broad"]) + everyone(con, fresh, names, years, groups["broad"])
        files += panel(con, fresh, years, names)
        files += other_codes(con, rows_from(url, "HS17", work), fresh, focus)
        meta = {
            "version": version,
            "released": published(url.format(hs="HS12")),
            "hs": "HS2012",
            "years": [years[0], years[-1]],
            "baseYear": BASE_YEAR,
            "unit": "тыс. долларов США, вес в тоннах",
            "files": files,
            "bytes": sum(f.stat().st_size for f in fresh.rglob("*.parquet")),
            "built": today(),
            **facts,
        }
        write_json(fresh / "meta.json", meta)
        if old:
            compare(con, old, fresh, focus, names)
        if out.exists():
            os.rename(out, work / "replaced")
        os.rename(fresh, out)
        print(f"BACI {version}: {money(meta['rows'])} строк, {files} файлов, {meta['bytes'] / 1e6:.0f} МБ")


def last_build(pointer: dict) -> Path | None:
    """Куски, которые сейчас на сайте: с ними сверяем новую версию."""
    if not pointer or os.environ.get("ACCEPT") == "true":
        return None
    tar, out = BUILD / "old.tar", BUILD / "old"
    BUILD.mkdir(exist_ok=True)
    download(f"{RELEASES}/{pointer['tag']}/{pointer['asset']}", tar)
    with tarfile.open(tar) as t:
        t.extractall(out, filter="data")
    tar.unlink()
    return out


def update() -> bool:
    have = read_json(POINTER, {})
    current = have.get("version", "")
    seen = read_json(DATA / "sources.json")["sources"].get("baci", {}).get("released", "")
    version, url = uploaded_version(), f"{RELEASES}/manual-baci/BACI_{{hs}}_V{{v}}.zip"
    if version <= current:
        version, url = latest_version(), FILE
    # Под тем же номером CEPII тоже перевыкладывает: это видно по дате файла
    fresh = version > current or (version == current and published(url.format(hs="HS12", v=version)) > seen)
    if not fresh and os.environ.get("FORCE") != "true":
        update_passport("baci")
        print(f"BACI: новее {current} ничего нет")
        return False
    build(version, url, BUILD / "baci", last_build(have))
    meta = read_json(BUILD / "baci" / "meta.json")
    update_passport("baci", version=version, released=meta["released"], period=[str(y) for y in meta["years"]], records=meta["rows"])
    return True


def point(tar: Path, tag: str) -> None:
    """Указатель на готовые куски: по нему публикация находит архив и сверяет его контрольную сумму."""
    with tarfile.open(tar) as t:
        meta = json.load(t.extractfile("meta.json"))
    with open(tar, "rb") as f:
        sha = hashlib.file_digest(f, "sha256").hexdigest()
    write_json(POINTER, {"version": meta["version"], "tag": tag, "asset": tar.name, "sha256": sha, "bytes": tar.stat().st_size, "built": meta["built"]}, compact=False)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--point", type=Path)
    ap.add_argument("--tag")
    ap.add_argument("--zips", type=Path)
    ap.add_argument("--version")
    ap.add_argument("--out", type=Path)
    ap.add_argument("--old", type=Path, help="прошлая сборка для сверки")
    a = ap.parse_args()
    if a.point:
        point(a.point, a.tag)
    else:
        build(a.version, f"file://{a.zips.resolve()}/BACI_{{hs}}_V{{v}}.zip", a.out, a.old)


if __name__ == "__main__":
    main()
