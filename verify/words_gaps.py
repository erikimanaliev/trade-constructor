"""Пропуски в данных: названные партнёры и годы и правда без отчётов, а отказ считать обоснован.

Кто за какой год отчитался, лежит в data/refs/reporting.json. Доли молчащих партнёров считаются по файлам, которые читает сайт (.baci).
"""

from __future__ import annotations

import os
import re
from functools import cache
from pathlib import Path

from words_core import CODE, GENITIVE, GEN_RE, REF, REPORTING, ROOT, WITH, WITH_RE, Reader, Wrong, flat, load, need, reported, span_of, unknown

NAME = {flat(c["n"]): c["i"] for c in REF["countries"]}
NAME_RE = "|".join(sorted(map(re.escape, NAME), key=len, reverse=True))
YEARS = r"\d{4}(?:–\d{4})?(?:, \d{4}(?:–\d{4})?)*"
INTO = {flat(c.get("to") or ""): c["i"] for c in REF["countries"]}


def dark(a: str, b: str, y: int) -> bool:
    """За этот год не отчитался ни один из двух"""
    return not reported(a, y) and not reported(b, y)


def same_years(a: str, b: str, named: list[int], shown: list[int] | None) -> None:
    need(named and all(str(y) in REPORTING["years"] for y in named), f"таких лет в данных нет: {named}")
    lit = [y for y in named if not dark(a, b, y)]
    need(not lit, f"{a} и {b}: за {lit} отчёт об этой торговле есть")
    if shown:
        lost = [y for y in range(shown[0], shown[1] + 1) if str(y) in REPORTING["years"] and dark(a, b, y) and y not in named]
        need(not lost, f"{a} и {b}: не названы годы без отчётов {lost}")


def gaps(text: str, me: str | None, shown: list[int] | None = None) -> int:
    """Каждое предложение о том, чего нет в данных. Возвращает, сколько пар стран сверено"""
    text, n = flat(text), 0
    for m in re.finditer(r"неизвестна торговля ", text):
        r = Reader(text[m.start() :])
        unknown(r, me)
        n += r.numbers
    for m in re.finditer(r"Нет данных о торговле (.+?): не отчиталась ни одна сторона\.", text):
        body, seen = re.sub(r" и ещё \d+ стран\w+$", "", m[1]), 0
        who = me
        if g := re.match(rf"({GEN_RE}) ", body):
            who, body = GENITIVE[g[1]], body[g.end() :]
        need(who, "страна, о которой речь, не одна")
        for g in re.finditer(rf"((?:(?:, | и )?(?:{WITH_RE}))+) за ({YEARS}) (?:годы|год)(?=,|$)", body):
            years = span_of(g[2])
            need((len(years) > 1) == body[g.end(2) :].startswith(" годы"), "год или годы")
            for w in re.findall(rf"(?:{WITH_RE})(?=,| |$)", g[1]):
                same_years(who, WITH[w], years, shown)
                seen += 1
            n += len(years)
        need(seen and not re.sub(rf"(?:(?:, | и )?(?:{WITH_RE}))+ за {YEARS} (?:годы|год)", "", body).strip(" ,"), f"непонятный пропуск: «{body[:120]}»")
    for m in re.finditer(rf"О торговле ({WITH_RE}) не сообщила ни одна сторона: (.+?)\.(?: |$)", text):
        for a, ys in re.findall(rf"({NAME_RE}) \(({YEARS})\)", m[2]):
            same_years(NAME[a], WITH[m[1]], span_of(ys), shown)
            n += 1
    for m in re.finditer(r"торговля, о которой не сообщила ни одна сторона: (.+?)\.(?: |$)", text):
        body, seen = re.sub(r" и ещё \d+ пар\w?$", "", m[1]), 0
        for a, b, ys in re.findall(rf"({NAME_RE}) ({WITH_RE}) \(({YEARS})\)", body):
            same_years(NAME[a], WITH[b], span_of(ys), shown)
            seen, n = seen + 1, n + 1
        need(seen == body.count("("), f"непонятный пропуск: «{body[:120]}»")
    for m in re.finditer(r"Ни одна сторона не отчиталась: (.+?)\.(?: |$)", text):
        body, seen = re.sub(r" и ещё \d+ партн\w+$", "", m[1]), 0
        for b, ys in re.findall(rf"({NAME_RE}) \(({YEARS})\)", body):
            for y in span_of(ys):
                need(not reported(NAME[b], y) and (not me or not reported(me, y)), f"{b}: за {y} отчёт об этой торговле есть")
            seen, n = seen + 1, n + 1
        need(seen == body.count("("), f"непонятный пропуск: «{body[:120]}»")
    return n


