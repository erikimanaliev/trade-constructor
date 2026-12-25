"""Сверка моделей сайта с независимым расчётом.

Выборки собираются заново из исходных файлов (BACI, CEPII Gravity, Всемирный банк, ЦБ, EIA), код движка не используется.
Оценки считают pyfixest, linearmodels и statsmodels. Потом запускается код для Python, который сайт отдаёт человеку:
он должен дать те же числа, что и сайт.

    npx tsx scripts/dump-models.ts out/
    python pipeline/crosscheck/model_check.py --out out/ --baci HS12.parquet --gravity g2012.parquet
"""
import argparse
import json
import math
import subprocess
import sys
from functools import cache
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd
import pyfixest as pf

ROOT = Path(__file__).resolve().parents[2]
ap = argparse.ArgumentParser()
ap.add_argument("--out", required=True, type=Path)
ap.add_argument("--baci", required=True)
ap.add_argument("--gravity", required=True)
ap.add_argument("--only", nargs="*", default=[])
ap.add_argument("--no-code", action="store_true", help="не запускать сгенерированный код")
a = ap.parse_args()

con = duckdb.connect()
bad: list[str] = []
done = 0


def rel(x, y):
    """Наибольшее относительное отклонение. Пропуск или бесконечность только с одной стороны это расхождение, а не «нечего сравнивать»."""
    x, y = np.asarray(x, float), np.asarray(y, float)
    if x.shape != y.shape:
        return math.inf
    if not x.size:
        return 0.0
    odd = ~(np.isfinite(x) & np.isfinite(y))
    if odd.any() and not np.array_equal(x[odd], y[odd], equal_nan=True):
        return math.inf
    return float(np.max(np.abs(x - y)[~odd] / np.maximum(np.abs(x[~odd]), 1e-9), initial=0.0))


def same(name, mine, site, tol):
    """mine: независимый расчёт, site: сайт"""
    global done
    done += 1
    d = rel(mine, site)
    ok = d <= tol
    print(f"  {'совпало   ' if ok else 'РАСХОДИТСЯ'} {name}: отклонение {d:.1e}")
    if not ok:
        bad.append(name)
        print("     проверка:", np.round(np.ravel(mine)[:8], 6), "\n     сайт:    ", np.round(np.ravel(np.asarray(site, float))[:8], 6))
    return ok


# ---------- исходные данные ----------
CODES = pd.read_csv(ROOT / "pipeline/refs/countries.csv", dtype=str)[["code", "iso3"]].assign(code=lambda d: d.code.astype(int))
CIS = "RUS KAZ BLR UZB KGZ TJK TKM ARM AZE MDA".split()
USSR = CIS + "UKR GEO EST LVA LTU".split()


@cache
def wb(code: str) -> pd.DataFrame:
    d = json.load(open(ROOT / f"data/wb/{code}.json"))
    rows = [(i, d["from"] + k, x) for i, v in d["v"].items() for k, x in enumerate(v) if x is not None]
    return pd.DataFrame(rows, columns=["iso", "year", "x"])


@cache
def flows() -> pd.DataFrame:
    """Торговля пар по исходным строкам BACI, тыс. долларов"""
    d = con.execute(f"select t::int as year, i::int i, j::int j, sum(v) v from read_parquet('{a.baci}') group by all").df()
    iso = CODES.set_index("code").iso3
    return d.assign(o=d.i.map(iso), d=d.j.map(iso)).dropna(subset=["o", "d"])[["year", "o", "d", "v"]]


@cache
def cepii() -> pd.DataFrame:
    """Одна строка на пару: признаки 2021 года, как в методике сайта; соглашения, ВТО и ЕС по годам отдельно"""
    return con.execute(f"""select year::int as year, iso3_o o, iso3_d d, dist::double dist, contig::int contig, comlang_off::int lang, comlang_ethno::int lang9,
        coalesce(col_dep_ever::int,0) colony, comcol::int comcol, coalesce(sibling_ever::int,0) sibling, comrelig::double relig,
        case when legal_new_o is null or legal_new_d is null then null else comleg_posttrans::int end legal,
        distw_harmonic::double distw, fta_wto::int fta, wto_o::int wto_o, wto_d::int wto_d, eu_o::int eu_o, eu_d::int eu_d
        from read_parquet('{a.gravity}') where country_exists_o='1' and country_exists_d='1' and iso3_o<>iso3_d and year::int between 2012 and 2021""").df()


TOLD = json.load(open(ROOT / "data/refs/reporting.json"))
# отчётов в кодах старше HS2012 в этой версии BACI нет
REPORTED = {int(y): set(v) - set(TOLD["old"].get(y, [])) for y, v in TOLD["years"].items()}


