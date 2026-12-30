"""Показатели со своим текстом: что в нём должно стоять по числам таблицы. Используется в words.py."""

from __future__ import annotations

import re

from words_core import CODE, NAN, REF, REPORTING, Columns, Reader, Table, by_down, capital, flat, need, reported, table, unknown

NAME = {flat(c["n"]): c["i"] for c in REF["countries"]}
G = {c["i"]: flat(c["g"]) for c in REF["countries"]}
OWN = {}


def own(*ids: str):
    def put(f):
        for i in ids:
            OWN[i] = f
        return f

    return put


def halted(r: Reader) -> set[str]:
    """«Беларусь: годы нельзя сравнивать между собой, неизвестна торговля…» в конце текста. Возвращает страны, о которых это сказано"""
    out: set[str] = set()
    named = 0
    while m := re.match(r" ?([^:.]+): (?:(не все) годы можно сравнивать между собой|годы нельзя сравнивать между собой|годы не сравниваем), ", r.rest):
        need(m[1] in NAME, f"нет такой страны: {m[1]}")
        r.at += m.end()
        named += 1
        if not m[2]:
            out.add(NAME[m[1]])
        unknown(r, NAME[m[1]])
        r.lit(".")
    if r.opt(" То же относится ещё к "):
        n, _ = r.raw()
        r.lit(" странам из выбранных.", " стране из выбранных.")
        need(n > 0 and named == 3, "сколько стран не названо")
    return out


def blind(r: Reader, item: dict) -> None:
    """«Беларусь: данные неполные, неизвестна торговля с Россией за 2024 год. В 2021 году это было 45,1 % экспорта.» в конце текста"""
    one = len((item.get("p") or {}).get("countries") or []) == 1
    # Доля в замечании посчитана по всем таким партнёрам сразу, в тексте названы не больше двух: меньше или столько же
    most = [float(m[1].replace(",", ".")) for n in item.get("notes") or [] if (m := re.search(r"на (?:них|неё|него) приходилось ([\d,]+) %", flat(n["text"])))]
    named = 0
    while m := re.match(r" ?([^:.]+): данные неполные, ", r.rest):
        need(m[1] in NAME, f"нет такой страны: {m[1]}")
        r.at += m.end()
        named += 1
        start = r.rest
        unknown(r, NAME[m[1]])
        year = int(re.match(r".*? за (\d{4}) год", start)[1])
        need(year in item["p"]["years"], f"{year} год не из этого расчёта")
        r.lit(". В ")
        seen, _ = r.raw()
        need(str(int(seen)) in REPORTING["years"] and seen != year, f"год сравнения {seen:.0f}")
        r.lit(" году это было ")
        part, _ = r.raw()
        need(0 < part <= 100 and (named > 1 or not one or not most or part <= max(most) + 0.05), f"доля {part} % больше, чем в замечании")
        r.lit(" % экспорта.", " % импорта.", " % товарооборота.")
    if named == 3 and r.opt(" То же относится ещё к "):
        need(r.raw()[0] > 0, "сколько стран не названо")
        r.lit(" странам из выбранных.", " стране из выбранных.")


def cut(r: Reader, item: dict) -> None:
    """Постоянная доля рынка: какие рынки убраны из обоих лет. Те же рынки и доли стоят в замечании"""
    if not r.opt(" Рынки, о которых за один из двух лет не отчитался никто, убраны из обоих лет. "):
        return
    r.lit("Это ", "Сильнее всего это затронуло ")
    note = " ".join(flat(n["text"]) for n in item.get("notes") or [])
    found = re.findall(r"в (\d{4}) году ([\d,]+) % экспорта", r.rest)
    need(found, "не названа доля убранных рынков")
    for year, part in found:
        need(f"в {year} году {part} % экспорта" in note, f"доли {part} % нет в замечании")
        need(float(part.replace(",", ".")) >= 10, "мелкий пропуск в тексте не нужен")
        r.numbers += 1
    r.at = len(r.text)


def skipped(r: Reader, rows: list, a, b) -> list[bool]:
    """Кого сайт вправе не сравнивать: страну из предупреждения или страну, отчёт которой есть только за один из двух лет"""
    m = re.search(r"[^:.]+: (?:годы нельзя|годы не сравниваем|не все годы)", r.text)
    if not m:
        return [False] * len(rows)
    tail = Reader(r.text)
    tail.at = m.start()
    named = halted(tail)
    # Кого не назвали поимённо, узнаём по отчётам, если о стране в самом тексте нет ни слова
    more = "То же относится" in r.text
    quiet = lambda x: not re.search(rf"{re.escape(flat(x['label']))}|{re.escape(G.get(x['id'], '-'))}", r.text[: m.start()])
    return [x["id"] in named or (more and x["id"] in CODE and quiet(x) and reported(x["id"], int(a)) != reported(x["id"], int(b))) for x in rows]


def item(r: Reader, row: dict, F: dict, until: str) -> None:
    """Название товара, группы или рынка до слова until"""
    got = r.till(until)
    label = flat(row["label"]).rpartition(" · ")[2]
    names = [label, *F.get(row.get("item") or "", {}).values()]
    code = str(row.get("item") or "")
    need(any(n[:20] in got for n in names) or re.search(rf"(?<!\d){re.escape(code)}(?!\d)", got) and code, f"названо «{got}», а в таблице «{row['label']}»")


def listing(r: Reader, rows: list[dict], F: dict, stop: str = ".") -> None:
    """Список из одной, двух или трёх строк. Названия сами содержат запятые и «и», поэтому ищем их по порядку"""
    text = r.rest
    at = 0
    for row in rows[:3]:
        label, code = flat(row["label"]).rpartition(" · ")[2], str(row.get("item") or "")
        found = [text.find(x, at) for x in (label, label[:20], code, *F.get(code, {}).values()) if x]
        found = [x for x in found if x >= 0]
        need(found, f"в списке нет «{row['label']}»: «{text[:120]}»")
        need(re.fullmatch(r"[«]?(?:\d+ )?[«]?|(?: из позиции «.*?»)?»?(?:,| и) «?", text[at : min(found)]), f"перед «{row['label']}» стоит лишнее: «{text[at : min(found)]}»")
        at = min(found) + len(next(x for x in (label, label[:20], *F.get(code, {}).values(), code) if x and text.startswith(x, min(found))))
    r.at += at
    r.till(stop)


