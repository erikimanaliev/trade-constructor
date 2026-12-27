"""Второй расчёт: общий слой. Сырые записи BACI, справочники, данные Всемирного банка. Код сайта не используется."""

from __future__ import annotations

import json
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / ".verify"
DATA = ROOT / "data"
load = lambda path: json.loads(Path(path).read_text("utf8"))

REF = load(DATA / "refs/countries.json")
CODE = {c["i"]: c["c"] for c in REF["countries"]}
ISO = {v: k for k, v in CODE.items()}
GROUPS = {g["id"]: g["members"] for g in REF["groups"]}
BROAD = {b["id"]: (b.get("chapters") or list(range(b["from"], b["to"] + 1))) for b in REF["broad"]}
FOCUS = REF["focus"]
REPORTING = load(DATA / "refs/reporting.json")
NAN = float("nan")

con = duckdb.connect()
con.execute("set threads=2")
con.execute("set memory_limit='5GB'")
SERIES = {"HS12": range(2012, 2025), "HS92": range(1995, 2025)}
said: dict[int, set[int]] = {}
present: set[tuple[int, int]] = set()


def absent(iso: str, y: int) -> bool:
    """За год в BACI нет ни одной записи об этой территории."""
    return (CODE[iso], y) not in present


_tables: dict[str, pd.DataFrame] = {}
_now = ""
forget = [_tables.clear]  # Что забыть при смене ряда: посчитанное по одному ряду к другому не подходит


def use(series: str) -> None:
    """HS12: основной ряд с 2012 года. HS92: длинный ряд в кодах 1992 года."""
    global _now, S6
    if series == _now:
        return
    _now = series
    for clear in forget:
        clear()
    raw = (WORK / "raw" / series).as_posix()
    # b лежит по продавцам, bm те же записи по покупателям; own без партнёров, world без стран
    for view, files in (("b", "x/*"), ("bm", "m/*"), ("own", "countries"), ("world", "world")):
        con.execute(f"create or replace view {view} as select * from '{raw}/{files}.parquet'")
    present.clear()
    present.update(con.execute("select distinct c, t from own").fetchall())
    # Чьи отчёты есть в этом ряду: в HS12 нет отчётов, сданных в кодах старше 2012 года, и опоздавших к выпуску
    said.clear()
    for y, who in REPORTING["years"].items():
        lost = set(REPORTING.get("late", {}).get(y, []))
        if series == "HS12":
            lost |= set(REPORTING.get("old", {}).get(y, []))
        said[int(y)] = set(who) - lost
    S6 = [k for k in con.execute("select distinct k from world").df().k.astype(int) if k not in (710820, 711890, 999999)]


def silent(a: str, b: str, y: int) -> bool:
    """Торговля неизвестна, а не равна нулю: ни одна из двух стран за год не отчиталась или одной из них в BACI тогда не было."""
    return y in said and ((CODE[a] not in said[y] and CODE[b] not in said[y]) or absent(a, y) or absent(b, y))


_wb: dict[str, dict] = {}


def wb(code: str) -> dict:
    if code not in _wb:
        _wb[code] = load(DATA / f"wb/{code}.json")
    return _wb[code]


def macro(code: str, iso: str, y: int) -> float:
    d = wb(code)
    s, n = d["v"].get(iso), y - d["from"]
    return NAN if s is None or n < 0 or n >= len(s) or s[n] is None else s[n]


def macro_last(code: str, iso: str, y: int) -> float:
    """Значение за год, а если его нет, последнее известное до него."""
    return next((v for z in range(y, wb(code)["from"] - 1, -1) if (v := macro(code, iso, z)) == v), NAN)


ex = lambda L: [m for t in L for m in (GROUPS[t[2:]] if t[:2] in ("g:", "u:") else [t])]


def pf(P):
    if not P:
        return None
    o = []
    for p in P:
        if p.startswith("b:"):
            o.append(f"k//10000 in ({','.join(map(str, BROAD[p[2:]]))})")
        else:
            o.append(f"k//{10 ** (6 - len(p))}={int(p)}")
    return "(" + " or ".join(o) + ")"


