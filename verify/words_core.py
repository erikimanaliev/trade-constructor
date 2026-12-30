"""Чтение фраз сайта: числа, единицы, годы, страны, пропуски и общий текст любой таблицы. Используется в words.py."""

from __future__ import annotations

import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NAN = float("nan")
load = lambda path: json.loads(Path(path).read_text("utf8"))
REF = load(ROOT / "data/refs/countries.json")
REPORTING = load(ROOT / "data/refs/reporting.json")
CODE = {c["i"]: c["c"] for c in REF["countries"]}
flat = lambda s: s.replace("\u00a0", " ")
NUMBER = r"[+−]?(?:\d{1,3}(?:\u202f\d{3})+|\d+)(?:,\d+)?"
MONTHS = {
    "in": "январе феврале марте апреле мае июне июле августе сентябре октябре ноябре декабре".split(),
    "of": "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(),
    "to": "январю февралю марту апрелю маю июню июлю августу сентябрю октябрю ноябрю декабрю".split(),
    "what": "январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь".split(),
}
bad = lambda v: v is None or math.isnan(v)
low = lambda s: s if s[:2].upper() == s[:2] and len(s) > 1 else s[:1].lower() + s[1:]
capital = lambda s: s[:1].upper() + s[1:]


class Wrong(Exception):
    """Фраза не следует из чисел."""


def need(ok, why: str) -> None:
    if not ok:
        raise Wrong(why)


def digits_of(v: float, d: int = 2) -> int:
    """Сколько знаков после запятой у числа с d значащими цифрами"""
    a = abs(v)
    return 0 if not a or a >= 100 else d if a >= 1 else min(8, d - 1 - math.floor(math.log10(a)))


