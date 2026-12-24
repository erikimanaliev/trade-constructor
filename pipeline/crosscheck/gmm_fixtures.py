"""Эталоны для динамической панели: пакет Python pydynpd и пакет R plm.

    python pipeline/crosscheck/gmm_fixtures.py > tests/fixtures/gmm.json

Нужны pydynpd 0.2.2 с numpy < 2.4 и Rscript с пакетами plm и jsonlite (путь можно задать переменной RSCRIPT).
Разностный вариант считают оба пакета и должны совпасть, системный только pydynpd: у plm другие инструменты.
"""
import contextlib
import io
import json
import os
import subprocess
import tempfile

import numpy as np
import pandas as pd
from pydynpd import regression
from scipy import stats

rng = np.random.default_rng(5)
rows = []
for i in range(70):
    a, first, last = rng.normal(), rng.integers(0, 3), 9 - rng.integers(0, 2)
    y, x = a / 0.5 + rng.normal(), 0.0
    for t in range(-20, last):
        e, z = rng.normal() * (1 + 0.5 * (i % 2)), rng.normal() + 0.3 * a
        x = 0.6 * x + 0.4 * e + 0.5 * a + rng.normal()
        y = 0.5 * y + 0.6 * x - 0.4 * z + a + 0.1 * (t % 3) + e
        if t >= first:
            rows.append((i, 2000 + t, y, x, z))
d = pd.DataFrame(rows, columns=["id", "year", "y", "x", "z"]).round(5)

CASES = [
    # name, прошлые годы, с какими переменными, годы, система, свой инструмент на год
    dict(depth=3, deep=["y"], years=False, system=False, wide=False),
    dict(depth=3, deep=["y", "x"], years=True, system=False, wide=False),
    dict(depth=2, deep=["y"], years=True, system=False, wide=True),
    dict(depth=3, deep=["y"], years=False, system=True, wide=False),
    dict(depth=3, deep=["y", "x"], years=True, system=True, wide=False),
    dict(depth=2, deep=["y", "x"], years=False, system=True, wide=True),
]

R = r"""
suppressMessages({library(plm); library(jsonlite)}); a <- commandArgs(TRUE)
d <- pdata.frame(read.csv(a[1]), c('id', 'year')); out <- list()
for (c in split(fromJSON(a[2]), 1:3)) {
  l <- 2:(c$depth + 1); two <- length(c$deep[[1]]) == 2
  f <- if (two) y ~ lag(y, 1) + x + z | lag(y, l) + lag(x, l) | z else y ~ lag(y, 1) + x + z | lag(y, l) | x + z
  m <- pgmm(f, data = d, effect = if (c$years) 'twoways' else 'individual', model = 'twosteps', collapse = !c$wide, transformation = 'd')
  s <- summary(m, robust = TRUE); k <- s$coefficients
  out[[length(out) + 1]] <- list(beta = k[1:3, 1], se = k[1:3, 2], hansen = s$sargan$statistic[[1]], ar = c(s$m1$statistic[[1]], s$m2$statistic[[1]]))
}
cat(toJSON(out, digits = 12, auto_unbox = TRUE))
"""


def extra(m):
    """Дополнительные инструменты системного метода: тест Хансена без них с тем же весом остальных (Hayashi, 2000)"""
    n = m.N
    Z = m.z_list
    J, T = Z.shape[0] // n, Z.shape[1]
    y, X = m.final_xy_tables["Cy"], m.final_xy_tables["Cx"]
    first = m.step_results[0]
    blocks = [Z[i * J : (i + 1) * J] for i in range(n)]
    part = lambda v, i: v[i * T : (i + 1) * T]
    S = sum(np.outer(q, q) for q in (blocks[i] @ part(first.residual, i).ravel() for i in range(n)))
    ZX, Zy = sum(blocks[i] @ part(X, i) for i in range(n)), sum(blocks[i] @ part(y, i) for i in range(n))

    def hansen(k):
        W = np.linalg.pinv(S[np.ix_(k, k)])
        a, b = ZX[k], Zy[k]
        e = b - a @ np.linalg.solve(a.T @ W @ a, a.T @ W @ b)
        return (e.T @ W @ e).item()

    z = m.z_information
    whole = np.arange(J)
    # Сначала инструменты разностей и внешние переменные, затем прошлые разности и последней константа
    level = list(range(z.diff_height, J - 1))
    assert len(level) == z.num_Lgmm_instr and not any(np.abs(q[level][:, : z.diff_width]).any() for q in blocks)
    assert abs(hansen(whole) / m.hansen.test_value - 1) < 1e-8
    stat = hansen(np.setdiff1d(whole, level))
    return dict(stat=m.hansen.test_value - stat, df=len(level))


def run(c):
    gm = " ".join(f"gmm({v}, 2:{c['depth'] + 1})" for v in c["deep"])
    iv = "iv(z)" if "x" in c["deep"] else "iv(x z)"
    tail = " ".join(([] if c["system"] else ["nolevel"]) + (["timedumm"] if c["years"] else []) + ([] if c["wide"] else ["collapse"]))
    with contextlib.redirect_stdout(io.StringIO()):
        m = regression.abond(f"y L1.y x z | {gm} {iv}" + (f" | {tail}" if tail else ""), d, ["id", "year"]).models[0]
    t = m.regression_table.set_index("variable")
    names = ["L1.y", "x", "z"] + (["_con"] if c["system"] else [])
    return m, dict(beta=list(t.coefficient[names]), se=list(t.std_err[names]), hansen=float(m.hansen.test_value), df=int(m.hansen.df), ar=[float(a.AR) for a in m.AR_list], instruments=int(m.z_information.num_instr))


if __name__ == "__main__":
    out = []
    for c in CASES:
        m, want = run(c)
        if c["system"]:
            want["extra"] = extra(m)
        out.append(dict(**c, want=want))
    with tempfile.TemporaryDirectory() as tmp:
        d.to_csv(f"{tmp}/d.csv", index=False)
        open(f"{tmp}/f.R", "w").write(R)
        r = json.loads(subprocess.run([os.environ.get("RSCRIPT", "Rscript"), f"{tmp}/f.R", f"{tmp}/d.csv", json.dumps(CASES[:3])], check=True, capture_output=True, text=True).stdout)
    for a, b in zip(out, r):
        for k in ["beta", "se", "ar"]:
            assert np.allclose(a["want"][k], b[k], rtol=1e-6), (k, a["want"][k], b[k])
        assert abs(a["want"]["hansen"] / b["hansen"] - 1) < 1e-6
    print(json.dumps(dict(data=d.to_dict("list"), cases=out)))
