"""UN Comtrade: свежие месяцы по странам СНГ и цифры обеих сторон для сверки.

Бесплатно публиковать можно не больше 100 тысяч исходных записей, поэтому берём только то, что
нужно шаблонам, и останавливаемся раньше предела (LIMIT). Источник отключается одним флагом
в data/sources.json: сайт без него работает, пропадают только свежие месяцы.

Ключ не обязателен. Если в GitHub Secrets есть COMTRADE_KEY, скрипт берёт его из окружения.
"""
from __future__ import annotations

import os
import time
import urllib.parse
from pathlib import Path

from common import DATA, SourceError, ensure, fetch_json, read_json, today, update_passport, write_json

API = "https://comtradeapi.un.org/public/v1"
KEYED = "https://comtradeapi.un.org/data/v1/get"
LIMIT = 90_000
FIRST_MONTH = "2021-01"
FIRST_YEAR = 2012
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


availability_cache: dict[tuple[str, int], dict[str, str]] = {}


def availability(freq: str, reporter: int) -> dict[str, str]:
    """Период -> дата последней публикации отчёта."""
    d = call(f"{API}/getDA/C/{freq}/HS?reporterCode={reporter}")
    got = {str(r["period"]): (r.get("lastReleased") or r.get("firstReleased") or "")[:10] for r in d.get("data") or []}
    availability_cache[freq, reporter] = got
    return got


