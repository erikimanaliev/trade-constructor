"""UN Comtrade: свежие месяцы по странам СНГ и цифры обеих сторон для сверки.

Бесплатно публиковать можно меньше 100 тысяч исходных записей, поэтому берём только то, что нужно
расчётам, и держимся ниже предела LIMIT: когда записей набирается слишком много, самый старый год
месячных данных уходит с сайта. Источник отключается одним флагом enabled в data/sources.json:
сайт без него работает, пропадают только свежие месяцы и сверка сторон.

Ключ не обязателен. Если в GitHub Secrets есть COMTRADE_KEY, скрипт берёт его из окружения.
"""
from __future__ import annotations

import os
import time
import urllib.parse
from pathlib import Path

from baci import HEIRS, LONG
from common import DATA, SourceError, ensure, fetch_json, money, month_range, moved, previous, read_json, today, update_passport, write_json

API = "https://comtradeapi.un.org/public/v1"
KEYED = "https://comtradeapi.un.org/data/v1/get"
LIMIT = 90_000
FIRST_MONTH = "2021-01"  # начало месячных рядов, дальше его помнит state.json
KEEP = 3  # меньше трёх последних лет месячные ряды не режем
FIRST_YEAR = 2012
OLD_CODES = {"H0", "H1", "H2", "H3"}  # HS1992, 1996, 2002 и 2007
SIDES_FROM = 2019

MONTHLY = {"KAZ": 398, "KGZ": 417, "ARM": 51, "AZE": 31, "MDA": 498, "UZB": 860}
ALL = {"RUS": 643, "KAZ": 398, "BLR": 112, "UZB": 860, "KGZ": 417, "TJK": 762, "TKM": 795, "ARM": 51, "AZE": 31, "MDA": 498, "CHN": 156}
NAME = {v: k for k, v in ALL.items()} | {0: "W"}
DIR = DATA / "comtrade"

_last = 0.0


def call(url: str):
    """Без ключа сервис пускает примерно запрос в секунду."""
    global _last
    wait = 1.15 - (time.monotonic() - _last)
    if wait > 0:
        time.sleep(wait)
    try:
        return fetch_json(url, tries=9)
    finally:
        _last = time.monotonic()


def query(freq: str, reporters: list[int], period: str, cmd: str, flows: str, partners: list[int]) -> list[dict]:
    q = {
        "reporterCode": ",".join(map(str, reporters)), "period": period, "cmdCode": cmd, "flowCode": flows,
        "partnerCode": ",".join(map(str, partners)), "partner2Code": 0, "motCode": 0, "customsCode": "C00",
    }
    key = os.environ.get("COMTRADE_KEY")
    if key:
        d = call(f"{KEYED}/C/{freq}/HS?{urllib.parse.urlencode({**q, 'subscription-key': key})}")
    else:
        d = call(f"{API}/preview/C/{freq}/HS?{urllib.parse.urlencode(q)}")
    rows = d.get("data") or []
    if d.get("error"):
        raise SourceError(f"Comtrade: {d['error']}")
    if not key and len(rows) >= 500:
        if len(reporters) == 1:
            raise SourceError(f"Comtrade: ответ обрезан на 500 строках ({q})")
        half = len(reporters) // 2
        return query(freq, reporters[:half], period, cmd, flows, partners) + query(freq, reporters[half:], period, cmd, flows, partners)
    return rows


def availability(freq: str, reporter: int) -> dict[str, str]:
    """Период -> когда отчёт опубликовали в последний раз."""
    d = call(f"{API}/getDA/C/{freq}/HS?reporterCode={reporter}")
    # Со временем: за один день отчёт иногда публикуют дважды
    return {str(r["period"]): (r.get("lastReleased") or r.get("firstReleased") or "")[:19] for r in d.get("data") or []}


