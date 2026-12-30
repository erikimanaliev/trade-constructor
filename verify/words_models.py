"""Выводы моделей: коэффициенты, проверки, главный текст. Используется в words.py."""

from __future__ import annotations

import math
import re

from words_core import Columns, Reader, Wrong, digits_of, flat, low, need

WEAK = " Значимо только на уровне 10 %."


def shift(r: Reader, log: float) -> None:
    """«больше на 35 %», «меньше в 2,4 раза» по сдвигу логарифма"""
    k = math.exp(log)
    need(r.lit("больше", "меньше") == ("больше" if log > 0 else "меньше"), f"направление: коэффициент {log:.4g}")
    if k >= 2 or k <= 0.5:
        r.lit(" в ")
        r.times(max(k, 1 / k), digits_of(max(k, 1 / k), 1))
    else:
        r.lit(" на ")
        v = abs(k - 1) * 100
        r.sig(v, 2 if v < 10 else 1)
        r.lit(" %")


def units(r: Reader, v: float, y: dict, dot: bool = True) -> None:
    """Величина сдвига в единицах объясняемой переменной"""
    a, u = abs(v), flat(y.get("unit") or "")
    if u == "тыс. $" or (u == "$" and a >= 1e6):
        a = a if u != "$" else a / 1e3
        m = re.search(r"трлн|млрд|млн|тыс\.", r.rest[:20])
        need(m, f"единица: «{r.rest[:40]}»")
        r.num(a / {"трлн": 1e9, "млрд": 1e6, "млн": 1e3, "тыс.": 1}[m[0]], 1 if a / {"трлн": 1e9, "млрд": 1e6, "млн": 1e3, "тыс.": 1}[m[0]] >= 100 else 2)
        return void(r.lit(f" {m[0]} $"))
    points = u.startswith("%") or u == "доля"
    r.sig(a * (100 if u == "доля" else 1))
    if points:
        r.lit(" п. п." if dot else " п. п")
    elif u and not u.startswith("$ "):
        r.lit(f" {u}")


def void(_=None) -> None:
    return None


def step(t: dict) -> str:
    return flat(t.get("step") or (f"на 1 (единица: {t['unit']})" if t.get("unit") else "на 1"))


def elastic(b: float) -> float:
    """Сколько процентов даёт рост переменной на 1 %"""
    return b if abs(b) < 5 else (1.01**b - 1) * 100


def ago(t: dict, data: str) -> str:
    n = t.get("lag")
    return "" if not n else f"{n} {('месяц' if n == 1 else 'мес.') if data == 'series' else ('год' if n == 1 else 'лет')} назад"


def named(t: dict, names: dict) -> str:
    return low(flat(names.get(t["v"]) or t.get("as") or t["label"]))