def pairs(first: int, last: int) -> pd.DataFrame:
    """Все пары стран по годам: торговля, признаки, ВВП. Пары, о которых никто не отчитался, выброшены."""
    known = set(CODES.iso3)
    g = cepii()
    st = g[(g.year == 2021) & g.dist.notna() & g.o.isin(known) & g.d.isin(known)].drop(columns=["year", "fta", "wto_o", "wto_d", "eu_o", "eu_d"])
    years = pd.DataFrame({"year": range(first, last + 1)})
    p = st.merge(years, how="cross")
    p = p.merge(flows(), how="left", on=["year", "o", "d"])
    p["v"] = p.v.fillna(0.0)
    code = CODES.set_index("iso3").code
    rep = {(y, i) for y in range(first, last + 1) for i in code.index if code[i] in REPORTED[y]}
    ok = np.fromiter(((y, o) in rep or (y, d) in rep for y, o, d in zip(p.year, p.o, p.d)), bool, len(p))
    p = p[ok | (p.v > 0)].copy()
    # соглашения известны по 2021 год, дальше держится последнее значение
    y21 = p.year.clip(upper=2021)
    f = g.set_index(["year", "o", "d"]).fta
    p["fta"] = f.reindex(pd.MultiIndex.from_arrays([y21, p.o, p.d])).fillna(0).to_numpy()
    club = pd.concat([g[["year", "o", "wto_o", "eu_o"]].rename(columns={"o": "iso", "wto_o": "wto", "eu_o": "eu"}), g[["year", "d", "wto_d", "eu_d"]].rename(columns={"d": "iso", "wto_d": "wto", "eu_d": "eu"})])
    club = club.groupby(["iso", "year"])[["wto", "eu"]].max()
    for c in ("wto", "eu"):
        s = club[c]
        one = lambda side: s.reindex(pd.MultiIndex.from_arrays([p[side], y21])).fillna(0).to_numpy()
        p[c] = one("o") * one("d")
        if c == "wto":
            # Коморы и Восточный Тимор вступили в августе 2024 года
            new = lambda side: np.where(p[side].isin(["COM", "TLS"]) & (p.year >= 2024), 1, one(side))
            p[c] = new("o") * new("d")
    inside = lambda side, l: p[side].isin(l)
    p["cis"] = (inside("o", CIS) & inside("d", CIS)).astype(int)
    p["exussr"] = (inside("o", USSR) & inside("d", USSR)).astype(int)
    three, five = ["RUS", "BLR", "KAZ"], ["RUS", "BLR", "KAZ", "ARM", "KGZ"]
    p["eaeu"] = np.where(p.year >= 2015, inside("o", five) & inside("d", five), inside("o", three) & inside("d", three)).astype(int)
    for name, c in (("gdp", "NY.GDP.MKTP.CD"), ("gdppc", "NY.GDP.PCAP.CD"), ("pop", "SP.POP.TOTL")):
        s = wb(c).set_index(["iso", "year"]).x
        for side, suffix in (("o", "o"), ("d", "d")):
            p[f"{name}_{suffix}"] = s.reindex(pd.MultiIndex.from_arrays([p[side], p.year])).to_numpy()
    # номера групп для эффектов и кластеров
    p["pair"], p["oy"], p["dy"] = (pd.factorize(x)[0] for x in (p.o + p.d, p.o + p.year.astype(str), p.d + p.year.astype(str)))
    p["fo"], p["fd"] = pd.factorize(p.o)[0], pd.factorize(p.d)[0]
    for c in ("v", "dist", "distw", "gdp_o", "gdp_d", "gdppc_o", "gdppc_d", "pop_o", "pop_d"):
        with np.errstate(divide="ignore"):
            p[f"ln_{c}"] = np.log(p[c].astype(float).where(p[c] > 0))
    return p.reset_index(drop=True)


TIGHT = pf.LsmrDemeaner(fixef_atol=1e-12, fixef_btol=1e-12, fixef_maxiter=100_000)


def ols(fml, d, vcov):
    return pf.feols(fml, d, vcov=vcov, demeaner=TIGHT)


def ppml(fml, d, vcov):
    # С эффектом пары LSMR не сходится и за десять минут, поочерёдные средние за секунды
    pair = "pair" in fml.split("|")[-1]
    return pf.fepois(fml, d, vcov=vcov, iwls_tol=1e-9 if pair else 1e-11, iwls_maxiter=100, demeaner=pf.MapDemeaner(fixef_tol=1e-9, fixef_maxiter=100_000) if pair else TIGHT)


# ---------- сравнение таблиц ----------
def load(name):
    return json.load(open(a.out / f"{name}.json"))


def compare(name, site_col, m, rename, tol=2e-6, tol_se=5e-5):
    """m: модель pyfixest, rename: имя сайта -> имя в проверке"""
    co = m.coef()
    se = m.se()
    s = {c["name"]: c for c in site_col["coefs"]}
    keys = [k for k in s if rename.get(k, k) in co.index]
    missing = [k for k in s if rename.get(k, k) not in co.index]
    back = {rename.get(k, k) for k in s}
    if extra := [k for k in co.index if k not in back]:
        bad.append(f"{name}: нет на сайте {extra}")
        print("  НЕТ НА САЙТЕ", extra)
    if missing:
        bad.append(f"{name}: нет в проверке {missing}")
        print("  НЕТ В ПРОВЕРКЕ", missing, list(co.index))
    same(f"{name}: коэффициенты", [co[rename.get(k, k)] for k in keys], [s[k]["beta"] for k in keys], tol)
    same(f"{name}: ошибки", [se[rename.get(k, k)] for k in keys], [s[k]["se"] for k in keys], tol_se)
    same(f"{name}: число наблюдений", [m._N], [site_col["n"]], 0)


