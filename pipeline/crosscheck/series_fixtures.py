"""Эталон для проверки расчётов по временным рядам: те же задачи решают statsmodels и arch.

    python pipeline/crosscheck/series_fixtures.py tests/fixtures

Пишет series.json (ряды), series_unitroot.json, series_coint.json, series_var.json, series_ardl.json,
series_breaks.json (структурные сдвиги), series_misc.json (автокорреляция, фильтры). Ряды: искусственные с фиксированным зерном и настоящие
помесячные из data/cbr и data/oil. Там, где готовой функции нет, эталон считается вторым способом прямо здесь.
"""
import itertools
import json
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
import statsmodels.api as sm
from arch.unitroot import DFGLS, PhillipsPerron, ZivotAndrews
from scipy import integrate, stats
from scipy.linalg import eigh_tridiagonal
from scipy.optimize import brentq
from scipy.special import gammaln
from statsmodels.stats import diagnostic
from statsmodels.stats.stattools import durbin_watson
from statsmodels.tsa import ardl as sm_ardl
from statsmodels.tsa.ardl import pss_critical_values as pss
from statsmodels.tsa.filters.hp_filter import hpfilter
from statsmodels.tsa.seasonal import STL, seasonal_decompose
from statsmodels.tsa.stattools import acf, adfuller, coint, kpss, pacf
from statsmodels.tsa.vector_ar import util, vecm
from statsmodels.tsa.vector_ar.var_model import VAR

warnings.filterwarnings("ignore")
ROOT = Path(__file__).resolve().parents[2]
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "tests" / "fixtures")
rng = np.random.default_rng(20261223)


