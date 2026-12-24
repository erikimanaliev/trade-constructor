"""Эталоны для прогноза: statsmodels (точное правдоподобие разностей) и пакет R forecast.

    python pipeline/crosscheck/sarima_fixtures.py > tests/fixtures/sarima.json

Нужны statsmodels и Rscript с пакетами forecast и jsonlite (путь можно задать переменной RSCRIPT).
R начинает ряд с почти бесконечной дисперсии, поэтому его параметры сходятся до третьего знака, а тест Диболда и Мариано точно.
"""
import json
import os
import subprocess
import tempfile
import warnings

import numpy as np
from statsmodels.tsa.statespace.sarimax import SARIMAX

warnings.simplefilter("ignore")
rng = np.random.default_rng(3)


def simulate(n, theta, seasonal, s):
    e = rng.normal(0, 0.06, n + 60)
    w = e.copy()
    w[1:] += theta * e[:-1]
    if s:
        w[s:] += seasonal * e[:-s]
        w[s + 1:] += theta * seasonal * e[: -s - 1]
    y = np.zeros(len(w)) + 3
    if s:
        y[:s] += 0.15 * np.sin(np.arange(s))
    for t in range(s + 1 if s else 1, len(w)):
        y[t] = w[t] + y[t - 1] + (y[t - s] - y[t - s - 1] if s else 0)
    return y[60:].round(5)


cases = []
for n, theta, seasonal, s in [(150, -0.35, -0.6, 12), (90, 0.3, -0.45, 12), (120, 0.25, 0, 0), (140, -0.6, 0, 0)]:
    y = simulate(n, theta, seasonal, s)
    spec = dict(order=(0, 1, 1), seasonal_order=(0, 1, 1, 12) if s else (0, 0, 0, 0))
    m = SARIMAX(y, simple_differencing=True, **spec)
    best = min((m.fit(start_params=[a, *([b] if s else []), 0.0036], disp=False, maxiter=2000, pgtol=1e-10, factr=10) for a in (-0.5, 0.2) for b in (-0.7, -0.2)), key=lambda r: -r.llf)
    p = best.params.copy()
    N = len(y) - (13 if s else 1)
    p[-1] *= N / (N - (2 if s else 1))
    f = SARIMAX(y, initialization="approximate_diffuse", initial_variance=1e9, **spec).filter(p).get_forecast(12)
    cases.append(dict(y=y.tolist(), s=s, params=p.tolist(), loglik=best.llf, mean=f.predicted_mean.tolist(), se=f.se_mean.tolist()))

a, b = rng.normal(0, 1, 40).round(4), rng.normal(0, 1.3, 40).round(4)
R = r"""
suppressMessages({library(forecast); library(jsonlite)}); d <- fromJSON(commandArgs(TRUE)[1], simplifyVector = FALSE)
fit <- lapply(d$cases, function(k) { y <- ts(unlist(k$y), frequency = 12)
  m <- Arima(y, order = c(0, 1, 1), seasonal = if (k$s > 0) c(0, 1, 1) else c(0, 0, 0), method = 'ML'); f <- forecast(m, h = 12)
  list(params = as.numeric(c(coef(m), m$sigma2)), mean = as.numeric(f$mean)) })
a <- unlist(d$a); b <- unlist(d$b)
dm <- lapply(c(1, 3, 6, 12), function(h) { x <- tryCatch(dm.test(a, b, h = h), warning = function(w) dm.test(a, b, h = h, varestimator = 'bartlett')); list(h = h, stat = as.numeric(x$statistic), p = as.numeric(x$p.value)) })
cat(toJSON(list(fit = fit, dm = dm), digits = NA, auto_unbox = TRUE))
"""
with tempfile.TemporaryDirectory() as at:
    json.dump(dict(cases=cases, a=a.tolist(), b=b.tolist()), open(f"{at}/d.json", "w"))
    open(f"{at}/f.R", "w").write(R)
    r = json.loads(subprocess.run([os.environ.get("RSCRIPT", "Rscript"), f"{at}/f.R", f"{at}/d.json"], capture_output=True, text=True, check=True).stdout)
for c, k in zip(cases, r["fit"]):
    c["r"] = k
print(json.dumps(dict(cases=cases, a=a.tolist(), b=b.tolist(), dm=r["dm"])))
