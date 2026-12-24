"""Эталоны для квантильной регрессии: пакеты R quantreg и Python pyfixest.

    python pipeline/crosscheck/quantile_fixtures.py > tests/fixtures/quantile.json

Нужен Rscript с пакетами quantreg и jsonlite, путь можно задать переменной RSCRIPT.
"""
import json
import os
import subprocess
import tempfile

import numpy as np
import pandas as pd
from pyfixest.estimation.quantreg.vcov_ import vcov_crv1_qreg
from scipy import stats

rng = np.random.default_rng(11)
# Размеры групп не делятся на 2, 5 и 10: иначе у квантиля целый отрезок решений и сравнивать нечего
h = np.repeat(np.arange(9), 47)
n = len(h)
g = rng.integers(0, 24, n)
x = rng.normal(size=n) + 0.4 * rng.normal(size=24)[g]
w = rng.exponential(size=n)
b = rng.random(n)
y = 1 + 0.7 * x - 0.4 * w + 0.5 * b + (0.6 + 0.35 * w) * rng.standard_t(4, n) + 0.5 * rng.normal(size=24)[g] + 0.3 * rng.normal(size=9)[h]
d = pd.DataFrame(dict(y=y, x=x, w=w, b=b, g=g, h=h)).round(6)
TAUS = [0.1, 0.5, 0.9]

R = r"""
suppressMessages({library(quantreg); library(jsonlite)})
d <- read.csv(commandArgs(TRUE)[1]); out <- list()
for (t in c(.1, .5, .9)) {
  m <- rq(y ~ x + w + b, t, d); s <- summary(m, se = 'ker')$coefficients
  f <- rq(y ~ x + w + b + factor(h), t, d)
  out[[as.character(t)]] <- list(beta = as.list(coef(m)), se = as.list(s[, 2]), r1 = 1 - m$rho / rq(y ~ 1, t, d)$rho, fe = as.list(coef(f)[2:4]))
}
a <- rq(y ~ x + w + b, .1, d); z <- rq(y ~ x + w + b, .9, d)
same <- anova(a, z, se = 'ker', joint = FALSE)$table
out$same <- list(name = rownames(same), stat = same[, 3], p = same[, 4])
cat(toJSON(out, digits = 15, auto_unbox = TRUE))
"""
with tempfile.TemporaryDirectory() as tmp:
    d.to_csv(f"{tmp}/d.csv", index=False)
    open(f"{tmp}/f.R", "w").write(R)
    ref = json.loads(subprocess.run([os.environ.get("RSCRIPT", "Rscript"), f"{tmp}/f.R", f"{tmp}/d.csv"], check=True, capture_output=True, text=True).stdout)

# Ошибки по группам и равенство коэффициентов с двумя группировками: numpy
NAMES = ['(Intercept)', 'x', 'w', 'b']
X = np.column_stack([np.ones(n), d.x, d.w, d.b])


def parts(t):
    beta = np.array([ref[str(t)]["beta"][k] for k in NAMES])
    u = d.y.to_numpy() - X @ beta
    z = stats.norm.ppf(t)
    c = n ** (-1 / 3) * stats.norm.ppf(0.975) ** (2 / 3) * (1.5 * stats.norm.pdf(z) ** 2 / (2 * z * z + 1)) ** (1 / 3)
    wide = stats.norm.ppf(t + c) - stats.norm.ppf(t - c)
    c = wide * min(u.std(ddof=1), stats.iqr(u) / 1.34)
    H = np.linalg.inv((X * (stats.norm.pdf(u / c) / c)[:, None]).T @ X)
    # Плоскость проходит через эти точки, знак остатка там случаен. Здесь и на сайте ноль не считается «ниже», а pyfixest считает: сдвигаем
    u[np.abs(u) < 1e-7] = 1e-6
    # Середина «сэндвича» из pyfixest. Плотность у него считает прямоугольное ядро, здесь гауссово, поэтому края меняются
    W = vcov_crv1_qreg(X, u, t, np.unique(d.g), d.g.to_numpy())
    width = np.median(np.abs(u - np.median(u))) * wide
    box = X.T @ (X * (np.abs(u) < width)[:, None]) / (2 * width)
    A = box @ W @ box
    G = d.g.nunique()
    ref[str(t)]["cluster"] = dict(zip(NAMES, np.sqrt(np.diag(H @ A @ H) * G / (G - 1) * (n - 1) / (n - 4))))
    return beta, (X * (t - (u < 0))[:, None]) @ H


(b1, s1), _, (b9, s9) = (parts(t) for t in TAUS)
gap = s1 - s9


def meat(key):
    S = pd.DataFrame(gap).groupby(np.asarray(key)).sum().to_numpy()
    return S.T @ S


V = meat(d.g) + meat(d.h) - meat(d.g * 100 + d.h)
G = d.h.nunique()
V *= G / (G - 1) * (n - 1) / (n - 4)
F = (b1 - b9) ** 2 / np.diag(V)
ref["both"] = {k: dict(stat=F[i], p=stats.f.sf(F[i], 1, G - 1)) for i, k in enumerate(["const", "x", "w", "b"])}
print(json.dumps(dict(data=d.to_dict("list"), ref=ref)))
