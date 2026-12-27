"""Сравнивает каждый показатель сайта со вторым расчётом.

python verify/indicators.py flows|complex|simple|simple-1|simple-2|other [часть ключа]
"""

from __future__ import annotations

import sys
import traceback

import core
from core import Found, Report, WORK, load, near, np

FLOWS = set(
    """trade growth index cagr contribution coverage openness percapita share structure goods-share world-share ntb rca rsca nrca arca
rca-count krugman vollrath lafay hhi cr theil gini entropy count theil-parts fk complementarity intensity regional-share introversion orientation
gl miit unit-value price-index volume-index price-volume tot price-gap""".split()
)
COMPLEX = set("eci eci-years pci space expy prody expy-years margins dependence iit mapping cms network corridor".split())
OTHER = set(
    "macro tariff tariff-margin tariff-pair sides mirror-gap fresh services services-share remittances-in remittances-out remittances-gdp fdi-in fdi-out fdi-gdp ru-trade-month settlement rates".split()
)
# Варианты показателей из FLOWS, которые считает simple.py
SPECIAL = {("hhi", "unctad"), ("gl", "balanced"), ("lafay", "michaely"), ("regional-share", "sized"), ("tot", "income"), ("tot", "gross")}


def part_of(s: dict) -> str:
    if (s["id"], s["p"].get("variant")) in SPECIAL:
        return "simple"
    return "flows" if s["id"] in FLOWS else "complex" if s["id"] in COMPLEX else "other" if s["id"] in OTHER else "simple"


def number(x) -> float:
    return np.nan if x is None else float(x)


def flows(s: dict) -> Found:
    import flows as f

    p, axis, out = s["p"], s["axis"] or [""], Found(core.shape(s))
    countries = core.ex([c for c in p["countries"] if c[:2] != "u:"]) + [c for c in p["countries"] if c[:2] == "u:"] or [None]
    truth = {c: f.calc(s["id"], p, c) for c in countries}
    seen, small = set(), core.room(s)
    # Сальдо точно настолько, насколько точны его экспорт и импорт: у мелкой строки и запас мелкий
    both = {c: f.calc(s["id"], {**p, "flow": "turnover"}, c) for c in countries} if s["id"] == "trade" and p.get("flow") == "balance" else {}
    for n, row in enumerate(s["rows"]):
        c = row.get("country") or countries[0]
        item = row.get("item") or (row["id"] if row["id"] in ("ext", "int", "value", "price", "volume") else "")
        m = truth.get(c)
        if m is None or item not in m.index:
            if any(s["y"][n * len(axis) : (n + 1) * len(axis)]):
                out.append((f"{row['id']}: лишняя строка на сайте", None, None))
            continue
        seen.add((c, item))
        for k, lab in enumerate(axis):
            year = int(lab) if str(lab).isdigit() else ""
            a, b = number(s["y"][n * len(axis) + k]), float(m.at[item, year])
            out.checked += 1
            if np.isnan(a) and f.unknown(p, c, item, year):
                continue  # Торговля неизвестна, а не равна нулю: на сайте здесь пропуск
            if np.isnan(a) != (not np.isfinite(b)) or not (np.isnan(a) or near(a, b, 1e-6, 2e-7 * both[c].at[item, year] if both else small)):
                out.append((f"{row['id']}, {lab}", None if np.isnan(a) else a, b if np.isfinite(b) else None))
    for c, m in truth.items():
        out += [(f"{c}, {i}: строки нет на сайте", None, None) for i in m.index[(m.fillna(0) != 0).any(axis=1)] if (c, i) not in seen]
        lost = [str(y) for y in m.columns if str(y) not in map(str, axis) and np.isfinite(m[y].astype(float)).any()]
        if lost:
            out.append((f"{c}: на сайте нет периодов {', '.join(lost[:3])}", None, None))
    return out