@own("mutual")
def mutual(r, t, c, p, F, me):
    i, j = p["countries"][0], p["partner"]
    a, b = t.y
    known = [n for n in range(t.w) if a[n] > 0 and b[n] > 0]
    if not known:
        return
    whole = "ВВП" if p.get("variant") == "gdp" else "торговли"

    def at(n):
        r.pct(a[n], 1)
        r.lit(f" {whole} {F[i]['g']} и ")
        r.pct(b[n], 1)
        r.lit(f" {whole} {F[j]['g']}.")

    first, last = known[0], known[-1]
    r.lit("Торговля друг с другом в ")
    r.year(t.labels[last])
    r.lit(" году это ")
    at(last)
    k = a[last] / b[last]
    if max(k, 1 / k) < 1.05:
        r.lit(" Для обеих стран она весит почти одинаково.")
    else:
        r.lit(f" Для {F[i if k > 1 else j]['g']} она весит в ")
        r.times(max(k, 1 / k))
        r.lit(f" больше, чем для {F[j if k > 1 else i]['g']}.")
    if first < last:
        r.lit(" В ")
        r.year(t.labels[first])
        r.lit(" году было ")
        at(first)


@own("growth-matrix")
def growth_matrix(r, t, c, p, F, me):
    star = next(iter(c.texts.values()))
    for i in range(len(c)):
        # right: насколько рынок обогнал мировую торговлю, up: как изменилась доля страны
        if not any(map(lambda v: v != v, (c(i, "right"), c(i, "up")))) and c(i, "right") and c(i, "up"):
            need(("рынок обгоняет" in star[i]) == (c(i, "right") > 0) and ("доля страны растёт" in star[i]) == (c(i, "up") > 0), f"группа строки «{c.rows[i]['label']}»: {star[i]}")
    first = True
    for name in ("Растущие звёзды", "Упущенные возможности"):
        l = [i for i in range(len(c)) if star[i].startswith(name)]
        if not l:
            continue
        r.lit(("" if first else " ") + name + ": ")
        first = False
        r.exact(len(l))
        r.lit(" из ")
        r.exact(len(c))
        r.lit(" в списке, ")
        r.pct(sum(c(i, "part") for i in l), 1)
        r.lit(" экспорта")
        need(bool(r.opt(" выбранных товаров")) == bool(p.get("products") or p.get("exceptProducts")), "доля чего")
        r.lit(". Крупнейшие " if len(l) > 3 else ". Это ")
        need(l[: 3] == by_down(l, lambda i: c(i, "x"))[:3], "порядок строк")
        listing(r, [c.rows[i] for i in l], F)
    if r.opt(" Годы "):
        r.till("сравнивать нельзя: ")
        unknown(r, me)
        r.lit(". Группы у отдельных строк поэтому могут быть другими.")


@own("newgoods")
def newgoods(r, t, c, p, F, me):
    state = c.texts["state"]
    for n, (s, col, lead, year) in enumerate((("появился", "b", "Появилось: ", p["years"][1]), ("пропал", "a", "Пропало: ", p["years"][0]))):
        l = by_down([i for i in range(len(c)) if state[i] == s], lambda i: c(i, col))
        r.lit((" " if n else "") + lead)
        if not l:
            r.lit("ничего.")
            continue
        r.exact(len(l))
        r.lit(*(" рынков рынка рынок" if p.get("by") == "partner" else " товаров товара товар").replace(" ", "| ").split("|")[1:])
        r.lit(", ")
        r.pct(sum(c(i, "part") for i in l), 1)
        r.lit(" импорта " if p.get("flow") == "m" else " экспорта ")
        r.year(year)
        r.lit(" года. " + ("Крупнейшие " if len(l) > 3 else "Это "))
        listing(r, [c.rows[i] for i in l], F)


@own("penetration")
def penetration(r, t, c, p, F, me):
    who = next(k for k, v in NAME.items() if v == me)
    r.lit(f"По товарам, которые {who} вывозит, охвачено ")
    r.pct(sum(c.all("n")) / sum(c.all("N")), 1)
    r.lit(" возможных рынков. Рынков у самых крупных товаров: ")
    big = by_down(range(len(c)), lambda i: c(i, "x"))[:3]
    for n, i in enumerate(big):
        item(r, c.rows[i], F, "» ")
        r.exact(int(c(i, "n")))
        r.lit(" из ")
        r.exact(int(c(i, "N")))
        r.lit("." if n == len(big) - 1 else ", ")
    wide = [i for i in range(len(c)) if c(i, "N") >= 20]
    if wide:
        best = by_down(wide, lambda i: c(i, "p"))[0]
        r.lit(" Среди товаров, которые покупают хотя бы 20 стран, шире всего расходится ")
        item(r, c.rows[best], F, ": ")
        r.pct(c(best, "p"))
        r.lit(" стран-покупателей.")


@own("survival")
def survival(r, t, c, p, F, me):
    alive = c.all("alive")
    r.lit(f"Из новых связей {F[me]['g']} дольше года живут ")
    r.pct(alive[0], 1)
    for n, word in ((3, ", дольше трёх лет "), (5, ", дольше пяти ")):
        if len(c) >= n:
            r.lit(word)
            r.pct(alive[n - 1], 1)
    r.lit(". ")
    half = next((i for i, v in enumerate(alive) if v <= 0.5), None)
    if half is None:
        r.lit("Больше половины связей живут дольше ")
        r.exact(len(c))
        r.till(", а длиннее по этим данным не проверить.")
    elif half:
        r.lit("Половина связей или больше обрывается за ")
        r.exact(half + 1)
        r.lit(" года.", " лет.")
    else:
        r.lit("Половина связей или больше обрывается в первый же год.")


