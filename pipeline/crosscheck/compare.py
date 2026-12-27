"""Сверка движка сайта с независимым расчётом: DuckDB и statsmodels по исходным строкам BACI.

    npx tsx scripts/crosscheck.ts > site.json
    python pipeline/crosscheck/compare.py --baci BACI_HS12.parquet --site site.json
"""
import argparse
import json
import sys
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd
import statsmodels.api as sm

ROOT = Path(__file__).resolve().parents[2]
ap = argparse.ArgumentParser()
ap.add_argument("--baci", required=True, help="parquet с полями t,i,j,k,v,q или маска csv")
ap.add_argument("--site", required=True)
ap.add_argument("--fast", action="store_true", help="без моделей с фиксированными эффектами")
a = ap.parse_args()
site = json.load(open(a.site))
con = duckdb.connect()
con.execute(f"create view b as select t,i,j,k,v,q from read_parquet('{a.baci}')")
Y = list(range(2012, 2025))
bad = []
done = 0


def same(name, mine, theirs, tol, floor=1e-9):
    """Сайт хранит тысячи долларов без копеек, поэтому допускаем малое относительное расхождение."""
    global done
    m, t = np.asarray(mine, float), np.asarray([np.nan if x is None else x for x in np.ravel(theirs)], float)
    d = np.nanmax(np.abs(m - t) / np.maximum(np.abs(m), floor)) if len(m) else 0
    ok = m.shape == t.shape and np.array_equal(np.isnan(m), np.isnan(t)) and d <= tol
    done += 1
    print(("совпало   " if ok else "РАСХОДИТСЯ"), name, f"макс. отклонение {d:.2e}")
    if not ok:
        bad.append(name)
        print("   мы   ", m[:6], "\n   сайт ", t[:6])


def series(sql, col="v"):
    d = con.execute(sql).df().set_index("t")[col]
    return [d.get(y, np.nan) for y in Y]


same("доля Китая в импорте России", series("select t, 100*sum(v) filter(where i=156)/sum(v) v from b where j=643 group by t"), site["shareChnInRusImports"], 2e-4)
hhi = "select t, 10000*sum((v/tot)*(v/tot)) v from (select t,{g} g,sum(v) v, sum(sum(v)) over(partition by t) tot from b where {w} group by 1,2) group by t"
same("HHI импорта России по странам", series(hhi.format(g="i", w="j=643")), site["hhiRusImportsPartners"], 5e-4)
same("HHI экспорта Казахстана по позициям", series(hhi.format(g="substr(k,1,4)", w="i=398")), site["hhiKazExportsHs4"], 5e-4)

rca = """with x as (select t,substr(k,1,{n}) k,sum(v) v from b where i={i} and {w} group by 1,2),
 w as (select t,substr(k,1,{n}) k,sum(v) v from b where {w} group by 1,2),
 xt as (select t,sum(v) s from x group by 1), wt as (select t,sum(v) s from w group by 1)
 select x.t,x.k,(x.v/xt.s)/(w.v/wt.s) r from x join w using(t,k) join xt using(t) join wt using(t)"""
d = con.execute(rca.format(n=4, i=398, w="true")).df()
for k, v in site["rcaKaz"].items():
    s = d[d.k == k].set_index("t").r
    same(f"RCA Казахстана, {k}", [s.get(y, 0) for y in Y], v, 3e-3)
d = con.execute(rca.format(n=6, i=860, w="substr(k,1,2) not in ('27','71')")).df()
for k, v in site["rcaUzbNoFuelGold"].items():
    s = d[d.k == k].set_index("t").r
    same(f"RCA Узбекистана без топлива и золота, {k}", [s.get(y, 0) for y in Y], [x or 0 for x in v], 3e-3)
for iso, code in {"RUS": 643, "KAZ": 398, "KGZ": 417, "BEL": 56}.items():
    same(f"легковые автомобили из Китая, {iso}", series(f"select t,sum(v) v from b where i=156 and j={code} and substr(k,1,4)='8703' group by t"), site["chnCarsTo"][iso], 5e-4, floor=1000)
t = series("select t,sum(v) v from b where i=398 group by t")
same("среднегодовой рост экспорта Казахстана", [((t[12] / t[0]) ** (1 / 12) - 1) * 100], [site["cagrKazExports"]], 1e-4)

