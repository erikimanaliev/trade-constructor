"""Сверка для страницы сайта: числа сайта против исходных файлов и чужих публикаций.

    npx tsx scripts/site-values.ts > site-values.json
    python pipeline/crosscheck/checks.py --site site-values.json --raw ПАПКА [--presets presets.json] [--methods series-r.json]

Только тесты месячных рядов, без исходных архивов:

    npx tsx scripts/dump-series.ts series.json
    Rscript pipeline/crosscheck/series.R series.json series-r.json
    python pipeline/crosscheck/checks.py --methods series-r.json

В ПАПКЕ лежат нетронутые файлы источников: baci/HS12 (csv из архива CEPII), cbr/*.xlsx. Остальное скачивается само.
Движок сайта здесь не используется: всё посчитано заново на SQL и openpyxl.
"""
from __future__ import annotations

import argparse
import datetime
import json
import time
import urllib.request
from pathlib import Path

import duckdb
import openpyxl

OUT = Path(__file__).resolve().parents[2] / "data" / "checks.json"
AGENT = {"User-Agent": "trade-constructor-pipeline/1.0"}
CEPII = "https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=37"
NB = "\u00a0"
SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"]
ISO2 = {"KAZ": "KZ", "UZB": "UZ"}
NAMES = {"RUS": 643, "KAZ": 398, "CHN": 156, "UZB": 860, "ARM": 51, "KGZ": 417}


def get(url: str):
    for n in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=60) as r:
                return json.loads(r.read())
        except Exception:
            if n == 4:
                raise
            time.sleep(4 * (n + 1))


def ru(v: float, digits: int = 0) -> str:
    return f"{v:,.{digits}f}".replace(",", NB).replace(".", ",").replace("-", "−")


def money(thousand: float) -> str:
    return f"{ru(thousand / 1e6, 2)}{NB}млрд{NB}$"


def row(what, ours, theirs, source, url=None, note=None, tol=5e-4, show=money):
    d = ours / theirs - 1
    near = abs(d) < 5e-5
    return {
        "what": what, "ours": show(ours), "theirs": show(theirs),
        "diff": "нет" if near else f"{'+' if d > 0 else '−'}{ru(abs(d) * 100, 2 if abs(d) < 0.01 else 1)}{NB}%",
        "ok": abs(d) <= tol, "source": source, **({"url": url} if url else {}), **({"note": note} if note else {}),
    }


# ---------- Исходный файл BACI ----------
class Baci:
    def __init__(self, folder: Path):
        self.folder = folder
        self.db = duckdb.connect()

    def sum(self, year: int, where: str) -> float:
        f = next(self.folder.glob(f"*_Y{year}_*.csv"))
        return self.db.execute(f"select coalesce(sum(v),0) from read_csv('{f}', types={{'k':'VARCHAR'}}) where {where}").fetchone()[0]

    def hhi(self, year: int, importer: int) -> float:
        f = next(self.folder.glob(f"*_Y{year}_*.csv"))
        return self.db.execute(
            f"with p as (select i, sum(v) v from read_csv('{f}', types={{'k':'VARCHAR'}}) where j={importer} group by i) select 1e4*sum(v*v)/sum(v)^2 from p"
        ).fetchone()[0]