@own("price-volume")
def price_volume(r, t, c, p, F, me):
    known = [k for k in range(t.w) if all(v[k] == v[k] for v in t.y)]
    last = known[-1] if known else 0
    what = "импорт" if p.get("flow") == "m" else "экспорт"
    if not last:
        r.lit("Сравнить не с чем: ")
        r.till(f"{capital(what)} {F[me]['g']} при этом может быть известен.")
        return
    if r.opt("Сравнивать "):
        r.till(" нельзя: ")
        unknown(r, me)
        return r.lit(". Стоимость и количество за эти годы неполные.")
    r.lit(f"С {t.labels[0]} по {t.labels[last]} год {what} {F[me]['g']} в долларах ")
    for v, up, down, same, stop in zip((y[last] - 100 for y in t.y), ("вырос", "выросли", "выросло"), ("снизился", "снизились", "снизилось"), ("изменился", "изменились", "изменилось"), (". Цены ", ", количество ", ".")):
        if abs(v) < 0.5:
            r.lit(f"почти не {same}")
        else:
            need(r.lit(up, down) == (up if v > 0 else down), f"направление: {v:+.3g} %")
            r.lit(" на ")
            r.num(abs(v), 0)
            r.lit(" %")
        r.lit(stop)
    top = max((k for k in range(t.w) if t.y[1][k] == t.y[1][k]), key=lambda k: t.y[1][k])
    r.lit(" Выше всего цены были в ")
    r.year(t.labels[top])
    r.lit(" году.")


@own("sides")
def sides(r, t, c, p, F, me):
    both = [k for k in range(t.w) if t.y[0][k] > 0 and t.y[1][k] > 0]
    if not both:
        return r.lit("Нет ни одного года, за который на сайте есть отчёты обеих сторон об этом потоке.")
    k = both[-1]
    a, b = t.y[0][k], t.y[1][k]
    names = {v: n for n, v in NAME.items()}
    r.lit(f"За {t.labels[k]} год {names[p['partner']]} сообщает о поставках на ")
    r.money(a)
    r.lit(f", {names[p['countries'][0]]} видит ввоз на ")
    r.money(b)
    r.lit(". ")
    ratio = max(a, b) / min(a, b)
    if ratio < 1.15:
        return r.lit("Стороны почти сходятся.")
    r.lit("Разница в ")
    r.times(ratio)
    r.lit(f": покупатель показывает {'меньше' if a > b else 'больше'}.")


@own("fresh")
def fresh(r, t, c, p, F, me):
    if p.get("variant") == "sum":
        r.lit("Сумма за 12 месяцев, которые закончились последним известным. ")
    rows = [i for i in range(min(5, len(t.rows))) if t.known(i)]
    for n, i in enumerate(rows):
        r.lit(("; " if n else "") + t.rows[i]["label"] + ": ")
        last = t.known(i)[-1]
        r.amount(t.y[i][last], t.unit)
        r.lit(" за ")
        r.when(t.labels[last], "what", "год")
    r.lit(".")
    if len(t.rows) > 5:
        r.lit(" Остальные строки, их ")
        r.exact(len(t.rows) - 5)
        r.lit(", смотрите в таблице.")


@own("ru-trade-month")
def ru_trade(r, t, c, p, F, me):
    now = [y[-1] for y in t.y]
    if p.get("variant") == "yoy":
        r.lit("В ")
        r.when(t.labels[-1], "in", "году")
        for word, v, stop in ((" экспорт ", now[0], ","), (" импорт ", now[1], ".")):
            r.lit(word)
            if v != v:
                r.lit("неизвестен")
            elif abs(v) < 0.05:
                r.lit("почти не изменился")
            else:
                r.lit("больше на " if v > 0 else "меньше на ")
                r.num(abs(v), 1)
                r.lit(" %")
            r.lit(stop)
        return r.lit(" Это к тому же месяцу год назад.")
    level = p.get("variant") == "level"
    r.lit("В " if level else "За 12 месяцев по ")
    r.when(t.labels[-1], "in" if level else "what", "году")
    for word, v in zip((" экспорт ", ", импорт ", ", сальдо "), now):
        r.lit(word)
        r.money(v)
    r.lit(".")


@own("settlement")
def settlement(r, t, c, p, F, me):
    def at(k, words):
        for y, w in zip(t.y, words):
            r.lit(w)
            r.num(y[k], 1)
            r.lit(" %")

    r.lit("В ")
    r.when(t.labels[-1], "in", "году")
    r.lit(" на рубли пришлось ")
    r.num(t.y[0][-1], 1)
    r.lit(f" % оплаты {'импорта' if p.get('flow') == 'm' else 'экспорта'}, на валюты недружественных стран ")
    r.num(t.y[1][-1], 1)
    r.lit(" %, дружественных ")
    r.num(t.y[2][-1], 1)
    r.lit(" %. В ")
    r.when(t.labels[0], "in", "году")
    r.lit(" было:")
    at(0, (" рубли ", ", валюты недружественных стран ", ", дружественных "))
    r.lit(".")


