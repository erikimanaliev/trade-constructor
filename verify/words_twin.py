"""Английская фраза говорит то же, что русская: те же числа с теми же единицами, те же страны, показатели и группы на тех же местах.

Названия берутся из самих ответов сайта: рядом стоят русская и английская подпись одной страны или одной переменной. Поэтому
перестановка двух стран, подмена «инвестиций» «инфляцией» или процентов долларами видна, даже когда все числа на месте.
"""

from __future__ import annotations

import re
from collections import Counter

from words_core import flat, need

SCALE = {"тыс.": 3, "млн": 6, "млрд": 9, "трлн": 12, "thousand": 3, "mn": 6, "bn": 9, "tn": 12, "million": 6, "billion": 9, "trillion": 12}
RU_NUMBER = re.compile(r"(?<![\d,])(\d{1,3}(?:\u202f\d{3})+(?:,\d+)?|\d+(?:,\d+)?)(?: (тыс\.|млн|млрд|трлн))?(?: ?(%|п\. п\.|процентн\w+ пункт\w*|лог\. п\.|\$|₽|¥|раза?\b|т\b|чел\.))?")
EN_NUMBER = re.compile(r"([$₽¥])?(?<![\d.,])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?: (thousand|million|billion|trillion|mn|bn|tn)\b)?(?: ?(%|pp\b|percentage points?|log points?|times\b|t\b|people\b|[$₽¥](?!\d)))?")
UNIT = {"п. п.": "pp", "percentage point": "pp", "percentage points": "pp", "лог. п.": "lp", "log point": "lp", "log points": "lp", "раз": "times", "раза": "times", "чел.": "people", "т": "t"}
# «в 1 месяц» и «a month», «трёх лет» и «3 years»: единица и малые числа без единиц измерения бывают словом
SMALL = {"1", "2", "3", "5", "10"}


def amounts(s: str, en: bool) -> list[tuple[str, int, str]]:
    """Числа фразы по порядку: величина, приставка, единица"""
    s = flat(s)
    if en:
        return [(m[2].replace(",", ""), SCALE.get(m[3] or "", 0), UNIT.get(u := m[1] or m[4] or "", u)) for m in EN_NUMBER.finditer(s)]
    s = re.sub(r"(\d)-процентн", r"\1 % ", s.replace(" 000 пунктов", "\u202f000 пунктов"))
    return [(m[1].replace("\u202f", "").replace(",", "."), SCALE.get(m[2] or "", 0), "pp" if (u := m[3] or "").startswith("процентн") else UNIT.get(u, u)) for m in RU_NUMBER.finditer(s)]


def units(ru: str, en: str) -> None:
    a, b = ([x for x in v if x[0] not in SMALL or x[1] or x[2]] for v in (amounts(ru, False), amounts(en, True)))
    lost, extra = list((Counter(a) - Counter(b)).elements()), list((Counter(b) - Counter(a)).elements())
    need(not lost and not extra, f"числа или единицы разные: {lost[:4]} и {extra[:4]}")
    # «к декабрю 2024 года снижение на 12 %» и «down by 12% on December 2024»: год и величина могут меняться местами, но не годы и не величины между собой
    year = lambda x: x[1:] == (0, "") and re.fullmatch(r"(?:19|20)\d\d", x[0]) is not None
    for f in (year, lambda x: not year(x)):
        need([x for x in a if f(x)] == [x for x in b if f(x)], "числа стоят в другом порядке")


# Слова о том, про кого фраза: слева русские, справа английские. Число упоминаний обязано совпасть
GROUPS = [
    ("выбранные", r"\bвыбран", r"\b(?:selected|chosen?|chose)\b"),
    ("экспорт", r"\b(?:экспорт|вывоз)", r"(?<!re-)\bexport"),
    ("импорт", r"\b(?:импорт|ввоз)", r"\bimport"),
    ("доля", r"\bдол[яиюе]\b|\bдолей\b", r"\bshares?\b(?! the)"),
]


def groups(ru: str, en: str) -> None:
    en = en.replace("country–product pair", "")
    for name, r, e in GROUPS:
        need(len(re.findall(r, ru, re.I)) == len(re.findall(e, en, re.I)), f"слово «{name}» есть только в одном языке")