def coef(r: Reader, x: dict, y: dict, how: str, data: str, names: dict, tau: float | None) -> None:
    """Одна фраза о коэффициенте"""
    b, p, t = x["beta"], x["p"], x.get("term")
    if how == "fd" and t and not y.get("d") and not t.get("by"):  # метод сам берёт изменения, а коэффициент произведения тот же, что в уровнях
        t, y = {**t, "d": True}, {**y, "d": True}
    weak = lambda: r.lit(WEAK) if 0.05 <= p < 0.1 else None
    text = r.text
    if re.fullmatch(r"[^.]+ учтён отдельно и на остальные коэффициенты не влияет\.", text):
        r.at = len(text)
        return
    if text.startswith("Прошлых лет в модели несколько"):
        r.lit("Прошлых лет в модели несколько, поэтому коэффициент ")
        r.sig(b)
        r.lit(" (")
        r.p(p)
        r.till("Наибольший корень уравнения ")
        v, _ = r.raw()
        r.lit(" не меньше единицы: " if v >= 1 else " меньше единицы: ")
        r.at = len(text)
        return
    if text.startswith("Читается вместе с"):
        if "с квадратом" in text:
            r.lit("Читается вместе с квадратом этой же переменной.")
            return void(weak())  # при p выше 0,1 так сказано, только если форму подтверждают наклоны у краёв
        need(p < 0.1, "связь не доказана, а фраза об этом молчит")
        r.at = len(text)
        return
    if how == "fd" and text.startswith("Коэффициент "):
        r.lit("Коэффициент ")
        r.sig(b)
        r.lit(" (")
        r.p(p)
        r.till(" вычитает прошлый год ещё раз.")
        return
    if tau is not None:
        r.lit("Квантиль ")
        r.num(tau, 2)
        r.lit(": ")
    if tau is not None and "читается вместе" in text:
        r.lit("коэффициент ")
        r.sig(b)
        r.lit(" читается вместе с квадратом, логарифмом или произведением этой же переменной, а не сам по себе.")
        return void(weak())
    if p >= 0.1 and "Сам коэффициент при квадрате отдельно незначим" in text:
        need(t and t.get("sq") and "только на уровне 10 %" in text or "Кривая" in text, "форма без наклонов")
        r.till("отдельно незначим (")
        r.p(p)
        return void(r.lit("), но форму проверяют по наклонам у обоих краёв данных."))
    if p >= 0.1:
        r.lit("связь не доказана, коэффициент" if tau is not None else "Связь с прошлым годом не доказана: коэффициент" if how == "gmm" and "прошлым годом" in text else "Связь не доказана: коэффициент при «")
        if text[: r.at].endswith("«"):
            name = r.till("» нельзя отличить")
            need(not t or named(t, names)[:12].lower() in name.lower() or low(flat(t["label"]))[:12].lower() in name.lower(), f"другая переменная: {name}")
            r.lit(" от нуля (")
        else:
            r.lit(" нельзя отличить от нуля (")
        r.p(p)
        return void(r.lit(")."))
    need("не доказана:" not in text, f"p = {p:.4f}, а сказано «не доказана»")
    if how == "gmm" and re.match(r"Коэффициент|После роста|За год сохраняется", text):
        return past(r, x)
    if not t:
        raise Wrong("фраза о неизвестной переменной")
    if tau is not None:
        plain = not any(t.get(k) for k in ("sq", "by", "lag", "d")) and not y.get("d")
        if plain and t.get("dummy") and y.get("ln"):
            r.lit(f"если есть «{t['label']}», {low(y['label'])} ")
            shift(r, b)
            r.lit(" при прочих равных.")
        elif plain and t.get("dummy"):
            r.till("отличается на ")
            r.sig(b)
            r.lit(" при прочих равных.")
        elif plain and t.get("ln") and y.get("ln"):
            r.lit("если ")
            r.lit(low(t["label"]))
            r.lit(f" больше на 1 %, {low(y['label'])} {'больше' if b > 0 else 'меньше'} на ")
            r.sig(abs(b))
            r.lit(" % при прочих равных.")
        else:
            r.lit("коэффициент ")
            r.sig(b)
            r.lit(" при прочих равных.", ".")
        return void(weak())

    Y = low(flat(names.get(y["v"]) or y["label"]))
    relative = bool(y.get("ln")) or how == "ppml"
    during = "за месяц" if data == "series" else "за год"
    up = b > 0
    if t.get("sq") and not t.get("by"):
        return square(r, b, p, weak, t, Y)
    if by := t.get("by"):
        first = flat(x["label"]).split(" × ")[0] if any(t.get(k) for k in ("sq", "d", "lag")) else flat(t["label"])
        if by.get("sq") and any(by.get(k) for k in ("ln", "d", "lag")):
            r.lit(f"Коэффициент при «{first}» меняется вместе с «{flat(x['label']).split(' × ')[1]}»: чем это значение больше, тем коэффициент {'выше' if up else 'ниже'}.")
            return void(weak())
        if by.get("sq"):
            r.lit(f"Коэффициент при «{first}» меняется вместе с квадратом «{low(by['label'])}»: чем он больше, тем коэффициент {'выше' if up else 'ниже'}.")
            return void(weak())
        rate = by.get("d") and by.get("ln")
        if by.get("dummy") and not by.get("d"):
            r.lit(f"Когда выполняется «{by['label']}»")
        else:
            who = named(by, names) + (f" ({ago(by, data)})" if by.get("lag") else "")
            r.lit(f"Когда {who} ")
            r.lit(f"{during} меняется {'на 1 лог. п.' if rate else step(by)} больше" if by.get("d") else f"больше {'в 2,7 раза' if by.get('ln') else step(by)}")
        r.lit(f", коэффициент при «{first}» {'выше' if up else 'ниже'} на ")
        r.sig(abs(b * (0.01 if rate else 1 if by.get("ln") or by.get("dummy") else (by.get("size") or 1))), 3)
        r.lit(".")
        return void(weak())
    who = named(t, names) + (f" ({ago(t, data)})" if t.get("lag") else "")
    mean = "в среднем (геометрическом)" if y.get("ln") and how != "ppml" else "в среднем"
    then = f" Считается по состоянию {ago(t, data)}." if t.get("lag") else ""
    event = f"«{names['event']}»" if names.get("event") else "Событие"
    if t.get("dummy") and not t.get("d"):
        if y.get("d"):
            r.lit(event if t["v"] == "event" else f"«{t['label']}»")
            r.lit(f": изменение показателя «{Y}» {during} в среднем сдвигается на {'+' if up else '−'}")
            if relative:
                r.sig(abs(b) * 100)
                r.lit(" лог. п.")
            else:
                units(r, b, y)
                r.opt(".")
            r.lit(" Это сдвиг темпа, а не разовое изменение уровня." + then)
            return void(weak())
        if t["v"] == "event":
            r.lit(f"{event}: {Y}{dict(pairs=' выбранных пар', panel=' выбранных стран').get(data, '')} {mean} ")
        else:
            r.lit(f"{t.get('when') or 'Если есть «' + t['label'] + '»,'} {Y} {mean} ")
        if relative:
            shift(r, b)
        else:
            r.lit("больше на " if up else "меньше на ")
            units(r, b, y)
        r.lit((", чем было бы по модели без события." if t["v"] == "event" else " при прочих равных.") + then)
        return void(weak())
    size = t.get("size") or 1
    if t.get("d") or y.get("d"):
        grows = "растут" if f"{during} растут" in text else "растёт"
        r.lit(f"Если {who} {during + ' ' + grows if t.get('d') else 'больше'} {'на 1 %' if t.get('ln') else step(t)}, {Y} {during + ' ' if y.get('d') else ''}в среднем меняется на ")
        if relative:
            v = elastic(b) if t.get("ln") else (math.exp(b * size) - 1) * 100
            r.sig(v, plus=True)
            r.lit(" %.")
        else:
            r.lit("+" if up else "−")
            units(r, b * (math.log(1.01) if t.get("ln") else size), y, dot=False)
            r.lit(".")
        return void(weak())
    if t["v"] == "trend":
        r.lit(f"С каждым {'месяцем' if data == 'series' else 'годом'} {Y} в среднем ")
        if relative:
            shift(r, b)
        else:
            r.lit("больше на " if up else "меньше на ")
            units(r, b, y)
    else:
        r.lit(f"Если {who} больше {'на 1 %' if t.get('ln') and relative else 'на 10 %' if t.get('ln') else step(t)}, {Y} в среднем ")
        if relative and t.get("ln"):
            r.lit("больше на " if up else "меньше на ")
            r.sig(abs(elastic(b)))
            r.lit(" %")
        elif relative:
            shift(r, b * size)
        else:
            r.lit("больше на " if up else "меньше на ")
            units(r, b * (math.log(1.1) if t.get("ln") else size), y)
    r.lit(" при прочих равных.")
    weak()


