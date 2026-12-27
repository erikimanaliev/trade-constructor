"""Скачивает чужие опубликованные показатели, с которыми сверяется сайт, в verify/published/values.json.

    python verify/published.py

Запускать руками, когда нужно обновить: сама проверка (published.ts) берёт готовый файл и сеть не трогает.
Источники: Всемирный банк (WDI, считает по данным ВТО и UN Comtrade) и WITS. Год 2019: последний без пандемии,
за который Россия ещё сдавала отчёты.
"""

from __future__ import annotations

import datetime
import http.client
import json
import time
import urllib.request
from pathlib import Path

OUT = Path(__file__).parent / "published" / "values.json"
YEAR = 2019
WB = "https://api.worldbank.org/v2/country/all/indicator/{}?date=2019&format=json&per_page=400"
WITS = "https://wits.worldbank.org/API/V1/SDMX/V21/datasource/tradestats-trade/reporter/{}?format=JSON"
REPORTERS = ["rus", "kaz", "chn", "deu", "bra", "usa", "tur", "ind", "zaf", "pol", "arm", "blr"]


def get(url: str):
    for n in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "trade-constructor-verify/1.0"}), timeout=90) as r:
                return json.loads(r.read())
        except (OSError, http.client.HTTPException):
            if n == 4:
                raise
            time.sleep(5 * (n + 1))


def bank(code: str) -> dict:
    return {x["countryiso3code"]: x["value"] for x in get(WB.format(code))[1] if x["value"] is not None and len(x["countryiso3code"]) == 3}


def wits(path: str) -> dict:
    """Ключ: страна или страна|группа товаров."""
    d = get(WITS.format(path))
    dims = d["structure"]["dimensions"]["series"]
    out = {}
    for key, s in d["dataSets"][0]["series"].items():
        _, who, _, product, _ = (dims[n]["values"][int(k)]["id"] for n, k in enumerate(key.split(":")))
        out[who if product == "999999" else f"{who}|{product}"] = s["observations"]["0"][0]
    return out


if __name__ == "__main__":
    values = {"date": datetime.date.today().isoformat(), "year": YEAR, "openness": bank("TG.VAL.TOTL.GD.ZS")}
    for flow, prefix in (("x", "TX"), ("m", "TM")):
        for kind, code in (("fuels", "FUEL"), ("ores", "MMTL"), ("food", "FOOD"), ("agri", "AGRI"), ("manuf", "MANF")):
            values[f"{kind}.{flow}"] = bank(f"{prefix}.VAL.{code}.ZS.UN")
    values["hhi"] = wits(f"all/year/{YEAR}/indicator/HH-MKT-CNCNTRTN-NDX")
    values["partners"] = wits(f"all/year/{YEAR}/indicator/NMBR-XPRT-PRTNR")
    values["rca"], values["share"] = {}, {}
    for c in REPORTERS:
        for name, code in (("rca", "RCA"), ("share", "XPRT-PRDCT-SHR")):
            values[name] |= {k: v for k, v in wits(f"{c}/year/{YEAR}/partner/wld/product/all/indicator/{code}").items() if k.split("|")[1][:2].isdigit()}
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(values, ensure_ascii=False, sort_keys=True), "utf8")
    print({k: len(v) for k, v in values.items() if isinstance(v, dict)})
