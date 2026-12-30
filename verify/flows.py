"""Показатели, которые считаются из таблиц «кто, что, за год»: доли, темпы, концентрация, RCA, цены, внутриотраслевая торговля."""

from core import *
import core


def ncode(level, prod=(), xprod=()):
    d = pd.DataFrame({"k": core.S6})
    q = f"select count(distinct k//{10 ** (6 - level)}) n from d where true"
    if prod:
        q += " and " + pf(prod)
    if xprod:
        q += " and not " + pf(xprod)
    return int(con.sql(q).df().n[0])


sh = lambda t: t / t.sum()


def theil(x, n):
    s = x[x > 0] / x.sum()
    return (s * np.log(s * n)).sum()


def gini(x, n):
    s = np.sort(x[x > 0] / x.sum())
    k = np.arange(n - len(s) + 1, n + 1)
    return 2 * (k * s).sum() / n - (n + 1) / n


def links(V, Q, cut, kind="F"):
    P = V / Q
    out = [100.0]
    ys = list(V.columns)
    for a, b in zip(ys, ys[1:]):
        ok = (V[a] > 0) & (V[b] > 0) & (Q[a] > 0) & (Q[b] > 0)
        r = P[b] / P[a]
        ok &= (r <= cut * (1 + 1e-9)) & (r >= 1 / (cut * (1 + 1e-9)))
        p0, p1, q0, q1 = P[a][ok], P[b][ok], Q[a][ok], Q[b][ok]
        L = (p1 * q0).sum() / (p0 * q0).sum()
        A = (p1 * q1).sum() / (p0 * q1).sum()
        out.append(out[-1] * {"L": L, "P": A, "F": np.sqrt(L * A)}[kind])
    return pd.Series(out, index=ys)


def unknown(p, c, item, y) -> bool:
    """Пропуск на сайте верен, если торговля неизвестна: страны за этот год в данных нет или с выбранным партнёром не отчиталась ни одна сторона."""
    if c not in CODE or not isinstance(y, int):
        return False
    other = item if item in CODE else p.get("partner") if p.get("partner") in CODE else (p.get("partners") or [None])[0] if len(p.get("partners") or []) == 1 else None
    return absent(c, y) or (other in CODE and silent(c, other, y))


