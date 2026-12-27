"""«Своя формула»: каждая функция языка и все примеры сайта против pandas."""

from __future__ import annotations

from core import *
from flows import gini, links, theil
from other import monthly

YEARS = (2012, 2024)


def one(x) -> pd.DataFrame:
    return pd.DataFrame([x], index=["total"])


def goods(who: str, flow: str, level: int = 2, **more) -> pd.DataFrame:
    return T(who, flow, "product", level, years=YEARS, **more)


def cases() -> dict[str, pd.DataFrame]:
    """Блоки как в specs/formulas.json: A экспорт и B импорт Казахстана по двум знакам, C весь экспорт, D месячный импорт России, V и Q стоимость и вес."""
    own = goods("KAZ", "x")  # только те группы, которые страна вывозит
    a, b = own.align(goods("KAZ", "m"), fill_value=0)
    own = own.where(own > 0)  # среднее, разброс и наименьшее сайт берёт по группам, где в этом году есть торговля
    c, share = a.sum(), a / a.sum()
    v, w = (goods("KAZ", "x", 6, val=k) for k in ("w", "q"))
    d = load(DATA / "cbr/trade.json")
    d = monthly(d["m"], d["from"])["2012-01":"2024-12"] * 1000
    year = d.groupby(d.index.str[:4].astype(int))
    hhi, n = (share**2).sum(), (a > 0).sum()
    fill = lambda x: one(c * 0 + x)
    fisher = links(v, w, 5)
    value = v.sum() / v[2012].sum() * 100

    def covered(cut: float) -> pd.Series:
        """Какая часть стоимости года приходится на товары, вошедшие в индекс цен."""
        price, out = v / w, {2012: NAN}
        for p, t in zip(v.columns, v.columns[1:]):
            r = price[t] / price[p]
            ok = (v[p] > 0) & (v[t] > 0) & (w[p] > 0) & (w[t] > 0) & (r <= cut) & (r >= 1 / cut)
            out[t] = v[t][ok].sum() / v[t].sum()
        return pd.Series(out)

    return {
        "СУММА(A)": one(a.sum()),
        "ДОЛЯ(A)": share,
        "ДОЛЯ(A; B)": a / b,
        "СРЕДНЕЕ(A)": one(own.mean()),
        "МЕДИАНА(A)": one(own.median()),
        "МИН(A)": one(own.min()),
        "МАКС(A)": one(own.max()),
        "МИН(A; B)": np.minimum(a, b),
        "МАКС(A; B)": np.maximum(a, b),
        "СТОТКЛ(A)": one(own.std()),
        "СЧЁТ(A)": one(n),
        "РАНГ(A)": own.rank(ascending=False, method="min"),
        "НОРМ(A)": (own - own.mean()) / own.std(),
        "МИНМАКС(A)": (own - own.min()) / (own.max() - own.min()),
        "ЛАГ(A; 1)": a.shift(1, axis=1),
        "РАЗНОСТЬ(A)": a.diff(axis=1),
        "РАЗНОСТЬ(C; 2)": one(c.diff(2)),
        "РОСТ(C)": one(c.pct_change() * 100),
        "РОСТ(C; 3)": one(c.pct_change(3) * 100),
        "ИНДЕКС(C; 2015)": one(c / c[2015] * 100),
        "БАЗА(C; 2015)": fill(c[2015]),
        "СКОЛЬЗ(C; 3)": one(c.rolling(3).mean()),
        "НАКОП(C)": one(c.cumsum()),
        "CAGR(C; 2012; 2024)": fill(((c[2024] / c[2012]) ** (1 / 12) - 1) * 100),
        "СРЕДНЕЕ_ЗА(C; 2015; 2019)": fill(c.loc[2015:2019].mean()),
        "СУММА_ЗА(C; 2015; 2019)": fill(c.loc[2015:2019].sum()),
        "СТОТКЛ_ЗА(C; 2015; 2019)": fill(c.loc[2015:2019].std()),
        "КОРРЕЛ(СУММА(A); СУММА(B))": fill(np.corrcoef(a.sum(), b.sum())[0, 1]),
        'ПОГОДАМ(D; "сумма")': one(year.sum()),
        'ПОГОДАМ(D; "среднее")': one(year.mean()),
        "HHI(A)": one(hhi * 1e4),
        "HHIН(A)": one((hhi - 1 / n) / (1 - 1 / n) * 1e4),
        "HHIН(A; 97)": one((hhi - 1 / 97) / (1 - 1 / 97) * 1e4),
        "CR(A; 3)": one(share.apply(lambda x: x.nlargest(3).sum() * 100)),
        "ТЕЙЛ(A)": one(a.apply(lambda x: theil(x, (x > 0).sum()))),
        "ТЕЙЛ(A; 97)": one(a.apply(lambda x: theil(x, 97))),
        "ДЖИНИ(A)": one(a.apply(lambda x: gini(x, (x > 0).sum()))),
        "ДЖИНИ(A; 97)": one(a.apply(lambda x: gini(x, 97))),
        "ЭНТРОПИЯ(A)": one(-(share[share > 0] * np.log(share[share > 0])).sum()),
        "ФИШЕР(V; Q; 5)": one(fisher),
        "ФИШЕР(V; Q; 2)": one(links(v, w, 2)),
        "ЛАСПЕЙРЕС(V; Q; 5)": one(links(v, w, 5, "L")),
        "ПААШЕ(V; Q; 5)": one(links(v, w, 5, "P")),
        "ФИЗОБЪЁМ(V; Q; 5)": one(value / fisher * 100),
        "СОПОСТ(V; Q; 5)": one(covered(5)),
        "СОПОСТ(V; Q; 2)": one(covered(2)),
        "LN(C)": one(np.log(c)),
        "LOG10(C)": one(np.log10(c)),
        "EXP(LN(C))": one(c),
        "КОРЕНЬ(C)": one(np.sqrt(c)),
        "МОДУЛЬ(A - B)": (a - b).abs(),
        "ЕСЛИ(A > B; A; 0)": a.where(a > b, 0),
        "ЕСЛИПУСТО(РОСТ(C); 0)": one((c.pct_change() * 100).fillna(0)),
        "ОКРУГЛ(C / 1000; 1)": one((c / 1000).round(1)),
        "A / B * 100 - 2 ^ 3": a / b * 100 - 8,
        "(A - B) / (A + B)": (a - b) / (a + b),
    }