class Reader:
    """Фраза, которую читают слева направо."""

    def __init__(self, text: str):
        self.text, self.at, self.numbers = flat(text), 0, 0

    @property
    def rest(self) -> str:
        return self.text[self.at :]

    def opt(self, *words: str) -> str | None:
        """Одно из слов, если фраза им продолжается. Длинные сначала: «вырос» не должно закрыть «выросла»"""
        for w in sorted(map(flat, words), key=len, reverse=True):
            if self.rest.startswith(w):
                self.at += len(w)
                return w
        return None

    def lit(self, *words: str) -> str:
        w = self.opt(*words)
        need(w is not None, f"ждали «{words[0]}», а стоит «{self.rest[:70]}»")
        return w

    def till(self, word: str) -> str:
        i = self.rest.find(flat(word))
        need(i >= 0, f"нет слов «{word}» после «{self.text[max(0, self.at - 30) : self.at]}»")
        got = self.rest[:i]
        self.at += i + len(flat(word))
        return got

    def raw(self) -> tuple[float, int]:
        m = re.match(NUMBER, self.rest)
        need(m, f"ждали число, а стоит «{self.rest[:50]}»")
        self.at += m.end()
        self.numbers += 1
        s = m[0].replace("\u202f", "").replace("−", "-").replace(",", ".")
        if e := re.match("·10⁻([⁰¹²³⁴⁵⁶⁷⁸⁹]+)", self.rest):
            self.at += e.end()
            power = int("".join(str("⁰¹²³⁴⁵⁶⁷⁸⁹".index(c)) for c in e[1]))
            return float(s) * 10.0**-power, len(s.partition(".")[2]) + power
        return float(s), len(s.partition(".")[2])

    def num(self, truth: float, digits: int = 0, plus: bool = False) -> float:
        """Число, которое обязано быть округлением truth не грубее чем до digits знаков"""
        if bad(truth):
            need(self.opt("нет данных"), f"данных нет, а стоит «{self.rest[:30]}»")
            return truth
        signed = self.rest[:1]
        v, shown = self.raw()
        half = 0.5 * 10 ** -max(shown, digits) * (1 + 1e-6) + abs(truth) * 1e-9
        need(abs(v - truth) <= half, f"стоит {v:g}, а по числам {truth:.6g}")
        need(v or abs(truth) < 1e-9, f"стоит 0, а по числам {truth:.3g}")
        need(not plus or signed == "+−"[truth < 0] or not v, f"знак числа {v:g}")
        return v

    def exact(self, truth: int) -> None:
        v, _ = self.raw()
        need(v == truth, f"стоит {v:g}, а по числам {truth}")

    def sig(self, truth: float, d: int = 2, plus: bool = False) -> None:
        # Меньше десятимиллионной: 4,6·10⁻⁹
        if m := re.match(rf"({NUMBER})·10⁻([⁰¹²³⁴⁵⁶⁷⁸⁹]+)", self.rest):
            v = float(m[1].replace("−", "-").replace(",", ".")) * 10.0 ** -int("".join(str("⁰¹²³⁴⁵⁶⁷⁸⁹".index(c)) for c in m[2]))
            need(abs(v - truth) <= 0.51 * 10 ** (math.floor(math.log10(abs(truth))) - d + 1), f"стоит {v:g}, а по числам {truth:.3g}")
            self.at += m.end()
            self.numbers += 1
            return
        self.num(truth, digits_of(truth, d), plus)

    def pct(self, share: float, digits: int = 0, plus: bool = False) -> None:
        v = self.num(share * 100, digits, plus)
        need(abs(v) != 100 or abs(share) >= 1 - 1e-9, f"стоит 100 %, а по числам {share * 100:.6g} %")
        self.lit(" %")

    def scaled(self, truth: float, steps: list[tuple[float, str]], digits=None, plus=False) -> None:
        """Число с приставкой: 1,2 млрд $"""
        if bad(truth):
            return void(self.lit("нет данных"))
        m = re.match(rf"({NUMBER})(.*)", self.rest, re.S)
        need(m, f"ждали число, а стоит «{self.rest[:50]}»")
        for div, word in steps:
            if m[2].startswith(word):
                x = abs(truth / div)
                self.num(truth / div, digits if digits is not None else 0 if x >= 100 else 1 if x >= 10 else 2, plus)
                self.lit(word)
                return
        raise Wrong(f"единица: «{self.rest[:40]}»")

    def money(self, thousand: float, cur: str = "usd", plus: bool = False) -> None:
        self.scaled(thousand, [(d, f" {w} {dict(usd='$', rub='₽', cny='¥')[cur]}") for d, w in ((1e9, "трлн"), (1e6, "млрд"), (1e3, "млн"), (1, "тыс."))], plus=plus)

    def amount(self, v: float, u: dict, plus: bool = False) -> None:
        """Значение таблицы с его единицей"""
        k, own = u["k"], u.get("digits")
        if k == "money":
            return self.money(v, u["cur"], plus)
        if k in ("tons", "people"):
            word = "т" if k == "tons" else "чел."
            return self.scaled(v, [(1e6, f" млн {word}"), (1e3, f" тыс. {word}"), (1, f" {word}")], 0, plus)
        digits = own if own is not None else {"share": 1, "percent": 1, "pp": 1, "ratio": 2, "price": 2, "index": 1, "hhi": 0, "count": 0, "num": 2}[k]
        self.num(v * 100 if k == "share" else v, digits, plus)
        label = u.get("label") or {"share": "%", "percent": "%", "pp": "п. п.", "price": "$ за кг"}.get(k)
        if label and k not in ("index", "hhi"):
            self.lit(f" {label}")

    def p(self, truth: float) -> None:
        """p-value: число верное и по ту же сторону от 0,01; 0,05 и 0,1, что настоящее"""
        if truth < 0.001:
            self.lit("p < 0,001")
            self.numbers += 1
            return
        self.lit("p = ")
        v = self.num(truth, 2)
        need(all((truth < a) == (v < a) for a in (0.01, 0.05, 0.1, 1)), f"p = {v} и настоящее {truth:.6f} по разные стороны порога")

    def times(self, ratio: float, d: int | None = None) -> None:
        """«2,3 раза», «5 раз»"""
        start = self.at
        self.num(ratio, d if d is not None else 0 if ratio >= 10 else 1)
        shown = self.text[start : self.at]
        whole = "," not in shown
        n = int(re.sub(r"\D", "", shown)) if whole else 0
        self.lit(" раза" if not whole or (n % 10 in (2, 3, 4) and n % 100 not in (12, 13, 14)) else " раз")

    def year(self, truth) -> None:
        self.lit(str(truth))
        self.numbers += 1

    def when(self, label: str, form: str, word: str) -> None:
        """«2024 году», «октябре 2026 года»"""
        self.lit(f"{MONTHS[form][int(label[5:7]) - 1]} {label[:4]} года" if len(label) > 4 else f"{label} {word}")
        self.numbers += 1

    def done(self) -> None:
        need(not self.rest, f"лишнее в конце: «{self.rest[:90]}»")


