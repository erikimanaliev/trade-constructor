"""Эталоны для двухшагового МНК: linearmodels, pyfixest, statsmodels.

    python pipeline/crosscheck/iv_fixtures.py > tests/fixtures/iv.json
"""
import json

import numpy as np
import pandas as pd
import pyfixest as pf
import statsmodels.api as sm
from linearmodels.iv import IV2SLS, IVGMM

rng = np.random.default_rng(7)
G, T = 30, 12
n = G * T
g = np.repeat(np.arange(G), T)
t = np.tile(np.arange(T), G)
a = rng.normal(size=G)[g]
z1, z2 = rng.normal(size=n) + 0.4 * a, rng.normal(size=n)
z3 = 0.5 * z1 + rng.normal(size=n)
w = rng.normal(size=n) + 0.3 * a
u = rng.normal(size=n) * (1 + 0.5 * np.abs(z1))
x = 0.5 * z1 + 0.3 * z2 + 0.4 * w + 0.6 * u + a + rng.normal(size=n)
y = 1 + 0.8 * x - 0.5 * w + a + u + 0.15 * z3
d = pd.DataFrame(dict(y=y, x=x, w=w, z1=z1, z2=z2, z3=z3, g=g, t=t)).round(6)
one = d.assign(const=1.0)


def stage(sample, z, kind, fe):
    """F первого шага и тест Дарбина-Ву-Хаусмана: обычные регрессии с проверкой группы коэффициентов"""
    out = {}
    if fe or kind.startswith("cluster"):
        tail = f" | {'+'.join(fe)}" if fe else ""
        vc = {"CRV1": kind.split(":")[1]} if ":" in kind else ("hetero" if kind == "hc1" else "iid")
        f = pf.feols(f"x ~ w + {'+'.join(z)}{tail}", sample, vcov=vc)
        r = sample.assign(v=f.resid())
        h = pf.feols(f"y ~ x + w + v{tail}", r, vcov=vc)
        b, V = np.asarray(f.coef()), np.asarray(f._vcov)
        at = [list(f.coef().index).index(q) for q in z]
        out["f"] = float(b[at] @ np.linalg.solve(V[np.ix_(at, at)], b[at]) / len(at))
        out["dwh"] = float(h.tstat()["v"] ** 2)
        return out
    fit = dict(cov_type="HC1") if kind == "hc1" else dict(cov_type="HAC", cov_kwds=dict(maxlags=3, use_correction=True)) if kind.startswith("hac") else {}
    first = sm.OLS(sample.x, sample[["const", "w", *z]]).fit(use_t=True, **fit)
    out["f"] = float(np.squeeze(first.f_test(", ".join(f"{q}=0" for q in z)).fvalue))
    r = sample.assign(v=first.resid)
    out["dwh"] = float(np.squeeze(sm.OLS(r.y, r[["const", "x", "w", "v"]]).fit(use_t=True, **fit).f_test("v=0").fvalue))
    return out


cases = []
for z in (["z1"], ["z1", "z2"], ["z1", "z2", "z3"]):
    for kind in ("classic", "hc1", "hac:3", "cluster:g"):
        if kind == "cluster:g":
            m = pf.feols(f"y ~ w | x ~ {'+'.join(z)}", d, vcov={"CRV1": "g"})
            beta, se = m.coef(), m.se()
        else:
            opt = dict(classic=dict(cov_type="unadjusted"), hc1=dict(cov_type="robust")).get(kind, dict(cov_type="kernel", kernel="bartlett", bandwidth=3))
            m = IV2SLS(one.y, one[["const", "w"]], one.x, one[z]).fit(debiased=True, **opt)
            beta, se = m.params, m.std_errors
        want = dict(beta={k.replace("Intercept", "const"): float(v) for k, v in beta.items()}, se={k.replace("Intercept", "const"): float(v) for k, v in se.items()}, **stage(one, z, kind, []))
        if len(z) > 1:
            if kind == "classic":
                want["over"] = float(m.sargan.stat)
            else:
                wt = dict(hc1=dict(weight_type="robust"), **{"hac:3": dict(weight_type="kernel", kernel="bartlett", bandwidth=3), "cluster:g": dict(weight_type="clustered", clusters=one[["g"]])})[kind]
                want["over"] = float(IVGMM(one.y, one[["const", "w"]], one.x, one[z], **wt).fit(iter_limit=2).j_stat.stat)
        cases.append(dict(z=z, fe=[], cov=kind, want=want))
for fe in (["g"], ["g", "t"]):
    for kind in ("classic", "hc1", "cluster:g"):
        z = ["z1", "z2"]
        vc = {"CRV1": "g"} if ":" in kind else ("hetero" if kind == "hc1" else "iid")
        m = pf.feols(f"y ~ w | {'+'.join(fe)} | x ~ {'+'.join(z)}", d, vcov=vc)
        # лишние инструменты: та же задача на столбцах за вычетом эффектов
        res = {c: pf.feols(f"{c} ~ 1 | {'+'.join(fe)}", d).resid() for c in ("y", "x", "w", "z1", "z2")}
        r = pd.DataFrame(res).assign(g=d.g)
        if kind == "classic":
            over = IV2SLS(r.y, r[["w"]], r.x, r[z]).fit().sargan.stat
        else:
            wt = dict(weight_type="robust") if kind == "hc1" else dict(weight_type="clustered", clusters=r[["g"]])
            over = IVGMM(r.y, r[["w"]], r.x, r[z], **wt).fit(iter_limit=2).j_stat.stat
        cases.append(dict(z=z, fe=fe, cov=kind, want=dict(beta=m.coef().astype(float).to_dict(), se=m.se().astype(float).to_dict(), **stage(d, z, kind, fe), over=float(over))))
print(json.dumps(dict(data={c: d[c].tolist() for c in d}, cases=cases), ensure_ascii=False))