def square(r: Reader, b: float, p: float, weak, t: dict, Y: str) -> None:
    text = r.text
    if any(t.get(k) for k in ("ln", "d", "lag")) and text.startswith("Здесь стоит только"):
        r.till("чем это значение больше, тем ")
        r.lit("выше " if b > 0 else "ниже ")
        r.lit(Y)
        r.till("Обычно вместе с квадратом ставят и саму переменную.")
        return void(weak())
    if text.startswith("Здесь стоит только квадрат"):
        r.till(f"чем больше «{low(t['label'])}» по модулю, тем ")
        r.lit("выше " if b > 0 else "ниже ")
        r.lit(Y)
        r.till("Обычно вместе с квадратом ставят и саму переменную.")
        return void(weak())
    if "перевёрнут" in text:
        need(b < 0, "перевёрнутая U при положительном квадрате")
    elif "форма U" in text or "как U" in text:
        need(b > 0, "форма U при отрицательном квадрате")
    if m := re.search(r"рост, потом снижение|снижение, потом рост", text):
        need(m[0].startswith("рост") == (b < 0), "порядок роста и снижения")
    if "Поворот примерно при " in text:
        r.till("Поворот примерно при ")
        at, _ = r.raw()
        r.till(": от ")
        lo, _ = r.raw()
        r.till(" до ")
        hi, _ = r.raw()
        need(lo <= at <= hi, "точка поворота вне своего интервала")
        if "Ниже этой точки" in r.rest:
            r.till("Ниже этой точки ")
            part, _ = r.raw()
            need(1 <= part <= 99, "доля наблюдений ниже точки")
    need(text.endswith(WEAK) == (0.05 <= p < 0.1), "оговорка про уровень 10 %")
    r.at = len(text)


def past(r: Reader, x: dict) -> None:
    """Влияние прошлого года: доля отклонения, которая остаётся"""
    b, (lo, hi) = x["beta"], x["ci"]
    if b >= 1 or b <= -1:
        r.lit("Коэффициент ")
        r.sig(b)
        return void(r.till(" не меньше единицы: отклонения со временем не затухают, и модель в таком виде не годится." if b > 0 else "модель в таком виде не годится."))
    if b <= 0:
        r.lit("После роста обычно идёт снижение: коэффициент при прошлом годе ")
        r.sig(b)
        return void(r.lit("."))
    r.lit("За год сохраняется примерно ")
    r.num(b * 100)
    r.lit(" % прошлого отклонения (95 %: от ")
    r.num(lo * 100)
    r.lit(" до ")
    r.num(hi * 100)
    r.lit(" %). ")
    if hi >= 1:
        return void(r.lit("Точность мала: нельзя исключить, что отклонения не исчезают совсем."))
    half = math.log(0.5) / math.log(b)
    r.lit("Половина его исчезает примерно за ")
    if half < 1:
        r.lit("год или быстрее.")
    else:
        r.num(half, 1)
        r.lit(" года.", " лет.")


# ---------- Проверки ----------

# Начало фразы и что о ней должно быть верно: p-value, статистика
SAID = [
    (r"Блуждание отклонений отвергается: они со временем исчезают", lambda p, s: p < 0.05),
    (r"Связаны с обратным знаком", lambda p, s: p < 0.05 and s < 0),
    (r"Связь не обнаружена", lambda p, s: p >= 0.05),
    (r"Связь не видна, хотя обычно она должна быть", lambda p, s: p >= 0.05),
    (r"Отвергается", lambda p, s: p < 0.05),
    (r"Не отвергается", lambda p, s: p >= 0.05),
    (r"Блуждание отвергается", lambda p, s: p < 0.05),
    (r"Остатки связаны с прошлым", lambda p, s: p < 0.05),
    (r"Связь не доказана: блуждание", lambda p, s: p >= 0.05),
    (r"Помогают", lambda p, s: p < 0.05),
    (r"Не доказано, что помогают", lambda p, s: p >= 0.05),
    (r"Связи с прошлым в ошибках не видно", lambda p, s: p >= 0.05),
    (r"В ошибках осталась связь", lambda p, s: p < 0.05),
    (r"Различие не доказано", lambda p, s: p >= 0.05),
    (r"Отличается: ", lambda p, s: p < 0.05),
    (r"Заметных (?:расхождений|отличий)", lambda p, s: p >= 0.05),
    (r"Расхождения были ещё до события|Показатель менялся ещё до события", lambda p, s: p < 0.05),
    (r"За годы до события необычного разрыва нет", lambda p, s: p >= 0.1),
    (r"Необычный разрыв есть и без события", lambda p, s: p < 0.1),
    (r"Проверка ничего не говорит: до \d{4} года двойник страну не повторяет\.$", lambda p, s: True),
    (r"Модель точнее|Простой прогноз точнее", lambda p, s: p < 0.05),
    (r"Вывод ненадёжен: с отдельной переменной для .+ p = (?:0,0[5-9]|0,[1-9])\d*, связь не видна\.$", lambda p, s: p < 0.05),
    (r"Система возвращается к равновесию", lambda p, s: abs(s) < 1),
    (r"Система не возвращается к равновесию", lambda p, s: abs(s) >= 1),
]