# ---------- Общие куски ----------


def reported(iso: str, y: int) -> bool:
    c, years = CODE.get(iso), REPORTING["years"].get(str(y))
    return years is None or (c in years and c not in REPORTING.get("late", {}).get(str(y), []) and c not in REPORTING.get("old", {}).get(str(y), []))


def span_of(text: str) -> list[int]:
    out: list[int] = []
    for a, b in re.findall(r"(\d{4})(?:–(\d{4}))?", text):
        out += range(int(a), int(b or a) + 1)
    return out


GENITIVE = {flat(c["g"]): c["i"] for c in REF["countries"]}
WITH = {flat(c["w"]): c["i"] for c in REF["countries"]}
WITH_RE = "|".join(sorted(map(re.escape, WITH), key=len, reverse=True))
GEN_RE = "|".join(sorted(map(re.escape, GENITIVE), key=len, reverse=True))


def unknown(r: Reader, me: str | None) -> None:
    """«неизвестна торговля России с Беларусью за 2022–2024 годы»: в эти годы не отчитался ни один из двух"""
    m = re.match(rf"неизвестна торговля ((?:(?:{GEN_RE}) )?(?:{WITH_RE})(?:(?:,| и) (?:(?:{GEN_RE}) )?(?:{WITH_RE}))?)( и ещё \d+ [а-я]+)? (за|в разные годы:) ([\d–, ]*\d)( годы| год)?", r.rest)
    need(m, f"непонятный пропуск: «{r.rest[:90]}»")
    r.at += m.end()
    r.numbers += 1
    pairs = [(GENITIVE.get(a or "", me), WITH[b]) for a, b in re.findall(rf"(?:({GEN_RE}) )?({WITH_RE})(?=,| |$)", m[1])]
    need(len({frozenset(map(str, x)) for x in pairs}) == len(pairs), f"пара названа дважды: {m[1]}")
    years = span_of(m[4])
    need(years and all(str(y) in REPORTING["years"] for y in years), f"таких лет в данных нет: {m[4]}")
    need(m[3] != "за" or (len(years) > 1) == (m[5] == " годы"), "год или годы")
    for y in years:
        dark = [not (a and reported(a, y)) and not reported(b, y) for a, b in pairs]
        need(all(dark) if m[3] == "за" and not m[2] else any(dark) or m[2], f"{y}: отчёт об этой торговле есть")


def same_text(u: dict, a: float, b: float) -> bool:
    """Изменение меньше, чем видно в числах"""
    if u["k"] in ("share", "percent", "pp"):
        return abs(b - a) * (100 if u["k"] == "share" else 1) < 0.05
    if u["k"] in ("hhi", "count"):
        return math.floor(abs(b - a) + 0.5) == 0
    return abs(b / a - 1) < 0.005


def comparable(a: float, b: float, u: dict) -> bool:
    return not bad(a) and not bad(b) and (u["k"] in ("share", "percent", "pp", "hhi", "count") or (a > 0 and b > 0))


def change(r: Reader, a: float, b: float, u: dict) -> None:
    if same_text(u, a, b):
        return void(r.lit("почти без изменений"))
    need(r.lit("рост", "снижение") == ("рост" if b > a else "снижение"), f"направление: было {a:.6g}, стало {b:.6g}")
    if u["k"] in ("share", "percent", "pp"):
        r.lit(" на ")
        r.amount(abs(b - a) * (100 if u["k"] == "share" else 1), {"k": "pp"})
    elif u["k"] in ("hhi", "count"):
        r.lit(" на ")
        r.num(abs(b - a), 0)
        if u["k"] == "hhi":
            r.lit(" пунктов", " пункта", " пункт")
    else:
        k = max(a, b) / min(a, b)
        if k > 100:
            r.lit(" больше чем в 100 раз")
        elif k >= 2:
            r.lit(" в ")
            r.times(k)
        else:
            r.lit(" на ")
            part = abs(b / a - 1)
            r.pct(part, 1 if part < 0.1 else 0)