for iso, code in {"KGZ": 417, "KAZ": 398, "UZB": 860, "ARM": 51}.items():
    d = con.execute(f"""with a as (select k, coalesce(sum(v) filter(where t between 2019 and 2021),0)/3 a0, coalesce(sum(v) filter(where t between 2022 and 2024),0)/3 a1 from b where i=156 and j={code} group by k),
      c as (select k, coalesce(sum(v) filter(where t between 2019 and 2021),0)/3 b0, coalesce(sum(v) filter(where t between 2022 and 2024),0)/3 b1 from b where i={code} and j=643 group by k)
      select k, coalesce(a0,0) a0, coalesce(a1,0) a1, coalesce(b0,0) b0, coalesce(b1,0) b1 from a full join c using(k)""").df()
    m = np.minimum(d.a1 - d.a0, d.b1 - d.b0).clip(lower=0)
    f = ((m > 0) & (d.b1 >= 1000) & (d.a1 >= 2 * d.a0) & (d.b1 >= 2 * d.b0) & (d.a1 >= d.b1)).sum()
    c = site[f"corridor{iso}"]
    same(f"коридор {iso}: совпавший прирост, прирост ввоза, прирост вывоза, отмеченных товаров",
         [m.sum(), (d.a1 - d.a0).sum(), (d.b1 - d.b0).sum(), f], [c["matched"], c["intoGrowth"], c["outGrowth"], c["flagged"]], 2e-3)

# Гравитация 2019
gdp = json.load(open(ROOT / "data/wb/NY.GDP.MKTP.CD.json"))
told = json.load(open(ROOT / "data/refs/reporting.json"))
rep = set(told["years"]["2019"]) - set(told["old"].get("2019", []))  # отчётов в старых кодах в BACI HS2012 нет
ref = json.load(open(ROOT / "data/refs/countries.json"))
code = {c["i"]: c["c"] for c in ref["countries"]}
ex = {code[i] for g in ref["groups"] if g["id"] == "exussr" for i in g["members"]}
G = {code[i]: v[2019 - gdp["from"]] for i, v in gdp["v"].items() if v[2019 - gdp["from"]]}
p = pd.read_parquet(ROOT / "data/gravity/pairs.parquet").astype({"i": int, "j": int})
p = p[p.i.isin(G) & p.j.isin(G)].copy()
# Столбец fta в файле за 2021 год. Соглашения 2019 года лежат в deals: по биту на год, начиная с 1995-го
p["fta"] = (p.deals.astype("int64") // 2 ** (2019 - 1995)) % 2
f = con.execute("select i,j,sum(v) v from b where t=2019 group by 1,2").df()
p = p.merge(f, how="left", on=["i", "j"]).fillna({"v": 0})
p = p[(p.v > 0) | p.i.isin(rep) | p.j.isin(rep)].copy()
p["exussr"] = (p.i.isin(ex) & p.j.isin(ex)).astype(float)
p["go"], p["gd"], p["ld"] = np.log(p.i.map(G)), np.log(p.j.map(G)), np.log(p.dist)
cols = ["ld", "contig", "lang", "colony", "fta", "exussr"]


def check(name, res, k0, n, tol):
    s = site[name]
    fac = 1.0 if name.startswith("gravityOls") else np.sqrt(n / (n - len(res.params)))
    beta, se = np.asarray(res.params)[k0 : k0 + len(s["beta"])], np.asarray(res.bse)[k0 : k0 + len(s["beta"])] * fac
    same(f"{name}: коэффициенты", beta, s["beta"], tol)
    same(f"{name}: стандартные ошибки", se, s["se"], tol)
    same(f"{name}: число наблюдений", [n], [s["n"]], 0)


pos = p[p.v > 0]
check("gravityOls", sm.OLS(np.log(pos.v), sm.add_constant(pos[["go", "gd"] + cols].astype(float))).fit(cov_type="HC1", use_t=True), 0, len(pos), 2e-2)
check("gravityPpml", sm.GLM(p.v, sm.add_constant(p[["go", "gd"] + cols].astype(float)), family=sm.families.Poisson()).fit(cov_type="HC1", tol=1e-10), 0, len(p), 2e-2)
if not a.fast:
    def dummies(q):
        D = pd.concat([q[cols].astype(float), pd.get_dummies(q.i, prefix="i", drop_first=False), pd.get_dummies(q.j, prefix="j", drop_first=True)], axis=1).astype(float)
        return D
    check("gravityOlsFe", sm.OLS(np.log(pos.v), dummies(pos)).fit(cov_type="HC1", use_t=True), 0, len(pos), 2e-2)

print(f"\nпроверок {done}, расхождений {len(bad)}")
sys.exit(1 if bad else 0)
