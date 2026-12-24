"""Эталон для fit(): те же регрессии считают pyfixest, statsmodels и linearmodels.

    python pipeline/crosscheck/fit_fixtures.py > tests/fixtures/fit.json
"""
import json
import warnings

import numpy as np
import pandas as pd
import pyfixest as pf
import statsmodels.api as sm
from linearmodels.panel import PanelOLS
from scipy import stats

warnings.filterwarnings("ignore")
rng = np.random.default_rng(11)

# Восемь стран, семь лет, часть строк пропала. Одна пара и одна страна-год встречаются по разу.
rows = [(i, j, t) for t in range(7) for i in range(8) for j in range(8) if i != j and rng.random() > 0.12]
rows += [(20, 1, 3), (2, 21, 5)]
d = pd.DataFrame(rows, columns=["i", "j", "t"]).sort_values(["t", "i", "j"], ignore_index=True)
n = len(d)
d["it"], d["jt"], d["ij"] = d.i * 100 + d.t, d.j * 100 + d.t, d.i * 100 + d.j
pair = {k: v for k, v in zip(sorted(set(d.ij)), rng.normal(0, 0.6, d.ij.nunique()))}
d["x1"] = np.round(rng.normal(8, 1, n) + d.i * 0.1, 4)
d["x2"] = (rng.random(n) < 0.3).astype(float)
d["x3"] = np.round(d.ij.map(pair) + 2, 4)
d["x4"] = np.round(2 * d.x1 - d.x2, 4)
eta = 0.4 - 0.4 * (d.x1 - 8) + 0.5 * d.x2 + 0.3 * d.x3 + 0.15 * d.i - 0.1 * d.j + 0.05 * d.t
d["y"] = np.round(np.exp(eta + rng.normal(0, 0.5, n) * (1 + 0.5 * d.x2)), 4) + 0.01
d["ly"] = np.log(d.y)
d["yz"] = np.where(rng.random(n) < 0.15, 0, d.y)
# Пара 1-2 никогда не торгует, страна 3 ничего не вывозит в год 4: эти нули предсказываются точно
d["ys"] = np.where((d.ij == 102) | (d.it == 304), 0, d.yz)
# Разделение переменной: где x5 = 1, торговли нет никогда
d["x5"] = ((d.yz == 0) & (rng.random(n) < 0.5)).astype(float)

OLS = dict(demeaner=pf.MapDemeaner(fixef_tol=1e-14, fixef_maxiter=200000), collin_tol=1e-9)
POIS = dict(OLS, iwls_tol=1e-13, iwls_maxiter=200)


def pack(m, ppml):
    V, b = np.asarray(m.variance_covariance.vcov), np.asarray(m.coef())
    se, p, ci = np.asarray(m.se()), np.asarray(m.pvalue()), np.asarray(m.confint())
    if np.linalg.eigvalsh(V).min() <= 0:
        # pyfixest оставляет матрицу как есть, fixest в R обрезает её собственные числа снизу, даже если все дисперсии больше нуля: берём правило fixest
        val, vec = np.linalg.eigh(V)
        V = vec @ np.diag(np.maximum(val, 1e-16)) @ vec.T
        se = np.sqrt(np.diag(V))
        q = stats.norm if ppml else stats.t(m.variance_covariance.df_t)
        p, ci = 2 * q.sf(abs(b / se)), np.column_stack([b - q.ppf(0.975) * se, b + q.ppf(0.975) * se])
    return {
        "names": [str(x) for x in m.coef().index], "beta": b.tolist(), "se": se.tolist(), "p": p.tolist(), "ci": ci.tolist(),
        "n": int(m.sample_info.n_obs), "vcov": V.tolist(), "df": None if ppml else float(m.variance_covariance.df_t),
    }


def fixest(name, y, x, fe, covs, ppml=False, **opt):
    f = pf.fepois if ppml else pf.feols
    m = f(f"{y} ~ {' + '.join(x)}" + (f" | {' + '.join(fe)}" if fe else ""), d, vcov="iid", **(POIS if ppml else OLS), **opt)
    spec = {"name": name, "y": y, "x": x, "fe": fe, "method": "ppml" if ppml else "ols"}
    out = []
    for kind, vcov in covs.items():
        m.vcov(vcov)
        out.append({**spec, "cov": kind, "want": pack(m, ppml)})
    if not ppml:
        out[0]["want"] |= {"r2": m.fitstat.r2, "r2adj": m.fitstat.adj_r2, **({"r2within": m.fitstat.r2_within} if fe else {})}
    else:
        out[0]["want"] |= {"ll": float(m.fitstat.loglik), "r2pseudo": float(m.fitstat.pseudo_r2), "mu": np.asarray(m.predict(type="response"))[:6].tolist()}
    return out