class Table:
    """Файл с рядами по месяцам или годам. Обновляем только пришедшие периоды, остальное не трогаем."""

    def __init__(self, path: Path, axis: list[str]):
        self.path, self.axis = path, axis
        self.cells: dict[tuple, dict[str, float]] = {}
        old = read_json(path)
        if old:
            ensure(set(old["axis"]) <= set(axis), f"Comtrade: в {path.name} пропали периоды {sorted(set(old['axis']) - set(axis))}")
            self._walk(old["v"], (), old["axis"])

    def _walk(self, node, key, was) -> None:
        if isinstance(node, list):
            self.cells[key] = {p: v for p, v in zip(was, node) if v is not None}
        else:
            for k, v in node.items():
                self._walk(v, key + (k,), was)

    def drop(self, period: str) -> None:
        for v in self.cells.values():
            v.pop(period, None)

    def since(self, first: str) -> None:
        self.axis = [p for p in self.axis if p >= first]
        self.cells = {k: {p: x for p, x in v.items() if p >= first} for k, v in self.cells.items()}

    def put(self, period: str, value: float | None, *key: str) -> None:
        if value is not None:
            # До доллара: округление до тысячи превращало мелкую поставку в ноль, а рост с 0,4 до 3 тыс. $ в «нет сравнения»
            v = round(value / 1000, 3)
            cell = self.cells.setdefault(key, {})
            # Две разные суммы под одним ключом: какая верна, неизвестно, а раньше молча оставалась последняя
            ensure(cell.get(period, v) == v, f"Comtrade: {'/'.join(key)}, {period}: в ответе две разные суммы, {cell.get(period)} и {v} тыс. $")
            cell[period] = int(v) if v.is_integer() else v

    def get(self, period: str, *key: str) -> float | None:
        return self.cells.get(key, {}).get(period)

    def groups(self, period: str, *prefix: str) -> list[int]:
        """Значения за период по двузначным группам товаров."""
        return [v[period] for k, v in self.cells.items() if k[:-1] == prefix and k[-1] != "TOTAL" and period in v]

    def totals(self, period: str) -> set[tuple]:
        """Какие итоги есть за период: по ним видно, что новый ответ не потерял партнёра или поток."""
        return {k for k, v in self.cells.items() if period in v and (k[-1] == "TOTAL" or "W" in k)}

    def count(self) -> int:
        return sum(len(v) for v in self.cells.values())

    def save(self, **extra) -> bool:
        tree: dict = {}
        for key in sorted(k for k, v in self.cells.items() if v):
            node = tree
            for part in key[:-1]:
                node = node.setdefault(part, {})
            node[key[-1]] = [self.cells[key].get(p) for p in self.axis]
        return write_json(self.path, {"axis": self.axis, "unit": "тыс. долларов США", **extra, "v": tree})


def whole(what: str, groups: list[int], total: int | None) -> None:
    """Группы товаров должны складываться в итог. Если не складываются, ответ пришёл не целиком."""
    if not groups and total is None:
        return
    ensure(bool(groups) and total is not None and abs(sum(groups) - total) <= max(total * 0.005, len(groups)),
           f"Comtrade: {what}: группы товаров дают {money(sum(groups))} тыс. $, а итог {money(total or 0)}")


def kept(what: str, was: set[tuple], now: set[tuple]) -> None:
    """Отчёт пришёл заново, а итога, который в нём уже был, больше нет: ответ неполный."""
    lost = sorted("/".join(k) for k in was - now)
    ensure(not lost, f"Comtrade: {what}: в новом ответе пропали итоги, которые уже были: {', '.join(lost[:5])}")


# Тысячи долларов: с такой суммы пропажа торговли двух стран в новом отчёте останавливает обновление
VISIBLE = 100


def steady(what: str, old: dict | None, cells: dict[tuple, dict[str, int]], settled: list[str]) -> None:
    """Итог торговли страны с миром за давно закрытые периоды не должен заметно меняться."""
    if not old:
        return
    for key, now in cells.items():
        node = old["v"]
        for part in key:
            node = node.get(part, {})
        if "W" in key and node:
            bad = moved({p: v for p, v in zip(old["axis"], node) if p in settled}, now, 0.3)
            ensure(not bad, f"Comtrade: {what} {'/'.join(key)}: итог за старые периоды сильно изменился: {', '.join(bad[:5])}")


