"""Всемирный банк: World Development Indicators и Worldwide Governance Indicators (CC BY 4.0).

Берём показатели, которые нужны панельным моделям и нормировке торговли, по всем странам с 1990 года.
Каждый показатель лежит отдельным файлом, страница загружает только выбранные.
"""
from __future__ import annotations

import csv
from concurrent.futures import ThreadPoolExecutor

from common import DATA, REFS, close, ensure, fetch_json, read_json, today, update_passport, write_json

API = "https://api.worldbank.org/v2"
FROM = 1990

ECO, POP, TRADE, PRICE, MADE, INST = "Экономика", "Население", "Торговля", "Цены и деньги", "Производство", "Институты и инфраструктура"
USD = "долл. США"

# код: (название, единица, раздел, сколько стран должно быть не меньше)
INDICATORS: dict[str, tuple[str, str, str, int]] = {
    "NY.GDP.MKTP.CD": ("ВВП в текущих ценах", USD, ECO, 190),
    "NY.GDP.MKTP.KD": ("ВВП в постоянных ценах", "долл. США 2015 года", ECO, 185),
    "NY.GDP.PCAP.CD": ("ВВП на душу населения", USD, ECO, 190),
    "NY.GDP.PCAP.PP.KD": ("ВВП на душу населения по ППС", "межд. долл. 2021 года", ECO, 175),
    "NY.GDP.MKTP.KD.ZG": ("Рост реального ВВП", "% за год", ECO, 185),
    "NY.GDP.PCAP.KD.ZG": ("Рост реального ВВП на душу населения", "% за год", ECO, 185),
    "NE.GDI.FTOT.ZS": ("Вложения в основной капитал", "% ВВП", ECO, 150),
    "NE.CON.GOVT.ZS": ("Государственное потребление", "% ВВП", ECO, 150),
    "NY.GDP.TOTL.RT.ZS": ("Природная рента", "% ВВП", ECO, 180),
    "BX.KLT.DINV.WD.GD.ZS": ("Прямые иностранные инвестиции, приток", "% ВВП", ECO, 180),
    "SP.POP.TOTL": ("Население", "чел.", POP, 200),
    "SP.URB.TOTL.IN.ZS": ("Городское население", "% населения", POP, 200),
    "SL.TLF.TOTL.IN": ("Рабочая сила", "чел.", POP, 170),
    "SL.UEM.TOTL.ZS": ("Безработица, оценка МОТ", "% рабочей силы", POP, 170),
    "SE.TER.ENRR": ("Охват высшим образованием", "% возрастной группы", POP, 160),
    "TX.VAL.MRCH.CD.WT": ("Экспорт товаров по данным ВТО", USD, TRADE, 190),
    "TM.VAL.MRCH.CD.WT": ("Импорт товаров по данным ВТО", USD, TRADE, 190),
    "NE.EXP.GNFS.ZS": ("Экспорт товаров и услуг", "% ВВП", TRADE, 170),
    "NE.IMP.GNFS.ZS": ("Импорт товаров и услуг", "% ВВП", TRADE, 170),
    "NE.TRD.GNFS.ZS": ("Внешнеторговый оборот товаров и услуг", "% ВВП", TRADE, 170),
    "TX.VAL.FUEL.ZS.UN": ("Топливо в экспорте товаров", "% экспорта товаров", TRADE, 160),
    "TX.VAL.TECH.MF.ZS": ("Высокие технологии в экспорте", "% экспорта обработанной продукции", TRADE, 150),
    "TM.TAX.MRCH.WM.AR.ZS": ("Импортный тариф, средневзвешенный", "%", TRADE, 150),
    "TM.TAX.MRCH.SM.AR.ZS": ("Импортный тариф, простое среднее", "%", TRADE, 150),
    "TT.PRI.MRCH.XD.WD": ("Условия торговли: цены экспорта к ценам импорта", "2015 год = 100", TRADE, 170),
    "FP.CPI.TOTL": ("Индекс потребительских цен", "2010 год = 100", PRICE, 165),
    "FP.CPI.TOTL.ZG": ("Инфляция потребительских цен", "% за год", PRICE, 165),
    "NY.GDP.DEFL.KD.ZG": ("Прирост дефлятора ВВП", "% за год", PRICE, 185),
    "PA.NUS.FCRF": ("Курс к доллару", "единиц национальной валюты за доллар", PRICE, 175),
    "PX.REX.REER": ("Реальный эффективный курс", "2010 год = 100", PRICE, 85),
    "FS.AST.PRVT.GD.ZS": ("Кредит частному сектору", "% ВВП", PRICE, 160),
    "NV.IND.MANF.ZS": ("Обрабатывающая промышленность", "% ВВП", MADE, 170),
    "NV.AGR.TOTL.ZS": ("Сельское, лесное и рыбное хозяйство", "% ВВП", MADE, 175),
    "IT.NET.USER.ZS": ("Пользователи интернета", "% населения", INST, 185),
    "GB.XPD.RSDV.GD.ZS": ("Расходы на исследования и разработки", "% ВВП", INST, 120),
    "LP.LPI.OVRL.XQ": ("Индекс эффективности логистики", "баллы от 1 до 5", INST, 155),
    "GOV_WGI_RL.EST": ("Верховенство права", "оценка от −2,5 до 2,5", INST, 185),
    "GOV_WGI_GE.EST": ("Эффективность государственного управления", "оценка от −2,5 до 2,5", INST, 185),
    "GOV_WGI_PV.EST": ("Политическая стабильность", "оценка от −2,5 до 2,5", INST, 185),
}

