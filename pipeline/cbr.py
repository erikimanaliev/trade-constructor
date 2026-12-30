"""Банк России: курсы, ключевая ставка, валюта расчётов по внешней торговле, товарный экспорт и импорт.

    python cbr.py rates        курсы и ключевая ставка (раз в месяц)
    python cbr.py settlement   валютная структура расчётов (по календарю публикаций)
    python cbr.py trade        внешняя торговля товарами по методологии платёжного баланса
"""
from __future__ import annotations

import datetime as dt
import io
import math
import re
import sys
import xml.etree.ElementTree as ET

from common import DATA, MANUAL, SourceError, close, ensure, fetch, month_range, moved, previous, today, update_passport, write_json

HOST = "https://www.cbr.ru"
PAGE = f"{HOST}/statistics/macro_itm/external_sector/etg/"
DIR = DATA / "cbr"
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
# Дольше всего новых значений не бывает в январские праздники: 13 дней
PAUSE = 16
# В конце месяца перерыв короче: выходные и майские или ноябрьские праздники. Дольше значит, что ряд обрезан
TAIL = 5
# Какая часть будних дней месяца должна прийти с курсом
FULL = 0.6
# До 2010 года большинство курсов СНГ, а до мая 2006 года и юань, Банк России устанавливал раз в месяц
MONTHLY_UNTIL, MONTHLY_PAUSE = "2010-01-01", 33
# Месяцы с 1997 года: раньше этого торговля у Банка России идёт только по кварталам
FIRST = "1997-01"
# В 1998 году рубль стал в тысячу раз дороже: прежние курсы переводим в нынешние рубли
NEW_RUBLE = "1998-01-01"
# Сомони заменил таджикский рубль в конце октября 2000 года, код валюты у Банка России остался прежним
SINCE = {"TJS": "2000-11-01"}


def excel(name: str) -> bytes:
    """Файл Excel со страницы Банка России. Если человек скачал его сам и положил в pipeline/manual, берём оттуда."""
    if (MANUAL / name).exists():
        return (MANUAL / name).read_bytes()
    # Адрес ищем на странице: файлы иногда переносят из папки в папку
    link = re.search(rf'href="(/[^"]*/{re.escape(name)}[^"]*)"', fetch(PAGE).decode("utf-8"))
    if not link:
        raise SourceError(f"на странице {PAGE} нет ссылки на файл {name}")
    return fetch(HOST + link[1])


def ru_date(text: str) -> str:
    """'Дата последнего обновления: 11 декабря 2026 года.' или '15.12.2026' -> ISO."""
    m = re.search(r"(\d{1,2})\.(\d{2})\.(\d{4})", text)
    if m:
        return f"{m[3]}-{m[2]}-{int(m[1]):02d}"
    m = re.search(r"(\d{1,2})\s+([а-я]+)\s+(\d{4})", text)
    if m and m[2] in RU_MONTHS:
        return f"{m[3]}-{RU_MONTHS[m[2]]:02d}-{int(m[1]):02d}"
    raise SourceError(f"не нашёл дату обновления в строке «{text[:80]}»")


# Курсы и ключевая ставка


Points = list[tuple[str, float]]


def daily(code: str, start: str, end: str) -> Points:
    a, b = dt.date.fromisoformat(start), dt.date.fromisoformat(end)
    url = f"{HOST}/scripts/XML_dynamic.asp?date_req1={a:%d/%m/%Y}&date_req2={b:%d/%m/%Y}&VAL_NM_RQ={code}"
    try:
        root = ET.fromstring(fetch(url))
    except ET.ParseError as e:
        raise SourceError(f"{url.split('?')[0]}: вместо курсов пришло что-то другое") from e
    out = []
    for r in root.iter("Record"):
        d, m, y = r.get("Date").split(".")
        nominal = float(r.findtext("Nominal").replace(",", "."))
        day, value = f"{y}-{m}-{d}", float(r.findtext("Value").replace(",", ".").replace("\xa0", "")) / nominal
        out.append((day, value / 1000 if day < NEW_RUBLE else value))
    return out