# ---------- Отказ считать ----------


@cache
def silent_share(iso: str, year: int, last: int) -> tuple[dict[int, float], dict[int, float]]:
    """Доля каждого партнёра, который за year не отчитался, в экспорте и импорте страны за последний год с отчётом"""
    import duckdb

    folder = Path(os.environ.get("BACI_DIR") or ROOT / ".baci")
    base = load(folder / "meta.json")["baseYear"]
    rows = duckdb.sql(f"select p, sum(x), sum(m) from '{folder}/c/{iso}/partners.parquet' where t = {last - base} group by p").fetchall()
    who = {c: i for i, c in CODE.items()}
    out = []
    for k in (1, 2):
        total = sum(r[k] or 0 for r in rows)
        out.append({r[0]: (r[k] or 0) / total for r in rows if r[k] and not (r[0] in who and reported(who[r[0]], year))})
    return out[0], out[1]


def refusal(item: dict) -> str:
    """Отказ считать принимается, только когда его причину видно в данных. Возвращает название причины"""
    text, p = flat(item["error"]), item["p"]
    me, last = p["countries"][0], p["years"][1]
    known = next((y for y in range(last, p["years"][0] - 1, -1) if reported(me, y)), None)
    need(not reported(me, last), f"{me} за {last} год отчиталась, отказывать не в чем")
    pct = lambda s: float(s.replace(",", "."))
    close = lambda said, share: need(abs(pct(said) - share * 100) <= 0.5 * 10 ** -len(said.partition(",")[2]) + 0.05, f"стоит {said} %, а по данным {share * 100:.2f} %")
    named = lambda s: [NAME[x] for x in re.findall(rf"(?:{NAME_RE})(?=,| |\)|$)", s)]
    kind = item["id"]
    if kind in ("network", "mapping", "dependence"):
        need(known, "у страны нет ни одного года с отчётом")
        x, m = silent_share(me, last, known)
    if kind == "network":
        g = re.match(rf"Место этих стран за {last} год узнать нельзя: не отчитались ни они сами, ни партнёры, на которых раньше приходилась большая часть экспорта\. (.+?) \((\d+) %\)\.", text)
        need(g and NAME.get(g[1]) == me, "такого отказа проверка не знает")
        close(g[2], sum(x.values()))
    elif kind == "mapping":
        g = re.match(rf"За {last} год не видна большая часть торговли (?:{GEN_RE}): не отчитались ни она сама, ни партнёры \((.+?) и ещё \d+ стран\w?\)\. Раньше на них приходилось ([\d,]+) % экспорта и ([\d,]+) % импорта\.", text)
        need(g, "такого отказа проверка не знает")
        close(g[2], sum(x.values()))
        close(g[3], sum(m.values()))
        for b in named(g[1]):
            need(dark(me, b, last), f"{b} за {last} год отчиталась")
    elif kind == "dependence":
        g = re.match(rf"О поставках в .+? за {last} год не сообщили главные поставщики: (.+?) и ещё \d+ стран\w?\. Раньше на всех молчащих приходилось (\d+) % ввоза\. Кто главный теперь, узнать нельзя\. Возьмите (\d+) год\.", text)
        need(g, "такого отказа проверка не знает")
        close(g[2], sum(m.values()))
        need(int(g[3]) == known, f"последний год с отчётом {known}")
        for b in named(g[1]):
            need(dark(me, b, last), f"{b} за {last} год отчиталась")
    elif kind == "corridor":
        g = re.match(rf"Ни одна из двух сторон не сообщила: ({NAME_RE}): о вывозе в .+? за ({YEARS})\. Это пропуск в данных, а не нулевая торговля\.", text)
        need(g and NAME[g[1]] == me, "такого отказа проверка не знает")
        same_years(me, p["dest"], span_of(g[2]), p["years"])
    else:
        raise Wrong("этот показатель при пропуске в данных обязан считать, а не отказываться")
    return kind


def nothing_to_compare(item: dict) -> None:
    """«Сравнивать не с чем: нужен более ранний год»: и правда ни одного числа, и до первого известного года отступить некуда"""
    p, t = item["p"], item.get("table") or {}
    need(not [v for v in t.get("y") or [] if v is not None], "числа есть, а сказано, что сравнивать не с чем")
    both = [y for y in range(p["years"][0], p["years"][1] + 1) if not dark(p["countries"][0], p["partner"], y)]
    need(p.get("lag") and not [y for y in both if y - p["lag"] >= p["years"][0] and y - p["lag"] in both], "годы для сравнения есть")
