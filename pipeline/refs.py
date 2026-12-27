"""Справочники для сайта: страны, группы, товары.

Русские названия товаров взяты из Единой ТН ВЭД СНГ (редакция на основе ГС 2022).
BACI идёт в кодах ГС 2012, поэтому 249 субпозиций, которых в новой редакции нет, переведены вручную
и помечены полем own. Короткие имена для графиков составлены нами.

Длинный ряд BACI идёт в кодах ГС 1992. В нём есть 34 позиции, которых позже не стало, их имена лежат в headings_old.csv.
"""
from __future__ import annotations

import csv
import re

from common import DATA, REFS, write_json

GENERIC = re.compile(r"^(проч(ие|ая|ее|ий|его|их)|другие|другой|другая)$", re.I)


def rows(name: str) -> list[dict]:
    with open(REFS / name, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def cap(s: str) -> str:
    return s[:1].upper() + s[1:]


def shorten(name: str, limit: int = 62) -> str:
    """Короткое имя позиции для подписей: первая смысловая часть официального названия."""
    s = name.split(";")[0].strip()
    if len(s) > limit:
        s = re.sub(r"\s*\([^()]*\)", "", s).strip()
    s = re.sub(r",?\s*(в другом месте не поименованн\w+|не поименованн\w+).*$", "", s)
    s = re.sub(r",?\s*кроме (товаров |изделий |аппаратуры |указанн\w+ )?товарн.*$", "", s)
    while len(s) > limit and "," in s:
        s = s.rsplit(",", 1)[0].strip()
    s = re.sub(r"\s+(товарной позиции|товарных позиций)\s.*$", "", s)
    return cap(s.strip(" ,:"))


def full_name(own: str, parents: list[str], head: str) -> str:
    """Имя субпозиции, понятное отдельно от дерева."""
    keep = [p for p in parents if not GENERIC.match(p)]
    if GENERIC.match(own) and not keep:
        return f"{head}: прочее"
    parts = keep + ([] if GENERIC.match(own) and not keep else [own])
    return cap(": ".join(parts))


def build() -> None:
    import json

    groups = json.loads((REFS / "groups.json").read_text(encoding="utf-8"))
    countries = [
        {"c": int(r["code"]), "i": r["iso3"], "n": r["name"], "g": r["gen"], "w": r["with"], "e": r["name_en"]}
        for r in rows("countries.csv")
    ]
    known = {c["i"] for c in countries}
    for g in groups["groups"]:
        assert set(g["members"]) <= known, g["id"]
    write_json(DATA / "refs" / "countries.json", {"countries": countries, **groups})

    chapters = rows("chapters.csv")
    official = {r["code"]: r["name"] for r in rows("headings_extra.csv")}
    six: dict[str, tuple[str, list[str], bool]] = {}
    for r in rows("tnved2022.csv"):
        if len(r["code"]) == 4:
            official[r["code"]] = r["name"]
        else:
            six[r["code"]] = (r["name"], [p for p in r["parents"].split(" / ") if p], False)
    # Данные стоят в кодах HS2012, а справочник названий 2022 года: в нём из нескольких позиций вынесены товары, которым тогда завели новые
    for r in rows("hs12_names.csv"):
        if len(r["code"]) == 4:
            official[r["code"]] = r["name"]
        else:
            six[r["code"]] = (r["name"], [], False)
    for r in rows("hs6_extra.csv"):
        six[r["code"]] = (r["name"], [], True)
    hand = {r["code"]: r["name"] for r in rows("headings_short.csv")}

    codes = [r["code"] for r in rows("hs12_codes.csv")]
    heads = sorted({c[:4] for c in codes})
    assert not [h for h in heads if h not in official], "нет названий позиций"
    assert not [c for c in codes if c not in six], "нет названий субпозиций"
    later = re.compile(r"\b(2404|3827|8485|8524|8549|8806)\b")
    assert not [c for c in [*heads, *codes] if later.search(official[c] if len(c) == 4 else " ".join([six[c][0], *six[c][1]]))], "в названии стоит позиция, которой в HS2012 нет"

    codes92 = [r["code"] for r in rows("hs92_codes.csv")]
    heads92 = sorted({c[:4] for c in codes92})
    old = {r["code"]: r["name"] for r in rows("headings_old.csv")}
    assert set(old) == set(heads92) - set(heads), "имена нужны ровно тем позициям 1992 года, которых нет в 2012-м"

    def tails(all_codes: list[str], head: str) -> str:
        return "".join(sorted(c[4:] for c in all_codes if c[:4] == head))

    def broad(ch: int) -> str:
        for b in groups["broad"]:
            if ch in b.get("chapters", []) or b.get("from", 99) <= ch <= b.get("to", -1):
                return b["id"]
        raise KeyError(ch)

    short = {h: hand.get(h) or shorten(official[h]) for h in heads}
    write_json(
        DATA / "refs" / "products.json",
        {
            "chapters": [[c["code"], c["name"], broad(int(c["code"]))] for c in chapters],
            # третьим идут последние две цифры всех кодов позиции подряд: по ним считают, сколько в справочнике товаров
            "headings": [[h, short[h], tails(codes, h)] for h in heads],
            # то же для кодов 1992 года. Имя есть только у позиций, которых в кодах 2012 года уже нет
            "long": [[h, old.get(h, ""), tails(codes92, h)] for h in heads92],
        },
    )
    for ch in chapters:
        cc = ch["code"]
        write_json(
            DATA / "refs" / "names" / f"{cc}.json",
            {
                "h4": {h: official[h] for h in heads if h[:2] == cc},
                "h6": {
                    c: [full_name(six[c][0], six[c][1], short[c[:4]])] + ([1] if six[c][2] else [])
                    for c in codes
                    if c[:2] == cc
                },
            },
        )


if __name__ == "__main__":
    build()