def average(points: Points, start: dt.date, end: dt.date) -> float | None:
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


def last_day(month: str) -> dt.date:
    y, m = map(int, month.split("-"))
    return dt.date(y + (m == 12), m % 12 + 1, 1) - dt.timedelta(days=1)


def solid(what: str, points: Points, end: dt.date) -> None:
    """Ряд по дням без дыр. Пропуск иначе не заметить: среднее за месяц молча возьмёт последнее известное значение."""
    ensure(bool(points), f"{what}: пустой ответ")
    dates = [d for d, _ in points]
    ensure(dates == sorted(set(dates)), f"{what}: даты идут не по порядку или повторяются")
    for a, b in zip(dates, dates[1:] + [end.isoformat()]):
        pause = MONTHLY_PAUSE if a < MONTHLY_UNTIL else PAUSE
        ensure((dt.date.fromisoformat(b) - dt.date.fromisoformat(a)).days <= pause, f"{what}: между {a} и {b} нет ни одного значения")


def monthly(points: Points, months: list[str], digits: int) -> list[float | None]:
    return [sig(average(points, dt.date.fromisoformat(f"{m}-01"), last_day(m)), digits) for m in months]


def weekdays(start: dt.date, end: dt.date) -> int:
    """Сколько будних дней с start по end включительно."""
    return sum((start + dt.timedelta(days=n)).weekday() < 5 for n in range((end - start).days + 1))


def full(points: dict[str, Points], end: dt.date) -> None:
    """Последние двенадцать месяцев пришли целиком. Среднее за месяц заполняет пропуск прежним курсом, и потерянные дни в нём не видны."""
    first = dt.date(end.year - 1, end.month, 1)
    first = max(first, dt.date.fromisoformat(MONTHLY_UNTIL))
    if first > end:
        return
    have = {code: {d for d, _ in pts if first.isoformat() <= d <= end.isoformat()} for code, pts in points.items()}
    # Все курсы выходят одной таблицей: дата, которая есть у одной валюты, должна быть у каждой
    every = set().union(*have.values())
    for code, dates in have.items():
        lost = sorted(every - dates)
        ensure(not lost, f"курс {code}: нет значений за дни, когда другие курсы есть: {', '.join(lost[:5])}")
        for ym in month_range(f"{first:%Y-%m}", f"{end:%Y-%m}"):
            days, n = weekdays(dt.date.fromisoformat(f"{ym}-01"), last_day(ym)), sum(d.startswith(ym) for d in dates)
            # Самый короткий месяц январь: из-за каникул в нём остаётся около двух третей будних дней
            ensure(n >= days * FULL, f"курс {code}: за {ym} только {n} значений на {days} будних дней")
        after = weekdays(dt.date.fromisoformat(max(dates)) + dt.timedelta(days=1), end)
        ensure(after <= 2, f"курс {code}: ряд обрезан, последнее значение за {max(dates)}, до конца месяца ещё {after} будних дня")