def void(_=None) -> None:
    return None


def short(s: str, most: int = 48) -> str:
    return s if len(s) <= most else re.sub(r"[\s,;:(]+\S*$", "", s[:most]) + "…"


class Table:
    def __init__(self, t: dict):
        self.axis, self.labels, self.dim, self.rows, self.unit = t["axis"], t["axis"]["labels"], t["dim"], t["rows"], t["unit"]
        w = self.w = len(self.labels)
        y = [NAN if v is None else v for v in t["y"]]
        self.y = [y[i * w : (i + 1) * w] for i in range(len(self.rows))]

    def known(self, i: int) -> list[int]:
        return [t for t, v in enumerate(self.y[i]) if not bad(v)]


class Columns:
    def __init__(self, c: dict):
        self.cols, self.rows = c["cols"], c["rows"]
        self.y = [NAN if v is None else v for v in c["y"]]
        self.texts = {t["id"]: t["v"] for t in c.get("texts") or []}

    def __call__(self, i: int, col: str) -> float:
        return self.y[i * len(self.cols) + self.cols.index(col)]

    def all(self, col: str) -> list[float]:
        return [self(i, col) for i in range(len(self.rows))]

    def __len__(self) -> int:
        return len(self.rows)


def by_down(ids, key) -> list[int]:
    return sorted(ids, key=lambda i: -key(i))


# ---------- Общее чтение таблиц ----------


def table(r: Reader, t: Table, me: str | None) -> None:
    kind, last = t.axis["kind"], max((k[-1] for k in map(t.known, range(len(t.rows))) if k), default=-1)
    if last < 0:
        r.lit("Данных для расчёта нет." if kind == "none" else f"За выбранные {'годы' if kind == 'year' else 'месяцы'} данных нет.", *(["Сравнивать не с чем: для такого расчёта нужен и более ранний год. Начните ряд раньше."] if kind == "year" else []))
    elif len(t.rows) == 1:
        one(r, t, me)
    elif len(t.rows) <= 3 and t.dim == "country" and kind != "none":
        for i in range(len(t.rows)):
            brief(r, t, i)
            r.opt(" ")
    else:
        leaders(r, t, last, me)
    r.opt(" ")
    while r.rest and tail(r, t, me):
        r.opt(" ")


NAMES = {flat(c["n"]): c["i"] for c in REF["countries"]}


def tail(r: Reader, t: Table, me: str | None) -> bool:
    """Предупреждения о пропусках после основного текста"""
    if re.match(r"(?:[^:.]{0,60}: в|В) (?:списке|этом числе) нет ", r.rest):
        gone(r, me)
        return True
    if m := re.match(r"([^:.]+): (?:не все годы можно|годы нельзя) сравнивать между собой, |([^:.]+): годы не сравниваем, ", r.rest):
        labels = {flat(x["label"]): x.get("country") for x in t.rows}
        named = [x for x in labels if x in (m[1] or m[2])]
        need(named, f"таких строк нет: {m[1] or m[2]}")
        r.at += m.end()
        unknown(r, labels[named[0]] if len(named) == 1 else me)
        r.lit(".")
        return True
    if m := re.match(r"У (\d+) из (\d+) стран годы нельзя сравнивать между собой: не видна торговля с крупным партнёром\.", r.rest):
        need(int(m[2]) == len(t.rows) >= int(m[1]) > 3, "сколько стран")
        r.at += m.end()
        return True
    if m := re.match(r"[^:.]*[Бб]ез торговли [^:]+ во всех годах: ", r.rest):
        r.at += m.end()
        without(r, t)
        return True
    return False