def calc(id, p, c):
    """-> таблица (строки item или '') по годам для страны c"""
    y = tuple(p["years"])
    f = p.get("flow") or "x"
    by = p.get("by") or "total"
    lv = p.get("level") or 4
    pa = [x for x in (p.get("partners") or []) if x != "world"]
    xp = p.get("exceptPartners") or []
    pr = p.get("products") or []
    xr = p.get("exceptProducts") or []
    par = p.get("partner")
    par = None if par in (None, "world") else par
    kw = dict(partners=pa, xp=xp, prod=pr, xprod=xr, years=y)
    one = lambda s: pd.DataFrame([s.values], index=[""], columns=s.index)
    A = lambda flow=f, by=by, **k: T(c, flow, by, lv, **{**kw, **k})
    v = p.get("variant")
    if id == "trade":
        if v == "tons":  # торговля есть, а веса нет: вес неизвестен, а не равен нулю
            q = A(val="q")
            return q.mask((q == 0) & (A(val="v").reindex(q.index) > 0))
        return A()
    if id == "growth":
        t = A()
        return (t / t.shift(1, axis=1) - 1) * 100
    if id == "index":
        t = A()
        return t.div(t[p["base"]], axis=0) * 100
    if id == "cagr":
        t = A()
        return (((t[y[1]] / t[y[0]]) ** (1 / (y[1] - y[0])) - 1) * 100).to_frame("")
    if id == "contribution":
        t = A()
        base = t.shift(1, axis=1)
        if by == "partner" and c in CODE:
            for q in t.index:
                for z in t.columns:  # прирост неизвестен, если неизвестна торговля в любом из двух лет
                    if silent(c, q, z) or silent(c, q, z - 1):
                        base.at[q, z] = np.nan
        return (t - base) / base.sum() * 100
    if id == "coverage":
        return A("x", "total") / A("m", "total")
    if id in ("openness", "percapita"):
        code = {"openness": "NY.GDP.MKTP.CD", "percapita": "SP.POP.TOTL"}[id]
        t = A(p.get("flow") or "turnover", "total")
        d = pd.Series({k: macro(code, c, k) for k in t.columns})
        return t * 1000 / d
    if id == "share":
        return A(by="total", partners=[par]) / A(by="total")
    if id == "structure":
        return sh(A())
    if id == "goods-share":
        return A(by="total") / A(by="total", prod=[], xprod=[])
    if id == "world-share":
        return A(by="total") / T(None, f, "total", lv, **{**kw, "partners": [], "xp": []})
    if id == "ntb":
        a, b = A("x").align(A("m"), fill_value=0)
        return (a - b) / (a + b)
    if id in ("rca", "rsca", "nrca", "arca", "rca-count", "krugman", "vollrath"):
        a = A("x", "product")
        w = T(None, "x", "product", lv, **{**kw, "partners": [], "xp": []})
        a = a.reindex(w.index).fillna(0)
        t = tot(c, "x", years=y, partners=pa)
        W = tot(None, "x", years=y)
        r = (a / t) / (w / W)
        if id == "rca":
            return r
        if id == "rsca":
            return (r - 1) / (r + 1)
        if id == "nrca":
            return (a / W - w / W * t / W) * 1e4
        if id == "arca":
            return (a / t - w / W) * 100
        if id == "rca-count":
            return one((r >= 1).sum())
        if id == "krugman":
            s = (a / t - w / W).abs().sum()
            return one(s if v == "krugman" else s / 2)
        m = A("m", "product").reindex(w.index).fillna(0)
        n = tot(c, "m", years=y)
        rxa = (a / (t - a)) / ((w - a) / ((W - w) - (t - a)))
        rmp = (m / (n - m)) / ((w - m) / ((W - w) - (n - m)))
        return {"rxa": rxa, "rmp": rmp, "rta": rxa - rmp, "rc": np.log(rxa) - np.log(rmp)}[v]
    if id == "lafay":
        a, b = A("x", "product").align(A("m", "product"), fill_value=0)
        X, M = A("x", "total", prod=[], xprod=[]).sum(), A("m", "total", prod=[], xprod=[]).sum()
        # Вес товара это его доля в обороте. Оборота нет, вес ноль, и вклад ноль, а не 0/0
        return (100 * ((a - b) / (a + b) - (X - M) / (X + M)) * (a + b) / (X + M)).mask(a + b == 0, 0.0)
    if id in ("hhi", "cr", "theil", "gini", "entropy", "count"):
        t = A()
        s = sh(t)
        n = ncode(lv, pr, xr) if by == "product" else None
        if id == "hhi":
            h = (s**2).sum()
            k = (t > 0).sum()
            return one({"hhi": h * 1e4, "norm": (h - 1 / k) / (1 - 1 / k) * (1e4), "eff": 1 / h}[v or "hhi"])
        if id == "cr":
            return one(s.apply(lambda x: x.nlargest(p["n"]).sum()) * 100)
        if id == "theil":
            return one(t.apply(lambda x: theil(x, n or (x > 0).sum())))
        if id == "gini":
            return one(t.apply(lambda x: gini(x, n or (x > 0).sum())))
        if id == "entropy":
            H = -(s * np.log(s.where(s > 0))).sum()
            return one(np.exp(H) if v == "eff" else H)
        return one((t > 0).sum())
    if id == "theil-parts":
        t = A("x", "product")
        n = ncode(lv, pr, xr)
        k = (t > 0).sum()
        e = np.log(n / k)
        s = sh(t)
        i = (s * np.log(s.where(s > 0) * k)).sum()
        return one({"total": e + i, "ext": e, "int": i}[v]) if v in ("total", "ext", "int") else pd.DataFrame({"ext": e, "int": i}).T
    if id in ("fk", "complementarity"):
        o = T(par, "x" if id == "fk" else "m", "product", lv, prod=pr, xprod=xr, years=y)
        a, b = A("x", "product").align(o, fill_value=0)
        m = np.minimum(sh(a), sh(b)).sum() * 100
        return one(m if id == "fk" else (1 - (sh(a) - sh(b)).abs().sum() / 2) * 100)
    if id == "intensity":
        # С поправкой на саму страну союз берём одним целым: торговля между его странами не входит ни в вывоз, ни в рынок
        out = {} if v == "wits" else {"xp": [c]}
        a = A("x", "total", partners=[par], **out).sum() / A("x", "total", **out).sum()
        w = dict(prod=pr, xprod=xr, years=y)
        M = tot(par, "m", **w)
        W = tot(None, "m", **w)
        mi = tot(c, "m", **w)
        return one(a / (M / W)) if v == "wits" else one(a / ((M - sum((tot(z, "m", **w) for z in set(ex([c])) & set(ex([par]))), 0 * M)) / (W - mi)))
    if id == "regional-share":
        return A(f, "total", partners=[c]) / A(f, "total")
    if id == "introversion":
        I = A("turnover", "total", partners=[c]).sum()
        t = A("turnover", "total").sum()
        W = T(None, "x", "total", years=y).sum()
        S = I / t
        O = (t - I) / (2 * W - t)
        H = S / O
        E = (1 - S) / (1 - O)
        return one((H - E) / (H + E))
    if id == "orientation":
        a = A("x", "product", partners=[par])
        b = A("x", "product", xp=[par])
        a, b = a.align(b, fill_value=0)
        return (a / a.sum()) / (b / b.sum())
    if id == "gl":
        P = [par] if par else []
        a, b = A("x", "product", partners=P).align(A("m", "product", partners=P), fill_value=0)
        return 1 - (a - b).abs() / (a + b) if by == "product" else one(1 - (a - b).abs().sum() / (a + b).sum())
    if id == "miit":
        P = [par] if par else []
        L = p.get("lag") or 1
        yy = y
        a, b = A("x", "product", partners=P, years=yy).align(A("m", "product", partners=P, years=yy), fill_value=0)
        a, b = a - a.shift(L, axis=1), b - b.shift(L, axis=1)
        s = (a.abs() + b.abs()).sum()
        r = 1 - (a - b).abs().sum() / s
        r[[z < y[0] + L or bool(par) and par in CODE and (silent(c, par, z) or silent(c, par, z - L)) for z in r.index]] = np.nan
        return one(r.loc[y[0] :])
    if id == "unit-value":
        return A(val="w") / A(val="q")
    if id in ("price-index", "volume-index", "price-volume", "tot"):
        P = lambda fl, kind="F": links(T(c, fl, "product", 6, **{**kw, "val": "w"}), T(c, fl, "product", 6, **{**kw, "val": "q"}), p["cut"], kind)
        if id == "price-index":
            return one(P(f, v if v in ("L", "P") else "F"))
        if id == "tot":
            return one(P("x") / P("m") * 100)
        t = A(f, "total").sum()
        vi = t / t.iloc[0] * 100
        pi = P(f)
        q = vi / pi * 100
        return one(q) if id == "volume-index" else pd.DataFrame({"value": vi, "price": pi, "volume": q}).T
    if id == "price-gap":
        z = lambda P, val: T(c, "x", "product", 6, partners=P, prod=pr, xprod=xr, years=y, val=val)
        a, q, b, r = z([par], "w"), z([par], "q"), z([], "w"), z([], "q")
        b, r = b.reindex(a.index), r.reindex(a.index)
        h = q * (b - a) / (r - q)
        ok = (a > 0) & (h > 0) & np.isfinite(h) & ((r - q) >= q / 100.01)
        if v == "median":
            g = (a / h).where(ok) * 100
            return one(g.median())
        return one(a.where(ok, 0).sum() / h.where(ok, 0).sum() * 100)