def fx_doc(points: dict[str, Points], last: str, old: dict | None) -> dict:
    """Средние курсы по месяцам и годам. last: последний полный месяц."""
    months, end = month_range(FIRST, last), last_day(last)
    cur = {}
    for code, (_, name) in CURRENCIES.items():
        pts = points[code]
        ensure(len(pts) > 500, f"курс {code}: пришло только {len(pts)} значений")
        solid(f"курс {code}", pts, end)
        late = (end - dt.date.fromisoformat(pts[-1][0])).days
        ensure(late <= TAIL or end < dt.date.fromisoformat(MONTHLY_UNTIL), f"курс {code}: ряд обрезан, последнее значение за {pts[-1][0]}, а месяц кончается {end}")
        ensure(all(v > 0 for _, v in pts), f"курс {code}: есть нулевые или отрицательные значения")
        by_month = monthly(pts, months, 7)
        years = {str(y): sig(average(pts, dt.date(y, 1, 1), dt.date(y, 12, 31))) for y in range(int(FIRST[:4]), end.year + (end.month == 12))}
        cur[code] = {"name": name, "m": by_month, "y": {k: v for k, v in years.items() if v}}
        ensure(by_month[-1] is not None, f"курс {code}: нет данных за последний полный месяц")
        if old and code in old["cur"]:
            bad = moved(dict(zip(month_range(old["from"], old["to"]), old["cur"][code]["m"])), dict(zip(months, by_month)), 0.001)
            # Последний месяц прошлого выпуска мог быть посчитан по обрезанному ряду. Полный ряд его исправляет, запрещать это нельзя
            if old["to"] in bad:
                print(f"Внимание: курс {code} за {old['to']} исправлен, раньше последний месяц был посчитан иначе")
                bad.remove(old["to"])
            ensure(not bad, f"курс {code} пересмотрен задним числом: {', '.join(bad[:5])}")
    full(points, end)
    if old:
        ensure(set(old["cur"]) <= set(cur) and last >= old["to"], "курсы: пропали валюты или месяцы")
    return {"from": months[0], "to": last, "unit": "рублей за единицу валюты", "cur": cur}


def keyrate_points(html: str) -> Points:
    cells = re.findall(r"<td>(\d{2}\.\d{2}\.\d{4})</td>\s*<td>([\d,]+)</td>", html)
    return sorted((f"{d[6:]}-{d[3:5]}-{d[:2]}", float(v.replace(",", "."))) for d, v in cells)


def keyrate_doc(points: Points, last: str, old: dict | None) -> dict:
    """Ставка в среднем за месяц и дни, когда она менялась."""
    end = last_day(last)
    pts = [p for p in points if p[0] <= end.isoformat()]
    ensure(len(pts) > 2500, f"ключевая ставка: в таблице {len(pts)} строк")
    solid("ключевая ставка", pts, end)
    ensure(all(3 < v < 40 for _, v in pts), "ключевая ставка вне разумных пределов")
    steps = [pts[0]] + [b for a, b in zip(pts, pts[1:]) if a[1] != b[1]]
    months = month_range("2013-10", last)
    doc = {"from": months[0], "to": last, "steps": [list(s) for s in steps], "m": monthly(pts, months, 5)}
    if old:
        bad = moved(dict(zip(months, old["m"])), dict(zip(months, doc["m"])), 0.001)
        ensure(last >= old["to"] and not bad, f"ключевая ставка изменилась задним числом: {', '.join(bad[:5])}")
    return doc


def rates() -> bool:
    now = dt.date.fromisoformat(today())
    end = now.replace(day=1) - dt.timedelta(days=1)
    last = f"{end:%Y-%m}"
    points = {cur: daily(code, SINCE.get(cur, "1996-12-01"), end.isoformat()) for cur, (code, _) in CURRENCIES.items()}
    html = fetch(f"{HOST}/hd_base/KeyRate/?UniDbQuery.Posted=True&UniDbQuery.From=13.09.2013&UniDbQuery.To={now:%d.%m.%Y}").decode("utf-8")
    fx = fx_doc(points, last, previous(DIR / "fx.json"))
    key = keyrate_doc(keyrate_points(html), last, previous(DIR / "keyrate.json"))
    changed = [write_json(DIR / "fx.json", fx), write_json(DIR / "keyrate.json", key)]
    update_passport("cbr-rates", released=end.isoformat(), period=[fx["from"], last],
                    records=sum(v is not None for c in fx["cur"].values() for v in c["m"]) + sum(v is not None for v in key["m"]))
    print(f"ЦБ, курсы: {len(points)} валют по {last}, ключевая ставка {key['steps'][-1][1]}% с {key['steps'][-1][0]}")
    return any(changed)


# Валюта расчётов


