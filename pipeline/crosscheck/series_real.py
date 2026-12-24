"""Проверки месячных рядов на настоящих данных: те же числа пакетами statsmodels и прямым перебором на numpy.

    python pipeline/crosscheck/series_real.py ts.json ts-ur.csv ts-co.csv ts-vd.csv ts-vl.csv ts-br.csv ts-bl.csv
"""
import itertools
import json
import sys
import warnings

import numpy as np
import pandas as pd
import statsmodels.api as sm
from statsmodels.tsa.api import ARDL, VAR, adfuller, coint, kpss

warnings.filterwarnings("ignore")
site = json.load(open(sys.argv[1]))
D = {p.split("ts-")[-1][:-4]: pd.read_csv(p) for p in sys.argv[2:]}
bad = 0


def cmp(name, ours, theirs, tol=1e-6):
    global bad
    ok = abs(ours - theirs) <= tol * max(1, abs(theirs))
    bad += not ok
    print("ok " if ok else "НЕТ", name, round(ours, 6), round(theirs, 6))


def test(key, id_):
    return next(t for t in site[key]["tests"] if t["id"] == id_)


def season(d):
    return d[[f"m{k}" for k in range(2, 13)]].to_numpy(float) - 1 / 12


def clean(v, S):
    X = np.column_stack([np.ones(len(v)), S])
    b = np.linalg.lstsq(X, v, rcond=None)[0]
    return v - S @ b[1:]


d = D["ur"]
S = season(d)
for k, c in enumerate(["ln_imports", "ln_fx_usd", "ln_brent"]):
    v = clean(d[c].to_numpy(), S)
    for id_, x, reg in ((f"adf{k}", v, "c"), (f"adft{k}", v, "ct"), (f"adfd{k}", np.diff(v), "c")):
        r = adfuller(x, regression=reg, autolag="AIC")
        cmp(f"{c} {id_}", test("ur", id_)["stat"], r[0])
        cmp(f"{c} {id_} p", test("ur", id_)["p"], r[1])
    cmp(f"{c} kpss", test("ur", f"kpss{k}")["stat"], kpss(v, regression="c", nlags="auto")[0])

d = D["co"]
S = season(d)
cols = ["ln_exports", "ln_brent", "ln_fx_usd"]
V = np.column_stack([clean(d[c].to_numpy(), S) for c in cols])
e = coint(V[:, 0], V[:, 1:], trend="c", autolag="aic")
cmp("Энгл-Грейнджер", test("co", "eg")["stat"], e[0])
cmp("Энгл-Грейнджер p", test("co", "eg")["p"], e[1])
raw = d[cols].to_numpy()
lags = VAR(raw, exog=S).select_order(12, trend="c").aic - 1
dy, n = np.diff(raw, axis=0), len(raw)
T = range(lags + 1, n)
Z = np.array([np.r_[1, S[t], *[dy[t - 1 - i] for i in range(1, lags + 1)]] for t in T])
A, B = np.array([dy[t - 1] for t in T]), np.array([raw[t - 1] for t in T])
R0, R1 = (M - Z @ np.linalg.lstsq(Z, M, rcond=None)[0] for M in (A, B))
m = len(Z)
eig = np.linalg.eigvals(np.linalg.solve(R1.T @ R1, R1.T @ R0) @ np.linalg.solve(R0.T @ R0, R0.T @ R1)).real
cmp("Йохансен, след", test("co", "jo0")["stat"], -m * np.log(1 - eig).sum())
seas = pd.DataFrame(S, columns=[f"s{k}" for k in range(11)])
y, X = d["ln_exports"], d[["ln_brent", "ln_fx_usd"]]
# порядок по критерию Шварца перебором; последний ряд без лагов остаётся в модели текущим месяцем
order = min(((p, *q) for p in range(1, 7) for q in itertools.product(range(7), repeat=2)), key=lambda o: ARDL(y, o[0], X, {"ln_brent": o[1], "ln_fx_usd": o[2]}, trend="c", fixed=seas, hold_back=6).fit().bic)
cmp("порядок ARDL " + str(order), float(site["co"]["cols"][0]["method"] == "ARDL" + str(order)), 1)
P, Q = order[0], order[1:]
fit = ARDL(y, P, X, {"ln_brent": Q[0], "ln_fx_usd": Q[1]}, trend="c", fixed=seas, hold_back=max(order)).fit()
q = fit.params
den = 1 - q[[f"ln_exports.L{i}" for i in range(1, P + 1)]].sum()
for c, w in zip(["ln_brent", "ln_fx_usd"], site["co"]["cols"][0]["coefs"]):
    names = [k for k in q.index if k.startswith(f"{c}.L")]
    cmp(f"ARDL долгосрочный {c}", w["beta"], q[names].sum() / den)
    # дельта-метод
    g = pd.Series(0.0, index=q.index)
    g[names] = 1 / den
    g[[f"ln_exports.L{i}" for i in range(1, P + 1)]] = q[names].sum() / den**2
    cmp(f"ARDL ошибка {c}", w["se"], float(np.sqrt(g @ fit.cov_params() @ g)))
