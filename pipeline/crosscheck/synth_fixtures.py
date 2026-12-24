"""Эталоны для синтетического контроля: пакет R Synth (авторы метода) и точное решение через scipy.

    python pipeline/crosscheck/synth_fixtures.py > tests/fixtures/synth.json

Нужны scipy и Rscript с пакетами Synth и jsonlite (путь можно задать переменной RSCRIPT).
Synth делит каждый год на его разброс между странами, поэтому вес года custom.v взят равным дисперсии:
так все годы сравниваются одинаково, как на сайте. Его решатель приближённый, точное решение даёт SLSQP.
"""
import json
import os
import subprocess
import tempfile

import numpy as np
from scipy.optimize import minimize

rng = np.random.default_rng(11)
J, T = 14, 24
common = np.cumsum(rng.normal(0.03, 0.05, (T, 2)), axis=0)
load = rng.uniform(0, 1.5, (J + 1, 2))
Y = (common @ load.T).T + rng.normal(0, 0.03, (J + 1, T)) + rng.normal(2, 0.4, (J + 1, 1))
load[0] = load[1:5].mean(axis=0)
Y[0] = Y[1:5].mean(axis=0) + rng.normal(0, 0.03, T)
Y[0, 18:] += 0.3
Y = Y.round(5)
PRE = 18


def exact(y, X, pre, shift):
    b = y[:pre] - (y[:pre].mean() if shift else 0)
    A = X[:, :pre] - (X[:, :pre].mean(axis=1, keepdims=True) if shift else 0)
    P = (A - b).T
    best = min(
        (minimize(lambda w: (P @ w) @ (P @ w) * 100, w0, jac=lambda w: 200 * P.T @ (P @ w), bounds=[(0, 1)] * len(X), constraints={"type": "eq", "fun": lambda w: w.sum() - 1, "jac": lambda w: np.ones(len(w))}, method="SLSQP", options=dict(ftol=1e-15, maxiter=5000))
         for w0 in [np.full(len(X), 1 / len(X)), *(0.9 * np.eye(len(X)) + 0.1 / len(X))]),
        key=lambda r: r.fun,
    )
    w = best.x
    shiftBack = y[:pre].mean() - w @ X[:, :pre].mean(axis=1) if shift else 0
    gap = y - w @ X - shiftBack
    return w, gap, float(np.sqrt((gap[pre:] ** 2).mean() / (gap[:pre] ** 2).mean()))


cases = []
for shift in (False, True):
    w, gap, ratio = exact(Y[0], Y[1:], PRE, shift)
    fake = [exact(Y[j], np.delete(Y, [0, j], axis=0), PRE, shift)[2] for j in range(1, J + 1)]
    cases.append(dict(shift=shift, w=w.tolist(), gap=gap.tolist(), ratio=ratio, fake=fake, p=(1 + sum(f >= ratio for f in fake)) / (J + 1)))

R = r"""
suppressMessages({library(Synth); library(jsonlite)}); a <- commandArgs(TRUE)
Y <- as.matrix(read.csv(a[1], header = FALSE)); pre <- as.integer(a[2])
X1 <- matrix(Y[1, 1:pre]); X0 <- t(Y[-1, 1:pre]); v <- apply(cbind(X0, X1), 1, var)
invisible(capture.output(s <- synth(X1 = X1, X0 = X0, Z1 = X1, Z0 = X0, custom.v = v, Margin.ipop = 1e-8, Sigf.ipop = 9, Bound.ipop = 10)))
cat(toJSON(list(w = as.numeric(s$solution.w), mspe = as.numeric(s$loss.v)), digits = NA))
"""
with tempfile.TemporaryDirectory() as at:
    np.savetxt(f"{at}/y.csv", Y, delimiter=",")
    open(f"{at}/s.R", "w").write(R)
    r = json.loads(subprocess.run([os.environ.get("RSCRIPT", "Rscript"), f"{at}/s.R", f"{at}/y.csv", str(PRE)], capture_output=True, text=True, check=True).stdout)
assert np.abs(np.array(r["w"]) - cases[0]["w"]).max() < 2e-3, (r["w"], cases[0]["w"])
print(json.dumps(dict(y=Y.tolist(), pre=PRE, cases=cases, synth=r)))
