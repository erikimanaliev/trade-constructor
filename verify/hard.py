"""Сложные показатели: сложность экономики, пространство товаров, источники роста, зависимость, сеть торговли, реэкспорт."""

import core
from core import *
from flows import sh


def unseen(c, flow, year, goods=""):
    """Партнёры, о торговле с которыми за год не сообщила ни одна сторона: код -> (общий для всех известный год, доля в торговле того года)."""
    me, other, table = ("i", "j", "b") if flow == "x" else ("j", "i", "bm")
    d = con.execute(f"select {other} p, t, sum(v) v from {table} where {me}={CODE[c]} {goods} group by all").df()
    v = d.pivot(index="p", columns="t", values="v").reindex(columns=list(core.SERIES[core._now])).fillna(0)
    share, close, hidden = v / v.sum(), sorted(v.columns, key=lambda y: (abs(y - year), y)), {}
    for q in v.index:
        if q in ISO and silent(c, ISO[q], year):
            near = next((y for y in close if not silent(c, ISO[q], y)), None)
            if near is not None and v.at[q, near] > 0:
                hidden[q] = share.at[q, near]
    # Доли разных лет не складываются: для всех берётся один год, ближайший из тех, где видны все эти партнёры или почти все (99 % по их доле)
    seen = {y: sum(s for q, s in hidden.items() if not silent(c, ISO[q], y)) for y in close}
    base = next((y for y in close if seen[y] >= 0.99 * max(seen.values())), None)
    return {q: (base, 0.0 if silent(c, ISO[q], base) else share.at[q, base]) for q in hidden}


LOST = 0.2  # Больше этой части торговли не видно: сайт ответа за год не даёт


def lost(c, flow, year, goods=""):
    return min(1, sum(s for _, s in unseen(c, flow, year, goods).values()))


def world(y):
    return con.execute(f"select c i,k//100 h,sum(v) v from own where flow='x' and t={y} group by all").df().pivot(index="i", columns="h", values="v").fillna(0)


def cx(y):
    X = world(y)
    T_ = X.sum(axis=1)
    W = X.sum()
    R = X.div(T_, axis=0) / (W / W.sum())
    big = [i for i in X.index if T_[i] >= 1e6 and (i == 490 or macro_last("SP.POP.TOTL", ISO.get(i, ""), y) >= 1e6)]
    M = (R.loc[big, W[W >= 1e5].index] >= 1).astype(float)
    while True:
        m = M.loc[M.sum(axis=1) > 0, M.sum() > 0]
        if m.shape == M.shape:
            break
        M = m
    d, u = M.sum(axis=1), M.sum()
    A = (M / u) @ M.T
    S = A.div(np.sqrt(d), axis=0).div(np.sqrt(d), axis=1)
    val, vec = np.linalg.eigh(S.values)
    l = val[-2]
    k = vec[:, -2] / np.sqrt(d.values)
    if np.corrcoef(k, d)[0, 1] < 0:
        k = -k
    K = pd.Series(k * l, M.index)
    eci = (K - K.mean()) / K.std(ddof=0)
    q = M.T @ (K / l) / u
    raw = q / K.std(ddof=0)
    pci = (q - K.mean()) / K.std(ddof=0)
    return dict(X=X, T=T_, W=W, R=R, M=M, d=d, u=u, eci=eci, pci=pci, raw=raw, big=big)


def prox(M):
    co = M.T @ M
    u = np.diag(co)
    return co / np.maximum.outer(u, u)


def prody(y):
    z = cx(y)
    X = z["X"].loc[[i for i in z["big"] if macro_last("NY.GDP.PCAP.PP.KD", ISO.get(i, ""), y) > 0]]
    Y = pd.Series({i: macro_last("NY.GDP.PCAP.PP.KD", ISO[i], y) for i in X.index})
    s = X.div(X.sum(axis=1), axis=0)
    p = s.mul(Y, axis=0).sum() / s.sum()
    return p, (s * p.fillna(0)).sum(axis=1), Y, z


def rk(s):
    return s.rank(ascending=False, method="min")


