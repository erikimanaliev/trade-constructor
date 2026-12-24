"""Нефть Brent по месяцам: данные EIA (общественное достояние) через набор datasets/oil-prices.

Сам сайт EIA не нужен: набор обновляется из него же. Месячное среднее сверяем со средним по дням.
"""
from __future__ import annotations

import csv
import io
from collections import defaultdict

from common import DATA, close, ensure, fetch, month_range, moved, previous, update_passport, write_json

URL = "https://raw.githubusercontent.com/datasets/oil-prices/main/data/brent-{}.csv"
FILE = DATA / "oil" / "brent.json"
FROM = "1990-01"


def parse(text: str) -> list[tuple[str, float]]:
    rows = list(csv.DictReader(io.StringIO(text)))
    ensure(bool(rows) and {"Date", "Price"} <= set(rows[0]), "Brent: файл пустой или в нём другие столбцы")
    got = [(r["Date"], float(r["Price"])) for r in rows if r["Price"]]
    dates = [d for d, _ in got]
    ensure(dates == sorted(set(dates)), "Brent: даты идут не по порядку или повторяются")
    return got


def build(monthly_csv: str, daily_csv: str, old: dict | None) -> dict:
    monthly = {d[:7]: v for d, v in parse(monthly_csv) if d[:7] >= FROM}
    ensure(bool(monthly) and list(monthly) == month_range(FROM, max(monthly)), "Brent: месяцы идут с пропуском")
    ensure(all(5 < v < 250 for v in monthly.values()), "Brent: цена вне разумных пределов")

    by_month = defaultdict(list)
    for d, v in parse(daily_csv):
        by_month[d[:7]].append(v)
    for m, v in monthly.items():
        days = by_month[m]
        # Где в дневном файле пропуски, среднее по дням неточное: допуск шире
        ensure(bool(days) and close(v, sum(days) / len(days), 0.015 if len(days) >= 19 else 0.07),
               f"Brent: среднее за {m} в месячном файле {v} не сходится с дневными ценами")

    if old:
        was = dict(zip(month_range(old["from"], old["to"]), old["v"]))
        ensure(max(monthly) >= old["to"], f"Brent: новый файл кончается на {max(monthly)}, прежний на {old['to']}")
        # Последние месяцы EIA уточняет, старые меняться не должны
        bad = moved(dict(list(was.items())[:-3]), monthly, 0.02)
        ensure(not bad, f"Brent: изменились цены за старые месяцы: {', '.join(bad[:5])}")
    return {"from": FROM, "to": max(monthly), "unit": "долларов за баррель", "v": list(monthly.values())}


def update() -> bool:
    daily = fetch(URL.format("daily")).decode()
    doc = build(fetch(URL.format("monthly")).decode(), daily, previous(FILE))
    changed = write_json(FILE, doc)
    update_passport("brent", released=parse(daily)[-1][0], period=[doc["from"], doc["to"]], records=len(doc["v"]))
    print(f"Brent: {doc['from']}…{doc['to']}, последняя цена {doc['v'][-1]}")
    return changed


if __name__ == "__main__":
    update()
