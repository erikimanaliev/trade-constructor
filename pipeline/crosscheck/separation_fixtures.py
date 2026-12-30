"""Какие нули PPML отделяет: эталон для tests/audit3.critical.test.ts, считается линейным программированием.

    python pipeline/crosscheck/separation_fixtures.py

Нули отделены, если есть комбинация переменных и эффектов, которая равна нулю во всех строках с торговлей и неотрицательна
в строках без неё (Correia, Guimarães, Zylkin, 2019). Самый большой набор таких нулей находит scipy.optimize.linprog.
Кода сайта здесь нет: он ищет те же нули совсем другим способом.
"""

import json
from pathlib import Path

import numpy as np
from scipy.optimize import linprog

FILE = Path(__file__).resolve().parents[2] / "tests/fixtures/separation.json"


def apart(y, D):
    zero = y == 0
    n, k = int(zero.sum()), D.shape[1]
    out = np.zeros(len(y), bool)
    if n:
        eq = np.hstack([D[~zero], np.zeros((int((~zero).sum()), n))])
        r = linprog(np.r_[np.zeros(k), -np.ones(n)], A_ub=np.hstack([D[zero], np.eye(n)]), b_ub=np.zeros(n), A_eq=eq, b_eq=np.zeros(len(eq)), bounds=[(None, None)] * k + [(0, 1)] * n, method="highs")
        assert r.status == 0
        out[np.flatnonzero(zero)[r.x[k:] > 1e-6]] = True
    return out


def left(y, X, ids):
    """Строки, которые остаются: без одиночек и без отделённых нулей, пока есть что убирать."""
    keep = np.ones(len(y), bool)
    while True:
        before = keep.sum()
        for g in ids:
            size = np.bincount(g[keep], minlength=g.max() + 1)
            keep &= size[g] > 1
        at = np.flatnonzero(keep)
        if not (y[at] > 0).any():
            return None
        D = np.column_stack([X[at], *[(g[at][:, None] == np.unique(g[at])).astype(float) for g in ids], *([] if ids else [np.ones(len(at))])])
        keep[at[apart(y[at], D)]] = False
        if keep.sum() == before:
            return np.flatnonzero(keep)


rng = np.random.default_rng(2026)
cases = []
while len(cases) < 150:
    n = int(rng.integers(10, 30))
    X = np.column_stack([rng.random(n) < 0.4, np.round(5 + 5 * rng.random(n), 2), rng.random(n) < 0.25]).astype(float)
    y = np.where(rng.random(n) < 0.3 + 0.6 * rng.random(), 0, np.round(np.exp(8 * rng.random(n)), 1))
    ids = [rng.integers(0, int(rng.integers(2, 6)), n) for _ in range(int(rng.integers(0, 3)))]
    used = left(y, X, ids)
    # Чтобы модель вообще считалась, строк должно хватать с запасом
    if used is None or len(used) < 8 + 5 * len(ids):
        continue
    cases.append({"y": y.tolist(), "x": X.T.tolist(), "fe": [g.tolist() for g in ids], "used": used.tolist()})
FILE.write_text(json.dumps(cases, separators=(",", ":")).replace(".0,", ",").replace(".0]", "]"), "utf8")
print(len(cases), "случаев, с отделёнными нулями", sum(len(c["used"]) < len(c["y"]) for c in cases), FILE.stat().st_size, "байт")