def test(r: Reader, t: dict, m: dict) -> None:
    text, p, s = r.text, t.get("p"), t.get("stat")
    said = False
    num = lambda v: math.nan if v is None else v
    for start, ok in SAID:
        if re.match(start, text):
            need(ok(num(p), num(s)), f"p = {p}, статистика {s}")
            said = True
            r.numbers += 1
    if t.get("ok") is False:
        need(not re.match(r"Не отвергается|Заметных", text), "проверка не пройдена, а фраза спокойная")
    for v in re.finditer(r"\((p [<=] [\d,]+)\)", text):
        inner = Reader(v[1])
        inner.p(num(p))
        r.numbers += 1
    if t["id"] == "bounds" or text.startswith("Границы на уровне"):
        at = {round(k["level"], 3): [] for k in t["crit"]}
        for k in t["crit"]:
            at[round(k["level"], 3)].append(k["value"])
        r.lit("Границы на уровне 5 %: ")
        lo, hi = sorted(at[0.05])
        r.sig(lo)
        r.lit(" и ")
        r.sig(hi)
        r.lit(". ")
        want = "F выше верхней" if s > hi else "F ниже нижней" if s < lo else "F между ними"
        need(r.rest.startswith(want), f"F = {s:.3f} при границах {lo:.3f} и {hi:.3f}, а стоит «{r.rest[:40]}»")
        need("связь не доказана" not in r.rest or s < lo, "вывод о связи")
        if m10 := re.search(rf"На уровне 10 % границы ([\d,]+) и ([\d,]+), ([^.:]+)", r.rest):
            a, b = sorted(at[0.1])
            Reader(m10[1]).sig(a)
            Reader(m10[2]).sig(b)
            need(("между" in m10[3]) == (a <= s <= b) and ("выше" not in m10[3] or s > b) and ("ниже" not in m10[3] or s < a), "вывод на уровне 10 %")
            r.numbers += 2
    if t["id"].startswith("same-"):
        pair = [x["beta"] for c in ends(m) for x in c["coefs"] if t["name"].startswith(x["label"] + ":")]
        r.lit("Отличается: ", "Различие не доказано: ")
        r.sig(pair[0])
        r.lit(" и ")
        r.sig(pair[1])
        r.lit(".")
    if re.fullmatch(r"dm\d+", t["id"]):
        accuracy(r, m, int(t["id"][2:]))
        a, b = (float(x.replace(",", ".")) for x in re.findall(r"\d+(?:,\d+)?", text)[:2])
        need(re.search(r"(?:Модель точнее|Простой прогноз точнее|Разница не доказана)\.$", text), "нет вывода о точности")
        said = True
        verdict = "точнее" if p is not None and p < 0.05 else None
        need(("Модель точнее." in text) == (verdict is not None and s < 0), f"p = {p}, t = {s}")
        need(("Простой прогноз точнее." in text) == (verdict is not None and s > 0), f"p = {p}, t = {s}")
        need("Модель точнее." not in text or a < b, "ошибка модели больше")
        r.numbers += 2
    if t["id"] == "loo":
        gaps = Columns(m["first"]).all("gap") + [m["paths"][1]["y"][-1]]
        r.till(" от ")
        for v, word in ((min(gaps), " до "), (max(gaps), None)):
            r.num(v, digits_of(v, 2 if abs(v) < 10 else 1), plus=True)
            r.opt(" %", " лог. п.", " п. п.")
            if word:
                r.lit(word)
        need(("меняет знак" in text) == (min(gaps) * max(gaps) < 0), "смена знака")
        said = True
    if t["id"] == "match":
        need(text.startswith("Двойник идёт рядом") == bool(t["ok"]) and (s <= 0.5 or not t["ok"]), f"ошибка подгонки {s}")
        said = True
    if t["id"] == "cover":
        inside = Columns(m["first"]).all("in95")
        lo, hi = min(inside) * 100, max(inside) * 100
        need(abs(lo - s) < 1e-9, f"наименьшая доля {s}, а в таблице точности {lo:.4g}")
        need(("Попали все месяцы" in text) == (lo == 100), f"наименьшая доля {lo:.4g}")
        if lo < 100:
            r.lit("Попало от ")
            r.num(lo)
            r.lit(" до ")
            r.num(hi)
            r.lit(" % месяцев")
        # Обещано 95 %. Если хотя бы на одном сроке попало меньше 85 %, промолчать об этом нельзя
        need(("Интервалы слишком узкие" in text) == (lo < 85), f"в интервал попало {lo:.4g} % месяцев")
        said = True
    if place := re.search(r"[Мм]есто (\d+) из (\d+)", text):
        need(abs(int(place[1]) / int(place[2]) - num(p)) < 1e-9, f"место {place[1]} из {place[2]}, а p = {p}")
        r.numbers += 2
        said = True
    need(said or t["id"].startswith("same-") or t.get("crit"), "такой фразы проверка не знает")
    need(not re.search(r"не не |(?<![Нн]е )доказан[аоы]?\b", text), "сказано «доказано»")
    r.at = len(text)