@own("cms")
def cms(r, t, c, p, F, me):
    if p.get("by") in ("partner", "product"):
        d = c.all("d")
        for word, k, ok in (("Больше всего прибавил", max(range(len(c)), key=lambda i: d[i]), max(d) > 0), ("Больше всего потерял", min(range(len(c)), key=lambda i: d[i]), min(d) < 0)):
            if not ok:
                continue
            r.opt(" ")
            r.lit(f"{word} экспорт {F[c.rows[k]['country']]['g']} ")
            r.lit("на рынке " if p["by"] == "partner" else "в группе ")
            item(r, c.rows[k], F, ": ")
            r.money(d[k], plus=True)
            r.lit(" (остаток ")
            r.money(c(k, "rest"), plus=True)
            r.lit(").")
        return
    if "item" not in c.rows[0]:
        known = by_down([i for i in range(len(c)) if c(i, "rest") == c(i, "rest")], lambda i: c(i, "rest"))

        def tell(i):
            r.lit(f"{F[c.rows[i]['id']]['g']}: ")
            r.pct(c(i, "rest"), plus=True)
            r.lit(f" к экспорту {p['years'][0]} года.")

        if len(known) == 1:
            r.lit("Остаток ")
            tell(known[0])
        elif known:
            r.lit("Самый большой остаток у ")
            tell(known[0])
            r.lit(" Самый маленький у ")
            tell(known[-1])
            r.lit(" Плюс значит, что экспорт стал больше, чем если бы он менялся вместе со своими рынками, минус, что меньше.")
        return
    v = {row["id"]: c(i, "usd") for i, row in enumerate(c.rows)}
    share = c(0, "pct")
    d, rest, who = v["total"], v["rest"], F[me]["g"]
    parts = sum(v[k] for k in ("world", "goods", "markets", "rest"))
    need(abs(parts - d) < 1e-6 * max(1, abs(d), *map(abs, v.values())), "части не складываются в прирост")
    y0, y1 = p["years"]
    if not d:
        return r.lit(f"Экспорт {who} за {y0}–{y1} годы не изменился.", f"Такого экспорта {who} не было ни в {y0}, ни в {y1} году.")
    if share != share:
        r.lit(f"В {y0} году такого экспорта {who} не было, к {y1} году он составил ")
        r.money(d)
        return r.lit(". Весь прирост попал в остаток: рост от нуля на части не делится.")
    start = d / share
    r.lit(f"Экспорт {who} за {y0}–{y1} годы {'вырос' if d > 0 else 'снизился'} на ")
    r.pct(abs(share))
    r.lit(": с ")
    r.money(start)
    r.lit(" до ")
    r.money(start + d)
    r.lit(". Вместе с мировым экспортом он изменился бы на ")
    r.money(v["world"], plus=True)
    r.lit(". Набор товаров дал ")
    r.money(v["goods"], plus=True)
    r.lit(", набор рынков ")
    r.money(v["markets"], plus=True)
    r.lit(". ")
    if not rest:
        return r.lit("Остаток нулевой: экспорт менялся так же, как его рынки.")
    r.lit("Остаток ")
    r.money(rest, plus=True)
    r.lit(": ")
    against(r.till("."), d, d - rest)


def against(text: str, d: float, market: float) -> None:
    """Сравнение экспорта с его рынками: d это прирост экспорта, market прирост, если бы страна держала свою долю"""
    if d > market:
        want = "экспорт снизился меньше, чем его рынки" if d < 0 else "экспорт рос быстрее своих рынков" if market > 0 else "экспорт вырос, хотя его рынки не росли"
    else:
        want = "экспорт рос медленнее своих рынков" if d > 0 else "экспорт снизился сильнее, чем его рынки" if market < 0 else "экспорт снизился, хотя его рынки не сокращались"
    need(text == want, f"по числам «{want}», а стоит «{text}»")


@own("corridor")
def corridor(r, t, c, p, F, me):
    a, b = f"из {F[p['partner']]['g']}", F[p["dest"]]["to"]
    both = c.all("both")
    if not sum(both):
        return r.lit(f"Товаров, по которым ввоз {a} и вывоз {b} выросли вместе, не нашлось.")
    if p.get("variant") == "countries":

        def tell(i):
            r.lit(f"{F[c.rows[i]['id']]['g']}: ")
            r.money(both[i])
            r.lit(" в год, ")
            r.pct(c(i, "part"))
            r.lit(f" прибавок по товарам, вывоз которых {b} вырос")
            if c(i, "dout") < 0:
                r.lit(f" (весь вывоз {b} при этом снизился на ")
                r.money(-c(i, "dout"))
                r.lit(")")
            r.lit(".")

        order = by_down(range(len(c)), lambda i: both[i])
        r.lit(f"Больше всего ввоз {a} и вывоз {b} выросли вместе у ")
        tell(order[0])
        if len(order) > 1:
            r.lit(" Меньше всего у ")
            tell(order[-1])
    else:
        r.lit(f"По одним и тем же товарам ввоз {a} и вывоз {b} вместе выросли на ")
        r.money(sum(both))
        r.lit(" в год (")
        years = r.till("). ")
        first, base, last = p["years"][0], p["base"], p["years"][1]
        need([int(x) for x in re.findall(r"\d{4}", years)] in ([base + 1, last, first, base], [base + 1, first, base], [base + 1, last, base], [base + 1, base]), f"годы: {years}")
        r.numbers += 1
        r.lit("Таких пар «страна и товар» " if "|" in c.rows[0]["id"] else "Таких товаров ")
        r.exact(sum(v > 0 for v in both))
        r.lit(". Больше всего: ")
        top = by_down([i for i in range(len(c)) if both[i] > 0], lambda i: both[i])[:3]
        for n, i in enumerate(top):
            r.lit("" if not n else " и " if n == len(top) - 1 else ", ")
            need(r.rest.startswith(flat(c.rows[i]["label"])[:40]), f"место {n + 1}: ждали «{c.rows[i]['label']}»")
            while not re.match(r"[\d,]+ \S+ \$\)", r.rest):
                r.till(" (")
            r.money(both[i])
            r.lit(")")
        r.lit(".")
    r.lit(" Это список для проверки, а не доказательство реэкспорта.")


@own("eci")
def eci(r, t, c, p, F, me):
    def place(i):
        r.lit(f"{c.rows[i]['label']} на ")
        r.exact(int(c(i, "rank")))
        r.lit("-м месте (ECI ")
        r.num(c(i, "eci"), 2)
        r.lit(")")

    order = by_down(range(len(c)), lambda i: c(i, "eci"))
    if len(c) > 1:
        r.lit("Выше всех из выбранных ")
        place(order[0])
        r.lit(", ниже всех ")
        place(order[-1])
    else:
        place(0)
    r.lit(".")
    ru = next((i for i, x in enumerate(c.rows) if x["id"] == "RUS"), None)
    if ru is not None and ru not in (order[0], order[-1]):
        r.lit(" ")
        place(ru)
        r.lit(": с преимуществом страна вывозит ")
        r.exact(int(c(ru, "div")))
        r.till(" из четырёх знаков.")
    if "all" in p["countries"]:
        r.lit(" Всего в расчёте ")
        r.exact(len(c))
        r.till(".")