def from_files(s: dict, raw: Path) -> dict:
    b = Baci(raw / "baci" / "HS12")
    src = ("файл BACI 202601, CEPII", CEPII)
    ch = lambda a, z: f"substr(lpad(k,6,'0'),1,2) between '{a:02d}' and '{z:02d}'"
    num = lambda d: (lambda v: ru(v, d))

    def rca(c: int, cond: str, year: int) -> float:
        return (b.sum(year, f"i={c} and {cond}") / b.sum(year, f"i={c}")) / (b.sum(year, cond) / b.sum(year, "true"))

    rows = [
        row("Импорт России, 2021", s["ru.m"]["2021"], b.sum(2021, "j=643"), *src),
        row("Импорт России, 2024", s["ru.m"]["2024"], b.sum(2024, "j=643"), *src),
        row("Экспорт России, 2024", s["ru.x"]["2024"], b.sum(2024, "i=643"), *src),
        row("Импорт России из Китая, 2024", s["ru.m.cn"]["2024"], b.sum(2024, "i=156 and j=643"), *src),
        row("Экспорт Казахстана, 2021", s["kz.x"]["2021"], b.sum(2021, "i=398"), *src),
        row("Экспорт Китая, 2024", s["cn.x"]["2024"], b.sum(2024, "i=156"), *src),
        row("HHI импорта России, 2021", s["ru.m.hhi"]["2021"], b.hhi(2021, 643), *src, show=num(1)),
        row("HHI импорта России, 2024", s["ru.m.hhi"]["2024"], b.hhi(2024, 643), *src, show=num(1)),
        row("Доля Китая в импорте Казахстана, 2024, %", s["kz.m.cn.share"]["2024"], 100 * b.sum(2024, "i=156 and j=398") / b.sum(2024, "j=398"), *src, show=num(2)),
        row("RCA Казахстана, топливо, 2021", s["kz.rca.fuels"]["2021"], rca(398, ch(27, 27), 2021), *src, show=num(3)),
        row("RCA Казахстана, металлы, 2024", s["kz.rca.metals"]["2024"], rca(398, ch(72, 83), 2024), *src, show=num(3)),
        row("RCA Казахстана, уран и другие радиоактивные элементы (2844), 2024", s["kz.rca.uranium"]["2024"], rca(398, "lpad(k,6,'0') like '2844%'", 2024), *src, show=num(2)),
        row("RCA Узбекистана, текстиль и одежда, 2024", s["uz.rca.textiles"]["2024"], rca(860, ch(50, 63), 2024), *src, show=num(3)),
        row("RCA Армении, продукты и табак, 2024", s["am.rca.food"]["2024"], rca(51, ch(16, 24), 2024), *src, show=num(3)),
    ]

    cbr = raw / "cbr"
    ws = openpyxl.load_workbook(cbr / "bal_of_payments_standart.xlsx", data_only=True)["Годы"]
    head = {}
    for r in ws.iter_rows(min_row=1, max_row=12):
        for c in r:
            if str(c.value).strip()[:4].isdigit() and len(str(c.value).strip()) <= 8:
                head[str(c.value).strip()[:4]] = c.column
    goods = {}
    first = next(r for r in range(1, 40) if str(ws.cell(r, 1).value or "").strip().lower() == "товары")
    for r in range(first, first + 4):
        name = str(ws.cell(r, 1).value or "").strip().lower()
        if name in ("экспорт", "импорт") and name not in goods:
            goods[name] = r
    url = "https://www.cbr.ru/statistics/macro_itm/external_sector/pb/"
    for key, name in (("cbr.x", "экспорт"), ("cbr.m", "импорт")):
        for y in ("2024", "2025"):
            v = ws.cell(goods[name], head[y]).value
            rows.append(row(f"{name.capitalize()} товаров России, {y}, сумма месяцев", s[key][y], float(v) * 1000, "платёжный баланс, годовой лист, Банк России", url, tol=2e-3))
    ws = openpyxl.load_workbook(cbr / "cur_str_new.xlsx", data_only=True)["ЭКСПОРТ месяцы"]
    line = next(i for i in range(1, 30) if str(ws.cell(i, 1).value).strip().lower() == "всего")
    ruble = next(i for i in range(line, line + 6) if "в российских рублях" in str(ws.cell(i, 2).value))
    month, val = max((k, v) for k, v in s["set.x.rub"].items() if v is not None)
    # Берём из файла тот же месяц, а не последний: файл мог уйти вперёд
    label = f"{SHORT[int(month[5:]) - 1]}.{month[2:4]}"
    last = next(c for r in range(1, line) for c in range(3, ws.max_column + 1) if str(ws.cell(r, c).value).strip().lower() == label)
    rows.append(row(f"Доля рубля в оплате экспорта, {month[5:]}.{month[:4]}, %", val, float(ws.cell(ruble, last).value), "валютная структура расчётов, Банк России", "https://www.cbr.ru/statistics/macro_itm/external_sector/etg/", show=num(2), tol=1e-3))

    for key, iso, code, what, k in (("gdp.kz", "KAZ", "NY.GDP.MKTP.CD", "ВВП Казахстана", 1000), ("pop.uz", "UZB", "SP.POP.TOTL", "Население Узбекистана", 1)):
        v = get(f"https://api.worldbank.org/v2/country/{iso}/indicator/{code}?date=2024&format=json")[1][0]["value"]
        rows.append(row(f"{what}, 2024", s[key]["2024"], v / k, "Всемирный банк, открытый доступ к данным", f"https://data.worldbank.org/indicator/{code}?locations={ISO2[iso]}", show=money if k > 1 else (lambda v: f"{ru(v / 1e6, 3)}{NB}млн")))
    for a, p, f, y in (("CHN", "KGZ", "x", "2025"), ("KGZ", "CHN", "m", "2025"), ("CHN", "KAZ", "x", "2025"), ("KAZ", "CHN", "m", "2025"), ("CHN", "RUS", "x", "2024")):
        time.sleep(1.5)
        d = get(f"https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode={NAMES[a]}&period={y}&partnerCode={NAMES[p]}&cmdCode=TOTAL&flowCode={f.upper()}&customsCode=C00&motCode=0&partner2Code=0")["data"]
        gen = {"CHN": "Китая", "KGZ": "Кыргызстана", "KAZ": "Казахстана", "RUS": "Россию"}
        name = f"{'Экспорт' if f == 'x' else 'Импорт'} {gen[a]} {'в Россию' if p == 'RUS' else ('в ' + {'KGZ': 'Кыргызстан', 'KAZ': 'Казахстан'}[p]) if f == 'x' else 'из ' + gen[p]}, {y}, как сообщила страна"
        rows.append(row(name, s[f"rep.{a}.{p}.{f}"][y], d[0]["primaryValue"] / 1000, "UN Comtrade", "https://comtradeplus.un.org/"))
    return {"title": "С исходными файлами", "text": "Те же числа посчитаны заново из нетронутых файлов источников, другим языком и без кода сайта.", "rows": rows}