def T(who, flow, by="total", level=4, partners=(), xp=(), prod=(), xprod=(), val="v", years=(2012, 2024), noself=None):
    """who: iso | u:союз | None (мир). Возвращает таблицу: строки by, столбцы годы."""
    key = json.dumps([who, flow, by, level, list(partners), list(xp), list(prod), list(xprod), val, list(years)])
    if key in _tables:
        return _tables[key]
    if flow in ("turnover", "balance"):
        a, b = (T(who, f, by, level, partners, xp, prod, xprod, val, years) for f in "xm")
        r = a.add(b, fill_value=0) if flow == "turnover" else a.sub(b, fill_value=0)
    else:
        me, ot = ("i", "j") if flow == "x" else ("j", "i")
        w = [f"t between {years[0]} and {years[1]}"]
        if who:
            w.append(f"{me} in ({','.join(str(CODE[m]) for m in ex([who]))})")
        if partners:
            w.append(f"{ot} in ({','.join(str(CODE[m]) for m in ex(partners))})")
        if xp:
            w.append(f"{ot} not in ({','.join(str(CODE[m]) for m in ex(xp))})")
        if prod:
            w.append(pf(prod))
        if xprod:
            w.append("not " + pf(xprod))
        # Самый маленький файл, в котором есть нужные столбцы
        flat = by not in ("partner", "reporter") and not partners and not xp
        table = "b" if flow == "x" else "bm"
        if flat and who:
            table = f"(select {me}: c, k, t, v, q, w from own where flow='{flow}')"
        elif flat:
            table = "world"
        g = {"total": "0", "partner": ot, "product": f"k//{10 ** (6 - level)}", "reporter": me}[by]
        e = {"v": "sum(v)", "q": "sum(q)", "w": "sum(w)" if flat else "sum(case when q>0 then v else 0 end)"}[val]
        d = con.execute(f"select {g} g,t,{e} v from {table} where {' and '.join(w)} group by all").df()
        if by in ("partner", "reporter"):
            d["g"] = d.g.map(ISO)
        elif by == "product":
            d["g"] = d.g.map(lambda x: str(int(x)).zfill(level))
        else:
            d["g"] = ""
        r = d.pivot(index="g", columns="t", values="v")
    r = r.reindex(columns=range(years[0], years[1] + 1)).fillna(0.0)
    _tables[key] = r
    return r


tot = lambda *a, **k: T(*a, **{**k, "by": "total"}).sum()


# Сравнение ----------------------------------------------------------------
class Found(list):
    """Что не сошлось. checked: сколько чисел сравнили."""

    checked = 0


def near(a: float, b: float, tol: float, small: float = 1e-9) -> bool:
    return abs(a - b) <= max(tol * abs(b), small)


def floor(scale: float) -> float:
    """Числа на сайте лежат с семью знаками, и у маленькой разности двух больших чисел точнее они быть не могут."""
    return scale * (1e-7 if scale < 1e4 else 1e-8) if np.isfinite(scale) else 0.0


def largest(values) -> float:
    return max((abs(v) for v in values if v is not None and np.isfinite(v)), default=0.0)


# Разности: их точность задают слагаемые, а не сам ответ. У безразмерных она известна заранее, у денег зависит от потоков
UNIT = {k: 1e-6 for k in "income-response ntb rsca nrca arca vollrath introversion krugman shift lafay mirror-gap balance-gdp".split()} | {k: 2e-5 for k in "growth cagr contribution".split()}
MONEY = {"potential", "ru-trade-month", "services"}
RATE = {"g", "h", "right", "up"}  # столбцы с темпами прироста


def room(s: dict, col: str = "", values=None) -> float:
    """Сколько простить числу сверх относительной точности. Только разности теряют знаки рядом с большими слагаемыми; продажа, цена или доля
    точны сами по себе, и мелкая строка рядом с большой обязана сойтись так же."""
    p, i = s.get("p") or {}, s.get("id")
    if i in UNIT or col in RATE:
        return UNIT.get(i, 2e-5)
    if i in MONEY or col == "d" or p.get("flow") == "balance" or p.get("variant") in ("balance", "michaely"):
        return max(1e-6, floor(largest(s["y"] if values is None else values)))
    return 1e-9


def shape(s: dict) -> list:
    """Повторы. Одинаковые строки или периоды сошлись бы каждый сам с собой, хотя таблица уже неверная."""
    out = []
    for what, ids in (("строка", [r["id"] for r in s["rows"]]), ("период", s.get("axis") or []), ("столбец", s.get("cols") or [])):
        out += [(f"{what} {x} повторяется", None, None) for x in sorted({x for x in ids if ids.count(x) > 1})]
    if len(s["y"]) != len(s["rows"]) * len(s.get("cols") or s.get("axis") or [""]):
        out.append((f"чисел {len(s['y'])}, а строк {len(s['rows'])}", None, None))
    return out