def settlement_doc(raw: bytes, old: dict | None) -> tuple[dict, str]:
    import openpyxl

    book = openpyxl.load_workbook(io.BytesIO(raw), data_only=True, read_only=True)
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
        for name, v in data.items():
            for ym, *parts in zip(months, v["rub"], v["unf"], v["oth"]):
                known = [p for p in parts if p is not None]
                ensure(name != "Всего" or len(known) == 3, f"валютная структура: за {ym} есть не все доли")
                # В Океании «прочих» валют за часть месяцев и правда нет, а рубли и недружественные валюты есть всегда
                ensure(v["rub"][months.index(ym)] is not None and v["unf"][months.index(ym)] is not None, f"валютная структура: {name}, {ym}: нет долей")
                ensure(not known or (min(known) >= 0 and abs(sum(known) - 100) < 0.2), f"валютная структура: {name}, {ym}: доли дают {sum(known):.1f}%")
        doc[flow] = {"from": months[0], "to": months[-1], "regions": data}
    ensure(set(doc) == {"x", "m"} and doc["x"]["to"] == doc["m"]["to"], "валютная структура: не нашёл листы с месяцами или они за разные периоды")
    if old:
        for flow, now in doc.items():
            was = old[flow]
            ensure(now["from"] <= was["from"] and now["to"] >= was["to"], "валютная структура: новый файл короче прежнего")
            ensure(set(was["regions"]) <= set(now["regions"]), f"валютная структура: пропали регионы {sorted(set(was['regions']) - set(now['regions']))}")
            # ЦБ уточняет последние месяцы, а доля за старый месяц на пять пунктов сама не меняется
            axis, before = month_range(now["from"], now["to"]), month_range(was["from"], was["to"])
            for name, parts in was["regions"].items():
                for kind in ("rub", "unf", "oth"):
                    past = {ym: v for ym, v in list(zip(before, parts[kind]))[:-6] if v is not None}
                    fresh = {ym: v for ym, v in zip(axis, now["regions"][name][kind]) if v is not None}
                    gone = sorted(set(past) - set(fresh))
                    ensure(not gone, f"валютная структура: {name}: пропали доли за {', '.join(gone[:5])}")
                    bad = moved(past, fresh, 0, 5)
                    ensure(not bad, f"валютная структура: {'' if name == 'Всего' else f'{name}: '}доли за старые месяцы сильно изменились: {', '.join(bad[:5])}")
    return doc, released


def settlement() -> bool:
    doc, released = settlement_doc(excel("cur_str_new.xlsx"), previous(DIR / "settlement.json"))
    changed = write_json(DIR / "settlement.json", doc)
    update_passport("cbr-settlement", released=released, period=[doc["x"]["from"], doc["x"]["to"]],
                    records=sum(p is not None for f in doc.values() for r in f["regions"].values() for v in r.values() for p in v))
    print(f"ЦБ, валюта расчётов: {doc['x']['from']}…{doc['x']['to']}, выпуск {released}, регионы {list(doc['x']['regions'])}")
    return changed


# Экспорт и импорт товаров


def swapped(x: dict[str, float], m: dict[str, float], label: str) -> bool:
    """Похоже ли, что экспорт и импорт этого месяца поменялись местами: переставленные числа ближе к трём прежним месяцам."""
    past = [ym for ym in x if ym < label][-3:]
    if not past:
        return True
    ex, im = (sum(s[ym] for ym in past) / len(past) for s in (x, m))
    off = lambda a, b: abs(math.log(a / ex)) + abs(math.log(b / im))
    return off(x[label], m[label]) > off(m[label], x[label])