def without(r: Reader, t: Table) -> None:
    """«Без торговли с Россией во всех годах: 1,2 млрд $ в 2021 году и 1,5 млрд $ в 2024, рост на 25 %». Самих чисел в ответе нет, поэтому сверяем слова с ними"""
    amount = rf"({NUMBER})((?: (?:трлн|млрд|млн|тыс\.))?[^,.]*?(?: п\. п\.)?)"
    m = re.match(rf"{amount} в (\d{{4}}) году и {amount} в (\d{{4}})(?:, (рост|снижение|почти без изменений)(?: (на|в|больше чем в) ({NUMBER})(?: п\. п\.|[^.]*))?)?", r.rest)
    if not m:
        one = re.match(rf"{amount}\.", r.rest)
        need(one, f"непонятно: «{r.rest[:80]}»")
        r.at += one.end()
        return
    r.at += m.end()
    r.numbers += 4
    size = {"трлн": 1e12, "млрд": 1e9, "млн": 1e6, "тыс.": 1e3}
    read = lambda s: (float(s.replace("\u202f", "").replace("−", "-").replace(",", ".")), 0.5 * 10 ** -len(s.partition(",")[2]))
    at = []
    for number, word in ((m[1], m[2]), (m[4], m[5])):
        k = next((v for w, v in size.items() if w in word), 1)
        v, half = read(number)
        at.append(((v - half) * k, (v + half) * k))
    (a0, a1), (b0, b1) = at
    need(m[3] in t.labels and m[6] in t.labels and m[3] < m[6], "годы")
    if m[7] in ("рост", "снижение"):
        need(b1 > a0 if m[7] == "рост" else b0 < a1, f"направление: {m[7]}")
        x, half = read(m[9])
        if t.unit["k"] in ("share", "percent", "pp", "hhi", "count"):
            lo, hi = sorted((abs(b0 - a1), abs(b1 - a0)))
            lo = 0 if b0 <= a1 and b1 >= a0 else lo
        elif min(a0, b0) <= 0:
            return end(r)
        elif m[8] == "в":
            lo, hi = sorted((b0 / a1, b1 / a0) if m[7] == "рост" else (a0 / b1, a1 / b0))
        elif m[8] == "на":
            lo, hi = sorted((abs(b0 / a1 - 1) * 100, abs(b1 / a0 - 1) * 100))
        else:
            return end(r)
        need(lo - half * 1.01 <= x <= hi + half * 1.01, f"величина {x:g}, а по числам от {lo:.3g} до {hi:.3g}")
    end(r)


def end(r: Reader) -> None:
    """Точка в конце, если её не поставила единица «п. п.»"""
    if not r.text[: r.at].endswith("."):
        r.lit(".")


def one(r: Reader, t: Table, me: str | None) -> None:
    y, u, known = t.y[0], t.unit, t.known(0)
    if t.axis["kind"] == "none":
        r.lit("Результат: ")
        r.amount(y[0], u)
        end(r)
        if r.opt(" Это число искажено пропуском: "):
            unknown(r, me)
            r.lit(", а в остальные годы она учтена.")
        return
    first, last = known[0], known[-1]
    if last == t.w - 1:
        r.lit("В ")
        r.when(t.labels[last], "in", "году")
        r.lit(" ")
    else:
        r.lit("Последние данные за ")
        r.when(t.labels[last], "what", "год")
        r.lit(": ")
    r.amount(y[last], u)
    rates = u["k"] in ("percent", "pp") and any(v < 0 for v in y)
    if t.axis["kind"] == "month":
        if last >= 12 and not rates and comparable(y[last - 12], y[last], u) and not r.rest.startswith(". Годы"):
            r.lit(", к ")
            r.when(t.labels[last - 12], "to", "году")
            r.lit(" ")
            change(r, y[last - 12], y[last], u)
        end(r)
    else:
        end(r)
        if r.opt(" Годы нельзя сравнивать между собой: "):
            unknown(r, me)
            return r.lit(".") and None
        turn = t.labels.index("2021") if "2021" in t.labels else -1
        starts = [] if rates else [s for s in dict.fromkeys((first, turn)) if 0 <= s < last and comparable(y[s], y[last], u)]
        for n, s in enumerate(starts):
            r.lit(", с " if n else " С ")
            r.when(t.labels[s], "of", "года")
            r.lit(" ")
            change(r, y[s], y[last], u)
            if s == first:
                r.lit(" (было ")
                r.amount(y[s], u)
                r.lit(")")
        if starts:
            end(r)
    if len(known) < 4:
        return
    hi, lo = max(known, key=lambda k: y[k]), min(known, key=lambda k: y[k])
    if y[hi] == y[lo]:
        return
    if hi == last or lo == last:
        return void(r.lit(f" Это {'максимум' if hi == last else 'минимум'} за весь период."))
    for word, k in ((" Максимум ", hi), (", минимум ", lo)):
        r.lit(word)
        r.amount(y[k], u)
        r.lit(" в ")
        r.when(t.labels[k], "in", "году")
    r.lit(".")