def expected(s: dict) -> tuple[list, list]:
    """Какие страны и периоды просили. Страны только там, где строка таблицы это страна."""
    p, axis = s.get("p") or {}, s["axis"]
    ids = {r["id"] for r in s["rows"]}
    asked = [c for c in p.get("countries") or [] if c[:2] == "u:"] + ex([c for c in p.get("countries") or [] if c[:2] != "u:" and c != "all"])
    rows = asked if ids and ids <= set(asked) else []
    years = p.get("years")
    if not years or not axis:
        return rows, []
    if all(len(x) == 4 and x.isdigit() for x in axis) and len(axis) > 1:
        return rows, [str(y) for y in range(years[0], years[1] + 1)]
    if all(len(x) == 7 for x in axis):
        return rows, [f"{y}-{m:02d}" for y in range(years[0], years[1] + 1) for m in range(1, 13)]
    return rows, []


def cells(s: dict, get, small: float = 0, tol: float = 1e-6) -> Found:
    """Таблица «строки и периоды». get(строка, период) даёт число, NaN это «данных нет», None это «здесь не считаем».

    Пропуск на сайте верен, только если данных нет и здесь: известный ноль это число, и пропасть он не может.
    Страна или год, которые просили, а на сайте их нет, тоже расхождение, если здесь для них есть число."""
    out, w, small = Found(shape(s)), len(s["axis"]), max(small, room(s))
    ask = lambda row, lab: get(row, int(lab) if len(lab) == 4 and lab.isdigit() else lab)
    for r, row in enumerate(s["rows"]):
        for k, lab in enumerate(s["axis"]):
            a, b = s["y"][r * w + k], ask(row["id"], lab)
            if b is None:
                continue
            blank = not np.isfinite(b)
            out.checked += 1
            if (a is None) != blank or not (blank or near(a, b, tol, small)):
                out.append((f"{row['id']}, {lab}", a, None if blank else float(b)))
    ids, (rows, labs) = [r["id"] for r in s["rows"]], expected(s)
    for row in [*ids, *(c for c in rows if c not in ids)]:
        lost = [lab for lab in (labs or s["axis"]) if (row not in ids or lab not in s["axis"]) and known(ask, row, lab)]
        if lost:
            out.append((f"{row}: на сайте нет {'строки' if row not in ids else 'периодов ' + ', '.join(lost[:3])}", None, None))
    return out


def known(ask, row: str, lab: str) -> bool:
    """Есть ли у второго расчёта число там, где на сайте нет ни строки, ни столбца."""
    try:
        b = ask(row, lab)
    except (KeyError, IndexError, ZeroDivisionError):
        return False
    return b is not None and bool(np.isfinite(b))


def columns(s: dict, truth: dict, tol: float = 1e-6) -> Found:
    """Таблица «строки и столбцы». Набор строк тоже должен совпасть."""
    out, w, ids = Found(shape(s)), len(s["cols"]), [r["id"] for r in s["rows"]]
    small = {c: room(s, c, s["y"][k::w]) for k, c in enumerate(s["cols"])}
    for r in set(truth) - set(ids):
        out.append((f"{r}: строки нет на сайте", None, None))
    for i, r in enumerate(ids):
        if r not in truth:
            out.append((f"{r}: лишняя строка на сайте", None, None))
            continue
        for col, b in truth[r].items():
            a, blank = s["y"][i * w + s["cols"].index(col)], not np.isfinite(b)
            out.checked += 1
            if (a is None) != blank or not (blank or near(a, b, tol, small[col])):
                out.append((f"{r}, {col}", a, None if blank else float(b)))
    return out


class Report:
    """Итог одной части проверки: .verify/out/<часть>.json"""

    def __init__(self, part: str):
        self.part, self.rows = part, []

    def add(self, what: str, checked: int, bad: list, note: str = "") -> None:
        bad = sorted(bad, key=lambda x: -abs((x[1] or 0) - (x[2] or 0)) / max(abs(x[2] or 0), 1e-9))
        self.rows.append({"what": what, "checked": int(checked), "bad": len(bad), "worst": [list(x) for x in bad[:3]], "note": note})

    def save(self) -> None:
        out = WORK / "out"
        out.mkdir(parents=True, exist_ok=True)
        (out / f"{self.part}.json").write_text(json.dumps(self.rows, ensure_ascii=False, indent=1), "utf8")
        print(f"{self.part}: расчётов {len(self.rows)}, чисел {sum(r['checked'] for r in self.rows)}, не сошлось в {sum(r['bad'] > 0 for r in self.rows)}", flush=True)