@own("eci-years")
def eci_years(r, t, c, p, F, me):
    ends = {}
    for i in range(len(t.rows)):
        k = t.known(i)
        if len(k) > 1:
            ends[i] = (k[0], k[-1])
    # Страны сравнимы только за один и тот же отрезок: берём годы, которые есть у всех
    apart = len(set(ends.values())) > 1
    if apart:
        both = (max(a for a, _ in ends.values()), min(b for _, b in ends.values()))
        if both[0] < both[1] and all({*both} <= {*t.known(i)} for i in ends):
            ends, apart = {i: both for i in ends}, False
    off = skipped(r, t.rows, t.labels[0], t.labels[-1])
    live = by_down([i for i in ends if not off[i]], lambda i: t.y[i][ends[i][1]] - t.y[i][ends[i][0]])
    if not live:
        if len(ends) == 1:
            i = next(iter(ends))
            r.lit(f"Индекс {F[t.rows[i]['id']]['g']} в {t.labels[ends[i][1]]} году ")
            r.num(t.y[i][ends[i][1]], 2)
            r.lit(".")
        return halted(r)
    cents = lambda v: int(abs(v) * 100 + 0.5) * (-1 if v < 0 else 1)
    way = lambda i: (lambda d: (d > 0) - (d < 0))(cents(t.y[i][ends[i][1]]) - cents(t.y[i][ends[i][0]]))

    def tell(i):
        a, b = ends[i]
        r.lit(f"{F[t.rows[i]['id']]['g']}: с ")
        r.num(t.y[i][a], 2)
        r.lit(f" в {t.labels[a]} до ")
        r.num(t.y[i][b], 2)
        r.lit(f" в {t.labels[b]}.")

    if len(live) == 1:
        r.lit("Индекс ")
        tell(live[0])
    elif apart:
        r.lit("Индекс известен у стран за разные годы, поэтому рост между странами не сравниваем. ")
        for n, i in enumerate(live[:3]):
            a, b = ends[i]
            r.lit(f"{'; ' if n else ''}У {F[t.rows[i]['id']]['g']} с ")
            r.num(t.y[i][a], 2)
            r.lit(f" в {t.labels[a]} до ")
            r.num(t.y[i][b], 2)
            r.lit(f" в {t.labels[b]}")
        r.lit(".")
    elif not way(live[0]) and not way(live[-1]):
        r.lit("Индекс у всех выбранных стран почти не изменился.")
    else:
        r.lit({1: "Сильнее всех индекс вырос у ", 0: "Индекс почти не изменился у ", -1: "Меньше всех индекс снизился у "}[way(live[0])])
        tell(live[0])
        r.lit({-1: " Сильнее всех снизился у ", 0: " Почти не изменился у ", 1: " Меньше всех вырос у "}[way(live[-1])])
        tell(live[-1])
    halted(r)


def edge(r, c, col, one, many, last, fill):
    """Первая и последняя строка по столбцу: «выше всех …, ниже всех …»"""
    order = by_down(range(len(c)), lambda i: c(i, col))

    def name(i):
        r.lit(f"«{c.rows[i]['label']}» (")
        fill(i)
        r.lit(")")

    r.lit(one if len(c) < 2 else many)
    name(order[0])
    if len(c) > 1:
        r.lit(last)
        name(order[-1])


@own("pci")
def pci(r, t, c, p, F, me):
    edge(r, c, "pci", "Сложность товара ", "Самый сложный товар в списке ", ", самый простой ", lambda i: (r.lit("PCI "), r.num(c(i, "pci"), 2)))
    r.lit(".")


@own("prody")
def prody(r, t, c, p, F, me):
    edge(r, c, "prody", "За товаром ", "Выше всех доход за товаром ", ", ниже всех ", lambda i: (r.num(c(i, "prody")), r.lit(" $")))
    r.lit(" на человека." if len(c) < 2 else ".")


@own("space")
def space(r, t, c, p, F, me):
    near = by_down(range(len(c)), lambda i: c(i, "density"))
    r.lit(f"Ближе всего к нынешнему экспорту {F[me]['g']}: ")
    for n, i in enumerate(near[:3]):
        r.lit("" if not n else " и " if n == len(near[:3]) - 1 else ", ")
        r.lit(f"«{c.rows[i]['label']}» (плотность ")
        r.pct(c(i, "density"))
        r.lit(")")
    best = by_down(near[: max(20, int(len(c) / 10 + 0.5))], lambda i: c(i, "pci"))[0]
    r.lit(f". Самый сложный из близких товаров «{c.rows[best]['label']}», его PCI ")
    r.num(c(best, "pci"), 2)
    r.lit(".")


@own("expy")
def expy(r, t, c, p, F, me):
    g = lambda i: F[c.rows[i]["id"]]["g"]
    if len(c) == 1:
        r.lit(f"EXPY {g(0)} ")
        r.num(c(0, "expy"))
        r.lit(" $ при собственном доходе ")
        r.num(c(0, "income"))
        return r.lit(" $ на человека.")
    top = by_down(range(len(c)), lambda i: c(i, "expy"))
    for word, i, stop in (("Самая «богатая» корзина из выбранных у ", top[0], ","), (" самая «бедная» у ", top[-1], ".")):
        r.lit(f"{word}{g(i)} (")
        r.num(c(i, "expy"))
        r.lit(f" $){stop}")
    gap = by_down([i for i in range(len(c)) if c(i, "gap") == c(i, "gap")], lambda i: c(i, "gap"))
    best, worst = c(gap[0], "gap"), c(gap[-1], "gap")
    if best <= 0:
        words = (" У всех выбранных корзина не богаче, чем обычно у стран того же дохода. Ближе всех к обычному уровню ", " Дальше всех ")
    elif worst >= 0:
        words = (" У всех выбранных корзина не беднее, чем обычно у стран того же дохода. Дальше всех от обычного уровня ", " Ближе всех ")
    else:
        words = (" Если сравнивать со странами того же дохода, выше всех над обычным уровнем ", " Ниже всех ")
    for word, i, mid in zip(words, (gap[0], gap[-1]), (": EXPY на ", ": на ")):
        r.lit(f"{word}{c.rows[i]['label']}{mid}")
        r.pct(abs(c(i, "gap")))
        r.lit(" ниже." if c(i, "gap") < 0 else " выше.")