def monthly(known: dict[str, dict[str, str]], first: str) -> tuple[dict[str, Table], str]:
    """Импорт из Китая и экспорт в Россию по двузначным группам, плюс итоги с миром."""
    reports = {iso: {f"{p[:4]}-{p[4:]}": d for p, d in availability("M", code).items()} for iso, code in MONTHLY.items()}
    want: dict[str, list[str]] = {}
    for iso, dates in reports.items():
        reports[iso] = dates = {ym: d for ym, d in dates.items() if ym >= first}
        lost = sorted(set(known.get(iso, {})) - set(dates))
        if lost:
            raise SourceError(f"Comtrade: в списке отчётов {iso} нет месяцев, которые уже были: {', '.join(lost[:5])}")
        for ym, d in dates.items():
            if known.get(iso, {}).get(ym) != d:
                want.setdefault(ym, []).append(iso)
    axis = month_range(first, max(ym for dates in reports.values() for ym in dates))
    tables = {iso: Table(DIR / "monthly" / f"{iso}.json", axis) for iso in MONTHLY}
    print(f"Comtrade, месяцы: обновить {sum(map(len, want.values()))} отчётов за {len(want)} месяцев", flush=True)
    for ym, isos in sorted(want.items()):
        p, codes = ym.replace("-", ""), [MONTHLY[i] for i in isos]
        rows = query("M", codes, p, "AG2", "M", [156]) + query("M", codes, p, "AG2", "X", [643])
        rows += query("M", codes, p, "TOTAL", "M,X", [0, 156, 643])
        for iso in isos:
            t = tables[iso]
            # Итоги прошлой версии этого отчёта, а для нового месяца те, что были три месяца подряд
            before = [t.totals(p) for p in axis[max(0, axis.index(ym) - 3) : axis.index(ym)]]
            was = t.totals(ym) or (set.intersection(*before) if len(before) == 3 else set())
            t.drop(ym)
            for r in rows:
                if NAME.get(r["reporterCode"]) == iso:
                    t.put(ym, r.get("primaryValue"), r["flowCode"].lower(), NAME[r["partnerCode"]], r["cmdCode"])
            ensure(t.get(ym, "m", "W", "TOTAL") is not None, f"Comtrade: {iso} отчиталась за {ym}, а итога импорта в ответе нет")
            kept(f"{iso}, {ym}", was, t.totals(ym))
            whole(f"{iso}, импорт из Китая, {ym}", t.groups(ym, "m", "CHN"), t.get(ym, "m", "CHN", "TOTAL"))
            whole(f"{iso}, экспорт в Россию, {ym}", t.groups(ym, "x", "RUS"), t.get(ym, "x", "RUS", "TOTAL"))
            known.setdefault(iso, {})[ym] = reports[iso][ym]
    for iso, t in tables.items():
        steady(iso, previous(t.path), t.cells, axis[:-12])
    return tables, max(d for dates in reports.values() for d in dates.values())[:10]


def annual(known: dict[str, str]) -> tuple[list[Table], str]:
    """Что по одной и той же торговле говорят обе стороны."""
    codes = list(ALL.values())
    reports = {iso: availability("A", code) for iso, code in ALL.items()}
    axis = [str(y) for y in range(FIRST_YEAR, max(int(y) for v in reports.values() for y in v) + 1)]
    totals = Table(DIR / "annual.json", axis)
    sides = Table(DIR / "sides.json", [y for y in axis if int(y) >= SIDES_FROM])
    for y in axis:
        stamp = "|".join(f"{i}:{reports[i].get(y, '')}" for i in ALL)
        if known.get(y) == stamp:
            continue
        here = [i for i in ALL if y in reports[i]]
        gone = [i for i, d in (part.split(":", 1) for part in known.get(y, "").split("|") if part) if d and i not in here]
        if gone:
            raise SourceError(f"Comtrade: в списке отчётов за {y} год нет стран, которые уже были: {', '.join(gone)}")
        rows = []
        for k in range(0, len(here), 4):
            rows += query("A", [ALL[i] for i in here[k : k + 4]], y, "TOTAL", "M,X", [0] + codes)
        # Совсем мелкие поставки страна может и убрать из отчёта, а поток от ста тысяч долларов сам не пропадает
        was = {k for k, v in totals.cells.items() if y in v and (k[-1] == "W" or v[y] >= VISIBLE)}
        totals.drop(y)
        for r in rows:
            totals.put(y, r.get("primaryValue"), NAME[r["reporterCode"]], r["flowCode"].lower(), NAME[r["partnerCode"]])
        for i in here:
            ensure(totals.get(y, i, "m", "W") is not None, f"Comtrade: {i} отчиталась за {y} год, а итога импорта в ответе нет")
        # Торговля между странами списка нужна не меньше итога с миром: по ней сравнивают, что говорят обе стороны
        kept(f"{y} год", was, {k for k, v in totals.cells.items() if y in v})
        if int(y) >= SIDES_FROM:
            others, got = [c for c in codes if c != 156], []
            if "CHN" in here:  # Китай об экспорте в страну
                for k in range(0, len(others), 4):
                    got += query("A", [156], y, "AG2", "X", others[k : k + 4])
            mine = [ALL[i] for i in here if i != "CHN"]
            for k in range(0, len(mine), 4):  # страна об импорте из Китая и об экспорте в Россию
                got += query("A", mine[k : k + 4], y, "AG2", "M", [156])
                got += query("A", mine[k : k + 4], y, "AG2", "X", [643])
            sides.drop(y)
            for r in got:
                sides.put(y, r.get("primaryValue"), NAME[r["reporterCode"]], r["flowCode"].lower(), NAME[r["partnerCode"]], r["cmdCode"])
            pairs = [("CHN", "x", i) for i in ALL if i != "CHN" and "CHN" in here] + [(i, f, p) for i in here if i != "CHN" for f, p in (("m", "CHN"), ("x", "RUS")) if i != p]
            for who, flow, partner in pairs:
                whole(f"{who}/{flow}/{partner}, {y} год", sides.groups(y, who, flow, partner), totals.get(y, who, flow, partner))
        known[y] = stamp
    steady("годы,", previous(totals.path), totals.cells, axis[:-2])
    return [totals, sides], max(d for v in reports.values() for d in v.values())[:10]