# Как Всемирный банк называет страны, у которых в ответе нет кода ISO3
NAMES = {"Taiwan, China": "TWN", "Cook Islands": "COK", "Anguilla": "AIA", "Niue": "NIU", "Kosovo": "XKX"}


def sig(x: float, n: int = 7) -> float | int:
    v = float(f"{x:.{n}g}")
    return int(v) if v.is_integer() else v


def parse(body: list[dict], known: set[str], names: dict[str, str]) -> dict[str, dict[int, float]]:
    """Строки ответа -> {страна: {год: значение}}. Сводные регионы банка отбрасываем."""
    out: dict[str, dict[int, float]] = {}
    for r in body:
        iso = r["countryiso3code"] or names.get(r["country"]["value"], "")
        if r["value"] is not None and iso in known:
            out.setdefault(iso, {})[int(r["date"])] = sig(r["value"])
    return out


def load(ind: str, last: int) -> tuple[list[dict], str]:
    source = "source=3&" if ind.startswith("GOV_WGI") else f"date={FROM}:{last}&"
    rows, page, pages, updated = [], 1, 1, ""
    while page <= pages:
        answer = fetch_json(f"{API}/country/all/indicator/{ind}?{source}format=json&per_page=20000&page={page}")
        ensure(isinstance(answer, list) and len(answer) == 2, f"{ind}: Всемирный банк ответил не таблицей")
        head, body = answer
        pages, updated = head["pages"], head.get("lastupdated", updated)
        rows += body or []
        page += 1
    return rows, updated


def check(ind: str, need: int, got: dict[str, dict[int, float]], old: dict | None) -> None:
    ensure(bool(got), f"{ind}: пустой ответ")
    ensure(len(got) >= need, f"{ind}: данных только по {len(got)} странам, обычно не меньше {need}")
    if not old:
        return
    end = max(y for v in got.values() for y in v)
    ensure(end >= old["to"], f"{ind}: последний год {end} раньше прежнего {old['to']}")
    had = sum(x is not None for v in old["v"].values() for x in v)
    now = sum(len(v) for v in got.values())
    ensure(now >= had * 0.9, f"{ind}: значений стало {now}, было {had}")
    if ind == "NY.GDP.MKTP.CD":
        for iso, vals in old["v"].items():
            for n, v in enumerate(vals[:-2]):
                new = got.get(iso, {}).get(old["from"] + n)
                ensure(v is None or (new is not None and close(new, v, 0.6)), f"ВВП {iso} за {old['from'] + n} изменился слишком сильно")


def main() -> None:
    last = int(today()[:4])
    with open(REFS / "countries.csv", encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    known = {r["iso3"] for r in rows}
    names = {r["name_en"]: r["iso3"] for r in rows} | NAMES
    with ThreadPoolExecutor(4) as pool:
        answers = dict(zip(INDICATORS, pool.map(lambda i: load(i, last), INDICATORS)))

    # Сначала проверяем всё, потом пишем: половина новых файлов хуже, чем все старые
    index, files, released = {}, {}, ""
    for ind, (name, unit, group, need) in INDICATORS.items():
        body, updated = answers[ind]
        got = parse(body, known, names)
        got = {iso: {y: v for y, v in years.items() if y >= FROM} for iso, years in got.items()}
        got = {iso: years for iso, years in got.items() if years}
        check(ind, need, got, read_json(DATA / "wb" / f"{ind}.json"))
        years = [y for v in got.values() for y in v]
        start, end = min(years), max(years)
        files[ind] = {"from": start, "to": end, "v": {iso: [got[iso].get(y) for y in range(start, end + 1)] for iso in sorted(got)}}
        index[ind] = {"name": name, "unit": unit, "group": group, "from": start, "to": end, "countries": len(got)} | ({"money": True} if unit == USD else {})
        if not ind.startswith("GOV_WGI"):
            released = max(released, updated)

    changed = [write_json(DATA / "wb" / f"{ind}.json", doc) for ind, doc in files.items()]
    write_json(DATA / "wb" / "index.json", index, compact=False)
    top = max(v["to"] for v in index.values())
    update_passport("wb", released=released, checked=today(), period=[str(FROM), str(top)],
                    records=sum(sum(x is not None for x in vals) for d in files.values() for vals in d["v"].values()))
    print(f"Всемирный банк: обновление {released}, показателей {len(index)}, изменилось файлов {sum(changed)}")
    for ind, v in index.items():
        print(f"  {ind:24} {v['from']}–{v['to']} стран {v['countries']:3}  {v['name']}")


if __name__ == "__main__":
    main()