def brief(r: Reader, t: Table, i: int) -> None:
    y, u, known = t.y[i], t.unit, t.known(i)
    r.lit(t.rows[i]["label"] + ": ")
    if not known:
        return void(r.lit("данных нет."))
    last = known[-1]
    start = last - 12 if t.axis["kind"] == "month" else known[0]
    r.amount(y[last], u)
    r.lit(" в ")
    r.when(t.labels[last], "in", "году")
    if r.opt(", с прежними годами не сравнить: "):
        unknown(r, t.rows[i].get("country"))
    elif 0 <= start < last and comparable(y[start], y[last], u):
        r.lit(", с ")
        r.when(t.labels[start], "of", "года")
        r.lit(" ")
        change(r, y[start], y[last], u)
    end(r)


def called(r: Reader, t: Table, i: int) -> bool:
    """Название строки. Если с таким названием есть ещё одна, нужен код"""
    row = t.rows[i]
    label = flat(row["label"])
    twin = t.dim == "product" and sum(x["label"] == row["label"] for x in t.rows) > 1
    who, _, what = label.rpartition(" · ")
    return bool(r.opt(short(f"{who} · {row['item']} {what}" if who else f"{row['item']} {label}") if twin else short(label)))


def leaders(r: Reader, t: Table, last: int, me: str | None) -> None:
    u, now = t.unit, [i for i in range(len(t.rows)) if not bad(t.y[i][last])]
    now = by_down(now, lambda i: t.y[i][last])
    if t.axis["kind"] != "none":
        r.lit("В ")
        r.when(t.labels[last], "in", "году")
        partial = r.lit(" больше всего: ", " среди известных больше всего: ")
    else:
        partial = r.lit("Больше всего: ", "Среди известных больше всего: ")
    partial = "известных" in partial
    top = now[:3]
    for n, i in enumerate(top):
        r.lit("" if not n else " и " if n == len(top) - 1 else ", ")
        need(called(r, t, i), f"место {n + 1}: ждали «{t.rows[i]['label']}», а стоит «{r.rest[:60]}»")
        r.lit(" (")
        r.amount(t.y[i][last], u)
        r.lit(")")
    total, sum3 = sum(t.y[i][last] for i in now), sum(t.y[i][last] for i in top)
    if r.opt(", вместе "):
        need(t.dim in ("partner", "product") and all(t.y[i][last] >= 0 for i in now) and len(now) > 3, "сумма не имеет смысла")
        need(u["k"] in ("money", "tons", "share", "people") and not u.get("apart"), "такие числа не складывают")
        if u["k"] == "share":
            need(total < 1.001, "доли в сумме больше целого")
            r.amount(sum3, u)
        else:
            r.amount(sum3 / total, {"k": "share"})
            r.lit(" суммы")
            need(bool(r.opt(" по известным строкам")) == partial, "сумма всех или только известных строк")
    end(r)
    if t.axis["kind"] != "year":
        return warned(r, t, me)
    turn = t.labels.index("2021") if "2021" in t.labels else -1
    start = turn if 0 <= turn < last else 0
    if start >= last:
        return
    if r.rest.startswith(" Числа искажены"):
        return warned(r, t, me)
    gap = lambda i: t.y[i][last] - t.y[i][start]
    points = u["k"] in ("share", "percent", "pp")
    unit = {"k": "pp"} if points else u
    moved = [i for i in range(len(t.rows)) if not bad(gap(i)) and gap(i) and not (points and same_text(u, t.y[i][start], t.y[i][last]))]
    lists = [("наибольший рост: ", by_down([i for i in moved if gap(i) > 0], gap)), ("наибольшее снижение: ", by_down([i for i in moved if gap(i) < 0], lambda i: -gap(i)))]
    # Страну с пропуском в один из двух лет сайт в сравнение не берёт
    told = r.text[r.at :]
    holes = lambda i: re.search(rf"{re.escape(flat(t.rows[i]['label']))}[^:.]*: (?:не все годы|годы не)", told) or any(reported(c, int(t.labels[start])) != reported(c, int(t.labels[last])) for c in (t.rows[i].get("country"), t.rows[i].get("item")) if c in CODE)
    tiny = lambda i: abs(gap(i)) * (100 if u["k"] == "share" else 1) < (0.005 if u["k"] == "money" else 10 ** -(u.get("digits") or 0)) and u["k"] in ("money",) +  ("count", "hhi", "index", "num", "ratio", "tons", "people")
    if not r.opt(" С "):
        need(all(holes(i) or tiny(i) for _, l in lists for i in l), "нет слов о росте и снижении")
        return
    r.when(t.labels[start], "of", "года")
    r.lit(" ")
    named = 0
    for word, order in lists:
        if named and r.rest.startswith(", " + word):
            r.lit(", ")
        if not r.opt(word):
            need(all(holes(i) or tiny(i) for i in order), f"нет слов «{word}»")
            continue
        found = 0
        for i in order:
            here = r.at
            if found:
                r.opt(" и ")
            if not called(r, t, i) or not r.opt(" ("):
                r.at = here
                need(holes(i) or tiny(i), f"{word}ждали «{t.rows[i]['label']}», а стоит «{r.rest[:60]}»")
                continue
            r.amount(gap(i) * (100 if u["k"] == "share" else 1), unit, plus=True)
            r.lit(")")
            found += 1
            named += 1
            if found == 2:
                break
        need(found, f"некого назвать: {word}")
    end(r)