CONST = {"const": "Intercept", "ln_trade": "ln_v", "trade": "v"}


def check_gravity2019():
    d = pairs(2019, 2019)
    c = load("gravity2019")["out"]["model"]["cols"]
    x = "ln_dist + contig + lang + colony + fta + exussr"
    compare("гравитация 2019, МНК", c[0], ols(f"ln_v ~ ln_gdp_o + ln_gdp_d + {x}", d, "HC1"), CONST)
    compare("гравитация 2019, PPML", c[1], ppml(f"v ~ ln_gdp_o + ln_gdp_d + {x}", d, "HC1"), CONST)
    compare("гравитация 2019, МНК с эффектами", c[2], ols(f"ln_v ~ {x} | fo + fd", d, {"CRV1": "fo+fd"}), CONST)
    compare("гравитация 2019, PPML с эффектами", c[3], ppml(f"v ~ {x} | fo + fd", d, {"CRV1": "fo+fd"}), CONST)


def check_gravityPanel():
    d = pairs(2012, 2024)
    c = load("gravityPanel")["out"]["model"]["cols"]
    x = "ln_dist + contig + lang + colony + fta + exussr + eaeu + wto"
    compare("гравитация 2012-2024, МНК, три набора эффектов", c[1], ols("ln_v ~ fta + eaeu + wto | oy + dy + pair", d, {"CRV1": "pair"}), CONST)
    compare("гравитация 2012-2024, PPML, экспортёр-год и импортёр-год", c[0], ppml(f"v ~ {x} | oy + dy", d, {"CRV1": "pair"}), CONST, 1e-5, 1e-4)
    compare("гравитация 2012-2024, PPML, три набора эффектов", c[2], ppml("v ~ fta + eaeu + wto | oy + dy + pair", d, {"CRV1": "pair"}), CONST, 1e-5, 1e-4)


def check_chinaCis():
    d = pairs(2015, 2024)
    treat = (d.o == "CHN") & d.d.isin(CIS)
    d["event"] = (treat & (d.year >= 2022)).astype(int)
    site = load("chinaCis")["out"]["model"]
    c = site["cols"]
    compare("Китай и СНГ, МНК", c[0], ols("ln_v ~ event | oy + dy + pair", d, {"CRV1": "pair"}), CONST)
    compare("Китай и СНГ, PPML", c[1], ppml("v ~ event | oy + dy + pair", d, {"CRV1": "pair"}), CONST, 1e-5, 1e-4)
    ys = [y for y in range(2015, 2025) if y != 2021]
    for y in ys:
        d[f"y{y}"] = (treat & (d.year == y)).astype(int)
    m = ppml("v ~ " + " + ".join(f"y{y}" for y in ys) + " | oy + dy + pair", d, {"CRV1": "pair"})
    path = site["paths"][0]
    b = m.coef()
    ci = m.confint()
    at = [path["x"].index(str(y)) for y in ys]
    same("Китай и СНГ по годам: точки", [100 * math.expm1(b[f"y{y}"]) for y in ys], [path["y"][k] for k in at], 1e-4)
    same("Китай и СНГ по годам: границы", [100 * math.expm1(ci.loc[f"y{y}"].iloc[0]) for y in ys], [path["lo"][k] for k in at], 1e-3)
    pre = [f"y{y}" for y in ys if y < 2021]
    idx = [list(b.index).index(k) for k in pre]
    V = m._vcov[np.ix_(idx, idx)]
    w = float(b[pre].to_numpy() @ np.linalg.solve(V, b[pre].to_numpy()))
    same("Китай и СНГ: проверка до события, хи-квадрат", [w], [next(t for t in site["tests"] if t["id"] == "pretrend")["stat"]], 1e-3)


def run_code(name):
    """Код для Python, который видит человек: запускаем в отдельной папке рядом с выгруженной таблицей"""
    f = a.out / f"{name}.py"
    if not f.exists() or not f.read_text().strip():
        return
    r = subprocess.run([sys.executable, "-I", f.name], cwd=a.out, capture_output=True, text=True, timeout=3600)
    if r.returncode:
        bad.append(f"{name}: код не запустился")
        print("  КОД НЕ РАБОТАЕТ\n", r.stderr[-1500:])
        return
    print("  код для Python выполнен")
    (a.out / f"{name}.py.txt").write_text(r.stdout)


CHECKS = {k[6:]: v for k, v in list(globals().items()) if k.startswith("check_")}
for name, f in CHECKS.items():
    if a.only and name not in a.only:
        continue
    if not (a.out / f"{name}.json").exists():
        print(f"{name}: нет выгрузки сайта, пропуск")
        continue
    print(name)
    f()
    if not a.no_code:
        run_code(name)

print(f"\nПроверено {done}, расхождений {len(bad)}")
for b in bad:
    print("  -", b)
sys.exit(1 if bad else 0)