class Names:
    """Страны, переменные и подписи в кавычках под русскими и английскими именами"""

    def __init__(self, ru: dict, en: dict):
        self.places: tuple[dict, dict] = ({}, {})
        self.things: tuple[dict, dict] = ({}, {})
        self.titles: dict[str, set[str]] = {}
        for i, f in ru["forms"].items():
            for out, forms in zip(self.places, (f, en["forms"][i])):
                for x in forms.values():
                    self.put(out, flat(x), re.sub(r"^[ug]:", "", i))
        for x, y in zip(ru["items"], en["items"]):
            for k in ("table", "columns"):
                self.title((x.get(k) or {}).get("rows"), (y.get(k) or {}).get("rows"))
            if not x.get("model") or not y.get("model"):
                continue
            self.title([{"label": t["name"]} for t in x["model"]["tests"]], [{"label": t["name"]} for t in y["model"]["tests"]])
            for c, d in zip(x["model"]["cols"], y["model"]["cols"]):
                self.title(c["coefs"], d["coefs"])
                for t, u in [(c.get("yterm"), d.get("yterm")), *((p.get("term"), q.get("term")) for p, q in zip(c["coefs"], d["coefs"]))]:
                    while t and u and t["v"] == u["v"] != "event":  # Событие называет сам человек
                        for k in ("label", "as", "when"):
                            if t.get(k) and u.get(k):
                                self.put(self.things[0], flat(t[k]).lower().strip(" ,"), t["v"])
                                self.put(self.things[1], flat(u[k]).lower().strip(" ,"), t["v"])
                        t, u = t.get("by"), u.get("by")
        self.find = [[self.pattern(names) for names in pair] for pair in (self.places, self.things)]
        self.loose = [re.compile(f.pattern, re.I) for f in self.find[1]]

    @staticmethod
    def put(out: dict, name: str, i: str) -> None:
        for x in {name, re.sub(r"^(?:со? |the |with (?:the )?|to (?:the )?)", "", name)}:
            out.setdefault(x, i)

    def title(self, a: list | None, b: list | None) -> None:
        for x, y in zip(a or [], b or []):
            if x.get("label") and y.get("label"):
                self.titles.setdefault(flat(x["label"]).lower(), set()).add(flat(y["label"]).lower())

    @staticmethod
    def pattern(names: dict) -> re.Pattern:
        return re.compile(r"(?<![\w-])(?:" + "|".join(sorted(map(re.escape, names), key=len, reverse=True)) + r")(?![\w-])" if names else r"(?!)")

    def compare(self, ru: str, en: str, model: bool = False) -> None:
        """model: фраза о коэффициенте или вывод модели, в ней должны совпасть и названия переменных"""
        ru, en = flat(ru), flat(en)
        a, b = re.findall(r"«([^«»]+)»", ru), re.findall(r"“([^“”]+)”", en)
        if len(a) == len(b):
            for x, y in zip(a, b):
                known = self.titles.get(x.lower())
                need(not known or y.lower() in known, f"«{x}» по-английски «{y}»")
        # Сначала переменные: «импорт товаров России» это название показателя, а не упоминание страны
        for kind in (1, 0) if model else (0,):
            if kind:
                keep_ru, keep_en = ru, en
                ru, en = ru.lower().replace("со временем", ""), en.lower().replace("over time", "")
            else:
                ru, en = re.sub(r"(доллар\w*) США", r"\1", ru), re.sub(r"\bUS dollar|\bBrazil nut", "", en)
            seen = []
            for s, names, find in zip((ru, en), (self.places, self.things)[kind], self.find[kind]):
                # Кто назван и какое число стоит сразу за ним
                seen.append([(names[m[0]], re.match(r"(?:\W{0,3}([\d–]+))?", s[m.end() :])[1]) for m in find.finditer(s)])
            a, b = ([x for x, _ in v] for v in seen)
            left, right = Counter(a), Counter(b)
            need(left == right, f"названы разные {('страны', 'показатели')[kind]}: {dict(left - right)} и {dict(right - left)}")
            # Равные по величине страны каждый язык ставит по своему алфавиту. Тогда число рядом с каждой обязано остаться её собственным
            need(a == b or sorted(map(str, seen[0])) == sorted(map(str, seen[1])), f"{('страны', 'показатели')[kind]} стоят в другом порядке")