def reporting() -> dict[str, dict[str, list[int]]]:
    """Какие страны мира сами отчитались за год. Нужно, чтобы отличать ноль от пропуска. С 1995 года, как длинный ряд BACI.

    old: кто отчитался только в кодах старше HS2012. CEPII переводит отчёты лишь в более старые коды,
    поэтому в BACI HS2012 этих отчётов нет. В длинный ряд, в кодах 1992 года, входят все.

    late: чей отчёт появился в ООН уже после выхода BACI. В BACI его нет, и торговля такой страны с другой молчащей
    страной неизвестна, а не равна нулю. Если старый отчёт просто перевыложили, дата тоже новая, но страна уже была
    в прошлом списке: такие остаются в years."""
    years: dict[str, list[int]] = {}
    outdated: dict[str, list[int]] = {}
    late: dict[str, list[int]] = {}
    baci = read_json(DATA / "sources.json", {"sources": {}})["sources"].get("baci", {})
    known = read_json(DATA / "refs" / "reporting.json")
    for y in range(LONG.base, int(today()[:4])):
        d = call(f"{API}/getDA/C/A/HS?period={y}")
        codes: dict[int, set[str]] = {}
        first: dict[int, str] = {}
        for r in d.get("data") or []:
            # Прежние территории продолжают их преемники, как и в BACI
            c = int(r["reporterCode"])
            c = HEIRS.get(c, c)
            codes.setdefault(c, set()).add(r["classificationCode"])
            first[c] = min(first.get(c, "9"), (r.get("firstReleased") or "")[:10])
        if known and baci and y <= int(baci["period"][1]):
            before = set(known["years"].get(str(y), []))
            if after := sorted(c for c, d in first.items() if d > baci["released"] and c not in before):
                late[str(y)] = after
                for c in after:
                    del codes[c]
        years[str(y)] = sorted(codes)
        if y >= FIRST_YEAR and (only_old := sorted(c for c, used in codes.items() if used <= OLD_CODES)):
            outdated[str(y)] = only_old
    old = previous(DATA / "refs" / "reporting.json")
    for y, have in years.items():
        ensure(int(y) > int(today()[:4]) - 3 or len(have) > (120 if int(y) > 1996 else 100), f"Comtrade: за {y} год отчиталось только {len(have)} стран")
        was = set(old["years"].get(y, [])) if old else set()
        ensure(len(was - set(have)) <= 5, f"Comtrade: из списка отчитавшихся за {y} год пропало {len(was - set(have))} стран")
    print("Comtrade, отчитались:", {y: len(v) for y, v in years.items()}, "в старых кодах:", {y: len(v) for y, v in outdated.items()}, "позже BACI:", {y: len(v) for y, v in late.items()}, flush=True)
    return {"years": years, "old": outdated, "late": late}


def within_limit(months: dict[str, Table], yearly: list[Table]) -> int:
    """Сколько записей публикуем. Лишние старые годы убираем из месячных рядов, а если и это не помогло, останавливаемся."""

    def total() -> int:
        return sum(t.count() for t in [*months.values(), *yearly])

    years = sorted({p[:4] for p in next(iter(months.values())).axis})
    for start in years[1 : len(years) - KEEP + 1]:
        if total() >= LIMIT:
            for t in months.values():
                t.since(f"{start}-01")
    ensure(total() < LIMIT, f"Comtrade: набралось {money(total())} записей, а наш предел {money(LIMIT)}: бесплатно публиковать можно меньше 100 000")
    return total()


def update() -> bool:
    state = read_json(DIR / "state.json", {"monthly": {}, "annual": {}})
    told = reporting()
    months, rel1 = monthly(state["monthly"], state.get("from", FIRST_MONTH))
    yearly, rel2 = annual(state["annual"])
    records = within_limit(months, yearly)

    changed = [t.save(last=max(state["monthly"][iso])) for iso, t in months.items()] + [t.save() for t in yearly]
    changed.append(write_json(DATA / "refs" / "reporting.json", told))
    axis = next(iter(months.values())).axis
    state["from"] = axis[0]
    state["monthly"] = {iso: {ym: d for ym, d in known.items() if ym >= axis[0]} for iso, known in state["monthly"].items()}
    write_json(DIR / "state.json", state)
    update_passport("comtrade", released=max(rel1, rel2), period=[axis[0], axis[-1]], years=[yearly[0].axis[0], yearly[0].axis[-1]], records=records)
    print(f"Comtrade: {money(records)} записей из разрешённых 100 000, месяцы {axis[0]}…{axis[-1]}, последнее обновление {max(rel1, rel2)}")
    return any(changed)


if __name__ == "__main__":
    update()
