"""Банк России: курсы, ключевая ставка, валюта расчётов по внешней торговле, товарный экспорт и импорт.

    python cbr.py rates        курсы и ключевая ставка (раз в месяц)
    python cbr.py settlement   валютная структура расчётов (по календарю публикаций)
    python cbr.py trade        внешняя торговля товарами по методологии платёжного баланса
"""
from __future__ import annotations

import datetime as dt
import io
import re
import sys
import xml.etree.ElementTree as ET

from common import DATA, SourceError, close, ensure, fetch, read_json, today, update_passport, write_json

HOST = "https://www.cbr.ru"
CURRENCIES = {
    "USD": ("R01235", "Доллар США"),
    "EUR": ("R01239", "Евро"),
    "CNY": ("R01375", "Китайский юань"),
    "KZT": ("R01335", "Казахстанский тенге"),
    "BYN": ("R01090B", "Белорусский рубль"),
    "AMD": ("R01060", "Армянский драм"),
    "KGS": ("R01370", "Киргизский сом"),
    "UZS": ("R01717", "Узбекский сум"),
    "TJS": ("R01670", "Таджикский сомони"),
    "TMT": ("R01710A", "Туркменский манат"),
    "AZN": ("R01020A", "Азербайджанский манат"),
    "MDL": ("R01500", "Молдавский лей"),
}
MONTHS = {m: i + 1 for i, m in enumerate("янв фев мар апр май июн июл авг сен окт ноя дек".split())}
RU_MONTHS = {m: i + 1 for i, m in enumerate(
    "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split())}


def month_range(a: str, b: str) -> list[str]:
    y, m = map(int, a.split("-"))
    out = []
    while f"{y}-{m:02d}" <= b:
        out.append(f"{y}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def ru_date(text: str) -> str:
    """'Дата последнего обновления: 11 декабря 2026 года.' или '15.12.2026' -> ISO."""
    m = re.search(r"(\d{1,2})\.(\d{2})\.(\d{4})", text)
    if m:
        return f"{m[3]}-{m[2]}-{int(m[1]):02d}"
    m = re.search(r"(\d{1,2})\s+([а-я]+)\s+(\d{4})", text)
    if m and m[2] in RU_MONTHS:
        return f"{m[3]}-{RU_MONTHS[m[2]]:02d}-{int(m[1]):02d}"
    raise SourceError(f"не нашёл дату обновления в строке «{text[:80]}»")


def daily(code: str, start: str, end: str) -> list[tuple[str, float]]:
    a, b = dt.date.fromisoformat(start), dt.date.fromisoformat(end)
    url = f"{HOST}/scripts/XML_dynamic.asp?date_req1={a:%d/%m/%Y}&date_req2={b:%d/%m/%Y}&VAL_NM_RQ={code}"
    root = ET.fromstring(fetch(url))
    out = []
    for r in root.iter("Record"):
        d, m, y = r.get("Date").split(".")
        nominal = float(r.findtext("Nominal").replace(",", "."))
        out.append((f"{y}-{m}-{d}", float(r.findtext("Value").replace(",", ".").replace("\xa0", "")) / nominal))
    return out


def average(points: list[tuple[str, float]], start: dt.date, end: dt.date) -> float | None:
    """Среднее по календарным дням: курс действует до следующего объявления."""
    if not points:
        return None
    days, total, n, last = (end - start).days + 1, 0.0, 0, None
    i = 0
    pts = points
    while i < len(pts) and pts[i][0] < start.isoformat():
        last = pts[i][1]
        i += 1
    for k in range(days):
        day = (start + dt.timedelta(days=k)).isoformat()
        while i < len(pts) and pts[i][0] <= day:
            last = pts[i][1]
            i += 1
        if last is not None:
            total += last
            n += 1
    return total / n if n >= days * 0.9 else None


def sig(x: float | None, n: int = 7) -> float | None:
    return None if x is None else float(f"{x:.{n}g}")


def rates() -> None:
    now = dt.date.fromisoformat(today())
    last_full = (now.replace(day=1) - dt.timedelta(days=1))
    months = month_range("2012-01", f"{last_full:%Y-%m}")
    old = read_json(DATA / "cbr" / "fx.json")
    out = {}
    for cur, (code, name) in CURRENCIES.items():
        pts = daily(code, "2011-12-01", last_full.isoformat())
        ensure(len(pts) > 500, f"курс {cur}: пришло только {len(pts)} значений")
        by_month = []
        for ym in months:
            y, m = map(int, ym.split("-"))
            a = dt.date(y, m, 1)
            b = (dt.date(y + (m == 12), m % 12 + 1, 1) - dt.timedelta(days=1))
            by_month.append(sig(average(pts, a, b)))
        years = {str(y): sig(average(pts, dt.date(y, 1, 1), dt.date(y, 12, 31))) for y in range(2012, last_full.year + (last_full.month == 12))}
        out[cur] = {"name": name, "m": by_month, "y": {k: v for k, v in years.items() if v}}
        ensure(by_month[-1] is not None, f"курс {cur}: нет данных за последний полный месяц")
        if old and cur in old["cur"]:
            for a, b in zip(old["cur"][cur]["m"], by_month):
                ensure(a is None or (b is not None and close(b, a, 0.001)), f"курс {cur} пересмотрен задним числом")
    write_json(DATA / "cbr" / "fx.json", {"from": months[0], "to": months[-1], "unit": "рублей за единицу валюты", "cur": out})

    html = fetch(f"{HOST}/hd_base/KeyRate/?UniDbQuery.Posted=True&UniDbQuery.From=13.09.2013&UniDbQuery.To={now:%d.%m.%Y}").decode("utf-8")
    cells = re.findall(r"<td>(\d{2}\.\d{2}\.\d{4})</td>\s*<td>([\d,]+)</td>", html)
    ensure(len(cells) > 2500, f"ключевая ставка: в таблице {len(cells)} строк")
    pts = sorted((f"{d[6:]}-{d[3:5]}-{d[:2]}", float(v.replace(",", "."))) for d, v in cells)
    steps = [pts[0]]
    for p in pts:
        if p[1] != steps[-1][1]:
            steps.append(p)
    ensure(all(3 < v < 40 for _, v in pts), "ключевая ставка вне разумных пределов")
    ms = month_range("2013-10", months[-1])
    avg = []
    for ym in ms:
        y, m = map(int, ym.split("-"))
        avg.append(sig(average(pts, dt.date(y, m, 1), dt.date(y + (m == 12), m % 12 + 1, 1) - dt.timedelta(days=1)), 5))
    write_json(DATA / "cbr" / "keyrate.json", {"from": ms[0], "to": ms[-1], "steps": steps, "last": pts[-1], "m": avg})
    update_passport("cbr-rates", released=pts[-1][0], checked=today(), period=[months[0], months[-1]],
                    records=sum(sum(v is not None for v in c["m"]) for c in out.values()) + len(steps))
    print(f"ЦБ, курсы: {len(out)} валют по {months[-1]}, ключевая ставка {pts[-1][1]}% на {pts[-1][0]}")


def settlement() -> None:
    import openpyxl

    page = fetch(f"{HOST}/statistics/macro_itm/external_sector/etg/").decode("utf-8")
    m = re.search(r'href="([^"]*cur_str_new[^"]*\.xlsx[^"]*)"', page) or re.search(r'href="([^"]*/cur_str_new\.xlsx)"', page)
    url = m[1] if m else "/vfs/statistics/credit_statistics/inter_trade/cur_str_new.xlsx"
    book = openpyxl.load_workbook(io.BytesIO(fetch(url if url.startswith("http") else HOST + url)), data_only=True, read_only=True)
    kinds = {"рубл": "rub", "по перечню": "unf", "прочих": "oth"}
    doc: dict = {}
    released = ""
    for ws in book.worksheets:
        title = ws.title.lower()
        flow = "x" if title.startswith("экспорт") else "m" if title.startswith("импорт") else None
        if not flow or "мес" not in title:
            continue
        rows = [list(r) for r in ws.iter_rows(values_only=True)]
        head = next(i for i, r in enumerate(rows) if any(isinstance(c, str) and re.match(r"[а-я]{3}\.\d\d$", c.strip()) for c in r))
        cols, months = [], []
        for n, c in enumerate(rows[head]):
            mm = re.match(r"([а-я]{3})\.(\d\d)$", c.strip()) if isinstance(c, str) else None
            if mm and mm[1] in MONTHS:
                cols.append(n)
                months.append(f"20{mm[2]}-{MONTHS[mm[1]]:02d}")
        ensure(months == month_range(months[0], months[-1]), "валютная структура: месяцы идут с пропуском")
        region, data = None, {}
        for r in rows[head + 1 :]:
            if isinstance(r[0], str) and "обновлени" in r[0]:
                released = max(released, ru_date(r[0]))
            if isinstance(r[0], str) and isinstance(r[1], str):
                region = r[0].strip()
            kind = next((v for k, v in kinds.items() if isinstance(r[1], str) and k in r[1]), None)
            if region and kind:
                data.setdefault(region, {})[kind] = [round(r[c], 2) if isinstance(r[c], (int, float)) else None for c in cols]
        ensure("Всего" in data and all(len(v) == 3 for v in data.values()), f"валютная структура: разметка листа {ws.title} изменилась")
        for n, ym in enumerate(months):
            s = sum(data["Всего"][k][n] or 0 for k in ("rub", "unf", "oth"))
            ensure(abs(s - 100) < 0.2, f"валютная структура: за {ym} доли дают {s:.1f}%")
        doc[flow] = {"from": months[0], "to": months[-1], "regions": data}
    ensure(set(doc) == {"x", "m"}, "валютная структура: не нашёл листы с месяцами")
    old = read_json(DATA / "cbr" / "settlement.json")
    if old:
        ensure(doc["x"]["to"] >= old["x"]["to"], "валютная структура: новый файл короче прежнего")
    write_json(DATA / "cbr" / "settlement.json", doc)
    update_passport("cbr-settlement", released=released, checked=today(), period=[doc["x"]["from"], doc["x"]["to"]],
                    records=sum(len(v) for f in doc.values() for r in f["regions"].values() for v in r.values()))
    print(f"ЦБ, валюта расчётов: {doc['x']['from']}…{doc['x']['to']}, обновлено {released}, регионы {list(doc['x']['regions'])}")


def trade() -> None:
    import xlrd

    page = fetch(f"{HOST}/statistics/macro_itm/external_sector/etg/").decode("utf-8")
    m = re.search(r'href="([^"]*/trade\.xls[^"]*)"', page)
    url = m[1] if m else "/vfs/statistics/credit_statistics/trade/trade.xls"
    book = xlrd.open_workbook(file_contents=fetch(url if url.startswith("http") else HOST + url))
    month = book.sheet_by_name("Ежемесячные")
    year = book.sheet_by_name("Годовые")
    top = " ".join(str(c) for r in range(4, 7) for c in month.row_values(r))
    ensure("Экспорт товаров" in top and "Импорт товаров" in top, "trade.xls: изменилась шапка таблицы")
    xs, ms, labels = [], [], []
    released = ""
    for r in range(7, month.nrows):
        row = month.row_values(r)
        if isinstance(row[0], float) and str(row[1]).strip()[:3].lower() in MONTHS:
            labels.append(f"{int(row[0])}-{MONTHS[str(row[1]).strip()[:3].lower()]:02d}")
            xs.append(row[2])
            ms.append(row[8])
        elif "обновлени" in str(row[0]):
            released = ru_date(str(row[0]))
    keep = [i for i, l in enumerate(labels) if l >= "2012-01"]
    ensure(keep and labels[keep[0]] == "2012-01" and [labels[i] for i in keep] == month_range("2012-01", labels[-1]), "trade.xls: месяцы идут с пропуском")
    years = {}
    for r in range(7, year.nrows):
        row = year.row_values(r)
        if isinstance(row[0], float) and row[0] >= 2012:
            ensure(abs(row[1] - row[7] - row[13]) <= 2, f"trade.xls: за {int(row[0])} сальдо не равно экспорт минус импорт")
            years[str(int(row[0]))] = [row[1], row[7]]
    for y, (x, im) in years.items():
        sx = sum(xs[i] for i in keep if labels[i].startswith(y))
        si = sum(ms[i] for i in keep if labels[i].startswith(y))
        ensure(close(sx, x, 0.003) and close(si, im, 0.003), f"trade.xls: месяцы за {y} не сходятся с годом")
    old = read_json(DATA / "cbr" / "trade.json")
    if old:
        ensure(labels[-1] >= old["to"], "trade.xls: новый файл короче прежнего")
    write_json(DATA / "cbr" / "trade.json", {
        "from": "2012-01", "to": labels[-1], "unit": "млн долларов США", "basis": "методология платёжного баланса, экспорт и импорт ФОБ",
        "x": [xs[i] for i in keep], "m": [ms[i] for i in keep], "y": years})
    update_passport("cbr-trade", released=released, checked=today(), period=["2012-01", labels[-1]], records=len(keep) * 2)
    print(f"ЦБ, торговля товарами: по {labels[-1]}, обновлено {released}, последний год {list(years.items())[-1]}")


if __name__ == "__main__":
    todo = sys.argv[1:] or ["rates", "settlement", "trade"]
    for name in todo:
        {"rates": rates, "settlement": settlement, "trade": trade}[name]()