# ---------- Другие публикации ----------
def wits(iso: str, year: int, partner: str, product: str, ind: str) -> float:
    d = get(f"https://wits.worldbank.org/API/V1/SDMX/V21/datasource/tradestats-trade/reporter/{iso.lower()}/year/{year}/partner/{partner}/product/{product}/indicator/{ind}?format=JSON")
    return next(iter(d["dataSets"][0]["series"].values()))["observations"]["0"][0]


def others(s: dict) -> dict:
    url = "https://wits.worldbank.org/"
    W = "WITS, Всемирный банк"
    fob = "BACI приводит импорт к ценам без перевозки и страховки и сверяет отчёты обеих сторон, поэтому небольшое расхождение ожидаемо."
    num = lambda v: ru(v, 2)

    def rca(iso, group, year=2019):
        x = lambda who, p: wits(who, year, "wld", p, "XPRT-TRD-VL")
        return (x(iso, group) / x(iso, "total")) / (x("wld", group) / x("wld", "total"))

    rows = [
        row("Импорт Казахстана из Китая, 2021, как сообщил Казахстан", s["rep.KAZ.CHN.m"]["2021"], wits("KAZ", 2021, "chn", "total", "MPRT-TRD-VL"), W, url),
        row("Импорт России, 2021", s["ru.m"]["2021"], wits("RUS", 2021, "wld", "total", "MPRT-TRD-VL"), W, url, fob, 0.05),
        row("Экспорт Китая, 2021", s["cn.x"]["2021"], wits("CHN", 2021, "wld", "total", "XPRT-TRD-VL"), W, url, "BACI сверяет отчёт Китая с отчётами покупателей, поэтому небольшое расхождение ожидаемо.", 0.05),
        row("Экспорт Казахстана, 2021", s["kz.x"]["2021"], wits("KAZ", 2021, "wld", "total", "XPRT-TRD-VL"), W, url, "Отчёт Казахстана за 2021 год неполный, например в нём почти нет меди. BACI добавляет то, что показали покупатели.", 0.05),
        row("Экспорт товаров России, 2021", s["ru.x"]["2021"], s["cbr.x"]["2021"], "Банк России, платёжный баланс", "https://www.cbr.ru/statistics/macro_itm/external_sector/pb/", "Источники независимы: BACI собрана из таможенной статистики стран, платёжный баланс считает Банк России.", 0.05),
        row("Импорт товаров России, 2021", s["ru.m"]["2021"], s["cbr.m"]["2021"], "Банк России, платёжный баланс", "https://www.cbr.ru/statistics/macro_itm/external_sector/pb/", fob, 0.06),
        row("Экспорт товаров России, 2024", s["ru.x"]["2024"], s["cbr.x"]["2024"], "Банк России, платёжный баланс", "https://www.cbr.ru/statistics/macro_itm/external_sector/pb/", "С 2022 года Россия не передаёт данные, BACI собирает её торговлю по отчётам партнёров. Торговля с Беларусью и другими молчащими странами туда не попадает.", 0.05),
        row("Импорт товаров России, 2024", s["ru.m"]["2024"], s["cbr.m"]["2024"], "Банк России, платёжный баланс", "https://www.cbr.ru/statistics/macro_itm/external_sector/pb/", "Причина та же: нет торговли с Беларусью и поставок, о которых партнёры не отчитались.", 0.05),
    ]
    WHY = {
        "kz.rca.fuels": "Сам Казахстан показал вывоза топлива на 38,5 млрд $, в BACI 35,3. А доля топлива в мировом экспорте у WITS ниже (11,2 % против 12,6 %), потому что туда не попадают страны без отчётов.",
        "am.rca.food": "Вывоз продуктов почти совпал: 0,63 и 0,64 млрд $. Отличается весь экспорт Армении: 3,58 млрд $ в BACI и 2,62 в отчёте страны, покупатели показали больше.",
    }
    for iso, name, group, key, text in (("KAZ", "Казахстана", "27-27_Fuels", "kz.rca.fuels", "топливо"), ("KAZ", "Казахстана", "72-83_Metals", "kz.rca.metals", "металлы"), ("UZB", "Узбекистана", "50-63_TextCloth", "uz.rca.textiles", "текстиль и одежда"), ("ARM", "Армении", "16-24_FoodProd", "am.rca.food", "продукты и табак")):
        rows.append(row(f"RCA {name}, {text}, 2019", s[key]["2019"], rca(iso, group), f"{W}, расчёт по группам товаров", url, WHY.get(key, "Формула одна, исходные данные разные: у WITS отчёт самой страны, у BACI сведённые отчёты обеих сторон."), 0.15, num))
    rows.append(row("RCA Казахстана, металлы, 2021", s["kz.rca.metals"]["2021"], rca("KAZ", "72-83_Metals", 2021), f"{W}, расчёт по группам товаров", url, "Отчёт Казахстана за 2021 год неполный: меди в нём на 0,11 млрд $, а покупатели показали 4,07 млрд $. BACI это исправляет, WITS нет.", 0.15, num))
    return {"title": "С другими публикациями", "text": "Здесь исходные данные другие, поэтому полного совпадения быть не должно. Галочка стоит, если разница укладывается в обычную для таких источников: 5–6 % для сумм и 15 % для RCA. Отчёт Казахстана о ввозе из Китая у обоих один и тот же, поэтому там допуск 0,05 %.", "rows": rows}


