"""Эталон для панельных методов (случайные эффекты, между, первые разности, Хаусман, VIF).

Python: linearmodels и statsmodels. R: plm, если передан --r. Данные придуманы, но похожи на настоящие: разное число лет,
пропуски в середине, переменная, постоянная во времени.

    python pipeline/crosscheck/panel_fixtures.py --r Rscript
"""
import argparse
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd
import statsmodels.api as sm
from linearmodels.panel import BetweenOLS, FirstDifferenceOLS, RandomEffects
from statsmodels.stats.outliers_influence import variance_inflation_factor

ROOT = Path(__file__).resolve().parents[2]
ap = argparse.ArgumentParser()
ap.add_argument("--r", default="", help="Rscript: добавить числа plm")
a = ap.parse_args()

rng = np.random.default_rng(2026)
rows = []
for c in range(30):
    alpha, z = rng.normal(0, 1), rng.normal()
    x1 = rng.normal(2, 1) + 0.7 * alpha
    for t in range(2012, 2022):
        x1 += rng.normal(0.05, 0.3)
        x2 = 0.6 * x1 + rng.normal(0, 0.5)
        rows.append((c, t, 1 + 0.8 * x1 - 0.5 * x2 + 0.4 * z + alpha + rng.normal(0, 0.4), x1, x2, z))
full = pd.DataFrame(rows, columns=["c", "t", "y", "x1", "x2", "z"])
# Неполная панель: часть стран начинается позже, у части нет лет в середине
gone = ((full.c % 3 == 0) & (full.t < 2012 + full.c % 7)) | ((full.c % 5 == 1) & (full.t.isin([2015, 2016])))
sets = {"full": full, "part": full[~gone].reset_index(drop=True)}


def pack(r):
    return {"names": list(r.params.index), "beta": r.params.tolist(), "se": r.std_errors.tolist(), "p": r.pvalues.tolist(), "n": int(r.nobs)}


cases = []
for name, d in sets.items():
    p = d.set_index(["c", "t"])
    X = sm.add_constant(p[["x1", "x2", "z"]])
    years = pd.get_dummies(p.index.get_level_values(1), drop_first=True, dtype=float).set_axis(p.index).add_prefix("year_")
    for cov, kw in [("classic", {"cov_type": "unadjusted", "debiased": True}), ("cluster", {"cov_type": "clustered", "cluster_entity": True, "debiased": True, "group_debias": True})]:
        for yr in (False, True):
            r = RandomEffects(p.y, X.join(years) if yr else X).fit(**kw)
            cases.append({"data": name, "method": "re", "years": yr, "cov": cov, "x": ["x1", "x2", "z"], "want": pack(r),
                          "su": float(np.sqrt(r.variance_decomposition["Effects"])), "se": float(np.sqrt(r.variance_decomposition["Residual"])),
                          "theta": [float(r.theta.min().iloc[0]), float(r.theta.max().iloc[0])]})
        if cov == "classic":
            cases.append({"data": name, "method": "be", "years": False, "cov": cov, "x": ["x1", "x2", "z"], "want": pack(BetweenOLS(p.y, X).fit(cov_type="unadjusted", debiased=True))})
        # Соседние годы: linearmodels берёт разность строк, поэтому разрывы убираем сами и сверяем обычным МНК
        g = d.sort_values(["c", "t"]).groupby("c")
        dd = g[["y", "x1", "x2", "t"]].diff()
        ok = dd.t == 1
        m = sm.OLS(dd.y[ok], dd.loc[ok, ["x1", "x2"]])
        r = m.fit() if cov == "classic" else m.fit(cov_type="cluster", cov_kwds={"groups": d.c[ok].to_numpy(), "use_correction": True}, use_t=True)
        cases.append({"data": name, "method": "fd", "years": False, "cov": cov, "x": ["x1", "x2"], "want": {"names": ["x1", "x2"], "beta": r.params.tolist(), "se": r.bse.tolist(), "p": r.pvalues.tolist(), "n": int(r.nobs)}})
        if name == "full":
            lm = FirstDifferenceOLS(p.y, p[["x1", "x2"]]).fit(**({"cov_type": "unadjusted", "debiased": True} if cov == "classic" else kw))
            assert np.allclose(lm.params, r.params, rtol=1e-10) and np.allclose(lm.std_errors, r.bse, rtol=1e-8), "два пакета разошлись на первых разностях"

vif = {}
for name, d in sets.items():
    X = sm.add_constant(d[["x1", "x2", "z"]]).to_numpy()
    vif[name] = [float(variance_inflation_factor(X, k)) for k in (1, 2, 3)]

out = {"data": {k: {c: v[c].tolist() for c in v} for k, v in sets.items()}, "cases": cases, "vif": vif, "plm": None}
if a.r:
    with tempfile.TemporaryDirectory() as tmp:
        for k, v in sets.items():
            v.to_csv(f"{tmp}/{k}.csv", index=False)
        raw = subprocess.run([a.r, "--vanilla", str(ROOT / "pipeline/crosscheck/panel.R"), tmp], capture_output=True, text=True, check=True).stdout
        out["plm"] = json.loads(raw)
(ROOT / "tests/fixtures/panel.json").write_text(json.dumps(out, ensure_ascii=False) + "\n")
print("записано случаев:", len(cases), "plm:", bool(a.r))