def accuracy(r: Reader, m: dict, h: int) -> None:
    """«Ошибка модели 6,5 %, простого прогноза 11,5 %»: оба числа из таблицы точности, простой прогноз взят лучший из двух"""
    t = m["first"]
    at = next(i for i, x in enumerate(t["rows"]) if x["id"] == str(h)) * len(t["cols"])
    row = dict(zip(t["cols"], t["y"][at : at + len(t["cols"])]))
    unit = dict(zip(t["cols"], t["units"]))["model"]
    label = "%" if unit["k"] == "percent" else unit.get("label") or ""
    for start, v in (("Ошибка модели ", row["model"]), (", простого прогноза ", min(row["last"], row["year"]))):
        r.lit(start)
        r.num(v, 1 if label == "%" else digits_of(v))
        if label:
            r.lit(f" {label}")


def ends(m: dict) -> tuple[dict, dict]:
    """Столбцы самого низкого и самого высокого квантиля"""
    q = sorted((c for c in m["cols"] if c.get("tau") is not None), key=lambda c: c["tau"])
    return (q[0], q[-1])


# ---------- Главный текст ----------


def lead(text: str, item: dict, forms: dict) -> int:
    """Одна фраза главного вывода. Возвращает, сколько чисел сверено"""
    m, p = item["model"], item["p"]
    text = flat(text)
    r = Reader(text)
    coefs = [x for c in m["cols"] for x in c["coefs"]]
    if any(x.get("say") and flat(x["say"]) == text for x in coefs):
        return 1  # сама фраза разобрана у коэффициента
    tests = {t["id"]: t for t in m["tests"]}
    shown = lambda s: any(near(s, x["beta"]) for x in coefs)
    if g := re.match(r"Это по последнему столбцу \(([^,]+)(?:, зависимая переменная «(.+)»)?\)\.", text):
        last = m["cols"][-1]
        need(g[1].startswith(flat(last["method"])), f"метод последнего столбца {last['method']}")
        need(not g[2] or g[2].lower() == flat(last["y"]).lower(), f"зависимая переменная последнего столбца {last['y']}")
        return 1
    if g := re.match(r"«(.+)»: читается вместе с", text):
        need(any(flat(x["label"]) == g[1] and flat(x.get("say") or "").lower().startswith("читается вместе") for x in coefs), "у коэффициента другая фраза")
        return 1
    if g := re.match(r"Без .+? сдвиг темпа показателя «.+» \S+.*?, а не ([+−]\S+) лог\. п\.$", text):
        need(any(reads(lambda q: q.sig(x["beta"] * 100, plus=True), g[1]) for x in coefs if x["p"] < 0.1), f"в столбцах нет сдвига {g[1]}")
        return 1
    if g := re.match(r"Без .+? оценка другая: .+? (больше|меньше) (на|в) .+?, а не ((?:больше|меньше) .+)\.$", text):
        need(any(reads(lambda q: shift(q, x["beta"]), g[3]) for x in coefs if x["p"] < 0.1), f"в столбцах нет оценки «{g[3]}»")
        return 1
    if g := re.match(rf"Без .+? коэффициент \S+ вместо (\S+)\.$", text):
        need(shown(g[1]), f"в столбцах нет коэффициента {g[1]}")
        return 1
    if g := re.match(r"Вывод держится на [^:]+: .+ связь не видна \(p = ([\d,]+)\)\.$", text):
        need(0.1 <= float(g[1].replace(",", ".")) <= 1, "связь не видна при малом p")
        need(any(x["p"] < 0.1 for x in coefs), "держаться нечему: значимых связей нет")
        return 1
    if g := re.match(rf"Вывод неустойчив: .+ связь видна(, но только на уровне 10 %)? \(коэффициент (\S+(?:\u202f\d+)*), p ([=<]) ([\d,]+)\)\.$", text):
        v = float(g[4].replace(",", "."))
        need(v < 0.1 and (v >= 0.05) == bool(g[1]), "уровень значимости")
        need(any(x["p"] >= 0.1 for x in coefs), "все связи и так видны")
        return 2
    if g := re.match(r"(Расхождения были ещё до события|Показатель менялся ещё до события) \((.+)\), поэтому", text):
        need(tests["pretrend"]["p"] < 0.05, "проверка до события пройдена")
        Reader(g[2]).p(tests["pretrend"]["p"])
        return 1
    if "до уровня модели" in text or "торговля не отстаёт от модели" in text:
        return gravity(r, m, p, forms)
    if "двойник" in text or (p.get("control") is not None and "place" in tests):
        return twin(r, m, tests, p)
    if "квантил" in text:
        return quantiles(r, m)
    if "dm12" in tests:
        return forecast(r, m, tests)
    if any(k.startswith("gr") for k in tests):
        return granger(text, tests)
    if "олгосрочн" in text or "отклонения от этой связи" in text:
        return together(text, tests, m, p)
    raise Wrong("такой фразы проверка не знает")


def near(shown: str, truth: float) -> bool:
    return reads(lambda q: q.sig(truth), shown)


def reads(f, text: str) -> bool:
    q = Reader(text)
    try:
        f(q)
        return not q.rest
    except Wrong:
        return False