def presets(path: Path) -> dict | None:
    if not path or not path.exists():
        return None
    keep = ("what", "ours", "theirs", "diff", "ok", "source", "url", "note")
    return {"title": "Готовые шаблоны", "text": "20 шаблонов пересчитаны отдельно на Python и R из файлов источников, без кода сайта. Ещё два, «Что меняется раньше: курс рубля или импорт?» и «Есть ли у экспорта России долгосрочная связь с ценой нефти?», проверены на Python и R на данных, выгруженных с сайта.", "rows": [{k: r[k] for k in keep if r.get(k) is not None} for r in json.loads(path.read_text())]}


NOT_CHECKED = [
    "Росстат и ФТС с 2022 года не публикуют подробную торговлю России, поэтому сверить российские числа по товарам и странам с российским источником нельзя.",
    "Торговлю России с Беларусью после 2021 года: ни одна из сторон не передаёт отчёты в ООН.",
    "Индекс сложности с Атласом Гарварда по числам: у него другой справочник товаров, другой отбор стран и с 2026 года другая формула. Сверен только сам способ расчёта.",
]


SERIES = {"import": "импорт России", "usd": "курс доллара", "brent": "нефть Brent"}
METHODS = "Методы для месячных рядов"
PAPERS = "Известные статьи"
SUP = (
    "Статистика совпала, а вероятность считается по-разному: strucchange берёт приближение Хансена 1997 года, сайт решает уравнение Эстреллы 2003 года. "
    "Прямая имитация, 48 тысяч повторов, дала 0,0083 ± 0,0008, это ближе к сайту. Вывод в обоих случаях один: перелом есть."
)