@own("expy-years")
def expy_years(r, t, c, p, F, me):
    y0, y1 = p["years"]
    full = [i for i in range(len(t.rows)) if t.y[i][0] > 0 and t.y[i][-1] > 0]
    off = skipped(r, t.rows, y0, y1)
    live = by_down([i for i in full if not off[i]], lambda i: t.y[i][-1] / t.y[i][0])
    if not live:
        if len(full) == 1:
            r.lit(f"EXPY {F[t.rows[full[0]]['id']]['g']} в {y1} году ")
            r.num(t.y[full[0]][-1])
            r.lit(" $.")
        return halted(r)

    def tell(i):
        r.lit(f"{F[t.rows[i]['id']]['g']}: ")
        r.num(t.y[i][0])
        r.lit(f" $ в {y0} году и ")
        r.num(t.y[i][-1])
        r.lit(f" $ в {y1}.")

    still = lambda i: int(t.y[i][0] + 0.5) == int(t.y[i][-1] + 0.5)
    if len(live) == 1:
        r.lit("EXPY ")
        tell(live[0])
    elif still(live[0]) and still(live[-1]):
        r.lit("Уровень корзины у всех выбранных стран не изменился.")
    else:
        up = t.y[live[0]][-1] > t.y[live[0]][0]
        r.lit("Сильнее всех корзина сдвинулась к «богатым» товарам у " if up else "Ни у кого корзина не сдвинулась к «богатым» товарам, меньше всего снизилась у ")
        tell(live[0])
        r.lit(" На другом конце ")
        tell(live[-1])
    halted(r)


@own("mapping")
def mapping(r, t, c, p, F, me):
    letter = lambda v: v[0] if v[1:2] == ":" else ""
    now = [letter(v) for v in c.texts["group"]]
    for i, g in enumerate(now):
        if g and c(i, "rsca") and c(i, "tbi"):
            need((g in "AB") == (c(i, "rsca") > 0) and (g in "AC") == (c(i, "tbi") > 0), f"группа {g} у «{c.rows[i]['label']}»")
    word = r" (?:товаров|товара|товар|группа|группы|групп)(?: товаров)?"

    def goods(n):
        r.exact(n)
        m = re.match(word, r.rest)
        need(m, "единица счёта")
        r.at += m.end()

    def told(g):
        l = [i for i in range(len(c)) if now[i] == g]
        goods(len(l))
        r.lit(", ")
        r.pct(sum(c(i, "part") for i in l), 1)
        r.lit(" всего экспорта" if p.get("products") else " экспорта")

    r.lit(f"{next(k for k, v in NAME.items() if v == me)}, {p['years'][1]} год. Преимущество и вывоз больше ввоза (группа A): ")
    told("A")
    for lead, g in ((". Преимущество, но ввоз больше вывоза (B): ", "B"), (". Без преимущества, но вывоз больше ввоза (C): ", "C"), (". Ни того, ни другого (D): ", "D")):
        r.lit(lead)
        told(g)
    r.lit(".")
    if "was" not in c.texts:
        return
    was = [letter(v) for v in c.texts["was"]]
    for lead, l in ((f" Вошли в группу A с {p['years'][0]} года: ", [i for i in range(len(c)) if now[i] == "A" != was[i]]), (" Вышли из группы A: ", [i for i in range(len(c)) if was[i] == "A" != now[i]])):
        if l:
            r.lit(lead)
            if len(l) > 3:
                goods(len(l))
                r.lit(", крупнейшие ")
            listing(r, [c.rows[i] for i in by_down(l, lambda i: c(i, "x"))], F)


@own("network")
def network(r, t, c, p, F, me):
    known = [i for i in range(len(c)) if c(i, "pr") == c(i, "pr")]
    if not known:
        return halted(r)
    r.lit("Место по весу продавца среди ", "Место по весу покупателя среди ")
    n, _ = r.raw()
    need(n >= max(c(i, "place") for i in known), "место больше числа стран")
    r.lit(f" стран в {p['years'][1]} году. ")
    order = sorted(known, key=lambda i: c(i, "place"))
    for k, i in enumerate(order[:5]):
        r.lit(("; " if k else "") + f"{c.rows[i]['label']}: ")
        r.exact(int(c(i, "place")))
        r.lit("-е")
        was = c(i, "was") if "was" in c.cols else NAN
        if r.opt(f", как и в {p['years'][0]} году"):
            need(was == c(i, "place"), f"раньше было {was}")
        elif r.opt(f" (в {p['years'][0]} году "):
            r.exact(int(was))
            r.lit("-е)")
        else:
            need(was != was or reported(c.rows[i]["id"], p["years"][0]) != reported(c.rows[i]["id"], p["years"][1]) or "нельзя сравнивать" in r.text, "нет прежнего места")
    first = order[0]
    r.lit(f". {c.rows[first]['label']}: вес ")
    r.pct(c(first, "pr"), 2)
    r.lit(", доля в мировом импорте " if p.get("flow") == "m" else ", доля в мировом экспорте ")
    r.pct(c(first, "part"), 2)
    r.lit(".")
    if len(known) > 1:
        widest = max(known, key=lambda i: c(i, "links"))
        r.lit(" Стран-поставщиков" if p.get("flow") == "m" else " Стран-покупателей")
        who = r.till(": ").removeprefix(" больше всего у ")
        tied = [F[c.rows[i]["id"]]["g"] for i in known if c(i, "links") == c(widest, "links")]
        need(who in tied, f"больше всего у {tied[0]}")
        r.exact(int(c(widest, "links")))
        r.lit(".")
    halted(r)


