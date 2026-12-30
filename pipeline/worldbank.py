"""Всемирный банк: World Development Indicators и Worldwide Governance Indicators (CC BY 4.0).

Берём показатели, которые нужны панельным моделям и нормировке торговли, по всем странам с 1990 года.
Каждый показатель лежит отдельным файлом, страница загружает только выбранные.
"""
from __future__ import annotations

import csv
import math
import re
import time
from concurrent.futures import ThreadPoolExecutor
from statistics import median

from common import DATA, REFS, SourceError, ensure, fetch_json, moved, previous, read_json, today, update_passport, write_json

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
    "BX.KLT.DINV.CD.WD": ("Прямые инвестиции, чистый приток", USD, ECO, 185),
    "BM.KLT.DINV.CD.WD": ("Прямые инвестиции, чистый отток", USD, ECO, 175),
    "BX.TRF.PWKR.CD.DT": ("Денежные переводы, получено", USD, ECO, 175),
    "BM.TRF.PWKR.CD.DT": ("Денежные переводы, отправлено", USD, ECO, 175),
    "SP.POP.TOTL": ("Население", "чел.", POP, 200),
    "SP.URB.TOTL.IN.ZS": ("Городское население", "% населения", POP, 200),
    "SL.TLF.TOTL.IN": ("Рабочая сила", "чел.", POP, 170),
    "SL.UEM.TOTL.ZS": ("Безработица, оценка МОТ", "% рабочей силы", POP, 170),
    "SE.TER.ENRR": ("Охват высшим образованием", "% возрастной группы", POP, 160),
    "TX.VAL.MRCH.CD.WT": ("Экспорт товаров по данным ВТО", USD, TRADE, 190),
    "TM.VAL.MRCH.CD.WT": ("Импорт товаров по данным ВТО", USD, TRADE, 190),
    "BX.GSR.NFSV.CD": ("Экспорт услуг", USD, TRADE, 180),
    "BM.GSR.NFSV.CD": ("Импорт услуг", USD, TRADE, 180),
    "BX.GSR.GNFS.CD": ("Экспорт товаров и услуг, платёжный баланс", USD, TRADE, 180),
    "NE.EXP.GNFS.ZS": ("Экспорт товаров и услуг", "% ВВП", TRADE, 170),
    "NE.IMP.GNFS.ZS": ("Импорт товаров и услуг", "% ВВП", TRADE, 170),
    "NE.TRD.GNFS.ZS": ("Внешнеторговый оборот товаров и услуг", "% ВВП", TRADE, 170),
    "TX.VAL.FUEL.ZS.UN": ("Топливо в экспорте товаров", "% экспорта товаров", TRADE, 160),
    "TX.VAL.TECH.MF.ZS": ("Высокие технологии в экспорте", "% экспорта обработанной продукции", TRADE, 150),
    "TM.TAX.MRCH.WM.AR.ZS": ("Импортный тариф, средневзвешенный", "%", TRADE, 150),
    "TM.TAX.MRCH.SM.AR.ZS": ("Импортный тариф, простое среднее", "%", TRADE, 150),
    "TM.TAX.MRCH.WM.FN.ZS": ("Импортный тариф для членов ВТО (РНБ), средневзвешенный", "%", TRADE, 150),
    "TM.TAX.MRCH.SM.FN.ZS": ("Импортный тариф для членов ВТО (РНБ), простое среднее", "%", TRADE, 150),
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

# Значения, которые в самом источнике сломаны: на сайте вместо них пропуск.
# 2019 год: пошлины на продукты питания, заданные в деньгах за штуку или литр, пересчитаны в проценты с ошибкой.
# По WITS у России продукты питания 59,9 % в 2019 году против 9,4 % в 2020, у Киргизии 153 %. Из-за этого у трети стран
# средний тариф за 2019 год выбивается из соседних лет, у США он 13,8 % вместо 1,6 % в WITS.
# Молдавия, 2013 год: 8,8 % при 4,5 % в 2012 и 4,6 % в 2014, скачок на один год у всех видов среднего.
TARIFFS = "TM.TAX.MRCH."
BROKEN_YEARS = {2019}
BROKEN = {("MDA", 2013)}
# Фактическая пошлина России за два года не сходится с самим WITS: 5,2 вместо 7,3 % в 2010, 3,1 вместо 4,5 % в 2015.
APPLIED = ("TM.TAX.MRCH.WM.AR.ZS", "TM.TAX.MRCH.SM.AR.ZS")
# У Узбекистана в 2015 ставка прыгнула до 8,7 % между 6,8 и 2,6, льготы почти исчезли.
BROKEN_APPLIED = {("RUS", 2010), ("RUS", 2015), ("UZB", 2015)}
# Бывшие республики СССР, кроме Балтии: с начала 1990-х торгуют между собой без пошлин, поэтому льготы у них есть всегда
FREE_TRADE = "RUS KAZ BLR KGZ ARM TJK UZB MDA UKR AZE GEO TKM".split()

