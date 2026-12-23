"""Эталон для проверки расчётов сайта: те же задачи решает statsmodels и scipy.

    python pipeline/crosscheck/stats_fixtures.py > tests/fixtures/stats.json
"""
import json

import numpy as np
import statsmodels.api as sm
from scipy import stats

rng = np.random.default_rng(7)
n, a, b = 90, 10, 9
i = np.repeat(np.arange(a), b)
j = np.tile(np.arange(b), a)
x1 = np.round(rng.normal(8, 1, n), 4)
x2 = (rng.random(n) < 0.3).astype(float)
mu = np.exp(1.2 - 0.5 * (x1 - 8) + 0.6 * x2 + rng.normal(0, 0.5, a)[i] + rng.normal(0, 0.5, b)[j])
y = np.round(mu * np.exp(rng.normal(0, 0.4, n)), 4)
yz = np.where(rng.random(n) < 0.12, 0, y)
ly = np.log(y)
X = np.column_stack([np.ones(n), x1, x2])
D = np.column_stack([X] + [(i == k).astype(float) for k in range(1, a)] + [(j == k).astype(float) for k in range(1, b)])


def pack(r, k=3, drop=0):
    ci = r.conf_int()
    return {"beta": r.params[drop:k].tolist(), "se": r.bse[drop:k].tolist(), "p": r.pvalues[drop:k].tolist(), "ci": np.asarray(ci)[drop:k].tolist()}


def pack_glm(r, k=3, drop=0):
    """У GLM в statsmodels ковариация «HC1» совпадает с HC0, поправку n/(n-k) вносим сами."""
    f = np.sqrt(n / (n - len(r.params)))
    return {"beta": r.params[drop:k].tolist(), "se": (r.bse[drop:k] * f).tolist()}


plain = sm.OLS(ly, X).fit(cov_type="HC1", use_t=True)
fe = sm.OLS(ly, D).fit(cov_type="HC1", use_t=True)
pois = sm.GLM(yz, X, family=sm.families.Poisson()).fit(cov_type="HC1", tol=1e-12)
poisfe = sm.GLM(yz, D, family=sm.families.Poisson()).fit(cov_type="HC1", tol=1e-12, maxiter=200)

assert np.allclose(pois.bse, sm.GLM(yz, X, family=sm.families.Poisson()).fit(cov_type="HC0", tol=1e-12).bse)

print(json.dumps({
    "data": {"i": i.tolist(), "j": j.tolist(), "x1": x1.tolist(), "x2": x2.tolist(), "y": y.tolist(), "yz": yz.tolist()},
    "ols": {**pack(plain), "r2": plain.rsquared, "adj": plain.rsquared_adj},
    "olsFe": {**pack(fe, drop=1), "r2": fe.rsquared},
    "ppml": {**pack_glm(pois), "mu": pois.mu[:5].tolist()},
    "ppmlFe": {**pack_glm(poisfe, drop=1), "mu": poisfe.mu[:5].tolist()},
    "normalCdf": [[z, stats.norm.cdf(z)] for z in (-3.5, -1.96, -0.3, 0, 0.7, 2.5, 6)],
    "tTwoSided": [[t, df, 2 * stats.t.sf(abs(t), df)] for t, df in ((2.0, 5), (1.96, 1000), (0.5, 3), (4.2, 30), (12.0, 87), (1.0, 1))],
    "tQuantile": [[df, stats.t.ppf(0.975, df)] for df in (1, 5, 30, 87, 1000, 37000)],
}, indent=1))