def methods(path: Path) -> dict:
    """Ответы pipeline/crosscheck/series.R: те же тесты в R на тех же рядах."""
    d = json.loads(path.read_text())
    got = {r["id"]: r for r in d["rows"]}
    v = d["versions"]
    source = {"urca": f"R, пакет urca {v['urca']}", "strucchange": f"R, пакет strucchange {v['strucchange']}", "sandwich": f"R, пакет sandwich {v['sandwich']}", "lm": f"R {d['r']}, расчёт по формулам"}
    rows = []

    def add(key, what, note=None, tol=1e-6):
        r = got[key]
        a, b = r["ours"], r["theirs"]
        gap = abs(a - b)
        near = gap <= 1e-6 * max(1, abs(b))
        rows.append({"what": what, "ours": ru(a, r["digits"]), "theirs": ru(b, r["digits"]), "diff": "нет" if near else ru(gap, 5), "ok": gap <= tol, "source": source[r["source"]], **({"note": note} if note else {})})

    for name, label in SERIES.items():
        for t, how in (("c", "с константой"), ("ct", "с трендом")):
            add(f"adf-{t}-{name}", f"Дики-Фуллер {how}, {label}")
            add(f"adfp-{t}-{name}", f"Дики-Фуллер {how}, {label}: p-value", "Сайт берёт приближение Маккиннона 1994 года, urca его же таблицы 1996 года. Отсюда разница в четвёртом знаке.", 2e-3)
            add(f"kpss-{t}-{name}", f"KPSS {how}, {label}")
    add("ty-10", "Тода-Ямамото: курс доллара → импорт, χ²")
    add("typ-10", "Тода-Ямамото: курс доллара → импорт, p-value")
    add("ty-20", "Тода-Ямамото: нефть → импорт, χ²")
    add("white", "Остатки системы, многомерный Льюнг-Бокс")
    add("irf-gen", "Отклик импорта на скачок курса через 12 месяцев")
    add("irfse-gen", "Ошибка этого отклика: по ней строится полоса", "В R ошибка посчитана другим способом, через численные производные.")
    add("sup", "Главный тест на перелом, sup F, обычные ошибки")
    add("suphac", "Главный тест на перелом, sup F, ошибки Ньюи-Веста")
    add("supp", "Главный тест на перелом, p-value", SUP, 0.0)
    return {"title": METHODS, "text": f"Логарифмы импорта России, курса доллара и цены нефти за 2012–2021 годы, 120 месяцев. Ряды выгружены с сайта, тесты посчитаны заново в R. Дата сверки: {datetime.date.today():%d.%m.%Y}.", "rows": rows}


def only_methods(path: Path) -> None:
    """Меняет на странице только блок методов: остальным сверкам нужны исходные архивы, их числа и дата остаются прежними."""
    d = json.loads(OUT.read_text())
    d["groups"] = [g for g in d["groups"] if g["title"] != METHODS] + [methods(path)]
    OUT.write_text(json.dumps(d, ensure_ascii=False, indent=1) + "\n")


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--site", type=Path)
    a.add_argument("--raw", type=Path)
    a.add_argument("--methods", type=Path, help="ответ series.R; без --site и --raw обновляет только этот блок")
    a.add_argument("--presets", type=Path)
    o = a.parse_args()
    if o.methods and not o.site:
        return only_methods(o.methods)
    if not (o.site and o.raw):
        a.error("нужны --site и --raw или один --methods")
    s = json.loads(o.site.read_text())
    # Блок статей пишет verify/papers.ts, здесь он только переносится
    papers = next((g for g in json.loads(OUT.read_text())["groups"] if g["title"] == PAPERS), None)
    groups = [g for g in (from_files(s, o.raw), others(s), papers, presets(o.presets), o.methods and methods(o.methods)) if g]
    OUT.write_text(json.dumps({"date": datetime.date.today().isoformat(), "groups": groups, "notChecked": NOT_CHECKED}, ensure_ascii=False, indent=1) + "\n")
    for g in groups:
        print("\n" + g["title"])
        for r in g["rows"]:
            print(" ", "ok " if r["ok"] else "!! ", r["what"], "|", r["ours"], "|", r["theirs"], "|", r["diff"])


if __name__ == "__main__":
    main()
