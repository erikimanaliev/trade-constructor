"""Простые показатели, связи «страна, товар, рынок» и выживаемость."""

import functools
import math
import re
from collections import Counter

import core
from core import *

Z95 = 1.96
q = lambda s: con.execute(s).df()


def memo(f):
    """Запоминает ответ до смены ряда: таблицы 2012 года для ряда 1992 года не подходят."""
    f = functools.cache(f)
    forget.append(f.cache_clear)
    return f


@memo
def M() -> pd.DataFrame:
    """Все пары стран, все товары, тысячи долларов."""
    d = q("select t y,i,j,sum(v) v from b group by all")
    d["i"], d["j"] = d.i.map(ISO), d.j.map(ISO)
    return d


@memo
def flow() -> dict:
    return M().set_index(["y", "i", "j"]).v.to_dict()


@memo
def X() -> dict:
    return M().groupby(["y", "i"]).v.sum().to_dict()


@memo
def I() -> dict:
    return M().groupby(["y", "j"]).v.sum().to_dict()


@memo
def W4() -> pd.DataFrame:
    """Страна, позиция из четырёх знаков, год: экспорт x и импорт m."""
    d = q("""select c,k//100 k,t y,coalesce(sum(v) filter (flow='x'),0) x,coalesce(sum(v) filter (flow='m'),0) m from own group by all""")
    d["c"] = d.c.map(ISO)
    return d


@memo
def W6() -> pd.DataFrame:
    return q("select k,t y,v from world")


@memo
def f6(c: str, fl: str) -> pd.DataFrame:
    """Шестизначный товар, партнёр, год."""
    me, other, table = ("i", "j", "b") if fl == "x" else ("j", "i", "bm")
    d = q(f"select k,{other} p,t y,v from {table} where {me}={CODE[c]}")
    d["p"] = d.p.map(ISO)
    return d


@memo
def distances() -> dict:
    d = q(f"select i,j,dist from '{(DATA / 'gravity/pairs.parquet').as_posix()}'")
    return {(ISO.get(a), ISO.get(b)): c for a, b, c in d.itertuples(index=False)}


CLASSES = load(DATA / "refs/classes.json")


def label(scheme: str):
    m = {h: c for c, v in CLASSES["1992" if core._now == "HS92" else "2012"][scheme].items() for h in v.split()}
    return lambda k: next((m[k[:n]] for n in (2, 4, 6) if k[:n] in m), "un")


@memo
def mix(c: str, fl: str, scheme: str) -> pd.DataFrame:
    """Класс товаров по годам. Вне СНГ и Китая сайт знает только четыре знака и делит их по составу мировой торговли."""
    lab = label(scheme)
    if c in FOCUS:
        d = f6(c, fl).groupby(["k", "y"]).v.sum().reset_index()
        d["z"] = [lab(f"{k:06d}") for k in d.k]
        return d.groupby(["z", "y"]).v.sum().unstack().fillna(0)
    w = W6().copy()
    w["z"], w["h"] = [lab(f"{k:06d}") for k in w.k], w.k // 100
    w = w.groupby(["h", "z", "y"]).v.sum().reset_index()
    w["part"] = w.v / w.groupby(["h", "y"]).v.transform("sum")
    d = W4()[W4().c == c][["k", "y", fl]].rename(columns={"k": "h", fl: "a"}).merge(w, on=["h", "y"])
    d["v"] = d.a * d.part
    return d.groupby(["z", "y"]).v.sum().unstack().fillna(0)


GROUP = {
    "ht": ["ht1", "ht2"],
    "mt": ["mt1", "mt2", "mt3"],
    "lt": ["lt1", "lt2"],
    "rb": ["rb1", "rb2"],
    "mht": ["ht1", "ht2", "mt1", "mt2", "mt3"],
    "all": ["fuels", "ores", "food", "agri", "gold"],
}


def part(m, z):
    return m.reindex(GROUP.get(z, [z])).fillna(0).sum()


g = lambda c, y: macro("NY.GDP.MKTP.CD", c, y) / 1000
tot = lambda c, fl, y: X().get((y, c), 0) if fl == "x" else I().get((y, c), 0) if fl == "m" else X().get((y, c), 0) + I().get((y, c), 0)
bil = lambda a, b, fl, y: flow().get((y, a, b), 0) if fl == "x" else flow().get((y, b, a), 0)