def gravity(r: Reader, m: dict, p: dict, forms: dict) -> int:
    me = p["focus"][0]
    c = Columns(m["gaps"])
    gap, ratio = c.cols[2], c.cols[3]
    short = [i for i in range(len(c)) if c(i, gap) < 0 and c(i, ratio) < 0.9]
    if not short:
        r.lit(f"{forms[me]['n']}: ни с одним крупным партнёром торговля не отстаёт от модели больше чем на 10 %.")
        return 1
    short.sort(key=lambda i: c(i, gap))
    r.lit("Больше всего до уровня модели в ")
    r.year(p["years"][1] if "years" in p else int(re.search(r"\d{4}", r.rest)[0]))
    r.lit(" году не хватало ")
    for n, i in enumerate(short[:3]):
        row = c.rows[i]
        r.lit("" if not n else " и " if n == len(short[:3]) - 1 else ", ")
        r.lit(f"экспорту {flat(forms[row['item']]['to'])}" if row["country"] == me else f"импорту из {flat(forms[row['country']]['g'])}")
        r.lit(" (")
        units(r, c(i, gap), {"unit": "тыс. $"})
        r.lit(")")
    r.lit(".")
    r.done()
    return r.numbers


def twin(r: Reader, m: dict, tests: dict, p: dict) -> int:
    """Синтетический контроль: разрыв берётся с графика, место из проверки"""
    y = p["cols"][0]["y"]
    relative = y.get("ln") and not y.get("d")
    gap = m["paths"][1]
    after = [k for k, x in enumerate(gap["x"]) if int(x) >= int(gap["mark"])]
    log = lambda v: math.log1p(v / 100)
    place, unusual = tests["place"], re.match(r"Разрыв необычный: (?:ни одна из (\d+)|так же сильно от своих двойников отошли только (\d+) \S+ из (\d+))", r.text)
    if g := re.match(r"«.+», .+, (\d{4}) год: ", r.text):
        need(g[1] == gap["x"][-1], "последний год")
        r.at = g.end()
        if relative:
            shift(r, log(gap["y"][-1]))
        else:
            need(r.lit("больше на ", "меньше на ").startswith("больше") == (gap["y"][-1] > 0), "направление")
            r.sig(gap["y"][-1] if gap["y"][-1] > 0 else -gap["y"][-1])
        r.till(", чем у двойника, собранного из других стран.")
        return r.numbers + 1
    if g := re.match(r"В среднем(?: \(геометрическом\))? за (\d{4})–(\d{4}) годы ", r.text):
        need([g[1], g[2]] == [gap["x"][after[0]], gap["x"][-1]], "годы после события")
        need(all(gap["y"][k] >= 0 for k in after) or all(gap["y"][k] <= 0 for k in after), "разрыв менял знак")
        r.at = g.end()
        if relative:
            shift(r, sum(log(gap["y"][k]) for k in after) / len(after))
        else:
            need(r.lit("больше на ", "меньше на ").startswith("больше") == (sum(gap["y"][k] for k in after) > 0), "направление")
            r.sig(abs(sum(gap["y"][k] for k in after) / len(after)))
        return r.numbers + 2
    if re.match(r"За [\d–]+ годы разрыв менял знак", r.text):
        need(any(gap["y"][k] > 0 for k in after) and any(gap["y"][k] < 0 for k in after), "знак не менялся")
        return 1
    if unusual or r.text.startswith("Но влияние события не доказано"):
        need((place["p"] <= 0.1) == bool(unusual), f"p = {place['p']}")
        n = re.search(r"из (\d+)", r.text)
        first = re.search(r"отошли(?: только)? (\d+)", r.text)
        worse = int(first[1]) if first else 0
        need(abs((worse + 1) / (int(n[1]) + 1) - place["p"]) < 1e-9, f"{worse} из {n[1]}, а p = {place['p']}")
        Reader(re.search(r"p [<=] [\d,]+", r.text)[0]).p(place["p"])
        return 3
    if r.text.startswith("Однако похожий разрыв появляется"):
        need(tests["time"]["p"] < 0.1, "до события разрыва нет")
        return 1
    if r.text.startswith("Двойник плохо повторяет"):
        need(tests["match"]["ok"] is False and tests["match"]["stat"] > 0.1, "подгонка хорошая")
        return 1
    raise Wrong("такой фразы проверка не знает")


def quantiles(r: Reader, m: dict) -> int:
    lo, hi = ends(m)
    pair = {flat(x["label"]): (y["beta"], x["beta"]) for x in hi["coefs"] for y in lo["coefs"] if x["label"] == y["label"]}
    ps = {flat(t["name"]).split(": квантили")[0]: t["p"] for t in m["tests"] if t["id"].startswith("same-")}
    if g := re.match(r"«(.+?)»: коэффициент ", r.text):
        a, b = pair[g[1]]
        r.at = g.end()
        r.sig(a)
        r.lit(" на квантиле ")
        r.num(lo["tau"], 2)
        r.lit(" и ")
        r.sig(b)
        r.lit(" на квантиле ")
        r.num(hi["tau"], 2)
        r.lit(", различие значимо (" if ps[g[1]] < 0.05 else ". Доказать, что они разные, нельзя (")
        r.p(ps[g[1]])
        r.lit(").")
        return r.numbers
    if r.text.startswith("Различается на разных квантилях"):
        found = re.findall(r"«(.+?)» \((\S+) и (\S+?)\)", r.text)
        need(found, "никто не назван")
        for name, a, b in found:
            need(ps[name] < 0.05, f"{name}: p = {ps[name]:.3f}")
            need(near(a, pair[name][0]) and near(b, pair[name][1]), f"{name}: {pair[name]}")
        return 2 * len(found)
    raise Wrong("такой фразы проверка не знает")


