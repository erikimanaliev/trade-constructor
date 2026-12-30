"""Выводы словами: каждая фраза сайта разбирается и сверяется с числами, из которых она сложена.

    python verify/words.py            нужны ответы сайта .verify/site/words.ru.json и words.en.json, их пишет verify/words.ts

Проверка читает фразу слева направо и на каждом шаге сама считает, что здесь должно стоять: страна, год, направление, величина
с единицей, «доказано» или «не доказано». Фраза, которой здесь никто не учил, это тоже расхождение: новую надо сначала проверить.
Английские фразы сверяются с русскими: те же числа, тот же знак, та же уверенность. Код сайта не используется.
"""

from __future__ import annotations

import json
import re
import sys
from collections import Counter

from words_core import ROOT, Columns, Reader, Table, Wrong, flat, load, need, table, unknown
from words_models import model
from words_own import OWN, blind, cut, halted

# ---------- По-английски то же самое ----------

# Слова, которые меняют смысл. Слева русские, справа английские: либо есть в обеих фразах, либо нет ни в одной
SENSE = [
    ("не доказано", r"не доказан|доказать, что они разные, нельзя|под вопросом", r"not proven|No difference proven|cannot be proven|cannot prove|in doubt|in question"),
    ("не видно", r"связь не видна|не подтверждается", r"no (?:association|relation) is visible|association is not visible|not confirmed"),
    ("только на уровне 10 %", r"только на уровне 10", r"only at the 10"),
    ("нельзя сравнивать", r"не все годы можно сравнивать|нельзя сравнивать|сравнивать нельзя|сравнивать \d{4} год с \d{4} нельзя|не сравнить|не сравниваем|сравнить можно не везде|сравнить годы нельзя", r"cannot be compared|not all years can be compared|do not compare"),
    ("максимум", r"\bмаксимум за|максимум [\d−]|выше всего|выше всех", r"\b(?:highest|maximum|high of|peak)\b"),
    ("минимум", r"\bминимум за|минимум [\d−]|ниже всех", r"\b(?:lowest|minimum)\b"),
    ("наибольший рост", r"наибольший рост", r"largest growth"),
    ("наибольшее снижение", r"наибольшее снижение", r"largest decline"),
]
UP_RU, DOWN_RU = r"\b(?:рост на|рост в|рост больше|вырос\w*|больше на|больше в|выше на)\b", r"\b(?:снижение на|снижение в|снижение больше|снизил\w*|меньше на|меньше в|ниже на)\b"
UP_EN, DOWN_EN = r"\b(?:up|rise|rose|grew|risen|grown|increased|gained|higher|more|larger|greater|times|above)\b", r"\b(?:down|fell|fallen|declined|decreased|dropped|lower|less|smaller|fewer|below)\b"