@memo
def comp(c, by, fl, y, level=2):
    if by == "partner":
        d = M()[(M().y == y) & ((M().i if fl == "x" else M().j) == c)]
        return d.set_index("j" if fl == "x" else "i").v
    d = W4()[(W4().c == c) & (W4().y == y)]
    return d.groupby(d.k // (100 if level == 2 else 1))[fl].sum()


@memo
def pick(c, fl, y, partner=None, lev=4):
    d = f6(c, fl)
    d = d[d.y == y]
    if partner:
        d = d[d.p == partner]
    return d.groupby(d.k // (100 if lev == 4 else 1)).v.sum()


@memo
def prices(c, fl, y0, y1):
    """Цепной индекс Фишера по шестизначным товарам, где есть вес; скачки цены больше чем в 5 раз отброшены"""
    d = q(f"select k,t y,w v,q from own where q>0 and flow='{fl}' and c={CODE[c]}").set_index(["y", "k"])
    P = {y0: 100.0}
    for y in range(y0 + 1, y1 + 1):
        a = d.loc[y - 1].join(d.loc[y], rsuffix="1", how="inner")
        p0, p1 = a.v / a.q, a.v1 / a.q1
        r = p1 / p0
        a, p0, p1 = [z[(r <= 5) & (r >= 0.2)] for z in (a, p0, p1)]
        P[y] = P[y - 1] * math.sqrt((p1 * a.q).sum() / (p0 * a.q).sum() * (p1 * a.q1).sum() / (p0 * a.q1).sum())
    return P


# Какие отборы товаров и партнёров умеет каждый расчёт
CAN = {"leaders": {"products"}, "import-penetration": {"partners"}}


def check(s: dict):
    """Сравнить один ответ сайта. None: этого показателя здесь нет."""
    # Отбор, которого второй расчёт не знает, нельзя молча пропускать: он сравнил бы сайт с ответом на другой вопрос
    alien = [k for k in ("products", "exceptProducts", "partners", "exceptPartners") if s["p"].get(k) not in (None, [], ["world"]) and k not in CAN.get(s["id"], ())]
    if alien:
        raise NotImplementedError(f"второй расчёт не знает настройку {', '.join(alien)}")
    i, p = s["id"], s["p"]
    v, fl, o = p.get("variant"), p.get("flow"), p.get("partner")
    y0, y1 = p["years"]
    c0 = (p.get("countries") or [None])[0]
    out = None
    if i == "leaders":
        d = q(f"select c,t,sum(v) v from own where flow='{fl}' and {pf(p['products']) or 'true'} group by all")
        d = d.assign(c=d.c.map(ISO)).set_index(["t", "c"]).v
        out = cells(s, lambda r, y: d.get((y1, r), 0.0) / (d[y1].sum() if v == "share" else 1))
    if i == "balance-gdp":
        out = cells(s, lambda r, y: (X()[y, r] - I()[y, r]) / g(r, y))
    if i == "import-penetration":
        sellers = ex(p.get("partners") or [])
        bought = lambda r, y: I()[y, r] if not sellers else NAN if r in sellers else sum(bil(r, z, "m", y) for z in sellers)
        out = cells(s, lambda r, y: bought(r, y) / (g(r, y) - X()[y, r] + I()[y, r]))
    if i == "income-response":
        if v == "lead":
            out = cells(s, lambda r, y: np.nan if y == y0 else tot(r, fl, y) / tot(r, fl, y - 1) / (g(r, y) / g(r, y - 1)))
        else:

            def el(r, y):
                a, b, c, d = tot(r, fl, y0), tot(r, fl, y1), g(r, y0), g(r, y1)
                if abs((d / c) ** (1 / (y1 - y0)) - 1) < 0.01:
                    return np.nan
                return (b - a) / (d - c) if v == "marginal" else math.log(b / a) / math.log(d / c)

            out = cells(s, el)
    if i == "instability":

        def sd(r, _):
            span = range(y0, y1 + 1)
            if p["by"] == "product":
                z = [comp(c0, "product", fl, y).get(int(r), 0.0) for y in span]
            else:
                z = [tot(r, fl, y) for y in span]
            if min(z) <= 0:
                return None
            return float(np.std(np.diff(np.log(z)), ddof=1) * 100)

        out = cells(s, sd)
    if i == "shift":

        def sh(r, y):
            a, b = [comp(r, p["by"], fl, t, p["level"]) for t in (y, p["base"])]
            a, b = [z[[not (p["by"] == "partner" and (silent(r, k, y) or silent(r, k, p["base"]))) for k in z.index]] for z in (a, b)]
            j = pd.concat([a / a.sum(), b / b.sum()], axis=1).fillna(0).to_numpy()
            d = j[:, 0] - j[:, 1]
            if v == "linear":
                return abs(d).sum() / 2
            return math.sqrt((d**2).sum() / ((j**2).sum() if v == "gatev" else ((j[:, 0] + j[:, 1]) ** 2).sum()))

        out = cells(s, sh)
    if i == "rca-market":
        T = {}

        def rm(r, y):
            if y not in T:
                a = pick(c0, "x", y, o)
                w = pick(o, "m", y)
                T[y] = (a / a.sum(), w / w.sum())
            a, w = T[y]
            return a.get(int(r), 0.0) / w[int(r)] if int(r) in w.index else np.nan

        out = cells(s, rm)
    if i == "mutual":
        t = lambda r, y: bil(r, o if r == c0 else c0, "x", y) + bil(r, o if r == c0 else c0, "m", y)
        out = cells(s, lambda r, y: t(r, y) / (g(r, y) if v == "gdp" else tot(r, "t", y)))
    if i == "potential":
        T = {}

        def po(r, y):
            if y not in T:
                T[y] = [pick(c0, "x", y, None, p["level"]), pick(o, "m", y, None, p["level"]), pick(c0, "x", y, o, p["level"])]
            a, m, b = [z.get(int(r), 0.0) for z in T[y]]
            return min(a, m) - b

        out = cells(s, po)
    if i == "trade-costs":
        sg = {"low": 5, "mid": 8, "high": 10}[v]
        out = cells(s, lambda r, y: ((g(r, y) - X()[y, r]) * (g(o, y) - X()[y, o]) / (bil(r, o, "x", y) * bil(r, o, "m", y))) ** (1 / (2 * (sg - 1))) - 1)
    if i == "macro":
        out = cells(s, lambda r, y: macro(v, r, y))
    if i in ("tech", "bec"):
        m = mix(c0, fl, "lall" if i == "tech" else "bec")
        out = cells(s, lambda r, y: part(m, r)[y] / (1 if v == "usd" else m[y].sum()))
    if i in ("hightech", "commodity"):
        T = {}

        def hc(r, y):
            if r not in T:
                T[r] = mix(r, fl, "lall" if i == "hightech" else "unctad")
            return part(T[r], v)[y] / T[r][y].sum()

        out = cells(s, hc)
    if i == "distance":

        def di(r, y):
            d = comp(r, "partner", fl, y)
            k = pd.Series({j: distances().get((r, j)) for j in d.index}, dtype=float).dropna()
            return float((d[k.index] * k).sum() / d[k.index].sum())

        out = cells(s, di)
    if i == "growth-matrix":
        T = y1 - y0
        pace = lambda a, b: ((b / a) ** (1 / T) - 1) * 100
        base = pace(M()[M().y == y0].v.sum(), M()[M().y == y1].v.sum())
        if p["by"] == "partner":
            x = [comp(c0, "partner", "x", y) for y in (y0, y1)]
            w = [M()[M().y == y].groupby("j").v.sum() for y in (y0, y1)]
        else:
            x = [comp(c0, "product", "x", y, p["level"]) for y in (y0, y1)]
            w = [W4()[W4().y == y].groupby(W4().k // (100 if p["level"] == 2 else 1)).x.sum() for y in (y0, y1)]
        d = pd.concat([x[0].rename("a"), x[1].rename("b"), w[0].rename("A"), w[1].rename("B")], axis=1)
        d = d[(d.a > 0) & (d.b > 0)].nlargest(p["n"], "b")
        out = columns(
            s,
            {
                (k if isinstance(k, str) else f"{k:0{p['level']}d}"): {
                    "x": r.b,
                    "g": pace(r.A, r.B),
                    "h": pace(r.a, r.b),
                    "right": pace(r.A, r.B) - base,
                    "up": pace(r.a, r.b) - pace(r.A, r.B),
                    "s0": r.a / r.A,
                    "s1": r.b / r.B,
                    "part": r.b / x[1].sum(),
                }
                for k, r in d.iterrows()
            },
        )
    if i == "newgoods":
        d = f6(c0, fl)
        by = "p" if p["by"] == "partner" else "k"
        a, b = [d[d.y == y].groupby(d.p if by == "p" else d.k // (1 if p["level"] == 6 else 100)).v.sum() for y in (y0, y1)]
        z = pd.concat([a.rename("a"), b.rename("b")], axis=1).fillna(0)
        c = p["n"]
        z = z[((z.a < c / 10) & (z.b >= c)) | ((z.b < c / 10) & (z.a >= c))]
        if by == "p":
            z = z[[not (silent(c0, k, y0) or silent(c0, k, y1)) for k in z.index]]
        out = columns(
            s, {(k if by == "p" else f"{k:0{p['level']}d}"): {"a": r.a, "b": r.b, "d": r.b - r.a, "part": r.b / b.sum() if r.b >= c else r.a / a.sum()} for k, r in z.iterrows()}
        )
    if i == "penetration":
        d = f6(c0, "x")
        d = d[d.y == y1]
        z = d.groupby([d.k // 100, "p"]).v.sum().reset_index()
        n = (z.v >= p["n"]).groupby(z.k).sum()
        w = W4()[(W4().y == y1) & (W4().m >= p["n"]) & (W4().c != c0)].groupby("k").size()
        x = z.groupby("k").v.sum()
        out = columns(s, {f"{k:04d}": {"n": a, "N": w[k], "p": a / w[k], "x": x[k]} for k, a in n.items() if k in w.index})
    if i == "survival":
        d = f6(c0, fl).pivot_table(index=["k", "p"], columns="y", values="v", aggfunc="sum", fill_value=0).reindex(columns=range(y0, y1 + 1), fill_value=0)
        st = np.where(d.to_numpy() >= p["n"], "1", "0").astype(object)
        dark = {q_: [silent(c0, q_, y) for y in range(y0, y1 + 1)] for q_ in d.index.get_level_values("p").unique()}
        E, A = Counter(), Counter()
        for (k, q_), row in zip(d.index, st):
            line = "".join("?" if u else z for u, z in zip(dark[q_], row))
            for m in re.finditer(r"(?<=0)(1+)(0|\?|$)", line):
                (E if m[2] == "0" else A)[len(m[1])] += 1
        S_, gw, truth = 1.0, 0.0, {}
        for n in range(1, max([*E, *(l - 1 for l in A)]) + 1):  # последний год, за которым ещё можно проследить
            r = sum(v_ for h in (E, A) for l, v_ in h.items() if l >= n)
            S_ *= 1 - E[n] / r
            gw += E[n] / (r * (r - E[n])) if r > E[n] else 0
            truth[str(n)] = {"alive": S_, "risk": r, "ended": E[n], "lo": max(0, S_ - Z95 * S_ * math.sqrt(gw)), "hi": min(1, S_ + Z95 * S_ * math.sqrt(gw))}
        out = columns(s, truth)
    if i == "hhi" and v == "unctad":

        def un(r, y):
            if p.get("by") == "product":
                a = W4()[(W4().c == r) & (W4().y == y)].x
                n = NP
            else:
                a = comp(r, "partner", p.get("flow", "m"), y)
                a = a[a > 0]
                n = len(a)
            z = (a / a.sum()) ** 2
            return (math.sqrt(z.sum()) - math.sqrt(1 / n)) / (1 - math.sqrt(1 / n))

        NP = len({k // 100 for k in W6().k})
        out = cells(s, un)
    if i == "gl" and v == "balanced":

        def gb(r, y):
            if silent(r, o, y):
                return np.nan
            a, b = [pick(r, f_, y, o, p["level"]) for f_ in "xm"]
            z = pd.concat([a, b], axis=1).fillna(0).to_numpy()
            t = z.sum()
            u = abs(z[:, 0] - z[:, 1]).sum()
            w = abs(z[:, 0].sum() - z[:, 1].sum())
            return (t - u) / (t - w)

        out = cells(s, gb)
    if i == "lafay" and v == "michaely":

        def mi(r, y):
            a, b = [comp(c0, "product", f_, y, p["level"]) for f_ in "xm"]
            return 100 * (a.get(int(r), 0) / a.sum() - b.get(int(r), 0) / b.sum())

        out = cells(s, mi)
    if i == "regional-share" and v == "sized":
        U = {
            "u:asean": "BRN KHM IDN LAO MYS MMR PHL SGP THA VNM TLS".split(),
            "u:eu": "AUT BEL BGR HRV CYP CZE DNK EST FIN FRA DEU GRC HUN IRL ITA LVA LTU LUX MLT NLD POL PRT ROU SVK SVN ESP SWE".split(),
            "u:eaeu": "ARM BLR KAZ KGZ RUS".split(),
            "u:cis": None,
        }

        def rs(r, y):
            u = U[r]
            if not u:
                return None
            d = M()[(M().y == y) & M().i.isin(u)]
            a = d[d.j.isin(u)].v.sum()
            b = d.v.sum()
            return (a / b) / (b / M()[M().y == y].v.sum())

        out = cells(s, rs)
    if i == "tot" and v in ("price", "income", "gross"):
        T = {}

        def tt(r, y):
            if r not in T:
                T[r] = prices(r, "x", y0, y1), prices(r, "m", y0, y1)
            px, pm = T[r][0][y], T[r][1][y]
            a, b = X()[y, r] / X()[y0, r], I()[y, r] / I()[y0, r]
            return {"income": 100 * a / (pm / 100), "gross": 100 * (b / pm) / (a / px)}[v]

        out = cells(s, tt)
    return out