# тест границ: сравнение с моделью без уровней
Y = y.to_numpy()
x = X.to_numpy()
h = max(P, *Q)
t = np.arange(h, n)
base = [np.ones(len(t)), *S[t].T] + [np.diff(Y)[t - 1 - i] for i in range(1, P)] + [np.diff(x[:, j])[t - 1 - i] for j in (0, 1) for i in range(Q[j])]
lev = [Y[t - 1]] + [x[t - 1, j] if Q[j] else x[t, j] for j in (0, 1)]
full, small = (sm.OLS(np.diff(Y)[t - 1], np.column_stack(c)).fit() for c in (base + lev, base))
cmp("Тест границ F", test("co", "bounds")["stat"], ((small.ssr - full.ssr) / 3) / (full.ssr / full.df_resid))

for key, cols in (("vd", ["d_ln_imports", "d_ln_fx_usd", "d_ln_brent"]), ("vl", ["ln_imports", "ln_fx_usd"])):
    d = D[key]
    S = season(d)
    model = VAR(d[cols], exog=S)
    p = model.select_order(12, trend="c").aic
    f = model.fit(p, trend="c")
    if key == "vd":
        for k in range(1, len(cols)):
            for a, b in ((k, 0), (0, k)):
                g = f.test_causality(cols[b], [cols[a]], kind="f")
                cmp(f"Грейнджер {cols[a]} -> {cols[b]}", test(key, f"gr{a}_{b}")["stat"], g.test_statistic)
                cmp("  p", test(key, f"gr{a}_{b}")["p"], g.pvalue)
    else:
        w = VAR(d[cols], exog=S).fit(p + 1, trend="c")
        for a, b in ((1, 0), (0, 1)):
            at = [w.params.index.get_loc(f"L{i}.{cols[a]}") for i in range(1, p + 1)]
            Vb = w.cov_params().to_numpy()
            K = len(w.params.index)
            idx = [i * len(cols) + b for i in at]
            c = w.params.to_numpy()[at, b]
            cmp(f"Тода-Ямамото {cols[a]} -> {cols[b]}", test(key, f"gr{a}_{b}")["stat"], c @ np.linalg.solve(Vb[np.ix_(idx, idx)], c))
    white = f.test_whiteness(max(p + 1, min(24, f.nobs // 5)), adjusted=True)
    cmp("Остатки", test(key, "white")["stat"], white.test_statistic)
    # обобщённый отклик: столбец ковариации, делённый на стандартное отклонение
    ma, sig = f.ma_rep(12), f.sigma_u.to_numpy()
    for k in range(1, len(cols)):
        g = np.array([(M @ sig[:, k] / np.sqrt(sig[k, k]))[0] for M in ma])
        g = np.cumsum(g) if key == "vd" else g
        ours = np.array(site[key]["paths"][k - 1]["y"])
        cmp(f"Отклик {cols[k]}", float(np.abs(ours - (np.exp(g) - 1) * 100).max()), 0)

for key, y, xs in (("br", "d_ln_imports", ["d_ln_fx_usd"]), ("bl", "ln_imports", [])):
    d = D[key]
    v = d[y].to_numpy()
    n = len(v)
    X = np.column_stack([np.ones(n), *[d[c] for c in xs]])
    q, L, h = X.shape[1], int(4 * (n / 100) ** (2 / 9)), int(0.15 * n)
    F = []
    for at in range(h, n - h + 1):
        W = np.column_stack([X, X * (np.arange(n) >= at)[:, None]])
        r = sm.OLS(v, W).fit(cov_type="HAC", cov_kwds=dict(maxlags=L, use_correction=True), use_t=True)
        F.append(float(np.squeeze(r.f_test(np.eye(2 * q)[q:]).fvalue)))
    cmp(f"sup F {key}", test(key, "sup")["stat"], max(F))
    ours = site[key]["paths"][0]
    cmp("  месяц перелома", ours["x"].index(ours["mark"]), int(np.argmax(F)))
    if key == "bl":  # разбиение по Баю и Перрону полным перебором
        c1, c2 = np.r_[0, v.cumsum()], np.r_[0, (v**2).cumsum()]
        ssr = lambda a, b: c2[b] - c2[a] - (c1[b] - c1[a]) ** 2 / (b - a)
        best = [{b: (ssr(0, b), []) for b in range(h, n + 1)}]
        for _ in range(5):
            best.append({b: min((best[-1][a][0] + ssr(a, b), best[-1][a][1] + [a]) for a in best[-1] if b - a >= h) for b in range(h, n + 1) if any(b - a >= h for a in best[-1])})
        bic = [np.log(t[n][0] / n) + ((k + 1) * q + k) * np.log(n) / n for k, t in enumerate(best) if n in t]
        at = best[int(np.argmin(bic))][n][1]
        print("   переломы:", [d["month"][a] for a in at])
print("не сошлось:", bad)