# Доли ВВП, в которых ноль значит не «ничего», а потерянное число: торговля, вложения и производство есть у всех.
# У Венесуэлы с 1991 по 2011 год так во всех семи рядах, хотя по национальным счетам ООН оборот к ВВП в 2011 году 49,6 %.
NO_ZEROS = {"NE.EXP.GNFS.ZS", "NE.IMP.GNFS.ZS", "NE.TRD.GNFS.ZS", "NE.CON.GOVT.ZS", "NE.GDI.FTOT.ZS", "NV.AGR.TOTL.ZS", "NV.IND.MANF.ZS"}
# Расходы на исследования нигде не доходят и до 10 % ВВП. У Венесуэлы за 2005–2016 годы в источнике миллиарды процентов,
# по ЮНЕСКО в 2006 году 0,32 %. Делить на степень десяти нельзя: в разные годы масштаб сбит по-разному.
MOST = {"GB.XPD.RSDV.GD.ZS": 100}

# На них держатся доли в ВВП, расчёты на душу и модели: здесь не должно пропасть ни одно число по нашим странам
CORE = {"NY.GDP.MKTP.CD", "NY.GDP.MKTP.KD", "NY.GDP.PCAP.CD", "NY.GDP.PCAP.PP.KD", "SP.POP.TOTL"}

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
        if r["value"] is not None and iso in known and int(r["date"]) >= FROM:
            year, value = int(r["date"]), r["value"]
            ensure(not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value), f"{iso}, {year} год: вместо числа {value!r}")
            row = out.setdefault(iso, {})
            # Строка на страну и год одна. Если их две и числа разные, верного мы не знаем
            ensure(row.get(year, sig(value)) == sig(value), f"{iso}, {year} год: в ответе два разных числа, {row.get(year)} и {sig(value)}")
            row[year] = sig(value)
    return out


def fault(ind: str, iso: str, year: int, row: dict[int, float]) -> str | None:
    """Почему число источника на сайт не идёт. Причину сайт называет рядом с пропуском, поэтому она записывается."""
    if row[year] == 0 and ind in NO_ZEROS:
        return "zero"
    if row[year] > MOST.get(ind, math.inf):
        return "scale"
    if not ind.startswith(TARIFFS):
        return None
    # Ошибка 2019 года завышает ставки. Ноль между двумя нулями она не задела: Гонконг и Макао пошлин не берут вовсе
    free = row[year] == 0 and row.get(year - 1) == 0 and row.get(year + 1) == 0
    if (year in BROKEN_YEARS and not free) or (iso, year) in BROKEN:
        return "year"
    if ind in APPLIED and (iso, year) in BROKEN_APPLIED:
        return "wits" if iso == "RUS" else "lost"
    return None


def drop_broken(ind: str, got: dict[str, dict[int, float]]) -> dict[str, dict[int, float]]:
    """Ряд без чисел, которые в источнике сломаны."""
    if ind not in NO_ZEROS and ind not in MOST and not ind.startswith(TARIFFS):
        return got
    kept = {iso: {y: v for y, v in row.items() if not fault(ind, iso, y, row)} for iso, row in got.items()}
    return {iso: row for iso, row in kept.items() if row}


def lost_preferences(mfn: dict, applied: dict) -> set[tuple[str, int]]:
    """Годы, в которых источник забыл льготы: фактическая пошлина вдруг почти равна ставке без льгот.

    Так у Казахстана в 2015 году: в расчёт не попал ввоз из России и Беларуси. Льгота в этот год меньше 45 % от
    меньшей из соседних, а соседние не дальше четырёх лет друг от друга и обе больше одного пункта. Аргументы это
    {страна: {год: ставка}}, средние с весами. У бывших республик СССР, кроме Балтии, льготы ровно ноль это тоже ошибка.
    """
    out = set()
    for iso, row in applied.items():
        gap = {y: mfn[iso][y] - v for y, v in row.items() if y in mfn.get(iso, {})}
        if iso in FREE_TRADE:
            out |= {(iso, y) for y, g in gap.items() if g < 0.005}
            gap = {y: g for y, g in gap.items() if g >= 0.005}
        years = sorted(gap)
        for a, y, b in zip(years, years[1:], years[2:]):
            low = min(gap[a], gap[b])
            if b - a <= 4 and low > 1 and gap[y] < 0.45 * low:
                out.add((iso, y))
    return out


