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

from words_core import ROOT, Columns, Reader, Table, Wrong, flat, load, need, table
from words_gaps import gaps, nothing_to_compare, refusal
from words_models import model
from words_own import OWN, blind, cut, halted
from words_twin import Names, groups, units

# ---------- По-английски то же самое ----------

# Слова, которые меняют смысл. Слева русские, справа английские: либо есть в обеих фразах, либо нет ни в одной
SENSE = [
    ("не доказано", r"не доказан|доказать, что они разные, нельзя|под вопросом", r"not proven|No difference proven|cannot be proven|cannot prove|in doubt|in question"),
    ("не видно", r"связь не видна|не подтвержд", r"no (?:association|relation) is visible|association is not visible|not confirmed"),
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


def twin(ru: str, en: str, names: Names | None = None, what: str = "", inside: bool = False) -> None:
    """Английская фраза говорит то же, что русская. inside: фраза о модели, в ней сверяются и названия переменных"""
    # Название события человек пишет сам, поэтому в английской фразе оно остаётся русским. Код товара английская подпись повторяет в скобках
    for name in re.findall(r"“([^”]*[А-Яа-яЁё][^”]*)”", en):
        en = en.replace(name, "") if name in ru else en
    en = re.sub(r" \(\d{6}\)", "", en)
    a, b = numbers(ru, False), numbers(en, True)
    lost = (a - b) + (b - a)
    # «в 1 месяц» и «a month», «трёх лет» и «3 years»: единица и малые числа бывают словом
    need(not [x for x in lost if x not in ("1", "2", "3", "5", "10")], f"другие числа: {dict(a - b)} и {dict(b - a)}")
    units(ru, en)
    if what != "замечание":  # В замечаниях обороты длиннее, и слово в слово они не совпадают
        groups(ru, en)
    if names:
        names.compare(ru, en, inside and what != "замечание")
    need(minuses(ru) == minuses(en), "знаки минус")
    need(not re.search(r"[А-Яа-яЁё]", en), "русские слова в английской фразе")
    for name, r, e in SENSE:
        need(bool(re.search(r, ru, re.I)) == bool(re.search(e, en, re.I)), f"смысл «{name}» есть только в одном языке")
    if re.search(UP_RU, flat(ru)) and not re.search(DOWN_RU, flat(ru)):
        need(re.search(UP_EN, en), "рост потерян")
    if re.search(DOWN_RU, flat(ru)) and not re.search(UP_RU, flat(ru)):
        need(re.search(DOWN_EN, en), "снижение потеряно")


# Искажённые таблицы из words.ts
HOW = ("наоборот", "без изменений", "почти без изменений", "без последних лет")


def pairs(a: dict, b: dict):
    """Все пары «русская фраза, английская фраза» одного расчёта. Лишний или потерянный столбец, коэффициент или тест это ошибка"""

    def both(x, y, what: str) -> list:
        x, y = x or [], y or []
        need(len(x) == len(y), f"разное число: {what} {len(x)} и {len(y)}")
        return list(zip(x, y))

    # Приписку «наоборот» и имя переменной в сетке английская выгрузка переводит, сам ключ нет
    own = lambda k: re.sub(r", [^,]+$", "", k) if k.endswith(HOW) or k.startswith("сетка коэффициентов") else k
    need(b["key"].startswith(own(a["key"])), f"расчёты идут в разном порядке: {a['key']} и {b['key']}")
    need(bool(a.get("error")) == bool(b.get("error")), "на одном языке ответ, на другом отказ")
    if a.get("error"):
        yield "отказ", a["error"], b["error"]
        return
    both(a.get("say"), b.get("say"), "фразы вывода")
    yield "вывод", " ".join(a.get("say") or []), " ".join(b.get("say") or [])
    for x, y in both(a.get("notes"), b.get("notes"), "замечания"):
        yield "замечание", f"{x['title']}. {x['text']}", f"{y['title']}. {y['text']}"
    need(bool(a.get("model")) == bool(b.get("model")), "модель есть только в одном языке")
    if a.get("model"):
        for c, d in both(a["model"]["cols"], b["model"]["cols"], "столбцы"):
            for x, y in both(c["coefs"], d["coefs"], "коэффициенты"):
                same = lambda t: t and (t["v"], t.get("ln"), t.get("d"), t.get("lag"), t.get("sq"), (t.get("by") or {}).get("v"))
                need(same(x.get("term")) == same(y.get("term")), f"коэффициенты разные: {x['label']} и {y['label']}")
                yield f"коэффициент {x['label']}", x.get("say") or "", y.get("say") or ""
        for x, y in both(a["model"]["tests"], b["model"]["tests"], "тесты"):
            need(x["id"] == y["id"], f"тесты разные: {x['id']} и {y['id']}")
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
    """В замечаниях под графиком сверяются пропуски: в названные годы отчёта и правда не было, и все такие годы названы"""
    out = []
    p = item.get("p") or {}
    who = p.get("countries") or [] if isinstance(p, dict) else []
    for n in item.get("notes") or []:
        try:
            if done := gaps(n["text"], who[0] if len(who) == 1 and ":" not in who[0] else None, p.get("years")):
                out.append((n["text"], done, None))
        except Wrong as e:
            out.append((n["text"], 0, str(e)))
    return out


# Показатели, которым пропуск не мешает: торговля с одним только Китаем и связи, где годы без отчётов не считаются обрывом
CLEAR = {"index", "survival"}
WARNED = r"неизвестна торговля|не отчитал|не сообщил"


def silent(item: dict) -> list[tuple[str, int, str | None]]:
    """Беларусь после 2021 года: показатель обязан сказать о пропуске в тексте, отказаться считать или остановиться на 2021 годе"""
    if not item["key"].startswith("пропуск:") or "," in item["key"]:
        return []
    text = flat(item.get("error") or " ".join(item.get("say") or []))
    try:
        # Отказ принимается только там, где он обоснован: причина названа, и её видно в данных
        if item.get("error"):
            return [(text, 1, refusal(item) and None)]
        if item["id"] in CLEAR:
            return []
        if text.startswith("Сравнивать не с чем"):
            return [(text, 1, nothing_to_compare(item))]
        fine = re.search(WARNED, text) or ("2021" in text and not re.search(r"202[2-9]", text))
        need(fine, "о торговле Беларуси с Россией нет данных, а текст об этом молчит")
    except Wrong as e:
        return [(text, 1, str(e))]
    except (AttributeError, KeyError, IndexError, TypeError, ValueError) as e:
        return [(text, 0, f"отказ не разобран: {type(e).__name__} {e}")]
    return [(text, 1, None)]


# ---------- Всё ли на месте ----------

SPECS = ROOT / "verify/specs"


def expected() -> tuple[set[str], dict]:
    """Какие расчёты обязаны быть в выгрузке. Список хранится отдельно от неё, иначе одинаковая потеря в обоих языках не видна"""
    keys = load(SPECS / "words-keys.json")
    want = {*keys["plain"], *keys["twisted"], *(f"{k}, {how}" for k in keys["twisted"] for how in HOW)}
    for name, start in (("indicators", ""), ("words", ""), ("models", "модель:"), ("words-models", "фразы:")):
        spec = load(SPECS / f"{name}.json")
        want |= {start + (k if isinstance(spec, dict) else k["key"]) for k in spec}
    return want, keys["models"]


def whole(ru: dict, want: set[str], models: dict) -> list[tuple[str, str]]:
    """Чего не хватает: расчётов, столбцов, коэффициентов, тестов и фраз у них"""
    got = Counter(x["key"] for x in ru["items"])
    out = [(k, "расчёта нет в выгрузке") for k in sorted(want - set(got))]
    out += [(k, "расчёта нет в списке verify/specs/words-keys.json, обновить его: npx tsx verify/words.ts keys") for k in sorted(set(got) - want)]
    out += [(k, "расчёт выгружен дважды") for k, n in got.items() if n > 1]
    for x in ru["items"]:
        k, m = x["key"], x.get("model")
        if m:
            shape = {"coefs": [len(c["coefs"]) for c in m["cols"]], "tests": [t["id"] for t in m["tests"] if not t["id"].startswith("jo")]}
            if k in models and shape != models[k]:
                out.append((k, f"столбцы, коэффициенты или тесты другие: было {models[k]}, стало {shape}"))
            out += [(k, f"нет фразы у коэффициента «{c['label']}» в столбце {n}") for n, col in enumerate(m["cols"], 1) for c in col["coefs"] if c["label"] != "Константа" and not c.get("say")]
            out += [(k, f"нет фразы у теста «{t['name']}»") for t in m["tests"] if not t.get("say")]
            if not k.startswith("сетка") and not x.get("say"):
                out.append((k, "у модели нет вывода"))
        elif not x.get("error") and not x.get("say") and not (x["id"] == "theil-parts" and k.endswith(HOW)):  # Свой текст этого показателя складывается из всех трёх строк, искажённой таблице сказать нечего
            out.append((k, "у расчёта нет вывода"))
    return out


def run(ru: dict, en: dict, want: set[str] | None = None, models: dict | None = None) -> list[dict]:
    rows: dict[str, dict] = {}

    def add(what: str, key: str, found) -> None:
        row = rows.setdefault(what, {"what": what, "checked": 0, "bad": 0, "worst": []})
        for text, n, why in found:
            row["checked"] += n
            if why:
                row["bad"] += 1
                row["worst"].append([f"{key}: {why}. Фраза: «{flat(text)[:400]}»", None, None])

    if want is None or models is None:
        want, models = expected()
    add("Все расчёты и фразы на месте", "", [("", len(want), None)])
    for key, why in whole(ru, want, models):
        add("Все расчёты и фразы на месте", key, [("", 0, why)])
    for item in ru["items"]:
        what = f"Фразы: {item['id'] if item['id'] not in ('model', 'p') else item['key']}"
        quiet = silent(item)
        if quiet:
            add("Пропуски в данных: предупреждение в каждом показателе", item["key"], quiet)
        # Отказ считать за годы без отчётов это правильный ответ, а не ошибка. Обоснован ли он, проверено строкой выше
        if quiet and item.get("error"):
            continue
        add(what, item["key"], check(item, ru["forms"]))
        add(what, item["key"], notes(item))
    need(len(ru["items"]) == len(en["items"]), "наборы фраз на двух языках разной длины")
    names = Names(ru, en)
    for a, b in zip(ru["items"], en["items"]):
        try:
            for what, x, y in pairs(a, b):
                try:
                    twin(x, y, names, what, bool(a.get("model")))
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