@own("dependence")
def dependence(r, t, c, p, F, me):
    # Правило отбора в тексте то же, что в настройках
    rule = "HHI больше 4 000" if p.get("variant") == "ec" else f"не меньше {p.get('n', 50)} %"
    need(rule in r.text.replace("\u202f", " "), f"в тексте нет правила «{rule}»")
    last = " Это показывает, где искать слабое место. Можно ли заменить поставщика, по торговле не видно."
    if t:
        parts = t.dim == "part"

        def ends(y, stop):
            k = [n for n, v in enumerate(y) if v == v]
            for m, n in enumerate(dict.fromkeys((k[0], k[-1]))):
                r.lit(", " if m else "")
                r.pct(y[n], 1)
                r.lit(f" в {t.labels[n]} году")
            r.lit(stop)

        r.lit("Какую часть ввоза")
        r.till(". ")
        rows = [("", [sum(v) for v in zip(*t.y)])] if parts else [(x["label"], y) for x, y in zip(t.rows, t.y) if any(v == v for v in y)]
        for n, (label, y) in enumerate(rows):
            if parts:
                r.lit(next(k for k, v in NAME.items() if v == t.rows[0]["country"]) + ": ")
            else:
                r.lit(f"{label}: ")
            ends(y, "." if n == len(rows) - 1 else "; ")
        if parts and len(t.rows) > 1:
            end = [y[-1] for y in t.y]
            need(all(v != v for v in end) or t.rows[0]["id"] == "other" or end[0] >= max(v for v, x in zip(end, t.rows) if x["id"] in CODE) - 1e-12, "первый поставщик не самый крупный")
            r.lit(f" Больше всего это товары из {F[t.rows[0]['id']]['g']}: ")
            ends(t.y[0], ".")
        return r.lit(last)
    lands = list(dict.fromkeys(x["country"] for x in c.rows))
    part = lambda test: (sum(test(n) for n in range(len(c))), sum(c(n, "part") for n in range(len(c)) if test(n)))
    if len(lands) > 1:
        r.lit("На товары, ")
        r.till(f"в {p['years'][1]} году пришлось: ")
        each = sorted(((iso, part(lambda n: c.rows[n]["country"] == iso)[1]) for iso in lands), key=lambda x: -x[1])
        for n, (iso, v) in enumerate(each):
            r.lit(", " if n else "")
            r.pct(v, 1)
            r.lit(" ввоза")
            r.till(F[iso]["g"])
        return r.lit("." + last)
    who = c.texts["who"]
    r.lit(f"В {p['years'][1]} году ")
    r.pct(part(lambda n: True)[1], 1)
    r.lit(" ввоза")
    r.till(f"{F[lands[0]]['g']} пришлось на товары, ")
    r.till(". Таких товаров ")
    r.exact(len(c))
    r.lit(".")
    by = sorted(((w, *part(lambda n: who[n] == w)) for w in dict.fromkeys(who)), key=lambda x: -x[2])
    if len(by) > 1:
        w, n, v = by[0]
        r.lit(f" По стоимости больше всего приходится на товары из {F[NAME[w]]['g'] if NAME.get(w) in F else next(flat(x['g']) for x in REF['countries'] if x['n'] == w)}: ")
        r.exact(n)
        r.lit(" товаров, ", " товара, ", " товар, ")
        r.pct(v, 1)
        r.till("ввоза")
        r.till(".")
    r.lit(" Самые крупные по стоимости: ")
    big = by_down(range(len(c)), lambda i: c(i, "v"))[:3]
    single = len(p.get("partner") or "") == 3
    for n, i in enumerate(big):
        item(r, c.rows[i], F, " (" if single else f" ({who[i]}, ")
        r.pct(c(i, "share"))
        r.opt(", но видны не все поставщики")
        r.lit(")." if n == len(big) - 1 else "); ")
    r.lit(last)


@own("iit")
def iit(r, t, c, p, F, me):
    if c:
        order = by_down(range(len(c)), lambda i: c(i, "two"))[:2]
        for n, i in enumerate(order):
            if not c(i, "two") > 0:
                continue
            r.lit(" Дальше " if n else "Больше всего встречной торговли в группе ")
            r.lit(f"«{c.rows[i]['label']}»: ")
            r.money(c(i, "two"))
            r.lit(" из ")
            r.money(c(i, "turn"))
            r.lit(", индекс ")
            r.pct(c(i, "gl"))
            r.lit(".")
        return
    sums: dict[str, list[float]] = {}
    for x, y in zip(t.rows, t.y):
        sums[x["country"]] = [a + b for a, b in zip(sums[x["country"]], y)] if x["country"] in sums else y
    ends = {iso: ((k := [n for n, v in enumerate(y) if v == v])[0], k[-1], y) for iso, y in sums.items() if any(v == v for v in y)}
    if not ends:
        return
    if len(ends) > 1:
        order = sorted(ends, key=lambda iso: -ends[iso][2][ends[iso][1]])
        for lead, iso in (("Больше всего встречной торговли", order[0]), (" Меньше всего", order[-1])):
            a, b, y = ends[iso]
            r.lit(lead)
            r.till(f"у {F[iso]['g']}: ")
            r.pct(y[b])
            r.lit(f" в {t.labels[b]} году")
            if r.opt(", было "):
                r.pct(y[a])
                r.lit(f" в {t.labels[a]}")
            r.lit(".")
        return halted(r)
    ((iso, (a, b, y)),) = ends.items()
    r.lit(f"В {t.labels[b]} году на встречную торговлю пришлось ")
    r.pct(y[b])
    r.lit(f" оборота {F[iso]['g']}")
    r.till(": ")
    r.lit("обе стороны продавали товары одних и тех же кодов." if y[b] > 0 else "каждый товар шёл только в одну сторону.")
    if r.opt(f" В {t.labels[a]} году "):
        need(a < b, "год тот же")
        r.pct(y[a])
        r.lit(".")
    if t.dim == "part" and y[b] > 0:
        at = {x["item"]: v[b] for x, v in zip(t.rows, t.y)}
        r.lit(" Похожие цены у ")
        r.pct(at["same"])
        r.lit(f" всего оборота. {next(k for k, v in NAME.items() if v == iso)} вывозит дороже, чем ввозит, у ")
        r.pct(at["high"])
        r.lit(", дешевле у ")
        r.pct(at["low"])
        r.lit(".")
    halted(r)