def L(v):
    """Числа и массивы numpy в обычные списки по 13 значащих цифр; nan становится null."""
    if isinstance(v, dict):
        return {str(k): L(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [L(x) for x in v]
    if isinstance(v, (np.ndarray, pd.Series, pd.DataFrame)):
        return L(np.asarray(v).tolist())
    if isinstance(v, (np.bool_, bool)):
        return bool(v)
    if isinstance(v, (np.integer, int)):
        return int(v)
    if isinstance(v, (np.floating, float)):
        return float(f"{v:.13g}") if np.isfinite(v) else None
    if isinstance(v, (np.complexfloating, complex)):
        assert abs(v.imag) < 1e-9 * (1 + abs(v.real)), v
        return L(v.real)
    return v


def write(name, obj):
    path = OUT / name
    path.write_text(json.dumps(L(obj), ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{name}: {path.stat().st_size // 1024} КБ")


# --- Ряды -------------------------------------------------------------------------------------------------------
def ar(n, phi, sd=1.0, burn=100):
    e = rng.normal(0, sd, n + burn)
    y = np.zeros(n + burn)
    for t in range(len(phi), n + burn):
        y[t] = sum(c * y[t - 1 - i] for i, c in enumerate(phi)) + e[t]
    return y[burn:]


def var_sim(a, chol, n, const, burn=100):
    k, p = chol.shape[0], len(a)
    y = np.zeros((n + burn, k))
    for t in range(p, n + burn):
        y[t] = const + sum(a[i] @ y[t - 1 - i] for i in range(p)) + chol @ rng.normal(size=k)
    return y[burn:]


r6 = lambda v: np.round(v, 6)
trade = json.loads((ROOT / "data/cbr/trade.json").read_text(encoding="utf-8"))
fx = json.loads((ROOT / "data/cbr/fx.json").read_text(encoding="utf-8"))
oil = json.loads((ROOT / "data/oil/brent.json").read_text(encoding="utf-8"))


def cut(block, values, start="2012-01", n=178):
    y0, m0 = map(int, block["from"].split("-"))
    y1, m1 = map(int, start.split("-"))
    i = (y1 - y0) * 12 + m1 - m0
    return np.array(values[i : i + n], dtype=float)


data = {
    "rw": r6(np.cumsum(rng.normal(0.05, 1, 160)) + 20),
    "ar": r6(5 + ar(140, [0.6, 0.2])),
    "tr": r6(3 + 0.07 * np.arange(120) + ar(120, [0.5])),
    "tiny": r6(np.cumsum(rng.normal(0, 1, 26))),
    "x": cut(trade, trade["x"]),
    "m": cut(trade, trade["m"]),
    "usd": cut(fx, fx["cur"]["USD"]["m"]),
    "brent": cut(oil, oil["v"]),
}
assert all(np.isfinite(v).all() for v in data.values())
# Три ряда с одним общим долгосрочным соотношением a = 1 + 0.8 b - 0.5 c
_b, _c = np.cumsum(rng.normal(0.03, 1, 150)), np.cumsum(rng.normal(0, 1, 150))
data["ca"], data["cb"], data["cc"] = r6(1 + 0.8 * _b - 0.5 * _c + ar(150, [0.4])), r6(_b), r6(_c)
_a1 = np.array([[0.5, 0.1, 0.0], [0.2, 0.3, 0.1], [0.0, 0.15, 0.4]])
_a2 = np.array([[0.1, 0.0, 0.05], [0.0, 0.1, 0.0], [0.1, 0.0, -0.2]])
_ch = np.array([[1.0, 0, 0], [0.4, 0.8, 0], [-0.2, 0.3, 0.6]])
_v = r6(var_sim([_a1, _a2], _ch, 200, np.array([0.5, -0.2, 0.1])))
data["v1"], data["v2"], data["v3"] = _v.T
# Регрессия с автокоррелированными ошибками и сдвигом на 90-м наблюдении
_x1, _x2 = r6(ar(150, [0.7])), r6(rng.normal(2, 1, 150))
_d = (np.arange(150) >= 90).astype(float)
data["x1"], data["x2"] = _x1, _x2
data["y"] = r6(1 + 0.8 * _x1 - 0.3 * _x2 + _d * (0.9 - 0.5 * _x1) + ar(150, [0.4], 0.8))

LOG = {f"l{k}": np.log(data[k]) for k in ("x", "m", "usd", "brent")}
S = {**data, **LOG}


# --- Единичный корень -------------------------------------------------------------------------------------------
def crit(d):
    return [d["1%"], d["5%"], d["10%"]]


def unitroot():
    out = {"adf": [], "kpss": [], "pp": [], "dfgls": [], "za": [], "mackinnon": []}
    for name in ("rw", "ar", "tr", "tiny", "lx", "lm", "lusd", "lbrent"):
        y = S[name]
        for tr in ("n", "c", "ct", "ctt"):
            for auto in ("AIC", "BIC", "t-stat", 0, 3):
                kw = {"autolag": auto} if isinstance(auto, str) else {"autolag": None, "maxlag": auto}
                r = adfuller(y, regression=tr, result_object=False, **kw)
                out["adf"].append([name, tr, auto, r[0], r[1], r[2], r[3], crit(r[4])])
        for tr in ("c", "ct"):
            for lags in ("auto", "legacy", 5):
                r = kpss(y, regression=tr, nlags=lags, result_object=False)
                out["kpss"].append([name, tr, lags, r[0], r[1], r[2]])
        for tr in ("n", "c", "ct"):
            for kind in ("tau", "rho"):
                for lags in (None, 4):
                    r = PhillipsPerron(y, trend=tr, test_type=kind, lags=lags)
                    out["pp"].append([name, tr, kind, lags, r.stat, r.pvalue, r.lags, r.nobs, crit(r.critical_values)])
        for tr in ("c", "ct"):
            for method in ("aic", "bic", "t-stat", 2):
                kw = {"method": method} if isinstance(method, str) else {"lags": method}
                try:
                    r = DFGLS(y, trend=tr, **kw)
                    out["dfgls"].append([name, tr, method, r.stat, r.pvalue, r.lags, r.nobs, crit(r.critical_values)])
                except ValueError:
                    # Для правила «t» arch падает, когда значим только нулевой лаг: пропускаем
                    assert method == "t-stat"
        if name == "tiny":
            continue
        for tr in ("c", "t", "ct"):
            for lags in (None, 2):
                r = ZivotAndrews(y, trend=tr, lags=lags)
                r.stat
                path = np.where(np.isfinite(r._all_stats), r._all_stats, np.inf)
                out["za"].append([name, tr, lags, r.stat, r.pvalue, r.lags, r.nobs, crit(r.critical_values), int(np.argmin(path))])
    from statsmodels.tsa.adfvalues import mackinnoncrit, mackinnonp

    for tr in ("n", "c", "ct", "ctt"):
        for n in (1, 2, 4, 6):
            for z in (-9.0, -4.2, -3.1, -1.9, -0.4, 1.1, 3.0):
                out["mackinnon"].append([tr, n, z, mackinnonp(z, tr, n), None if tr == "n" and n > 1 else mackinnoncrit(n, tr, 120)])
    return out


# --- Коинтеграция -----------------------------------------------------------------------------------------------
def johansen_ml(y, det, lags, seasons=0):
    """Собственные числа и векторы из VECM statsmodels: годится и для ограниченной константы и тренда."""
    _, dy, y1, dx = vecm._endog_matrices(y.T, None, None, lags, det, seasons)
    if dx.shape[0] == 0:
        dx = np.zeros((1, dy.shape[1])) + 1e-300
        s = (dy @ dy.T / dy.shape[1], dy @ y1.T / dy.shape[1], y1 @ y1.T / dy.shape[1])
        lam = np.sort(np.linalg.eigvals(np.linalg.inv(s[2]) @ s[1].T @ np.linalg.inv(s[0]) @ s[1]).real)[::-1]
    else:
        lam = vecm._sij(dx, dy, y1)[5].real
    k, n = y.shape[1], dy.shape[1]
    lam = lam[:k]
    return {"eig": lam, "trace": [-n * np.log(1 - lam[r:]).sum() for r in range(k)], "max": -n * np.log(1 - lam), "n": n}


def coint_se(r):
    """Ошибки весов связи. statsmodels 0.15 при двух и более связях кладёт их не в те клетки (order="F" вместо "C"):
    видно по тому, что ошибка при тренде меняется вместе с единицами другого ряда. Здесь числа стоят на своих местах."""
    rest = r.stderr_coint[r.coint_rank :]
    return np.vstack([r.stderr_coint[: r.coint_rank], rest.ravel(order="F").reshape(rest.shape)])


def cointegration():
    out = {"eg": [], "johansen": [], "ml": [], "vecm": []}
    pairs = [("lm", ["lusd"]), ("lx", ["lbrent"]), ("lx", ["lbrent", "lusd"]), ("ca", ["cb", "cc"]), ("lm", ["lx", "lusd", "lbrent"])]
    for y0, y1 in pairs:
        X = np.column_stack([S[c] for c in y1])
        for tr in ("c", "ct", "ctt", "n"):
            for auto in ("aic", "bic", "t-stat", 2):
                kw = {"autolag": auto} if isinstance(auto, str) else {"autolag": None, "maxlag": auto}
                r = coint(S[y0], X, trend=tr, **kw)
                out["eg"].append([y0, y1, tr, auto, r[0], r[1], r[2]])
    systems = [["ca", "cb", "cc"], ["lx", "lm", "lusd", "lbrent"], ["lx", "lbrent"]]
    for names in systems:
        Y = np.column_stack([S[c] for c in names])
        for det in (-1, 0, 1):
            for lags in (1, 3):
                r = vecm.coint_johansen(Y, det, lags)
                out["johansen"].append([names, det, lags, {"eig": r.eig, "trace": r.trace_stat, "max": r.max_eig_stat, "ct": r.trace_stat_crit_vals, "cm": r.max_eig_stat_crit_vals}])
        for det in ("n", "ci", "co", "coli", "colo"):
            for lags, seasons in ((1, 0), (2, 12)):
                out["ml"].append([names, det, lags, seasons, johansen_ml(Y, det, lags, seasons)])
    for names, det, lags, rank, seasons in (
        (["ca", "cb", "cc"], "ci", 1, 1, 0),
        (["ca", "cb", "cc"], "co", 2, 1, 0),
        (["ca", "cb", "cc"], "coli", 1, 2, 0),
        (["lx", "lm", "lusd", "lbrent"], "co", 2, 1, 12),
        (["lx", "lm", "lusd", "lbrent"], "ci", 3, 2, 0),
        (["lx", "lbrent"], "n", 2, 1, 0),
        (["lx", "lbrent"], "colo", 1, 1, 0),
    ):
        Y = np.column_stack([S[c] for c in names])
        r = vecm.VECM(Y, k_ar_diff=lags, coint_rank=rank, deterministic=det, seasons=seasons).fit()
        out["vecm"].append([names, det, lags, rank, seasons, {
            "alpha": r.alpha, "seAlpha": r.stderr_alpha, "beta": np.vstack([r.beta, r.det_coef_coint]),
            "seBeta": coint_se(r), "gamma": r.gamma, "seGamma": r.stderr_gamma,
            "sigma": r.sigma_u, "ll": r.llf, "n": r.nobs}])
    return out


# --- VAR --------------------------------------------------------------------------------------------------------
def girf(res, steps):
    """Обобщённые отклики: отклик на шок ряда, поставленного первым. Порядок остальных на ответ не влияет."""
    k = res.neqs
    y, se = np.empty((steps + 1, k, k)), np.empty((steps + 1, k, k))
    for j in range(k):
        order = [j] + [i for i in range(k) if i != j]
        r = VAR(res.model.endog[:, order], exog=res.model.exog).fit(res.k_ar, trend=res.trend)
        irf = r.irf(steps)
        back = np.argsort(order)
        y[:, :, j], se[:, :, j] = irf.orth_irfs[:, back, 0], irf.stderr(orth=True)[:, back, 0]
    return y, se


def mulberry(seed):
    """Тот же генератор, что на сайте: повтор повторной выборки сходится до последнего знака."""
    a = seed & 0xFFFFFFFF
    while True:
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = ((a ^ (a >> 15)) * (a | 1)) & 0xFFFFFFFF
        t = (t ^ ((t + (((t ^ (t >> 7)) * (t | 61)) & 0xFFFFFFFF)) & 0xFFFFFFFF)) & 0xFFFFFFFF
        yield ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296


def bootstrap_irf(y, p, steps, reps, seed):
    """Остаточный бутстрап: новые ряды из переставленных остатков, начало ряда настоящее, границы по квантилям."""
    base = VAR(y).fit(p, trend="c")
    u = base.resid - base.resid.mean(0)
    n, k = u.shape
    gen = mulberry(seed)
    draws = np.empty((reps, steps + 1, k, k))
    for b in range(reps):
        s = y.copy()
        for t in range(n):
            i = int(next(gen) * n)
            s[p + t] = base.intercept + sum(base.coefs[h] @ s[p + t - 1 - h] for h in range(p)) + u[i]
        draws[b] = VAR(s).fit(p, trend="c").irf(steps).orth_irfs
    return np.quantile(draws, [0.025, 0.975], axis=0), draws.std(axis=0, ddof=1)


def var_block():
    out = {"fits": [], "select": [], "ty": []}
    Y = np.column_stack([S[c] for c in ("v1", "v2", "v3")])
    R = np.column_stack([np.diff(S[c]) for c in ("lx", "lm", "lusd")])
    seas = util.seasonal_dummies(12, len(R), first_period=1, centered=True)
    for name, y, p, tr, ex in (("v", Y, 2, "c", None), ("v", Y, 3, "ct", None), ("v", Y, 1, "n", None), ("r", R, 2, "c", seas), ("r", R, 4, "c", None)):
        r = VAR(y, exog=ex).fit(p, trend=tr)
        irf = r.irf(8)
        g, gse = girf(r, 8)
        inst = r.test_inst_causality([0])
        caus = []
        for caused in range(3):
            for causing in range(3):
                if caused != causing:
                    f, w = r.test_causality(caused, causing, kind="f"), r.test_causality(caused, causing, kind="wald")
                    caus.append([caused, causing, f.test_statistic, f.pvalue, f.df[1], w.test_statistic, w.pvalue])
        joint = r.test_causality([0], [1, 2], kind="f")
        white, whitea, norm = r.test_whiteness(10), r.test_whiteness(10, adjusted=True), r.test_normality()
        out["fits"].append([name, p, tr, ex is not None, {
            "coef": r.params, "se": r.stderr, "sigma": r.sigma_u, "ll": r.llf, "n": r.nobs, "df": r.df_resid,
            "ic": [r.aic, r.bic, r.hqic, r.fpe], "roots": np.sort(1 / np.abs(r.roots))[::-1],
            "irf": irf.irfs, "irfSe": irf.stderr(), "orth": irf.orth_irfs, "orthSe": irf.stderr(orth=True),
            "cum": irf.orth_cum_effects, "cumSe": irf.cum_effect_stderr(orth=True), "gen": g, "genSe": gse,
            "fevd": r.fevd(9).decomp, "granger": caus, "joint": [joint.test_statistic, joint.pvalue],
            "inst": [inst.test_statistic, inst.pvalue], "white": [white.test_statistic, white.pvalue], "whiteAdj": [whitea.test_statistic, whitea.pvalue],
            "normal": [norm.test_statistic, norm.pvalue]}])
    for name, y, tr, ex in (("v", Y, "c", None), ("r", R, "c", seas), ("r", R, "ct", None)):
        s = VAR(y, exog=ex).select_order(8, trend=tr)
        out["select"].append([name, tr, ex is not None, {"aic": s.aic, "bic": s.bic, "hq": s.hqic, "fpe": s.fpe}, {k: v for k, v in s.ics.items()}])
    # Тода-Ямамото: одно уравнение МНК с p + d лагами, проверяются первые p лагов
    LV = np.column_stack([S[c] for c in ("lx", "lm", "lusd")])
    for p, d in ((2, 1), (4, 2)):
        for caused, causing in ((0, 1), (1, 2), (2, 0)):
            q, n, k = p + d, *LV.shape
            X = np.column_stack([np.ones(n - q)] + [LV[q - h : n - h] for h in range(1, q + 1)])
            fit = sm.OLS(LV[q:, caused], X).fit()
            rows = np.zeros((p, X.shape[1]))
            for h in range(p):
                rows[h, 1 + h * k + causing] = 1
            w = fit.wald_test(rows, use_f=False, scalar=True)
            out["ty"].append([p, d, caused, causing, float(w.statistic), float(w.pvalue)])
    q, sd = bootstrap_irf(Y, 2, 6, 60, 7)
    out["boot"] = {"p": 2, "steps": 6, "reps": 60, "seed": 7, "lo": q[0], "hi": q[1], "sd": sd}
    return out


# --- ARDL -------------------------------------------------------------------------------------------------------
def ardl_block():
    out = {"fits": [], "select": [], "pss": []}
    seas = util.seasonal_dummies(12, 178, centered=True)
    trend = {1: "n", 2: "c", 3: "c", 4: "ct", 5: "ct"}
    for y0, xs, p, q, fixed in (
        ("lm", ["lx", "lusd"], 2, [1, 3], None),
        ("lm", ["lusd"], 1, [1], None),
        ("lx", ["lbrent", "lusd"], 3, [2, 1], seas),
        ("ca", ["cb", "cc"], 2, [2, 1], None),
    ):
        y, X = S[y0], np.column_stack([S[c] for c in xs])
        for case in (1, 2, 3, 4, 5):
            # Без hold_back statsmodels 0.15 считает nobs по лагам y: при q > p правдоподобие и критерии выходят на лишний месяц
            m = sm_ardl.ARDL(y, p, X, {i: v for i, v in enumerate(q)}, trend[case], fixed=fixed, hold_back=max(p, *q))
            r = m.fit()
            u = sm_ardl.UECM.from_ardl(m).fit()
            # bounds_test statsmodels 0.15 не передаёт fixed, поэтому F считаем по оценке UECM сами
            nd = {1: 0, 2: 1, 3: 1, 4: 2, 5: 2}[case]
            k = len(xs)
            rest = list(range(nd, nd + k + 1)) + ({2: [0], 4: [1]}.get(case, []))
            b, V = np.asarray(u.params), np.asarray(u.cov_params())
            f = b[rest] @ np.linalg.inv(V[np.ix_(rest, rest)]) @ b[rest] / len(rest)
            if fixed is None:
                assert np.isclose(f, u.bounds_test(case).statistic)
            # Ключ таблиц PSS: число объясняющих рядов. В bounds_test 0.15 стоит на единицу больше, это ошибка
            pv = [sm_ardl.model._pss_pvalue(f, k, case, i1) for i1 in (False, True)]
            cv = [pss.crit_vals[k, case, i1][:3] for i1 in (False, True)]
            out["fits"].append([y0, xs, p, q, case, fixed is not None, {
                "b": r.params, "se": r.bse, "ll": r.llf, "n": r.nobs, "ic": [r.aic, r.bic, r.hqic], "ub": u.params, "use": u.bse,
                "ci": u.ci_params, "ciSe": u.ci_bse, "nd": nd, "f": f, "p": pv, "crit": cv}])
    for y0, xs, mp, mq, ic in (("lm", ["lx", "lusd"], 4, 4, "bic"), ("lm", ["lx", "lusd"], 4, 4, "aic"), ("lx", ["lbrent"], 6, 6, "hqic")):
        y, X = S[y0], np.column_stack([S[c] for c in xs])
        sel = sm_ardl.ardl_select_order(y, mp, X, mq, "c", ic=ic)
        table = getattr(sel, ic)
        # Модели без лага y или вовсе без одного из рядов в поиск на сайте не входят
        rows = [(v, p, [q[i] for i in range(len(xs))]) for v, (p, q) in table.items() if p and all(o is not None for o in q.values())]
        rows.sort(key=lambda a: a[0])
        out["select"].append([y0, xs, mp, mq, ic, rows[:5], len(rows)])
    # Опубликованные границы PSS (2001), таблица CI(iii), случай III: 10, 5 и 1%
    published = {1: [(4.04, 4.78), (4.94, 5.73), (6.84, 7.84)], 2: [(3.17, 4.14), (3.79, 4.85), (5.15, 6.36)], 3: [(2.72, 3.77), (3.23, 4.35), (4.29, 5.61)], 4: [(2.45, 3.52), (2.86, 4.01), (3.74, 5.06)]}
    for k, rows in published.items():
        ours = np.array([pss.crit_vals[k, 3, False][:3], pss.crit_vals[k, 3, True][:3]]).T
        assert np.abs(ours - np.array(rows)).max() < 0.08, (k, ours, rows)
        out["pss"].append([k, 3, rows])
    return out


# --- Автокорреляция, фильтры, сдвиги ----------------------------------------------------------------------------
def supf_sf(c, k, trim=0.15, cells=400):
    """Точный хвост sup |BB_k|^2/(s(1-s)): радиальный процесс Орнштейна-Уленбека на отрезке (0, sqrt(c)), метод Эстреллы (2003)."""
    T, b = 2 * np.log((1 - trim) / trim), np.sqrt(c)

    def grid(N):
        h = b / N
        e, m = np.arange(N + 1) * h, (np.arange(N) + 0.5) * h
        w = lambda r: r ** (k - 1) * np.exp(-r * r / 2)
        vol, flux = w(m) * h, w(e) / (2 * h)
        flux[0], flux[-1] = 0, 2 * flux[-1]
        lam, V = eigh_tridiagonal((flux[:-1] + flux[1:]) / vol, -flux[1:-1] / np.sqrt(vol[:-1] * vol[1:]), select="i", select_range=(0, 60))
        a = V.T @ np.sqrt(vol)
        return 1 - np.exp(-(k / 2 - 1) * np.log(2) - gammaln(k / 2)) * np.sum(a * a * np.exp(-lam * T))

    return (4 * grid(2 * cells) - grid(cells)) / 3


def misc():
    out = {}
    e = S["y"] - S["y"].mean()
    X = sm.add_constant(np.column_stack([S["x1"], S["x2"]]))
    fit = sm.OLS(S["y"], X).fit()
    hac = sm.OLS(S["y"], X).fit(cov_type="HAC", cov_kwds={"maxlags": 4}, use_t=True)
    hacc = sm.OLS(S["y"], X).fit(cov_type="HAC", cov_kwds={"maxlags": 4, "use_correction": True}, use_t=True)
    out["ols"] = {"b": fit.params, "se": fit.bse, "p": fit.pvalues, "ll": fit.llf, "aic": fit.aic, "bic": fit.bic, "r2": fit.rsquared, "adj": fit.rsquared_adj,
                  "hac": hac.bse, "hacP": hac.pvalues, "hacCorr": hacc.bse, "s2": fit.scale}
    bg = [diagnostic.acorr_breusch_godfrey(fit, nlags=q, result_object=False) for q in (1, 4, 12)]
    out["dw"], out["bg"] = durbin_watson(fit.resid), bg
    out["arch"] = [diagnostic.het_arch(fit.resid, nlags=q, result_object=False) for q in (1, 5)]
    lb = diagnostic.acorr_ljungbox(fit.resid, lags=12, boxpierce=True, model_df=2)
    out["lb"] = np.asarray(lb)
    a = acf(S["lx"], nlags=24, alpha=0.05, result_object=True)
    out["acf"] = {"r": a.acf, "ci": a.confint, "adj": acf(S["lx"], nlags=24, adjusted=True)}
    out["pacf"] = {m: pacf(S["lx"], nlags=24, method=m) for m in ("ywadjusted", "ywm", "ols", "ldb")}
    out["seasonal"] = {"plain": util.seasonal_dummies(12, 30, first_period=3)[:14], "centered": util.seasonal_dummies(4, 10, first_period=1, centered=True)}

    out["hp"] = {str(lam): hpfilter(S["lbrent"], lam)[1] for lam in (129600, 14400)}
    out["hpTiny"] = hpfilter(S["tiny"], 1600)[1]
    out["hamilton"] = []
    for h, p in ((24, 12), (8, 4)):
        y = S["lx"]
        n = len(y)
        Z = np.column_stack([np.ones(n - h - p + 1)] + [y[p - 1 - i : n - h - i] for i in range(p)])
        r = sm.OLS(y[h + p - 1 :], Z).fit()
        out["hamilton"].append([h, p, r.params, r.resid])
    out["decompose"] = {}
    for model in ("additive", "multiplicative"):
        for ext in (0, "period"):
            r = seasonal_decompose(S["x"], model=model, period=12, extrapolate_trend=ext)
            out["decompose"][f"{model}-{ext}"] = {"s": r.seasonal[:12], "t": r.trend, "r": r.resid}
    out["stl"] = []
    for name, kw in (("lx", {}), ("lx", {"robust": True}), ("lm", {"seasonal": 13, "seasonal_deg": 0}), ("lm", {"seasonal": 35, "trend": 21, "low_pass": 15, "trend_deg": 0, "low_pass_deg": 0, "robust": True}), ("lm", {"seasonal_jump": 2, "trend_jump": 3, "low_pass_jump": 2})):
        r = STL(S[name], period=12, **kw).fit()
        out["stl"].append([name, kw, r.seasonal, r.trend, r.weights if kw.get("robust") else None])
    out["strength"] = {}
    for name in ("lx", "lm", "lbrent", "lusd"):
        r = STL(S[name], period=12, seasonal=13).fit()
        out["strength"][name] = [max(0, 1 - np.var(r.resid) / np.var(r.resid + r.seasonal)), max(0, 1 - np.var(r.resid) / np.var(r.resid + r.trend))]
    out["sum12"] = pd.Series(S["x"]).rolling(12).sum()

    out["dist"] = {"chi2": [[x, d, stats.chi2.sf(x, d)] for x, d in ((0.1, 1), (3.84, 1), (25, 12), (300, 250), (80, 9), (0, 3))], "f": [[x, a, b, stats.f.sf(x, a, b)] for x, a, b in ((0.3, 1, 10), (4.5, 3, 140), (2.2, 24, 500), (60, 2, 30), (1, 100, 1))]}
    return out


# --- Структурные сдвиги -----------------------------------------------------------------------------------------
def argmax_tail(x, xi, phi, right):
    """P(argmax V > x) справа или P(argmax V < -x) слева: Bai (1997), интеграл от совместной плотности места и высоты максимума."""
    mu, sd, mu0, sd0 = (xi / 2, np.sqrt(phi), 0.5, 1) if right else (0.5, 1, xi / 2, np.sqrt(phi))
    f = lambda m, t: 2 * mu / sd**2 * m / (sd * np.sqrt(2 * np.pi) * t**1.5) * np.exp(-((m + mu * t) ** 2) / (2 * sd**2 * t)) * (1 - np.exp(-2 * mu0 * m / sd0**2))
    return integrate.quad(lambda t: integrate.quad(f, 0, np.inf, args=(t,), epsabs=1e-13, epsrel=1e-11, limit=200)[0], x, np.inf, epsabs=1e-12, epsrel=1e-10, limit=200)[0]


def regimes(x, at):
    """Каждый столбец x размножается по отрезкам, которые начинаются в at."""
    edge = [0, *at, len(x)]
    t = np.arange(len(x))
    return np.column_stack([x[:, j] * ((t >= a) & (t < b)) for a, b in zip(edge, edge[1:]) for j in range(x.shape[1])])


def bai_perron(y, x, z, hac, trim=0.15, most=5, brute=2):
    """Разбиения ищутся перебором всех вариантов, где это посильно, остальные динамическим программированием по матрице сумм квадратов."""
    n, q = x.shape
    z = np.empty((n, 0)) if z is None else z
    p = z.shape[1]
    h = int(np.floor(trim * n))
    kw = {"cov_type": "HAC", "cov_kwds": {"maxlags": hac}, "use_t": True} if hac else {}
    ssr = lambda at: sm.OLS(y, np.column_stack([regimes(x, at), z])).fit().ssr
    spots = lambda m: (c for c in itertools.combinations(range(h, n - h + 1), m) if all(b - a >= h for a, b in zip(c, c[1:])))
    parts = [[]]
    if p == 0:
        S = np.full((n + 1, n + 1), np.inf)
        for i in range(n):
            for j in range(i + h, n + 1):
                r = np.linalg.lstsq(x[i:j], y[i:j], rcond=None)
                S[i, j] = ((y[i:j] - x[i:j] @ r[0]) ** 2).sum()
        memo = {}

        def go(j, m):
            if m == 0:
                return S[0, j], ()
            if (j, m) not in memo:
                memo[j, m] = min((go(i, m - 1)[0] + S[i, j], (*go(i, m - 1)[1], i)) for i in range(m * h, j - h + 1))
            return memo[j, m]

        for m in range(1, most + 1):
            parts.append(list(go(n, m)[1]))
            if m <= 3:
                assert parts[m] == list(min(spots(m), key=lambda c: sum(S[a, b] for a, b in zip((0, *c), (*c, n)))))
    else:
        Q = np.linalg.qr(z)[0]
        y0 = y - Q @ (Q.T @ y)
        for m in range(1, brute + 1):
            best = None
            for c in spots(m):
                D = regimes(x, c)
                D = D - Q @ (Q.T @ D)
                v = ((y0 - D @ np.linalg.lstsq(D, y0, rcond=None)[0]) ** 2).sum()
                if best is None or v < best[0]:
                    best = v, c
            parts.append(list(best[1]))
    out = {"h": h, "parts": [], "wald": [], "steps": []}
    for m, at in enumerate(parts):
        v, k = ssr(at), (m + 1) * q + p + m
        out["parts"].append([at, v, n * (np.log(2 * np.pi * v / n) + 1) + np.log(n) * (k + 1), n * np.log(v / (n - k)) + 0.299 * k * np.log(n) ** 2.1])
        if m:
            fit = sm.OLS(y, np.column_stack([regimes(x, at), z])).fit(**kw)
            R = np.zeros((m * q, (m + 1) * q + p))
            for i in range(m * q):
                R[i, i], R[i, i + q] = -1, 1
            out["wald"].append(float(np.squeeze(fit.f_test(R).fvalue)))
        if m < len(parts) - 1:
            edge, top, stay = [0, *at, n], None, []
            for a, b in zip(edge, edge[1:]):
                if b - a < 2 * h:
                    continue
                for c in range(a + h, b - h + 1):
                    t = np.arange(a, b) >= c
                    fit = sm.OLS(y[a:b], np.column_stack([x[a:b], x[a:b] * t[:, None], z[a:b]])).fit(**kw)
                    f = float(np.squeeze(fit.f_test(np.eye(q, 2 * q + p, q)).fvalue))
                    if top is None or f > top[0]:
                        top = f, c
                stay.append(h / (b - a))
            out["steps"].append(None if top is None else [top[0], top[1], 1 - np.prod([1 - supf_sf(q * top[0], q, tr) for tr in stay])])
    return out


def date_interval(y, x, z, at, lags, level=0.95):
    """Интервалы Бая (1997) для дат: у каждого отрезка своя матрица моментов и своя долгосрочная дисперсия."""
    n, q = x.shape
    e = sm.OLS(y, regimes(x, at) if z is None else np.column_stack([regimes(x, at), z])).fit()
    b, u, edge, rows = np.asarray(e.params)[: (len(at) + 1) * q].reshape(-1, q), e.resid, [0, *at, n], []

    def moments(i):
        s = slice(edge[i], edge[i + 1])
        g = x[s] * u[s][:, None]
        W = g.T @ g
        for l in range(1, lags + 1):
            c = g[l:].T @ g[:-l]
            W += (1 - l / (lags + 1)) * (c + c.T)
        return x[s].T @ x[s] / len(g), W / len(g)

    for i in range(len(at)):
        d = b[i + 1] - b[i]
        (Q1, W1), (Q2, W2) = moments(i), moments(i + 1)
        q1, q2, w1, w2 = d @ Q1 @ d, d @ Q2 @ d, d @ W1 @ d, d @ W2 @ d
        xi, phi, tail = q2 / q1, w2 / w1, (1 - level) / 2
        side = lambda right: brentq(lambda v: argmax_tail(v, xi, phi, right) - tail, 1e-6, 400, xtol=1e-7) * w1 / q1**2
        rows.append([at[i], at[i] - int(np.ceil(side(True))), at[i] + int(np.ceil(side(False))), xi, phi])
    return rows


def breaks_block():
    out = {}
    X = sm.add_constant(np.column_stack([S["x1"], S["x2"]]))
    fit = sm.OLS(S["y"], X).fit()
    n, k = X.shape
    full = lambda at, cols, **kw: sm.OLS(S["y"], np.column_stack([X, X[:, cols] * (np.arange(n) >= at)[:, None]])).fit(**kw)

    def f_at(at, cols, **kw):
        t = full(at, cols, **kw).f_test(np.eye(len(cols), k + len(cols), k))
        return float(np.squeeze(t.fvalue)), float(t.pvalue)

    robust = {"cov_type": "HAC", "cov_kwds": {"maxlags": 4}, "use_t": True}
    out["chow"] = [[at, *f_at(at, [0, 1, 2])] for at in (40, 90, 120)]
    out["chowHac"] = [[at, *f_at(at, [0, 1, 2], **robust)] for at in (40, 90)]
    lo, hi = int(np.floor(0.15 * n)), n - int(np.floor(0.15 * n))
    out["supf"] = []
    for cols, kw in (([0, 1, 2], {}), ([0], {}), ([0, 1, 2], robust)):
        path = np.array([f_at(at, cols, **kw)[0] for at in range(lo, hi + 1)])
        q = len(cols)
        out["supf"].append([cols, bool(kw), lo, path, int(path.argmax()) + lo, float(path.max()), supf_sf(path.max() * q, q, lo / n)])
    out["supfDist"] = [[c, k_, tr, supf_sf(c, k_, tr)] for c, k_, tr in ((3, 1, 0.15), (8.68, 1, 0.15), (12.16, 1, 0.15), (11.72, 2, 0.15), (14.13, 3, 0.15), (22.65, 5, 0.15), (30, 8, 0.15), (10, 1, 0.05), (18, 4, 0.1), (32.3, 10, 0.15))]
    out["supfCrit"] = [[k_, [brentq(lambda c: supf_sf(c, k_, 0.15, 200) - a, 0.3 * k_, 60 + 6 * k_, xtol=1e-9) / k_ for a in (0.1, 0.05, 0.01)]] for k_ in range(1, 11)]
    rr = diagnostic.recursive_olsresiduals(fit)
    w = rr[4][k:]
    out["cusum"] = {"w": w, "path": np.cumsum(w) / w.std(ddof=1), "bound": rr[6][1]}
    r = sm.RecursiveLS(S["y"], X).fit()
    assert np.allclose(r.cusum, out["cusum"]["path"], atol=1e-5)
    t = diagnostic.breaks_cusumolsresid(fit.resid, ddof=k)
    out["cusumOls"] = [t[0], t[1]]

    out["argmax"] = [[x, xi, phi, argmax_tail(x, xi, phi, False), argmax_tail(x, xi, phi, True)] for xi, phi in ((1, 1), (0.5, 1.7), (2.3, 0.6), (1.4, 3)) for x in (0.5, 7.7, 20)]
    seas = util.seasonal_dummies(12, 178, centered=True)
    out["nile"] = np.asarray(sm.datasets.nile.load_pandas().data["volume"])
    out["steps"] = S["x1"] + np.repeat([0, 2.5, -1, 1], [40, 35, 30, 45])
    out["yoy"] = S["lm"][12:] - S["lm"][:-12]
    line = np.column_stack([np.ones(178), np.arange(1, 179)])
    get = lambda name: out.get(name, S.get(name))
    one = lambda name: np.ones((len(get(name)), 1))
    out["bp"] = [[y, hac, bai_perron(get(y), x, z, hac)] for y, x, z, hac in (
        ("nile", one("nile"), None, 0), ("steps", one("steps"), None, 0), ("steps", one("steps"), None, 4), ("y", X, None, 0), ("yoy", one("yoy"), None, 12), ("lm", line, seas, 4),
    )]
    # Опубликованный пример strucchange: уровень Нила, один разрыв на 28-м наблюдении (1898 год), интервал с 25-го по 32-е
    nile = out["bp"][0][2]["parts"]
    assert [p[0] for p in nile[:5]] == [[], [28], [28, 83], [28, 68, 83], [28, 45, 68, 83]], nile
    assert np.allclose([p[1] for p in nile[:5]], [2835157, 1597457, 1552924, 1538097, 1507888], atol=1), nile
    assert [round(p[2]) for p in nile[:5]] == [1318, 1270, 1276, 1285, 1292], nile
    out["dates"] = [[y, lags, date_interval(get(y), x, z, at, lags)] for y, x, z, at, lags in (
        ("nile", one("nile"), None, [28], 0), ("steps", one("steps"), None, out["bp"][1][2]["parts"][3][0], 4),
        ("y", X, None, out["bp"][3][2]["parts"][2][0], 0), ("lm", line, seas, out["bp"][5][2]["parts"][2][0], 4),
    )]
    assert out["dates"][0][2][0][:3] == [28, 25, 32], out["dates"][0]
    return out


if __name__ == "__main__":
    write("series.json", data)
    write("series_unitroot.json", unitroot())
    write("series_coint.json", cointegration())
    write("series_var.json", var_block())
    write("series_ardl.json", ardl_block())
    write("series_breaks.json", breaks_block())
    write("series_misc.json", misc())