def numbers(s: str, en: bool) -> Counter:
    s = flat(s).replace(" 000 пунктов", "\u202f000 пунктов")
    found = re.findall(r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?", s) if en else re.findall(r"\d{1,3}(?:\u202f\d{3})+(?:,\d+)?|\d+(?:,\d+)?", s)
    return Counter(x.replace(",", "") if en else x.replace("\u202f", "").replace(",", ".") for x in found)


def minuses(s: str) -> int:
    return len(re.findall(r"−[$₽¥]?\d", s))


def twin(ru: str, en: str) -> None:
    """Английская фраза говорит то же, что русская"""
    # Название события человек пишет сам, поэтому в английской фразе оно остаётся русским. Код товара английская подпись повторяет в скобках
    for name in re.findall(r"“([^”]*[А-Яа-яЁё][^”]*)”", en):
        en = en.replace(name, "") if name in ru else en
    en = re.sub(r" \(\d{6}\)", "", en)
    a, b = numbers(ru, False), numbers(en, True)
    lost = (a - b) + (b - a)
    # «в 1 месяц» и «a month», «трёх лет» и «3 years»: единица и малые числа бывают словом
    need(not [x for x in lost if x not in ("1", "2", "3", "5", "10")], f"другие числа: {dict(a - b)} и {dict(b - a)}")
    need(minuses(ru) == minuses(en), "знаки минус")
    need(not re.search(r"[А-Яа-яЁё]", en), "русские слова в английской фразе")
    for name, r, e in SENSE:
        need(bool(re.search(r, ru, re.I)) == bool(re.search(e, en, re.I)), f"смысл «{name}» есть только в одном языке")
    if re.search(UP_RU, flat(ru)) and not re.search(DOWN_RU, flat(ru)):
        need(re.search(UP_EN, en), "рост потерян")
    if re.search(DOWN_RU, flat(ru)) and not re.search(UP_RU, flat(ru)):
        need(re.search(DOWN_EN, en), "снижение потеряно")


def pairs(a: dict, b: dict):
    """Все пары «русская фраза, английская фраза» одного расчёта"""
    yield "вывод", " ".join(a.get("say") or []), " ".join(b.get("say") or [])
    need(len(a.get("notes") or []) == len(b.get("notes") or []), "разное число замечаний")
    for x, y in zip(a.get("notes") or [], b.get("notes") or []):
        yield "замечание", f"{x['title']}. {x['text']}", f"{y['title']}. {y['text']}"
    if a.get("model"):
        for c, d in zip(a["model"]["cols"], b["model"]["cols"]):
            for x, y in zip(c["coefs"], d["coefs"]):
                yield f"коэффициент {x['label']}", x.get("say") or "", y.get("say") or ""
        for x, y in zip(a["model"]["tests"], b["model"]["tests"]):
            yield f"тест {x['name']}", x.get("say") or "", y.get("say") or ""


# ---------- Запуск ----------


def check(item: dict, forms: dict) -> list[tuple[str, int, str | None]]:
    """Все фразы одного расчёта: что проверяли, сколько чисел прочитано, что не так"""
    if item.get("error"):
        return [("расчёт", 0, item["error"])]
    if item["id"] == "model":
        return model(item, forms)
    text = " ".join(item.get("say") or [])
    r = Reader(text)
    try:
        if item["id"] == "p":
            for v in item["values"]:
                r.p(v)
                r.opt(" ")
        else:
            p = item["p"]
            who = p.get("countries") or []
            t = Table(item["table"]) if item.get("table") else None
            me = who[0] if len(who) == 1 else next(iter({x.get("country") for x in t.rows}), None) if t and len({x.get("country") for x in t.rows}) == 1 else None
            c = Columns(item["columns"]) if item.get("columns") else None
            if item["id"] in OWN:
                OWN[item["id"]](r, t, c, p, {k: {f: flat(v) for f, v in x.items()} for k, x in forms.items()}, me)
                blind(r, item)
                cut(r, item)
                halted(r)
            else:
                table(r, t, me)
            r.opt(" ")
        r.done()
    except Wrong as e:
        return [(text, r.numbers, str(e))]
    except (AttributeError, KeyError, IndexError, StopIteration, TypeError, ValueError) as e:
        return [(text, 0, f"фраза не разобрана: {type(e).__name__} {e}")]
    return [(text, r.numbers, None)]


def notes(item: dict) -> list[tuple[str, int, str | None]]:
    """В замечаниях под графиком сверяются пропуски: в названные годы отчёта и правда не было"""
    out = []
    who = (item.get("p") or {}).get("countries") or []
    for n in item.get("notes") or []:
        text = flat(n["text"])
        for m in re.finditer(r"неизвестна торговля ", text):
            r = Reader(text[m.start() :])
            try:
                unknown(r, who[0] if len(who) == 1 else None)
                out.append((n["text"], r.numbers, None))
            except Wrong as e:
                out.append((n["text"], r.numbers, str(e)))
    return out


# Показатели, которым пропуск не мешает: торговля с одним только Китаем и связи, где годы без отчётов не считаются обрывом
CLEAR = {"index", "survival"}
WARNED = r"неизвестна торговля|не отчитал|не сообщил|Сравнивать не с чем"


def silent(item: dict) -> list[tuple[str, int, str | None]]:
    """Беларусь после 2021 года: показатель обязан сказать о пропуске в тексте, отказаться считать или остановиться на 2021 годе"""
    if not item["key"].startswith("пропуск:") or "," in item["key"] or item["id"] in CLEAR:
        return []
    text = flat(item.get("error") or " ".join(item.get("say") or []))
    fine = re.search(WARNED, text) or ("2021" in text and not re.search(r"202[2-9]", text))
    return [(text, 1, None if fine else "о торговле Беларуси с Россией нет данных, а текст об этом молчит")]


def run(ru: dict, en: dict) -> list[dict]:
    rows: dict[str, dict] = {}

    def add(what: str, key: str, found) -> None:
        row = rows.setdefault(what, {"what": what, "checked": 0, "bad": 0, "worst": []})
        for text, n, why in found:
            row["checked"] += n
            if why:
                row["bad"] += 1
                row["worst"].append([f"{key}: {why}. Фраза: «{flat(text)[:400]}»", None, None])

    for item in ru["items"]:
        what = f"Фразы: {item['id'] if item['id'] not in ('model', 'p') else item['key']}"
        quiet = silent(item)
        if quiet:
            add("Пропуски в данных: предупреждение в каждом показателе", item["key"], quiet)
        # Отказ считать за годы без отчётов это правильный ответ, а не ошибка
        if quiet and item.get("error"):
            continue
        add(what, item["key"], check(item, ru["forms"]))
        add(what, item["key"], notes(item))
    need(len(ru["items"]) == len(en["items"]), "наборы фраз на двух языках разной длины")
    for a, b in zip(ru["items"], en["items"]):
        try:
            for what, x, y in pairs(a, b):
                try:
                    twin(x, y)
                    add("Те же фразы по-английски", a["key"], [(x, sum(numbers(x, False).values()), None)])
                except Wrong as e:
                    add("Те же фразы по-английски", f"{a['key']}, {what}", [(f"{x} | {y}", 0, str(e))])
        except Wrong as e:
            add("Те же фразы по-английски", a["key"], [("", 0, str(e))])
    return list(rows.values())


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    site = ROOT / ".verify/site"
    rows = run(load(site / "words.ru.json"), load(site / "words.en.json"))
    out = ROOT / ".verify/out"
    out.mkdir(parents=True, exist_ok=True)
    for row in rows:
        row["worst"] = row["worst"][:20]
    (out / "words.json").write_text(json.dumps(rows, ensure_ascii=False), "utf8")
    failed = [x for x in rows if x["bad"]]
    print(f"{len(rows)} наборов, чисел {sum(x['checked'] for x in rows)}, не сошлось {sum(x['bad'] for x in rows)}")
    for x in failed:
        print(f"- {x['what']} ({x['bad']}): {x['worst'][0][0]}")
