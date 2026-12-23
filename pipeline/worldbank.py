"""Всемирный банк: ВВП, население и другие макропоказатели (World Development Indicators, CC BY 4.0)."""
from __future__ import annotations

import csv

from common import DATA, REFS, close, ensure, fetch_json, read_json, today, update_passport, write_json

API = "https://api.worldbank.org/v2"
FROM = 2012

# id: (название, единица, для всех стран или только для выбранных)
INDICATORS = {
    "NY.GDP.MKTP.CD": ("ВВП в текущих ценах", "долл. США", "all"),
    "SP.POP.TOTL": ("Население", "чел.", "all"),
    "TX.VAL.MRCH.CD.WT": ("Экспорт товаров по данным ВТО", "долл. США", "all"),
    "TM.VAL.MRCH.CD.WT": ("Импорт товаров по данным ВТО", "долл. США", "all"),
    "NY.GDP.PCAP.CD": ("ВВП на душу населения", "долл. США", "focus"),
    "NY.GDP.MKTP.KD.ZG": ("Рост реального ВВП", "% за год", "focus"),
    "NE.EXP.GNFS.ZS": ("Экспорт товаров и услуг", "% ВВП", "focus"),
    "NE.IMP.GNFS.ZS": ("Импорт товаров и услуг", "% ВВП", "focus"),
    "FP.CPI.TOTL.ZG": ("Инфляция потребительских цен", "% за год", "focus"),
    "PA.NUS.FCRF": ("Официальный курс, единиц нацвалюты за доллар", "за 1 долл.", "focus"),
    "BX.KLT.DINV.WD.GD.ZS": ("Прямые иностранные инвестиции, приток", "% ВВП", "focus"),
    "TM.TAX.MRCH.WM.AR.ZS": ("Средневзвешенный применяемый импортный тариф", "%", "focus"),
}


def load(ind: str, isos: list[str] | None, last: int) -> tuple[dict[str, dict[int, float]], str]:
    where = ";".join(isos) if isos else "all"
    out: dict[str, dict[int, float]] = {}
    page, pages, updated = 1, 1, ""
    while page <= pages:
        head, body = fetch_json(f"{API}/country/{where}/indicator/{ind}?format=json&per_page=20000&date={FROM}:{last}&page={page}")
        pages, updated = head["pages"], head.get("lastupdated", updated)
        for r in body or []:
            if r["value"] is not None:
                out.setdefault(r["countryiso3code"], {})[int(r["date"])] = r["value"]
        page += 1
    return out, updated


def main() -> None:
    last = int(today()[:4])
    with open(REFS / "countries.csv", encoding="utf-8", newline="") as f:
        known = {r["iso3"] for r in csv.DictReader(f)}
    focus = read_json(DATA / "refs" / "countries.json")["focus"]
    old_index = read_json(DATA / "wb" / "index.json")
    index, files, updated = {}, {}, ""
    for ind, (name, unit, scope) in INDICATORS.items():
        got, updated = load(ind, focus if scope == "focus" else None, last)
        got = {k: v for k, v in got.items() if k in known}
        years = [y for v in got.values() for y in v]
        ensure(bool(years), f"{ind}: пустой ответ")
        end = max(years)
        need = 9 if scope == "focus" else 170
        ensure(len(got) >= need, f"{ind}: данных только по {len(got)} странам")
        old = read_json(DATA / "wb" / f"{ind}.json")
        if old:
            ensure(end >= old["to"], f"{ind}: последний год {end} раньше прежнего {old['to']}")
            if ind == "NY.GDP.MKTP.CD":
                for iso, vals in old["v"].items():
                    for n, v in enumerate(vals[:-2]):
                        new = got.get(iso, {}).get(FROM + n)
                        ensure(v is None or (new is not None and close(new, v, 0.6)), f"ВВП {iso} за {FROM + n} изменился слишком сильно")
        files[ind] = {"from": FROM, "to": end, "v": {iso: [got[iso].get(y) for y in range(FROM, end + 1)] for iso in sorted(got)}}
        index[ind] = {"name": name, "unit": unit, "scope": scope, "to": end, "countries": len(got)}
    changed = [write_json(DATA / "wb" / f"{ind}.json", doc) for ind, doc in files.items()]
    write_json(DATA / "wb" / "index.json", index, compact=False)
    top = max(v["to"] for v in index.values())
    update_passport("wb", released=updated, checked=today(), period=[str(FROM), str(top)],
                    records=sum(sum(x is not None for x in vals) for d in files.values() for vals in d["v"].values()))
    print(f"Всемирный банк: обновление {updated}, изменилось файлов {sum(changed)} из {len(changed)}" + ("" if old_index else " (первая загрузка)"))


if __name__ == "__main__":
    main()
