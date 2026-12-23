"""Нефть Brent по месяцам: данные EIA (общественное достояние) через набор datasets/oil-prices.

Сам сайт EIA не нужен: набор обновляется из него же. Месячное среднее сверяем со средним по дням.
"""
from __future__ import annotations

import csv
import io
from collections import defaultdict

from common import DATA, close, ensure, fetch, read_json, today, update_passport, write_json

URL = "https://raw.githubusercontent.com/datasets/oil-prices/main/data/brent-{}.csv"
FROM = "1990-01"


def parse(text: str) -> list[tuple[str, float]]:
    rows = list(csv.DictReader(io.StringIO(text)))
    ensure(bool(rows) and {"Date", "Price"} <= set(rows[0]), "Brent: изменились столбцы файла")
    return [(r["Date"], float(r["Price"])) for r in rows if r["Price"]]


def months(a: str, b: str) -> list[str]:
    y, m = map(int, a.split("-"))
    out = []
    while f"{y}-{m:02d}" <= b:
        out.append(f"{y}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def main() -> None:
    monthly = {d[:7]: v for d, v in parse(fetch(URL.format("monthly")).decode()) if d[:7] >= FROM}
    daily = parse(fetch(URL.format("daily")).decode())
    axis = months(FROM, max(monthly))
    ensure(axis == sorted(monthly), "Brent: месяцы идут с пропуском")
    ensure(all(5 < v < 250 for v in monthly.values()), "Brent: цена вне разумных пределов")

    by_month = defaultdict(list)
    for d, v in daily:
        by_month[d[:7]].append(v)
    for m in axis:
        days = by_month[m]
        # Где в дневном файле пропуски, среднее по дням неточное: допуск шире
        ensure(bool(days) and close(monthly[m], sum(days) / len(days), 0.015 if len(days) >= 19 else 0.07),
               f"Brent: среднее за {m} в месячном файле {monthly[m]} не сходится с дневными ценами")

    old = read_json(DATA / "oil" / "brent.json")
    if old:
        ensure(axis[-1] >= old["to"], "Brent: новый файл короче прежнего")
        # Последние месяцы EIA уточняет, старые меняться не должны
        for m, v in list(zip(months(old["from"], old["to"]), old["v"]))[:-3]:
            ensure(close(monthly[m], v, 0.02), f"Brent: цена за {m} была {v}, стала {monthly[m]}")
    write_json(DATA / "oil" / "brent.json", {"from": axis[0], "to": axis[-1], "unit": "долларов за баррель", "v": [monthly[m] for m in axis]})
    update_passport("brent", released=daily[-1][0], checked=today(), period=[axis[0], axis[-1]], records=len(axis))
    print(f"Brent: {axis[0]}…{axis[-1]}, последняя цена за день {daily[-1][1]} на {daily[-1][0]}")


if __name__ == "__main__":
    main()