def ask(url: str) -> list:
    """Банк временами отвечает ошибкой вместо таблицы, через минуту тот же запрос проходит."""
    for pause in (5, 20, 60):
        answer = fetch_json(url)
        if isinstance(answer, list) and len(answer) == 2:
            return answer
        time.sleep(pause)
    raise SourceError(f"{url.split('?')[0]}: Всемирный банк отвечает не таблицей")


def load(ind: str, last: int) -> tuple[list[dict], str]:
    source = "source=3&" if ind.startswith("GOV_WGI") else f"date={FROM}:{last}&"
    rows, page, pages, updated = [], 1, 1, ""
    while page <= pages:
        head, body = ask(f"{API}/country/all/indicator/{ind}?{source}format=json&per_page=20000&page={page}")
        pages, updated = head["pages"], head.get("lastupdated", updated)
        rows += body or []
        page += 1
    ensure(len(rows) == head["total"], f"{ind}: пришло {len(rows)} строк из {head['total']}")
    return rows, updated


def same_base(ind: str, official: str, unit: str) -> None:
    """Раз в несколько лет банк меняет базовый год. Тогда подпись на сайте стала бы неверной."""
    ensure(all(y in unit for y in re.findall(r"\b(?:19|20)\d\d\b", official)),
           f"{ind}: Всемирный банк сменил базовый год: «{official}», а на сайте единица «{unit}». Её нужно поправить в pipeline/worldbank.py")


def possible(ind: str, got: dict[str, dict[int, float]], was: dict[tuple[str, int], float]) -> None:
    """Числа, которых не бывает: отрицательное население, масштаб, сбитый в тысячу раз."""
    if was and min(was.values()) >= 0:
        bad = [f"{iso} {y}" for iso, row in got.items() for y, v in row.items() if v < 0]
        ensure(not bad, f"{ind}: отрицательные значения, каких раньше не было: {', '.join(bad[:5])}")
    if ind not in CORE:
        return
    # От года к году население не меняется в полтора раза даже в войну (Руанда, Кувейт), а ВВП по официальному курсу в шестьсот (Ирак 1991 года, 440 раз)
    most = 1.6 if ind == "SP.POP.TOTL" else 600
    for iso, row in got.items():
        years = sorted(row)
        bad = [y for y in years if row[y] <= 0]
        bad += [b for a, b in zip(years, years[1:]) if row[a] > 0 and row[b] > 0 and not 1 / most < row[b] / row[a] < most]
        bad += [y for y in years if was.get((iso, y), 0) > 0 and row[y] > 0 and not 0.1 < row[y] / was[iso, y] < 10]
        ensure(not bad, f"{ind}: невозможные значения: {', '.join(f'{iso} {y}' for y in sorted(set(bad))[:5])}")


def check(ind: str, need: int, got: dict[str, dict[int, float]], old: dict | None, focus: list[str]) -> None:
    """Пороги выставлены по прошлым выпускам с 2021 по 2026 год: обычные пересмотры проходят, смена базового года нет."""
    ensure(len(got) >= need, f"{ind}: данные только по {len(got)} странам, обычно не меньше {need}")
    was = {(iso, old["from"] + n): v for iso, row in old["v"].items() for n, v in enumerate(row) if v is not None} if old else {}
    possible(ind, got, was)
    if not old:
        return
    now = {(iso, y): v for iso, years in got.items() for y, v in years.items()}
    end = max(y for _, y in now)
    ensure(end >= old["to"], f"{ind}: последний год {end}, раньше был {old['to']}")
    lost = sorted(set(old["v"]) - set(got))
    ensure(not set(lost) & set(focus), f"{ind}: пропали данные по нашим странам: {', '.join(sorted(set(lost) & set(focus)))}")
    ensure(len(lost) <= max(3, len(old["v"]) * 0.05), f"{ind}: пропали {len(lost)} стран: {', '.join(lost[:10])}")
    # Сильнее всего ряд укоротили в июле 2026 года: условия торговли обрезали до 2005 года, осталось 72 % значений
    ensure(len(now) >= len(was) * 0.7, f"{ind}: значений стало {len(now)}, было {len(was)}")
    # Пропажа внутри нового отрезка лет заметна по нашим странам: в расчётах она стала бы дырой. Если банк укоротил весь ряд, это не она
    start = min(y for _, y in now)
    gone = sorted(k for k in was if k[0] in focus and k not in now and k[1] >= start)
    ensure(len(gone) <= (0 if ind in CORE else 2), f"{ind}: пропали значения по нашим странам: {', '.join(f'{iso} {y}' for iso, y in gone[:10])}")
    # Банк пересматривает отдельные страны, это до 3 % старых значений. При смене базового года сдвигается больше четверти
    settled = {k: v for k, v in was.items() if k[1] <= old["to"] - 2 and k in now}
    shifted = moved(settled, now, 0.1, 0.1 * median(map(abs, settled.values()))) if settled else []
    ensure(len(shifted) <= len(settled) * 0.1, f"{ind}: заметно изменились {len(shifted)} из {len(settled)} старых значений. Проверьте базовый год и единицу измерения")
    if ind == "NY.GDP.MKTP.CD":
        # На ВВП держатся доли и модели, торговля в BACI начинается с 2012 года
        bad = sorted({iso for iso, _ in moved({k: v for k, v in settled.items() if k[1] >= 2012}, now, 0.6)})
        ensure(not set(bad) & set(focus) and len(bad) <= 3, f"ВВП за старые годы изменился больше чем в полтора раза: {', '.join(bad)}")


