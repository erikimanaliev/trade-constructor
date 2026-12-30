"""Группировки товаров по смыслу: уровень технологий (Лалл), сырьё (ЮНКТАД), назначение (BEC).

    python classes.py

Товары BACI записаны в кодах ГС, а группировки заданы через другие классификации: Лалл и ЮНКТАД через МСТК (SITC Rev.3),
назначение через BEC Rev.4. Переходные ключи ГС -> МСТК и ГС -> BEC берём у Всемирного банка (WITS).
Результат, data/refs/classes.json, лежит в репозитории: сами ключи не меняются, запускать нужно только при смене редакции ГС.
"""
from __future__ import annotations

import csv
import io
import zipfile

from common import DATA, ensure, fetch, read_json, write_json

WITS = "https://wits.worldbank.org/data/public/concordance/Concordance_{}_to_{}.zip"
# Редакции ГС, в которых на сайте лежит BACI
HS = {"2012": "H4", "1992": "H0"}

# UNCTADstat, Lall technological classification, группы МСТК из трёх знаков:
# https://unctadstat.unctad.org/EN/Classifications/DimSitcRev3Products_Ldc_Hierarchy.pdf
LALL = {
    "pp": "001 011 012 022 025 034 036 041 042 043 044 045 054 057 071 072 074 075 081 091 121 211 212 222 223 231 244 245 246 261 263 268 272 273 274 277 278 291 292 321 333 342 343 344 345 681 682 683 684 685 686 687",
    "rb1": "016 017 023 024 035 037 046 047 048 056 058 059 061 062 073 098 111 112 122 232 247 248 251 264 265 269 421 422 431 621 625 629 633 634 635 641",
    "rb2": "281 282 283 284 285 286 287 288 289 322 325 334 335 411 511 514 515 516 522 523 524 531 532 551 592 661 662 663 664 667 689",
    "lt1": "611 612 613 651 652 654 655 656 657 658 659 831 841 842 843 844 845 846 848 851",
    "lt2": "642 665 666 673 674 675 676 677 678 691 692 693 694 695 696 697 699 821 893 894 895 897 898 899",
    "mt1": "781 782 783 784 785",
    "mt2": "266 267 512 513 533 553 554 562 571 572 573 574 575 579 581 582 583 591 593 597 598 653 671 672 679 786 791 882",
    "mt3": "711 713 714 721 722 723 724 725 726 727 728 731 733 735 737 741 742 743 744 745 746 747 748 749 762 763 772 773 775 793 811 812 813 872 873 884 885 891",
    "ht1": "716 718 751 752 759 761 764 771 774 776 778",
    "ht2": "525 541 542 712 792 871 874 881",
    "un": "351 883 892 896 961 971",
}
# UN Statistics Division, BEC Rev.4: какие категории к какому классу СНС относятся.
# Бензин (321) и легковые машины (51) используют и предприятия, и семьи, поэтому ООН не относит их ни к одному классу.
# В BACI вся позиция 2710 это один код 271000, поэтому бензин в нём не отделить от остального топлива
BEC = {
    "int": "111 121 21 22 31 322 42 53",
    "cap": "41 521",
    "con": "112 122 522 61 62 63",
    "fuel": "32 321",
    "cars": "51",
    "un": "7",
}
ORDER = {"lall": [*LALL], "unctad": ["food", "agri", "ores", "gold", "fuels", "manuf", "un"], "bec": [*BEC]}


def unctad(sitc: str) -> str:
    """Товарные группы ЮНКТАД. Драгоценные камни и золото стоят отдельно, но в сырьевой зависимости считаются сырьём."""
    if sitc[:3] in ("667", "971"):
        return "gold"
    if sitc[0] == "3":
        return "fuels"
    if sitc[:2] in ("27", "28", "68"):
        return "ores"
    if sitc[0] in "014" or sitc[:2] == "22":
        return "food"
    if sitc[0] == "2":
        return "agri"
    return "manuf" if sitc[0] in "5678" else "un"


def parse(raw: bytes) -> dict[str, str]:
    """Переходный ключ WITS: код ГС -> код другой классификации. В архиве один CSV."""
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        name = next(n for n in z.namelist() if n.lower().endswith(".csv"))
        lines = list(csv.reader(io.StringIO(z.read(name).decode("latin-1"))))
    out: dict[str, str] = {}
    for r in lines[1:]:
        if r:
            code, to = r[0].zfill(6), r[2].strip()
            ensure(out.get(code, to) == to, f"{name}: у кода {code} два разных соответствия, {out.get(code)} и {to}")
            out[code] = to
    return out


def goods(year: str) -> set[str]:
    """Все шестизначные коды, которые есть в торговле на сайте, для этой редакции ГС."""
    lists = read_json(DATA / "refs" / "products.json")
    return {head + tail[n : n + 2] for head, _, tail in lists["headings" if year == "2012" else "long"] for n in range(0, len(tail), 2)} - {"999999"}


def whole(year: str, of: dict[str, dict[str, str]], need: set[str]) -> None:
    """Код, которого нет в ключе, сайт молча отнёс бы к прочему. Так из капитальных товаров выпали бы телефоны."""
    for name, got in of.items():
        lost = sorted(need - set(got))
        ensure(not lost, f"классы ГС {year}, {name}: в ключе WITS нет кодов {', '.join(lost[:5])}, всего {len(lost)}")


def group(sitc: dict[str, str], bec: dict[str, str]) -> dict[str, dict[str, str]]:
    """Класс каждого шестизначного кода ГС во всех трёх группировках."""
    lall = {s: k for k, v in LALL.items() for s in v.split()}
    use = {b: k for k, v in BEC.items() for b in v.split()}
    # Так BACI записывает все нефтепродукты
    sitc, bec = {**sitc, "271000": "334"}, {**bec, "271000": "32"}
    return {
        "lall": {k: lall[s[:3]] for k, s in sitc.items()},
        "unctad": {k: unctad(s) for k, s in sitc.items()},
        "bec": {k: use[b] for k, b in bec.items()},
    }


def squeeze(of: dict[str, str], order: list[str]) -> dict[str, str]:
    """Вместо тысяч кодов самые короткие начала: если вся группа 84 в одном классе, пишем 84."""
    out: dict[str, list[str]] = {k: [] for k in order}
    done: set[str] = set()
    for size in (2, 4, 6):
        heads: dict[str, set[str]] = {}
        for k, c in of.items():
            if k[:2] not in done and k[:4] not in done:
                heads.setdefault(k[:size], set()).add(c)
        for head, classes in sorted(heads.items()):
            if len(classes) == 1:
                out[classes.pop()].append(head)
                done.add(head)
    return {k: " ".join(sorted(v)) for k, v in out.items()}


def build() -> None:
    result = {}
    for year, code in HS.items():
        of = group(parse(fetch(WITS.format(code, "S3"))), parse(fetch(WITS.format(code, "BE"))))
        whole(year, of, goods(year))
        result[year] = {name: squeeze(m, ORDER[name]) for name, m in of.items()}
    write_json(DATA / "refs" / "classes.json", result)


if __name__ == "__main__":
    build()