def warned(r: Reader, t: Table, me: str | None) -> None:
    if not r.opt(" Числа искажены пропуском"):
        return
    if r.opt(" в строках: "):
        lines = r.till(", потому что ")
        named = re.findall(r"«((?:[^«»]|«[^»]*»)*)»", lines)
        labels = {short(flat(x["label"])) for x in t.rows}
        need(named and set(named) <= labels, f"таких строк нет: {lines}")
    elif r.opt(" в "):
        n, _ = r.raw()
        r.lit(" из ")
        r.exact(len(t.rows))
        need(n <= len(t.rows), "строк больше, чем есть")
        r.lit(" строк, потому что ")
    else:
        r.lit(": ")
    unknown(r, me)
    if r.opt(" и "):
        unknown(r, me)
    r.lit(".")


def gone(r: Reader, me: str | None) -> None:
    """«В списке нет России: за 2022–2024 годы данных об этой торговле нет, а в 2021 году это было 48 % её объёма»"""
    who = r.till(" нет ")
    head = who.rpartition(": в")[0]
    mine = next((c["i"] for c in REF["countries"] if c["n"] == head), me)
    names = r.till(": за ")
    rest = re.sub(rf"(?:{GEN_RE})(?=,| и |$)", "", names)
    need(not re.sub(r"[, и]", "", rest), f"непонятные страны: {names}")
    lost = [GENITIVE[n] for n in re.findall(rf"(?:{GEN_RE})(?=,| и |$)", names)]
    years = span_of(r.till(" данных об этой торговле нет, а в "))
    need(years, "нет годов")
    for c in lost:
        need(any(not reported(c, y) and not (mine and reported(mine, y)) for y in years), f"{c}: отчёт есть")
    at, _ = r.raw()
    need(at not in years, f"{at:g} год назван и известным, и пропавшим")
    r.lit(" году это было ")
    v, _ = r.raw()
    need(0 < v <= 100, "доля вне границ")
    r.lit(" % её объёма.")
    if r.opt(" Из-за пропусков в ответ не вошли и известные "):
        r.till(" за остальные годы.")