def trade_doc(book, old: dict | None) -> tuple[dict, str]:
    month = book.sheet_by_name("Ежемесячные")
    year = book.sheet_by_name("Годовые")
    top = " ".join(str(c) for r in range(4, 7) for c in month.row_values(r))
    ensure("Экспорт товаров" in top and "Импорт товаров" in top and any("Сальдо" in str(month.row_values(r)[14:15]) for r in range(4, 7)), "trade.xls: изменилась шапка таблицы")
    x, m, released, blind = {}, {}, "", []
    for r in range(7, month.nrows):
        row = month.row_values(r)
        if isinstance(row[0], float) and str(row[1]).strip()[:3].lower() in MONTHS:
            label = f"{int(row[0])}-{MONTHS[str(row[1]).strip()[:3].lower()]:02d}"
            if label >= FIRST:
                ensure(label not in x or (x[label], m[label]) == (row[2], row[8]), f"trade.xls: за {label} две разные строки")
                x[label], m[label] = row[2], row[8]
                # Сальдо Банк России считает сам: по нему видно, что столбцы не поменялись местами
                known = all(isinstance(row[c], float) for c in (2, 8, 14))
                ensure(not known or abs(row[2] - row[8] - row[14]) <= 2, f"trade.xls: за {label} сальдо не равно экспорт минус импорт")
                if not known:
                    blind.append(label)
        elif "обновлени" in str(row[0]):
            released = ru_date(str(row[0]))
    ensure(bool(x) and list(x) == month_range(FIRST, max(x)), "trade.xls: месяцы идут с пропуском")
    ensure(all(isinstance(v, float) and v > 0 for v in [*x.values(), *m.values()]), "trade.xls: в таблице есть пустые или отрицательные месяцы")
    # Сальдо в файле может ещё не стоять. Тогда столбцы сверяем с соседними месяцами
    for label in blind:
        ensure(not swapped(x, m, label), f"trade.xls: за {label} нет сальдо, а экспорт и импорт похожи на переставленные местами")
    years = {}
    for r in range(7, year.nrows):
        row = year.row_values(r)
        if isinstance(row[0], float) and row[0] >= int(FIRST[:4]):
            ensure(abs(row[1] - row[7] - row[13]) <= 2, f"trade.xls: за {int(row[0])} сальдо не равно экспорт минус импорт")
            years[str(int(row[0]))] = [row[1], row[7]]
    # Без годовой строки сверять месяцы не с чем. Последний полный год может появиться в годовой таблице позже, чем в месячной
    full = [y for y in sorted({k[:4] for k in x}) if f"{y}-12" in x and f"{y}-01" in x]
    lost = sorted((set(full[:-1]) | set((old or {}).get("y", {}))) - set(years))
    ensure(not lost, f"trade.xls: в годовой таблице нет лет {', '.join(lost)}")
    for y, (ex, im) in years.items():
        sx, sm = (sum(v for k, v in s.items() if k.startswith(y)) for s in (x, m))
        ensure(close(sx, ex, 0.003) and close(sm, im, 0.003), f"trade.xls: месяцы за {y} не сходятся с годом")
    if old:
        ensure(max(x) >= old["to"], f"trade.xls: новый файл кончается на {max(x)}, прежний на {old['to']}")
        for name, was, now in (("экспорт", old["x"], x), ("импорт", old["m"], m)):
            # Платёжный баланс пересматривают каждый квартал, но не на пятую часть
            bad = moved(dict(list(zip(month_range(old["from"], old["to"]), was))[:-6]), now, 0.2)
            ensure(not bad, f"trade.xls: {name} за старые месяцы сильно изменился: {', '.join(bad[:5])}")
    return {"from": FIRST, "to": max(x), "unit": "млн долларов США", "basis": "методология платёжного баланса, экспорт и импорт ФОБ",
            "x": list(x.values()), "m": list(m.values()), "y": years}, released


def trade() -> bool:
    import xlrd

    doc, released = trade_doc(xlrd.open_workbook(file_contents=excel("trade.xls")), previous(DIR / "trade.json"))
    changed = write_json(DIR / "trade.json", doc)
    update_passport("cbr-trade", released=released, period=[doc["from"], doc["to"]], records=len(doc["x"]) * 2)
    print(f"ЦБ, торговля товарами: по {doc['to']}, выпуск {released}, последний год {list(doc['y'].items())[-1]}")
    return changed


if __name__ == "__main__":
    for name in sys.argv[1:] or ["rates", "settlement", "trade"]:
        {"rates": rates, "settlement": settlement, "trade": trade}[name]()