def go(id, p):
    y = p["years"]
    a, z = y
    pr = p.get("products") or []
    xr = p.get("exceptProducts") or []
    lv = p.get("level") or 4
    v = p.get("variant")
    par = p.get("partner")
    par = None if par in (None, "world") else par
    cs = ex([c for c in p["countries"] if c != "all"])
    w1 = f"{'and ' + pf(pr) if pr else ''} {'and not ' + pf(xr) if xr else ''}"
    out = {}
    if id in ("eci",):
        c = cx(z)
        ph = prox(c["M"])
        D = (c["M"] @ ph) / ph.sum()
        coi = ((1 - c["M"]) * D * c["raw"]).sum(axis=1)
        coi = (coi - coi.mean()) / coi.std(ddof=0)
        sp_ = (c["M"] * c["u"]).sum(axis=1) / c["d"]
        return pd.DataFrame({"eci": c["eci"], "rank": rk(c["eci"]), "div": c["d"], "ubi": sp_, "coi": coi, "x": c["T"].reindex(c["d"].index)}).rename(index=ISO)
    if id == "eci-years":
        return pd.DataFrame({y_: cx(y_)["eci"].rename(index=ISO) for y_ in range(a, z + 1)}).reindex(cs)
    if id == "pci":
        c = cx(z)
        return pd.DataFrame({"pci": c["pci"], "rank": rk(c["pci"]), "ubi": c["u"], "w": c["W"].reindex(c["u"].index)}).rename(index=lambda k: str(k).zfill(4))
    if id == "space":
        c = cx(z)
        i = CODE[cs[0]]
        ph = prox(c["M"])
        m = c["M"].loc[i]
        reach = ph.sum()
        D = (ph @ m) / reach
        g = ph @ ((1 - m) * c["raw"] / reach)
        W0 = con.execute(f"select k//100 h,sum(v) v from world where t={a} group by all").df().set_index("h").v
        W = c["W"].reindex(m.index)
        r = pd.DataFrame(
            {
                "density": D,
                "pci": c["pci"],
                "gain": g,
                "rca": c["R"].loc[i].reindex(m.index),
                "x": c["X"].loc[i].reindex(m.index),
                "w": W,
                "growth": (W / W0.reindex(m.index)) ** (1 / (z - a)) - 1,
                "distance": 1 - D,
            }
        )[m == 0]
        return r.rename(index=lambda k: str(k).zfill(4))
    if id == "expy":
        _, e, Y, c = prody(z)
        X_ = np.log(Y)
        b = np.polyfit(X_, np.log(e), 1)
        return pd.DataFrame({"expy": e, "rank": rk(e), "income": Y, "gap": e / np.exp(np.polyval(b, X_)) - 1, "x": c["T"].reindex(e.index)}).rename(index=ISO)
    if id == "prody":
        q, _, _, c = prody(z)
        return pd.DataFrame({"prody": q, "rank": rk(q), "w": c["W"]}).rename(index=lambda k: str(k).zfill(4))
    if id == "expy-years":
        q, *_ = prody(p["base"])
        q = q.rename(index=lambda k: str(k).zfill(4))
        r = {}
        for c in cs:
            t = T(c, "x", "product", 4, years=tuple(y))
            r[c] = (sh(t).mul(q.reindex(t.index), axis=0)).sum()
        return pd.DataFrame(r).T
    if id == "margins":
        if lv == 6 and not all(c in FOCUS for c in ([par] if par else cs)):
            lv = 4
        r = {}
        for c in cs:
            o = T(c, "x", "product", lv, partners=[par] if par else [], prod=pr, xprod=xr, years=tuple(y))
            w = T(par, "m", "product", lv, prod=pr, xprod=xr, years=tuple(y))
            o = o.reindex(w.index).fillna(0)
            rest = (w - o).clip(lower=0)
            rest = rest.where(rest > 1e-6 * w, 0)
            th = rest.where(o > 0, 0).sum()
            e, i, s = th / rest.sum(), o.sum() / th, o.sum() / rest.sum()
            n = (o > 0).sum()
            r[c] = (
                {"share": s[z] / s[a] - 1, "dext": e[z] / e[a] - 1, "dint": i[z] / i[a] - 1, "ext0": e[a], "ext1": e[z], "int0": i[a], "int1": i[z], "goods0": n[a], "goods": n[z]}
                if v == "growth"
                else {"ext": e, "int": i}[v]
            )
        return pd.DataFrame(r).T
    if id == "dependence":
        r = []
        for c in cs:
            d = con.execute(f"select t,k//{10 ** (6 - lv)} h,i,sum(v) v from bm where j={CODE[c]} and t between {a} and {z} {w1} group by all").df()
            own = con.execute(f"select t,k//{10 ** (6 - lv)} h,sum(v) o from own where flow='x' and c={CODE[c]} and t between {a} and {z} {w1} group by all").df()
            d["v"] = d.v.round(5)
            d = d.sort_values(["t", "h", "i"], ignore_index=True)  # при равенстве главный тот, чей код меньше
            d["s"] = d.v / d.groupby(["t", "h"]).v.transform("sum")
            d["s2"] = d.s**2 * 1e4
            top = d.loc[d.groupby(["t", "h"]).v.idxmax()][["t", "h", "i", "s"]].rename(columns={"i": "top", "s": "ts"})
            g = d.groupby(["t", "h"]).agg(v=("v", "sum"), hhi=("s2", "sum"), n=("i", "count")).reset_index().merge(top, on=["t", "h"]).merge(own, "left", ["t", "h"])
            g["o"] = g.o.fillna(0)
            tt = g.groupby("t").v.sum()
            ok = (g.hhi > 4000) & (g.v > g.o) if v == "ec" else g.ts >= p["n"] / 100
            if par:
                ok &= g.top == CODE[par]
            k = g[ok]
            if p["by"] == "product":
                gone = pd.Series(dtype=float)
                for q, (yr, _) in unseen(c, "m", z, w1).items():
                    e = (
                        d[(d.t == yr) & (d.i == q)].set_index("h").s
                        if yr >= a
                        else con.execute(
                            f"select h,sum(case when i={q} then v else 0 end)/sum(v) s from (select k//{10 ** (6 - lv)} h,i,v from bm where j={CODE[c]} and t={yr} {w1}) group by all"
                        )
                        .df()
                        .set_index("h")
                        .s
                    )
                    gone = gone.add(e, fill_value=0)
                x = k[k.t == z].copy()
                was = d[d.t == a].merge(x[["h", "top"]], "inner", left_on=["h", "i"], right_on=["h", "top"]).set_index("h").s
                have = set(d[d.t == a].h)
                x = x.set_index("h")
                return pd.DataFrame(
                    {
                        "v": x.v,
                        "part": x.v / tt[z],
                        "share": x.ts,
                        "was": [was.get(h, 0 if h in have else np.nan) for h in x.index],
                        "hhi": x.hhi,
                        "n": x.n,
                        "own": x.o,
                        "gone": gone.reindex(x.index).fillna(0),
                    }
                ).rename(index=lambda q: str(q).zfill(lv))
            if len(cs) == 1:
                q = k.groupby(["top", "t"]).v.sum().unstack(fill_value=0) / tt
                q.index = q.index.map(ISO)
                return q
            r.append((k.groupby("t").v.sum() / tt).rename(c))
        return pd.DataFrame(r)
    if id == "iit":
        c = cs[0]
        me = CODE[c]
        al = p["n"] / 100
        q = con.execute(f"""select t,k,sum(case when i={me} then v else 0 end) x,sum(case when j={me} then v else 0 end) m,sum(case when i={me} and q>0 then v else 0 end) wx,sum(case when j={me} and q>0 then v else 0 end) wm,sum(case when i={me} then q else 0 end) qx,sum(case when j={me} then q else 0 end) qm
           from (select * from b where i={me} {f"and j={CODE[par]}" if par else ""} union all select * from bm where j={me} {f"and i={CODE[par]}" if par else ""}) where t between {a} and {z} {w1} group by all""").df()
        q["tot"] = q.x + q.m
        q["two"] = 2 * q[["x", "m"]].min(axis=1)
        r = (q.wx / q.qx) / (q.wm / q.qm)
        q["cl"] = np.where(r.isna() | (q.qx == 0) | (q.qm == 0), "unknown", np.where(r > 1 + al, "high", np.where(r < 1 - al, "low", "same")))
        if p["by"] == "product":
            q["h"] = q.k // 10000
            f = lambda y_: q[q.t == y_].groupby("h")
            g = f(z)
            t = g.tot.sum()
            o = {"two": g.two.sum(), "gl": g.two.sum() / t, "gl0": f(a).two.sum() / f(a).tot.sum()}
            for s_ in ("same", "high", "low", "unknown"):
                o[s_] = q[(q.t == z) & (q.cl == s_)].groupby("h").two.sum().reindex(t.index).fillna(0) / t
            o["turn"] = t
            return pd.DataFrame(o).reindex(t.index).rename(index=lambda k: str(k).zfill(2))
        t = q.groupby("t").tot.sum()
        if v == "gl":
            return pd.DataFrame([q.groupby("t").two.sum() / t], index=[c])
        return q.pivot_table(index="cl", columns="t", values="two", aggfunc="sum", fill_value=0) / t
    if id == "mapping":
        c = cs[0]
        X = T(c, "x", "product", lv, prod=pr, xprod=xr, years=(z, z))[z]
        M = T(c, "m", "product", lv, prod=pr, xprod=xr, years=(z, z))[z]
        W = T(None, "x", "product", lv, prod=pr, xprod=xr, years=(z, z))[z]
        idx = X.index.union(M.index)
        X, M, W = (s.reindex(idx).fillna(0) for s in (X, M, W))
        tx, tw = T(c, "x", years=(z, z)).sum()[z], T(None, "x", years=(z, z)).sum()[z]
        r = (X / tx) / (W / tw)
        return pd.DataFrame({"x": X, "m": M, "rsca": (r - 1) / (r + 1), "tbi": (X - M) / (X + M), "rca": r, "part": X / tx}), X.sum()
    if id == "cms":
        broad = not all(c in FOCUS for c in cs)
        b2 = {h: n for n, k in enumerate(BROAD) for h in BROAD[k]}
        names = list(BROAD)

        def cells(w, key):
            d = con.execute(f"select k//10000 h,{key} kk,t,sum(v) v from b where t in ({a},{z}) and {w} {w1} group by all").df()
            if broad:
                d["h"] = d.h.map(b2)
            return d.groupby(["h", "kk", "t"]).v.sum().unstack(fill_value=0).reindex(columns=[a, z], fill_value=0)

        WW = cells("true", "j")
        r = {}
        for c in cs:
            V = cells(f"i={CODE[c]}", "j")
            u = WW.join(V, how="left", lsuffix="w", rsuffix="v").fillna(0)
            u.columns = ["w0", "w1", "v0", "v1"]
            u = u.reset_index()
            u = u[u.kk != CODE[c]]
            u = u[~u.kk.map(lambda k: any(silent(c, ISO[k], q) if k in ISO else CODE[c] not in said[q] and k not in said[q] for q in y))]
            if v == "rivals":
                u["w0"] -= u.v0
                u["w1"] -= u.v1
            u[["w0", "w1"]] = u[["w0", "w1"]].clip(lower=0)
            rate = lambda x0, x1: np.where(x0 > 0, x1 / np.where(x0 > 0, x0, 1) - 1, 0)
            R_ = u.w1.sum() / u.w0.sum() - 1
            gi = u.groupby("h")[["w0", "w1"]].transform("sum")
            ri = rate(gi.w0, gi.w1)
            rk_ = rate(u.w0, u.w1)
            u["world"] = R_ * u.v0
            u["goods"] = (ri - R_) * u.v0
            u["markets"] = (rk_ - ri) * u.v0
            u["rest"] = u.v1 - u.v0 - rk_ * u.v0
            r[c] = u
        P = ["world", "goods", "markets", "rest"]
        if p["by"] in ("partner", "product"):
            u = r[cs[0]]
            g = u.groupby("kk" if p["by"] == "partner" else "h")[P + ["v0", "v1", "w0", "w1"]].sum()
            g = g[g.v0 + g.v1 > 0]
            g["d"] = g.v1 - g.v0
            g["w"] = g.w1 / g.w0 - 1
            g.index = [ISO.get(k, str(k)) if p["by"] == "partner" else (f"b:{names[k]}" if broad else str(k).zfill(2)) for k in g.index]
            return g.drop(columns=["w0", "w1"])
        if len(cs) > 1:
            return pd.DataFrame({c: {**{k: u[k].sum() / u.v0.sum() for k in P}, "growth": u.v1.sum() / u.v0.sum() - 1, "v0": u.v0.sum(), "v1": u.v1.sum()} for c, u in r.items()}).T
        u = r[cs[0]]
        s = pd.Series({k: u[k].sum() for k in P})
        s["total"] = s.sum()
        return pd.DataFrame({"usd": s, "pct": s / u.v0.sum(), "part": s / s.total})
    if id == "network":

        def net(y_):
            return con.execute(f"select i,j,sum(v) v from b where t={y_} {w1} group by all having sum(v)>0").df()

        def pr_(e):
            nn = sorted(set(e.i) | set(e.j))
            ix = {k: n for n, k in enumerate(nn)}
            A = np.zeros((len(nn),) * 2)
            A[e.i.map(ix), e.j.map(ix)] = e.v
            if p["flow"] == "m":
                A = A.T
            s = A.sum(axis=0)
            x = np.ones(len(nn)) / len(nn)  # продавец i получает от покупателя j вес по доле в его ввозе
            for _ in range(500):
                x2 = 0.15 / len(nn) + 0.85 * (A @ np.where(s > 0, x / np.where(s > 0, s, 1), 0) + x[s == 0].sum() / len(nn))
                d = abs(x2 - x).max()
                x = x2
            u = (A + A.T) / 2
            ev = np.linalg.eigh(u)[1][:, -1]
            ev = abs(ev)
            return pd.Series(x, nn), A, nn, pd.Series(ev / ev.max(), nn)

        x, A, nn, ev = pr_(net(z))
        x0, *_ = pr_(net(a))
        R9 = lambda s: rk(s.map(lambda q: float(f"{q:.9g}")))
        own = pd.Series(A.sum(axis=1), nn)
        o = pd.DataFrame(
            {
                "pr": x,
                "place": R9(x),
                "was": R9(x0).reindex(nn),
                "part": own / A.sum(),
                "links": pd.Series((A >= p["n"] * 1000 if p["n"] else A > 0).sum(axis=1), nn),
                "eig": ev,
                "dark": pd.Series({k: sum(1 for o in nn if o in ISO and o != k and k not in said[z] and o not in said[z]) for k in nn}),
            }
        ).rename(index=ISO)
        o = o[o.index.isin(ex([c for c in p["countries"] if c != "all"]))] if "all" not in p["countries"] else o[[k in ISO.values() for k in o.index]]
        for c in o.index:
            if CODE[c] not in said[z] and lost(c, p["flow"], z, w1) > LOST:
                o.loc[c, ["pr", "place", "links", "part", "eig"]] = np.nan
            if CODE[c] not in said[a] and lost(c, p["flow"], a, w1) > LOST:
                o.loc[c, "was"] = np.nan
        return o
    if id == "corridor":
        B = p["base"]
        o = {}
        for c in cs:
            kn = lambda ys: [q for q in ys if not silent(c, par, q) and not silent(c, p["dest"], q)]
            b_, n_ = kn(range(a, B + 1)), kn(range(B + 1, z + 1))
            f = lambda fl, P: T(c, fl, "product", lv, partners=P, prod=pr, xprod=xr, years=tuple(y))
            I, O, AI, AO = f("m", [par]), f("x", [p["dest"]]), f("m", []), f("x", [])
            ix = I.index.union(O.index)
            av = lambda t, ys: t.reindex(ix).fillna(0)[ys].mean(axis=1)
            q = pd.DataFrame({"in0": av(I, b_), "in1": av(I, n_), "out0": av(O, b_), "out1": av(O, n_), "allIn": av(AI, n_), "own": av(AO, b_)})
            q["din"] = q.in1 - q.in0
            q["dout"] = q.out1 - q.out0
            q["both"] = q[["din", "dout"]].min(axis=1).clip(lower=0)
            q["share"] = q.in1 / q.allIn
            D = T(par, "x", "product", lv, partners=[p["dest"]], prod=pr, xprod=xr, years=tuple(y))
            q["direct"] = av(D, n_) - av(D, b_)
            if v == "countries":
                o[c] = {
                    "both": q.both.sum(),
                    "part": q.both.sum() / q.dout.clip(lower=0).sum(),
                    "fresh": q.both[q.own < LITTLE * q.out1].sum(),
                    "goods": (q.both > 0).sum(),
                    "din": q.din.sum(),
                    "dout": q.dout.sum(),
                }
            else:
                q.index = [f"{c}|{k}" for k in q.index]
                o[c] = q
        return pd.DataFrame(o).T if v == "countries" else pd.concat(o.values())


LITTLE = 0.1