def months(a: str, b: str) -> list[str]:
    y, m = map(int, a.split("-"))
    out = []
    while f"{y}-{m:02d}" <= b:
        out.append(f"{y}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


class Table:
    """Файл с рядами по месяцам или годам. Обновляем только пришедшие периоды, остальное не трогаем."""

    def __init__(self, path: Path, axis: list[str]):
        self.path, self.axis = path, axis
        self.cells: dict[tuple, dict[str, int]] = {}
        old = read_json(path)
        if old:
            was = old["axis"]
            self._walk(old["v"], (), was)

    def _walk(self, node, key, was) -> None:
        if isinstance(node, list):
            self.cells[key] = {p: v for p, v in zip(was, node) if v is not None}
        else:
            for k, v in node.items():
                self._walk(v, key + (k,), was)

    def drop(self, period: str, *prefix: str) -> None:
        for k, v in self.cells.items():
            if k[: len(prefix)] == prefix:
                v.pop(period, None)

    def put(self, period: str, value: float | None, *key: str) -> None:
        if value is not None:
            self.cells.setdefault(key, {})[period] = round(value / 1000)

    def save(self, **extra) -> int:
        tree: dict = {}
        for key in sorted(k for k, v in self.cells.items() if v):
            node = tree
            for part in key[:-1]:
                node = node.setdefault(part, {})
            node[key[-1]] = [self.cells[key].get(p) for p in self.axis]
        write_json(self.path, {"axis": self.axis, "unit": "тыс. долларов США", **extra, "v": tree})
        return sum(len(v) for v in self.cells.values())


def monthly(state: dict) -> tuple[int, str, str]:
    """Импорт из Китая и экспорт в Россию по двузначным группам, плюс итоги с миром."""
    known = state["monthly"]
    want: dict[str, list[int]] = {}
    released, last = "", FIRST_MONTH
    for iso, code in MONTHLY.items():
        for period, date in availability("M", code).items():
            ym = f"{period[:4]}-{period[4:]}"
            if ym < FIRST_MONTH:
                continue
            released, last = max(released, date), max(last, ym)
            if known.get(iso, {}).get(ym) != date:
                want.setdefault(ym, []).append(code)
    axis = months(FIRST_MONTH, last)
    tables = {iso: Table(DIR / "monthly" / f"{iso}.json", axis) for iso in MONTHLY}
    print(f"Comtrade, месяцы: обновить {sum(map(len, want.values()))} отчётов за {len(want)} месяцев", flush=True)
    for ym, codes in sorted(want.items()):
        p = ym.replace("-", "")
        rows = query("M", codes, p, "AG2", "M", [156]) + query("M", codes, p, "AG2", "X", [643])
        rows += query("M", codes, p, "TOTAL", "M,X", [0, 156, 643])
        for code in codes:
            iso = NAME[code]
            tables[iso].drop(ym)
            for r in rows:
                if r["reporterCode"] == code:
                    tables[iso].put(ym, r.get("primaryValue"), r["flowCode"].lower(), NAME[r["partnerCode"]], r["cmdCode"])
    records = 0
    for iso, t in tables.items():
        ensure(any(k[:2] == ("m", "W") for k in t.cells), f"Comtrade: у {iso} нет итогов импорта")
        records += t.save(last=max(p for v in t.cells.values() for p in v))
    for ym, codes in want.items():
        for code in codes:
            known.setdefault(NAME[code], {})[ym] = availability_cache["M", code][ym.replace("-", "")]
    return records, released, axis[-1]


def annual(state: dict) -> tuple[int, str]:
    """Что по одной и той же торговле говорят обе стороны."""
    codes = list(ALL.values())
    reports = {iso: availability("A", code) for iso, code in ALL.items()}
    last = max(int(y) for v in reports.values() for y in v)
    released = max(d for v in reports.values() for d in v.values())
    axis = [str(y) for y in range(FIRST_YEAR, last + 1)]
    totals = Table(DIR / "annual.json", axis)
    sides = Table(DIR / "sides.json", [y for y in axis if int(y) >= SIDES_FROM])
    for y in axis:
        stamp = "|".join(f"{i}:{reports[i].get(y, '')}" for i in ALL)
        if state["annual"].get(y) == stamp:
            continue
        here = [c for i, c in ALL.items() if y in reports[i]]
        rows = []
        for k in range(0, len(here), 4):
            rows += query("A", here[k : k + 4], y, "TOTAL", "M,X", [0] + codes)
        totals.drop(y)
        for r in rows:
            totals.put(y, r.get("primaryValue"), NAME[r["reporterCode"]], r["flowCode"].lower(), NAME[r["partnerCode"]])
        if int(y) >= SIDES_FROM:
            others, got = [c for c in codes if c != 156], []
            if 156 in here:  # Китай об экспорте в страну
                for k in range(0, len(others), 4):
                    got += query("A", [156], y, "AG2", "X", others[k : k + 4])
            mine = [c for c in here if c != 156]
            for k in range(0, len(mine), 4):  # страна об импорте из Китая и об экспорте в Россию
                got += query("A", mine[k : k + 4], y, "AG2", "M", [156])
                got += query("A", mine[k : k + 4], y, "AG2", "X", [643])
            sides.drop(y)
            for r in got:
                sides.put(y, r.get("primaryValue"), NAME[r["reporterCode"]], r["flowCode"].lower(), NAME[r["partnerCode"]], r["cmdCode"])
        state["annual"][y] = stamp
    return totals.save() + sides.save(), released


def reporting() -> None:
    """Какие страны мира сами отчитались за год. Нужно, чтобы отличать ноль от пропуска."""
    years: dict[str, list[int]] = {}
    for y in range(FIRST_YEAR, int(today()[:4])):
        d = call(f"{API}/getDA/C/A/HS?period={y}")
        years[str(y)] = sorted({int(r["reporterCode"]) for r in d.get("data") or []})
    ensure(all(len(years[str(y)]) > 120 for y in range(FIRST_YEAR, int(today()[:4]) - 2)), "Comtrade: отчитавшихся стран подозрительно мало")
    write_json(DATA / "refs" / "reporting.json", {"years": years})
    print("Comtrade, отчитались:", {y: len(v) for y, v in years.items()}, flush=True)


def main() -> None:
    state = read_json(DIR / "state.json", {"monthly": {}, "annual": {}})
    reporting()
    n1, rel1, last = monthly(state)
    n2, rel2 = annual(state)
    total = n1 + n2
    ensure(total < LIMIT, f"Comtrade: {total} записей, это больше нашего предела {LIMIT}")
    write_json(DIR / "state.json", state)
    update_passport("comtrade", released=max(rel1, rel2), checked=today(), period=[FIRST_MONTH, last], records=total)
    print(f"Comtrade: {total} записей из разрешённых 100 000, месяцы по {last}, последнее обновление {max(rel1, rel2)}")


if __name__ == "__main__":
    main()