def naive(m: dict, h: int) -> str:
    """Какой из двух простых прогнозов на этом сроке ошибся меньше"""
    last, year = (next(v for x, v in zip(m["first"]["rows"], Columns(m["first"]).all(k)) if x["id"] == str(h)) for k in ("last", "year"))
    return "если повторить последний месяц" if last <= year else "если повторить тот же месяц год назад"


def forecast(r: Reader, m: dict, tests: dict) -> int:
    """Прогноз: какие сроки названы точными, ошибки из проверок, сам прогноз с графика"""
    dm = {int(k[2:]): t for k, t in tests.items() if re.fullmatch(r"dm\d+", k)}
    good = lambda t: t["p"] is not None and t["p"] < 0.05
    better, worse = ([h for h, t in dm.items() if good(t) and (t["stat"] < 0) == s] for s in (True, False))
    unclear = [h for h in dm if h not in better and h not in worse]
    size = r"[\d,]+(?: (?:тыс\.|млн|млрд|трлн))?(?: (?:п\. п\.|[^\s,.]+))?"
    errors = lambda h: re.findall(rf"(?:модели|прогноза) ({size})", flat(dm[h]["say"]))
    hs = lambda s: [int(x) for x in re.findall(r"\d+", s)]
    if g := re.match(r"Модель точнее простого прогноза на (.+?) месяц\S* вперёд: ошибка (.+?)(?:, если .+)?\.$", r.text):
        need(hs(g[1]) == better, f"точнее на {better}")
        need("если повторить" not in r.text or (len(better) == 1 and naive(m, better[0]) in r.text), "повторить надо другой месяц")
        need(re.findall(rf"({size}) против ({size})", g[2]) == [tuple(errors(h)) for h in better], f"ошибки {[errors(h) for h in better]}")
        return 3 * len(better)
    if r.text.startswith("Не доказано, что модель точнее"):
        need(not better, f"точнее на {better}")
        need(naive(m, 1) in r.text, "повторить надо другой месяц")
        need(all(e in r.text for e in errors(1)), f"ошибки {errors(1)}")
        return 2
    if g := re.match(r"На (.+?) месяц\S* вперёд преимущество не доказано(.*)$", r.text):
        need(hs(g[1]) == unclear, f"не доказано на {unclear}")
        need(not g[2].strip(".") or all(e in g[2] for e in errors(12)), f"ошибки {errors(12)}")
        return len(unclear) + 2
    if g := re.match(r"На (.+?) месяц\S* вперёд модель даже хуже", r.text):
        need(hs(g[1]) == worse, f"хуже на {worse}")
        return len(worse)
    if g := re.match(r"На (\S+) (\d{4}) года, через 12 месяцев после последних данных \((\S+) (\d{4}) года\): ", r.text):
        path = m["paths"][0]
        need(path["x"][-1][:4] == g[2] and g[1] == g[3] and int(g[4]) + 1 == int(g[2]), "месяц прогноза")
        r.at = g.end()
        v, _ = r.raw()
        r.till("интервал от ")
        d = lambda x: 1 if abs(x) >= 10 else None
        for word, truth in (("lo", path["lo"][-1]), ("hi", path["hi"][-1])):
            r.num(truth, d(truth) if d(truth) is not None else digits_of(truth))
            r.lit(" до " if word == "lo" else ".")
        need(path["lo"][-1] < v < path["hi"][-1], "прогноз вне интервала")
        also = [x for a in path.get("also") or [] if a["y"] and a["y"][-1] is not None for x in [a["y"][-1]]]
        need(not also or any(abs(v - x) < 0.06 * max(1, abs(x) / 10) for x in also), f"прогноз на графике {also}")
        return r.numbers + 3
    raise Wrong("такой фразы проверка не знает")


def granger(text: str, tests: dict) -> int:
    """Причинность по Грейнджеру: каждая названная связь должна пройти свою проверку"""
    n = 0
    first = lambda s: low(flat(s))
    links = {tuple(map(first, t["name"].split(" → "))): t for k, t in tests.items() if k.startswith("gr")}
    if g := re.match(r"Связь «прошлые значения (.+) → (.+)» не подтверждается: (.+) (p = [\d,]+)\.$", text):
        t = links[(first(g[1]), first(g[2]))]
        need(t["p"] < 0.05 and g[4] in flat(t["say"]) and float(g[4][4:].replace(",", ".")) >= 0.05, "проверка без этих месяцев")
        return 2
    if text.startswith("Не доказано, что прошлые значения других рядов помогают предсказать "):
        to = first(re.search(r"предсказать «(.+)»\.", text)[1])
        need(not any(b == to and flat(t["say"]).startswith("Помогают") for (_, b), t in links.items()), "есть ряд, который помогает")
        return 1
    g = re.match(r"(?:Есть и обратная связь: прошлые|Видна только обратная связь: прошлые|Прошлые) значения (.+) помогают предсказать (.+)\.$", text)
    need(g, "такой фразы проверка не знает")
    for a in re.findall(r"«(.+?)»(?=,| и |$)", g[1]):
        for b in re.findall(r"«(.+?)»(?=,| и |$)", g[2]):
            t = links[(first(a), first(b))]
            need(t["p"] < 0.05 and flat(t["say"]).startswith("Помогают"), f"{a} → {b}: p = {t['p']:.3f}")
            n += 1
    need(n, "никто не назван")
    return n