@own("margins")
def margins(r, t, c, p, F, me):
    if c:
        off = skipped(r, c.rows, *p["years"])
        fine = by_down([i for i in range(len(c)) if c(i, "share") == c(i, "share") and not off[i]], lambda i: c(i, "share"))
        for n, i in enumerate(dict.fromkeys((fine[0], fine[-1])) if fine else ()):
            r.lit((" " if n else "") + c.rows[i]["label"])
            for word, col in ((": вес на рынке ", "share"), (", ширина ", "dext"), (", глубина ", "dint")):
                r.lit(word)
                r.pct(c(i, col), plus=True)
            r.lit(".")
        return halted(r)
    wide = p.get("variant") != "int"
    digits, what = (0, "ширина") if wide else (2, "глубина")
    rows = {i: (k[0], k[-1]) for i in range(len(t.rows)) if (k := t.known(i))}
    if not rows:
        return
    top = max(rows, key=lambda i: t.y[i][rows[i][1]])
    who = t.rows[top]
    late = "" if rows[top][1] == len(t.labels) - 1 else t.labels[rows[top][1]]  # последнее известное число не за последний год
    if len(rows) == 1:
        r.lit(f"{capital(what)} экспорта {F[who['id']]['g']}{f' в {late} году' if late else ''}: ")
    elif wide:
        r.lit(f"Самый широкий набор товаров у {F[who['id']]['g']}: на них приходится ")
    else:
        r.lit(f"Больше всех внутри своих товаров занимает {who['label']}: ")
    r.pct(t.y[top][rows[top][1]], digits)
    r.lit("." if len(rows) == 1 else f"{' рынка' if wide else ' от экспорта остальных'}{f' ({late} год)' if late else ''}.")
    off = skipped(r, t.rows, t.labels[0], t.labels[-1])
    live = [i for i, (a, _) in rows.items() if not off[i] and t.y[i][a] > 0]
    if len(rows) > 1 and live:
        best = max(live, key=lambda i: t.y[i][rows[i][1]] / t.y[i][rows[i][0]])
        a, b = (t.y[best][k] for k in rows[best])
        if r.opt(f" Ни у кого {what} заметно не выросла."):
            need((b - a) * 100 < 10**-digits, f"выросла с {a:.4f} до {b:.4f}")
        else:
            r.lit(f" Сильнее всех {what} выросла у " if b > a else f" Ни у кого {what} не выросла, меньше всего снизилась у ")
            r.lit(f"{F[t.rows[best]['id']]['g']}: с ")
            r.pct(a, digits)
            r.lit(" до ")
            r.pct(b, digits)
            r.lit(".")
    halted(r)


@own("theil-parts")
def theil(r, t, c, p, F, me):
    if p.get("variant", "parts") != "parts" or len(t.rows) != 2:
        if len(t.rows) == 1:
            return table(r, t, me) if r.text else None
        live = by_down([i for i in range(len(t.rows)) if t.y[i][-1] == t.y[i][-1]], lambda i: t.y[i][-1])
        if len(live) < 2:
            return
        r.lit(f"В {p['years'][1]} году выше всех {t.rows[live[0]]['label']} (")
        r.num(t.y[live[0]][-1], 2)
        r.lit(f"), ниже всех {t.rows[live[-1]]['label']} (")
        r.num(t.y[live[-1]][-1], 2)
        return r.lit(").")
    k = t.known(0)
    if not k:
        return
    (ea, eb), (ia, ib) = ((y[k[0]], y[k[-1]]) for y in t.y)
    a, b = t.labels[k[0]], t.labels[k[-1]]
    r.lit(f"Индекс Тейла экспорта {F[me]['g']} ")
    if r.opt(f"в {b} году "):
        r.num(eb + ib, 2)
        r.lit(": ширина ")
        r.num(eb, 2)
        r.lit(", глубина ")
        r.num(ib, 2)
        r.lit(".")
        need(me in halted(r), "годы не сравнили без причины")
        return
    d, de, di = eb + ib - ea - ia, eb - ea, ib - ia
    if r.opt("почти не изменился: "):
        need(abs(d) < 0.01, f"изменение {d:.3f}")
        r.num(ea + ia, 2)
        r.lit(f" в {a} и ")
        r.num(eb + ib, 2)
        r.lit(f" в {b}. Ширина ")
    else:
        need(r.lit("вырос с ", "снизился с ").startswith("вырос") == (d > 0), "направление")
        r.num(ea + ia, 2)
        r.lit(f" в {a} до ")
        r.num(eb + ib, 2)
        r.lit(f" в {b}: экспорт стал {'сосредоточеннее' if d > 0 else 'разнообразнее'}. ")
        if de * di < 0:
            r.lit("Ширина и глубина менялись в разные стороны: ширина ")
        else:
            r.lit(f"Изменение в основном {'из-за числа товаров' if abs(de) > abs(di) else 'из-за перекоса между уже вывозимыми товарами'}: ширина ")
    for v, stop in ((de, ", глубина "), (di, ".")):
        m = re.match(r"\+?0(?=[,.] )|\+?0(?=\.$)", r.rest)
        if abs(v) < 0.005 and m:
            r.at += m.end()
        else:
            r.num(v, 2, plus=True)
        r.lit(stop)