def complicated(s: dict) -> Found:
    import hard as f

    r = f.go(s["id"], s["p"])
    r = r[0] if isinstance(r, tuple) else r
    r.index = r.index.map(str)
    p = s["p"]
    # Второй расчёт считает весь мир и все товары, а сайт показывает выбранное
    if s["id"] in ("eci", "expy") and "all" not in p["countries"]:
        r = r[r.index.isin(core.ex(p["countries"]))]
    if s["id"] in ("pci", "space", "prody") and p.get("products"):
        keep = set(core.con.sql(f"select distinct k//100 k from world where {core.pf(p['products'])}").df().k)
        r = r[[int(k) in keep for k in r.index]]
    if s["id"] == "corridor" and "out1" in r.columns:
        r = r[r.out1 > 0]
    if s["id"] == "corridor":  # разности средних: точность как у самих потоков
        money = core.floor(core.largest(s["y"]))
    names, out, seen = s.get("cols") or [int(x) for x in s["axis"]], Found(core.shape(s)), set()
    fine = s["id"] not in ("eci", "eci-years", "pci", "space", "cms")  # собственные векторы и вклады в деньгах точны до доли от целого
    scale = {c: np.nanmax(np.abs(r[c].astype(float).replace([np.inf, -np.inf], np.nan))) for c in r.columns}
    if s["id"] == "cms":  # вклады в деньгах: разности потоков всей страны
        big = [c for c in r.columns if c in ("usd", "world", "goods", "markets", "rest", "d", "v0", "v1") and scale[c] > 100]
        scale |= {c: 10 * max(scale[x] for x in big) for c in big}
    for n, row in enumerate(s["rows"]):
        key = next((x for x in (row["id"], str(row.get("item")), str(row.get("country"))) if x in r.index), None)
        if key is None:
            if any(s["y"][n * len(names) : (n + 1) * len(names)]) and s["id"] not in ("mapping", "network"):
                out.append((f"{row['id']}: лишняя строка на сайте", None, None))
            continue
        seen.add(key)
        for k, c in enumerate(names):
            a = number(s["y"][n * len(names) + k])
            b = float(r.at[key, c]) if c in r.columns else np.nan
            out.checked += 1
            if np.isnan(a):
                if np.isfinite(b):
                    out.append((f"{row['id']}, {c}", None, b))
            elif not np.isfinite(b) or not near(a, b, 1e-6, money if s["id"] == "corridor" else (1e-6 if c in ("rsca", "tbi", "gap") else 1e-9) if fine else core.floor(scale[c])):
                out.append((f"{row['id']}, {c}", a, b))
    rest = [i for i in r.index if i not in seen]
    if s["id"] == "dependence" and any(row["id"] == "rest" for row in s["rows"]):  # мелкие строки сайт складывает в «прочие»
        n = next(n for n, row in enumerate(s["rows"]) if row["id"] == "rest")
        out = Found(x for x in out if not x[0].startswith("rest:"))
        out.checked = len(s["rows"]) * len(names)
        for k, c in enumerate(names):
            a, b = number(s["y"][n * len(names) + k]), float(r.loc[rest, c].sum())
            if not near(a, b, 1e-6, core.floor(1)):
                out.append((f"прочие, {c}", a, b))
        rest = []
    out += [(f"{i}: строки нет на сайте", None, None) for i in rest]
    return out


def main(part: str, only: str = "") -> None:
    import other
    import simple

    # Простые показатели считаются дольше всех, поэтому их можно разделить пополам: simple-1 и simple-2
    whole, part = part, part.split("-")[0]
    run = {"flows": flows, "complex": complicated, "simple": simple.check, "other": other.check}[part]
    report = Report(whole)
    off = not load(core.DATA / "sources.json")["sources"]["comtrade"].get("enabled", True)
    todo = [s for s in load(WORK / "site/indicators.json") if part_of(s) == part and only in s["key"]]
    if whole != part:
        todo = todo[int(whole[-1]) - 1 :: 2]
    for s in sorted(todo, key=lambda s: bool(s["p"].get("long"))):
        if "error" in s and off and "Comtrade на сайте сейчас отключены" in s["error"]:
            report.add(s["key"], 1, [])  # Источник выключил владелец сайта, и отказ здесь верный ответ
            continue
        if "error" in s:
            report.add(s["key"], 0, [], f"сайт отказался считать: {s['error']}")
            continue
        try:
            core.use("HS92" if s["p"].get("long") else "HS12")
            found = run(s)
        except Exception as e:
            traceback.print_exc(limit=-3)
            found = Found([(f"второй расчёт упал: {type(e).__name__}: {e}"[:200], None, None)])
        if found is None or (not found and not found.checked):
            found = Found([("второго расчёта нет", None, None)])
        report.add(s["key"], found.checked, found)
        if only:
            print(s["key"], found.checked, len(found), found[:6])
    if not only:
        report.save()


if __name__ == "__main__":
    main(*sys.argv[1:])