iid, hc1 = {"classic": "iid"}, {"hc1": "hetero"}
one = lambda *g: {"cluster:" + x: {"CRV1": x} for x in g}
two = lambda a, b: {f"cluster:{a}+{b}": {"CRV1": f"{a} + {b}"}}
base = ["x1", "x2"]
cases = [
    *fixest("без эффектов", "ly", base + ["x3"], [], {**iid, **hc1, **one("ij", "i"), **two("i", "j")}),
    *fixest("один эффект", "ly", base + ["x3"], ["i"], {**iid, **hc1, **one("i", "ij", "t"), **two("i", "t")}),
    *fixest("два эффекта", "ly", base + ["x3"], ["i", "j"], {**iid, **hc1, **one("ij", "i"), **two("i", "j")}),
    *fixest("три эффекта", "ly", base, ["it", "jt", "ij"], {**iid, **hc1, **one("ij", "i"), **two("i", "j"), **two("ij", "t")}),
    *fixest("лишняя переменная", "ly", base + ["x4"], ["i"], hc1),
    *fixest("переменная внутри эффекта", "ly", base + ["x3"], ["ij"], one("ij")),
    *fixest("ppml без эффектов", "yz", base + ["x3"], [], {**iid, **hc1, **one("ij"), **two("i", "j")}, True),
    *fixest("ppml два эффекта", "yz", base + ["x3"], ["i", "j"], {**iid, **hc1, **one("ij", "i"), **two("i", "j")}, True),
    *fixest("ppml три эффекта", "yz", base, ["it", "jt", "ij"], {**iid, **hc1, **one("ij"), **two("i", "j"), **two("ij", "t")}, True),
    *fixest("ppml нули по эффекту", "ys", base, ["it", "jt", "ij"], {**hc1, **one("ij")}, True),
    *fixest("ppml нули по переменной", "yz", base + ["x5"], ["i", "j"], {**hc1, **one("ij")}, True, separation_check=["fe", "ir"]),
]

# Временной ряд: Ньюи-Вест и HC3 по statsmodels
X = sm.add_constant(d[base + ["x3"]])
res = sm.OLS(d.ly, X)


def pack_sm(r):
    return {"names": [("const" if c == "const" else c) for c in X.columns], "beta": r.params.tolist(), "se": r.bse.tolist(), "p": r.pvalues.tolist(),
            "ci": np.asarray(r.conf_int()).tolist(), "n": int(r.nobs), "vcov": np.asarray(r.cov_params()).tolist()}


plain = res.fit()
spec = {"y": "ly", "x": base + ["x3"], "fe": [], "method": "ols"}
cases += [
    {**spec, "name": "statsmodels", "cov": "classic", "want": {**pack_sm(plain), "ll": plain.llf, "aic": plain.aic, "bic": plain.bic, "ssr": plain.ssr, "f": [plain.fvalue, plain.f_pvalue]}},
    {**spec, "name": "statsmodels", "cov": "hc3", "want": pack_sm(res.fit(cov_type="HC3", use_t=True))},
    *[{**spec, "name": "statsmodels", "cov": f"hac:{L}", "want": pack_sm(res.fit(cov_type="HAC", cov_kwds={"maxlags": L, "use_correction": True}, use_t=True))} for L in (0, 1, 4)],
]

# Панель: Дрисколл-Крей по linearmodels
p = d.assign(const=1.0).set_index(["ij", "t"])


def pack_lm(r):
    return {"names": list(r.params.index), "beta": r.params.tolist(), "se": r.std_errors.tolist(), "p": r.pvalues.tolist(),
            "ci": r.conf_int().to_numpy().tolist(), "n": int(r.nobs), "vcov": r.cov.to_numpy().tolist()}


for L in (0, 2):
    kw = dict(cov_type="kernel", kernel="bartlett", bandwidth=L)
    cases.append({**spec, "name": "linearmodels", "cov": f"dk:{L}", "want": pack_lm(PanelOLS(p.ly, p[["const"] + base + ["x3"]]).fit(**kw))})
    # Одиночки linearmodels сам не выбрасывает, поэтому пары с одним годом убраны заранее (отмечено полем drop1)
    q = p[p.groupby(level=0).ly.transform("size") > 1]
    cases.append({**spec, "x": base, "fe": ["ij"], "name": "linearmodels", "cov": f"dk:{L}", "want": pack_lm(PanelOLS(q.ly, q[base], entity_effects=True).fit(**kw))})

cols = ["i", "j", "t", "it", "jt", "ij", "x1", "x2", "x3", "x4", "x5", "y", "ly", "yz", "ys"]
print(json.dumps({"data": {c: d[c].tolist() for c in cols}, "cases": cases}, ensure_ascii=False, separators=(",", ":"), allow_nan=False))
