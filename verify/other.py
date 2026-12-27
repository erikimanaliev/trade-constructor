"""Пошлины, зеркальные отчёты, месячные ряды и справочные показатели: пересчёт по файлам источников."""

import pandas as pd

from core import *

TARIFF = {"applied-w": "TM.TAX.MRCH.WM.AR.ZS", "applied-s": "TM.TAX.MRCH.SM.AR.ZS", "mfn-w": "TM.TAX.MRCH.WM.FN.ZS", "mfn-s": "TM.TAX.MRCH.SM.FN.ZS"}


# Платёжный баланс: числитель и, если показатель это доля, знаменатель
PAYMENTS = {
    "services-share": ("BX.GSR.NFSV.CD", "BX.GSR.GNFS.CD"),
    "remittances-in": ("BX.TRF.PWKR.CD.DT", None),
    "remittances-out": ("BM.TRF.PWKR.CD.DT", None),
    "remittances-gdp": ("BX.TRF.PWKR.CD.DT", "NY.GDP.MKTP.CD"),
    "fdi-in": ("BX.KLT.DINV.CD.WD", None),
    "fdi-out": ("BM.KLT.DINV.CD.WD", None),
    "fdi-gdp": ("BX.KLT.DINV.CD.WD", "NY.GDP.MKTP.CD"),
}


def monthly(values: list, start: str) -> pd.Series:
    return pd.Series([NAN if v is None else float(v) for v in values], index=[str(p) for p in pd.period_range(start, periods=len(values), freq="M")])


def how(s: pd.Series, variant: str | None, years: list) -> pd.Series:
    """Расчёт видит только выбранные годы: первые месяцы окна остаются без суммы за год и без роста."""
    s = s[f"{years[0]}-01" : f"{years[1]}-12"]
    if variant == "sum":
        return s.rolling(12, min_periods=12).sum()
    return (s / s.shift(12) - 1) * 100 if variant == "yoy" else s


def key_rate() -> pd.Series:
    """Средняя по календарным дням из дат решений. Последний месяц считается так же: сверять его с самим файлом бессмысленно."""
    d = load(DATA / "cbr/keyrate.json")
    steps = pd.Series({pd.Timestamp(a): b for a, b in d["steps"]})
    days = steps.reindex(pd.date_range(steps.index[0], pd.Period(d["to"], "M").end_time.normalize())).ffill()
    return days.groupby(days.index.strftime("%Y-%m")).mean()[d["from"] :]


def reported(who: str, flow: str, partner: str) -> pd.Series:
    d = load(DATA / "comtrade/annual.json")
    s = d["v"].get(who, {}).get(flow, {}).get(partner)
    return pd.Series([NAN if v is None else v for v in s], index=map(int, d["axis"]), dtype=float) if s else pd.Series(dtype=float)


def check(s: dict):
    i, p = s["id"], s["p"]
    v, fl, o = p.get("variant"), p.get("flow"), p.get("partner")
    if i == "macro":
        # Деньги сайт держит в тысячах долларов
        unit = 1000 if v in ("NY.GDP.MKTP.CD", "NY.GDP.PCAP.CD") else 1
        return cells(s, lambda r, y: macro(v, r, y) / unit)
    if i == "services":
        sold, bought = (lambda r, y, k=k: macro(k, r, y) / 1000 for k in ("BX.GSR.NFSV.CD", "BM.GSR.NFSV.CD"))
        return cells(s, {"x": sold, "m": bought, "balance": lambda r, y: sold(r, y) - bought(r, y)}[fl])
    if i in PAYMENTS:
        a, b = PAYMENTS[i]
        return cells(s, lambda r, y: macro(a, r, y) / (macro(b, r, y) if b else 1000))
    if i == "tariff":
        return cells(s, lambda r, y: macro(TARIFF[v], r, y))
    if i == "tariff-margin":
        return cells(s, lambda r, y: macro(TARIFF["mfn-w"], r, y) - macro(TARIFF["applied-w"], r, y))
    if i == "tariff-pair":
        d = con.execute(f"select j,y,t from '{(DATA / 'macmap/tariffs.parquet').as_posix()}' where i={CODE[o]}").df()
        t = {(ISO.get(a), int(b)): c for a, b, c in d.itertuples(index=False)}
        return cells(s, lambda r, y: t.get((r, y), NAN))
    if i == "sides":
        me = p["countries"][0]
        q = f"select t,sum(v) from b where i={CODE[o]} and j={CODE[me]} group by all"
        rows = {"seller": reported(o, "x", me), "buyer": reported(me, "m", o), "baci": pd.Series(dict(con.execute(q).fetchall()))}
        return cells(s, lambda r, y: rows[r].get(y, NAN))
    if i == "mirror-gap":
        return cells(s, lambda r, y: 1 - reported(r, "m", o).get(y, NAN) / reported(o, "x", r).get(y, NAN))
    if i == "fresh":
        rows, by = {}, p.get("by") == "product"
        for c in p["countries"]:
            d = load(DATA / f"comtrade/monthly/{c}.json")
            goods = d["v"][fl][o]
            sent = monthly(goods["TOTAL"], d["axis"][0]).notna()
            for item, vals in goods.items():
                if (item == "TOTAL") == by:
                    continue
                z = monthly(vals, d["axis"][0])
                # Товара нет в отчёте за сданный месяц: это ноль, и заменить пропуск надо до суммы и роста, а не после
                rows[(c, item) if by else (c, "")] = how(z.mask(z.isna() & sent, 0.0) if by else z, v, p["years"])
        who = {r["id"]: (r.get("country") or p["countries"][0], r.get("item") or r["id"] if by else "") for r in s["rows"]}
        out = cells(s, lambda r, y: rows[who.get(r, (r, ""))].get(y, NAN))
        # Группа товаров, о которой страна что-то сообщила за эти годы, не может пропасть из таблицы
        out += [(f"{' '.join(k)}: строки нет на сайте", None, None) for k, z in rows.items() if k not in who.values() and (z.fillna(0) != 0).any()]
        return out
    if i == "ru-trade-month":
        d = load(DATA / "cbr/trade.json")
        x, m = (monthly(d[k], d["from"]) * 1000 for k in "xm")
        rows = {k: how(z, v, p["years"]) for k, z in (("x", x), ("m", m), ("b", x - m))}
        return cells(s, lambda r, y: rows[r].get(y, NAN))
    if i == "settlement":
        d = load(DATA / "cbr/settlement.json")[fl]
        rows = {k: monthly(z, d["from"]) for k, z in d["regions"]["Всего"].items()}
        return cells(s, lambda r, y: rows[r].get(y, NAN))
    if i == "rates":
        if v == "key":
            return cells(s, lambda r, y: key_rate().get(y, NAN), tol=1e-4)
        d = load(DATA / ("oil/brent.json" if v == "brent" else "cbr/fx.json"))
        z = monthly(d["v"] if v == "brent" else d["cur"][v.upper()]["m"], d["from"])
        return cells(s, lambda r, y: z.get(y, NAN))
    return None