def update() -> bool:
    last = int(today()[:4])
    with open(REFS / "countries.csv", encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    known = {r["iso3"] for r in rows}
    names = {r["name_en"]: r["iso3"] for r in rows} | NAMES
    focus = read_json(REFS / "groups.json")["focus"]
    with ThreadPoolExecutor(4) as pool:
        answers = dict(zip(INDICATORS, pool.map(lambda i: load(i, last), INDICATORS)))

    # Сначала проверяем всё, потом пишем: половина новых файлов хуже, чем все старые
    index, files, released = {}, {}, ""
    # Что убрано: {показатель: {страна: {год: [число источника, причина]}}}
    gone: dict[str, dict[str, dict[str, list]]] = {}
    drop = lambda ind, iso, y, v, why: gone.setdefault(ind, {}).setdefault(iso, {}).__setitem__(str(y), [v, why])
    for ind, (name, unit, group, need) in INDICATORS.items():
        body, updated = answers[ind]
        ensure(bool(body), f"{ind}: пустой ответ")
        same_base(ind, body[0]["indicator"]["value"], unit)
        raw = parse(body, known, names)
        got = drop_broken(ind, raw)
        for iso, row in raw.items():
            for y, v in row.items():
                if why := fault(ind, iso, y, row):
                    drop(ind, iso, y, v, why)
        check(ind, need, got, previous(DATA / "wb" / f"{ind}.json"), focus)
        years = [y for v in got.values() for y in v]
        start, end = min(years), max(years)
        files[ind] = {"from": start, "to": end, "v": {iso: [got[iso].get(y) for y in range(start, end + 1)] for iso in sorted(got)}}
        index[ind] = {"name": name, "unit": unit, "group": group, "from": start, "to": end, "countries": len(got)} | ({"money": True} if unit == USD else {})
        if not ind.startswith("GOV_WGI"):
            released = max(released, updated)

    rate = {ind: {iso: {files[ind]["from"] + k: v for k, v in enumerate(row) if v is not None} for iso, row in files[ind]["v"].items()} for ind in ("TM.TAX.MRCH.WM.FN.ZS", APPLIED[0])}
    lost = lost_preferences(*rate.values())
    for ind in APPLIED:
        doc = files[ind]
        for iso, y in lost:
            if iso in doc["v"] and doc["from"] <= y <= doc["to"]:
                if (v := doc["v"][iso][y - doc["from"]]) is not None:
                    drop(ind, iso, y, v, "lost")
                doc["v"][iso][y - doc["from"]] = None
        # Страна, от которой после этого ничего не осталось, в счёт не идёт
        doc["v"] = {iso: row for iso, row in doc["v"].items() if any(v is not None for v in row)}
        index[ind]["countries"] = len(doc["v"])

    changed = [write_json(DATA / "wb" / f"{ind}.json", doc) for ind, doc in files.items()]
    changed.append(write_json(DATA / "wb" / "dropped.json", {ind: {iso: dict(sorted(gone[ind][iso].items())) for iso in sorted(gone[ind])} for ind in sorted(gone)}))
    changed.append(write_json(DATA / "wb" / "index.json", index, compact=False))
    top = max(v["to"] for v in index.values())
    update_passport("wb", released=released, period=[str(FROM), str(top)],
                    records=sum(sum(x is not None for x in vals) for d in files.values() for vals in d["v"].values()))
    print(f"Всемирный банк: выпуск {released}, показателей {len(index)}, изменилось файлов {sum(changed)}")
    return any(changed)


if __name__ == "__main__":
    update()