def examples() -> dict[str, pd.DataFrame]:
    """Семь примеров, с которых на сайте начинают свою формулу."""
    around = ["RUS", "KAZ", "UZB", "KGZ", "ARM", "BLR"]
    total = lambda who, flow, **k: tot(who, flow, years=YEARS, **k)
    table = lambda f, who: pd.DataFrame({c: f(c) for c in who}).T

    def people(c):
        x = total(c, "x")
        return x * 1000 / pd.Series({y: macro("SP.POP.TOTL", c, y) for y in x.index})

    def outrun(c):
        x, m = total(c, "m", partners=["CHN"]), total(c, "m")
        return x / x[2015] / (m / m[2015])

    def dependent(c):
        m = goods(c, "m", 4)
        x = goods(c, "m", 4, partners=["CHN"]).reindex(m.index).fillna(0)
        return m.where(x / m > 0.5, 0).sum() / m.sum()

    def overlap(c):
        x, r = goods(c, "x", 4).align(goods("RUS", "x", 4), fill_value=0)
        return np.minimum(x / x.sum(), r / r.sum()).sum() * 100

    d, fx = load(DATA / "cbr/trade.json"), load(DATA / "cbr/fx.json")
    rub = monthly(d["m"], d["from"]) * 1000 * monthly(fx["cur"]["USD"]["m"], fx["from"])
    m, q = (goods("RUS", "m", 6, val=k) for k in ("w", "q"))
    rub = rub[: str(pd.Period(d["from"], "M") + len(d["m"]) - 1)]  # курс известен и за месяц, торговли за который ещё нет
    return {
        "per-person": table(people, ["CHN", *around]),
        "faster-than-all": table(outrun, around),
        "dependent-goods": table(dependent, around[:5]),
        "overlap": table(overlap, ["KAZ", "AZE", "NOR", "SAU", "BRA", "UZB"]),
        "import-in-rubles": one(rub["2012-01":].rolling(12).sum()),
        "real-import": one(total("RUS", "m") / links(m, q, 5) * 100),
        "jumps": table(lambda c: pd.Series({"": (total(c, "x").pct_change() * 100).std()}), ex(["g:cis", "CHN"])),
    }


def compare(o: dict, truth: pd.DataFrame, small: float = 0) -> Found:
    truth = truth.astype(float).replace([np.inf, -np.inf], np.nan)
    if len(o["axis"]) == 1 and truth.shape[1] > 1:
        truth = truth.iloc[:, [-1]]
    truth.columns = o["axis"] if len(o["axis"]) == truth.shape[1] == 1 else truth.columns.map(str)
    name = lambda row: row if row in truth.index else truth.index[0] if len(truth) == 1 else row[-2:]
    out = cells(o, lambda row, lab: float(truth.at[name(row), str(lab)]), small)
    # Периоды идут подряд и все на месте: переставленные или пропавшие метки числами не заметить
    if list(o["axis"]) != list(truth.columns):
        wrong = next((x for x, y in zip([*o["axis"], None], [*truth.columns, None]) if x != y), None)
        out.append((f"периоды не те: на сайте {len(o['axis'])}, здесь {truth.shape[1]}, первое отличие {wrong}", None, None))
    seen = {name(r["id"]) for r in o["rows"]}
    out += [(f"{r}: строки нет на сайте", None, None) for r in truth.index if r not in seen and (truth.loc[r].fillna(0) != 0).any()]
    return out


if __name__ == "__main__":
    use("HS12")
    site = load(WORK / "site/formulas.json")
    report = Report("formulas")
    truth = cases() | {f"пример:{k}": v for k, v in examples().items()}
    # У разности точность как у исходных чисел, а не как у неё самой
    money = 1e-7 * T("KAZ", "x", "product", 2, years=YEARS).max().max()
    rough = {"РАЗНОСТЬ": money, "МОДУЛЬ(A - B)": money, "РОСТ": 2e-5, "ЕСЛИПУСТО(РОСТ": 2e-5, "A / B * 100 -": 2e-5, "НОРМ(": 1e-6, "(A - B) / (A + B)": 1e-6}
    for key, o in site["answers"].items():
        if "error" in o or key not in truth:
            report.add(key, 0, [(o.get("error") or "второго расчёта нет", None, None)])
            continue
        try:
            found = compare(o, truth[key], next((x for k, x in rough.items() if key.startswith(k)), 0))
        except Exception as e:
            found = Found([(f"второй расчёт упал: {type(e).__name__}: {e}"[:200], None, None)])
        report.add(key, found.checked, found)
    text = " ".join(site["answers"])
    for name in site["functions"]:
        if f"{name}(" not in text:
            report.add(name, 0, [("эту функцию не проверяет ни одна формула", None, None)])
    report.save()