def together(text: str, tests: dict, m: dict, p: dict) -> int:
    """Долгосрочная связь: сколько проверок её видят, какие из них здесь годятся и как быстро исчезает отклонение"""
    if g := re.match(r"За месяц исчезает примерно (\d+) % отклонения от этой связи\.$", text):
        speed = m["cols"][-1]["speed"]
        need(-1 < speed < 0, f"скорость возврата {speed:.3g}: отклонения не исчезают")
        Reader(g[1]).num(-100 * speed)
        return 1
    edge = lambda t: max(v["value"] for v in t["crit"] if round(v["level"], 3) == 0.05)
    series = 1 + sum(x["v"] not in ("trend", "season") for x in p["cols"][0]["x"])
    # Йохансен: связей столько, сколько проверок подряд отвергнуто. Если отвергнуты все, ряды просто не блуждают
    rank = 0
    while (t := tests.get(f"jo{rank}")) and t["stat"] > edge(t):
        rank += 1
    bounds = tests["bounds"]
    seen = {"eg": tests["eg"]["p"] < 0.05, "jo": 0 < rank < series, "bounds": bounds["stat"] > edge(bounds) and not re.search("не подтверждена|не считается", bounds["say"])}
    # Два теста рассчитаны только на блуждающие ряды. Подходят они или нет, сказано у каждого, и оба раза одинаково
    unfit = {k for k in ("eg", "jo0") if "здесь не учитывается" in tests[k]["say"]}
    need(len(unfit) != 1, "один из двух тестов подходит, а другой нет")
    votes = sum(seen.values()) if not unfit else int(seen["bounds"])
    if g := re.match(r"Долгосрочная связь не подтверждена: её вид(?:ит|ят) (\d) тест\w*, но «.+» блужда(?:ет|ют) даже в изменениях", text):
        need(int(g[1]) == votes, f"связь видят проверок: {votes}")
        return 1
    if text.startswith("Долгосрочная связь есть по тесту границ: "):
        need(unfit and seen["bounds"], "тест границ связи не видит, или подходят и другие тесты")
    elif text.startswith("Долгосрочная связь не доказана: тест границ, единственный подходящий"):
        need(unfit and not seen["bounds"], "тест границ связь видит, или подходят и другие тесты")
    elif re.match(r"Долгосрочная связь есть: .+ не расходятся надолго, это видят все три теста\.$", text):
        need(not unfit and votes == 3, f"связь видят проверок: {votes} из 3")
    elif g := re.match(r"Долгосрочная связь под вопросом: её (?:видит|видят) (\d) из трёх тестов\.$", text):
        need(not unfit and int(g[1]) == votes and votes < 3, f"связь видят проверок: {votes}")
    elif text.startswith("Долгосрочная связь не доказана: ни один из трёх тестов не нашёл её"):
        need(not unfit and not votes, f"связь видят проверок: {votes}")
    elif text.startswith("Искать долгосрочную связь здесь не с чем: "):
        need(unfit and not m["cols"], "тесты подходят, а сказано, что искать не с чем")
    else:
        raise Wrong("такой фразы проверка не знает")
    # Без подтверждённой связи её коэффициенты не показывают
    need(bool(votes) or not m["cols"], "связи нет, а её коэффициенты показаны")
    return 1


# Что обещают готовые модели в своём описании: (столбец, начало подписи, условие)
def promised(item: dict) -> str | None:
    m, key = item["model"], item["key"].removeprefix("готовый:")
    cols = m["cols"]
    if key == "diversification-curve":
        for c in cols:
            for x in c["coefs"]:
                if (x.get("term") or {}).get("sq") and x["p"] < 0.1:
                    return f"сайт пишет, что изгиб не доказан, а в столбце {c['title']} p = {x['p']:.3f}"
    if key == "china-to-cis":
        x = next((x for x in cols[-1]["coefs"] if (x.get("term") or {}).get("v") == "event"), None)
        if x and not (x["beta"] > 0 and x["p"] < 0.05):
            return f"сайт пишет, что поставки выросли сильнее, а в последнем столбце {x['beta']:.3f} при p = {x['p']:.3f}"
    if key == "import-forecast":
        t = next(t for t in m["tests"] if t["id"] == "dm12")
        if t["p"] < 0.05 and t["stat"] < 0:
            return "сайт пишет, что на 12 месяцев модель не точнее повторения, а проверка говорит обратное"
    return None


def model(item: dict, forms: dict) -> list[tuple[str, int, str | None]]:
    m, p = item["model"], item["p"]
    names = {"event": flat(p["event"]["label"])} if (p.get("event") or {}).get("label") else {}
    out = []

    def tried(text: str, f) -> None:
        r = Reader(text)
        try:
            n = f(r)
            if n is None:
                r.done()
            out.append((text, r.numbers or n or 1, None))
        except Wrong as e:
            out.append((text, r.numbers, str(e)))
        except (AttributeError, KeyError, IndexError, StopIteration, TypeError, ValueError) as e:
            out.append((text, 0, f"фраза не разобрана: {type(e).__name__} {e}"))

    for c in m["cols"]:
        for x in c["coefs"]:
            if x.get("say"):
                tried(x["say"], lambda r, c=c, x=x: coef(r, x, c["yterm"], c["how"], p["data"], names, c.get("tau") if c["how"] == "qr" else None))
    for t in m["tests"]:
        if t.get("say"):
            tried(t["say"], lambda r, t=t: test(r, t, m))
    for s in item.get("say") or []:
        tried(s, lambda r, s=s: lead(s, item, forms))
    if why := promised(item):
        out.append((item["key"], 0, why))
    return out
