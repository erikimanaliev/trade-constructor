"""Сверка fit() с pyfixest на настоящих данных: все пары стран BACI за 2012-2024 с эффектами
экспортёр-год, импортёр-год и пара.

    python pipeline/crosscheck/fit_real.py prepare КУСКИ_BACI/w/matrix /tmp/panel.parquet
    npx tsx scripts/fit-real.ts /tmp/panel.parquet > /tmp/fit-real.json
    python pipeline/crosscheck/fit_real.py compare /tmp/panel.parquet /tmp/fit-real.json
"""
import json
import sys
import time
import warnings
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
RUS = 643
# ЕС, США, Канада, Япония, Корея, Великобритания, Швейцария, Норвегия, Австралия: ограничения против России с 2022 года
SANCTION = [40, 56, 100, 191, 196, 203, 208, 233, 246, 251, 276, 300, 348, 372, 380, 428, 440, 442, 470, 528, 616, 620, 642, 703, 705, 724, 752, 842, 124, 392, 410, 826, 757, 579, 36]
EAEU = {643: 2015, 398: 2015, 112: 2015, 51: 2015, 417: 2015}


def prepare(matrix: Path, out: Path) -> None:
    db = duckdb.connect()
    db.execute("create table flow as " + " union all ".join(
        f"select {y} t, i, j, sum(v) v from read_parquet('{matrix}/{y}.parquet') group by i, j" for y in range(2012, 2025)))
    d = db.sql(f"""
        select p.i::int i, p.j::int j, y.t::int t, coalesce(f.v, 0)::double v,
               ln(p.dist) * (y.t - 2018) / 10 dist_t, p.contig * (y.t - 2018) / 10 contig_t,
               ((p.deals >> least(y.t - 1995, 26)) & 1)::double fta
        from read_parquet('{ROOT}/data/gravity/pairs.parquet') p
        cross join range(2012, 2025) y(t)
        left join flow f on f.i = p.i and f.j = p.j and f.t = y.t
        order by y.t, p.i, p.j""").df()
    since = d.i.map(EAEU).where(d.t >= 2015), d.j.map(EAEU).where(d.t >= 2015)
    d["eaeu"] = (since[0].notna() & since[1].notna()).astype(float)
    west = d.i.isin(SANCTION), d.j.isin(SANCTION)
    d["sanction"] = (((d.i == RUS) & west[1]) | ((d.j == RUS) & west[0])).astype(float) * (d.t >= 2022)
    db.register("d", d)
    db.execute(f"copy d to '{out}' (format parquet, compression snappy)")
    print(len(d), "строк,", int((d.v == 0).sum()), "нулей")


X = ["fta", "eaeu", "sanction", "dist_t", "contig_t"]


def compare(panel: Path, result: Path) -> None:
    import pyfixest as pf

    warnings.filterwarnings("ignore")
    d = duckdb.sql(f"select * from read_parquet('{panel}')").df()
    d["it"], d["jt"], d["ij"] = d.i * 10000 + d.t, d.j * 10000 + d.t, d.i * 1000 + d.j
    ours = json.loads(result.read_text())
    d["lv"] = np.log(d.v.where(d.v > 0))
    bad = 0
    for name, r in ours.items():
        ppml = name.startswith("ppml")
        # На весах PPML точнее 1e-10 вычитание эффектов в pyfixest не сходится
        eps = 1e-10 if ppml else 1e-12
        tight = dict(demeaner=pf.LsmrDemeaner(fixef_atol=eps, fixef_btol=eps, fixef_maxiter=5000), collin_tol=1e-9)
        t0 = time.time()
        f = f"{'v' if ppml else 'lv'} ~ {' + '.join(X)} | it + jt + ij"
        m = pf.fepois(f, d, vcov={"CRV1": "ij"}, iwls_tol=1e-10, iwls_maxiter=100, **tight) if ppml else pf.feols(f, d[d.v > 0], vcov={"CRV1": "ij"}, **tight)
        spent = time.time() - t0
        info = m.sample_info
        print(f"\n{name}: n сайт {r['n']}, pyfixest {info.n_obs}; одиночки {r['singletons']}, отделённые {r['separated']}; сайт {r['ms'] / 1000:.1f} с, pyfixest {spent:.1f} с")
        for cov, vcov in {"ij": {"CRV1": "ij"}, "i+j": {"CRV1": "i + j"}, "hc1": "hetero", "classic": "iid"}.items():
            if cov not in r["se"]:
                continue
            m.vcov(vcov)
            b, se = m.coef(), m.se()
            for q, x in enumerate(r["names"]):
                eb, es = abs(r["beta"][q] / b[x] - 1), abs(r["se"][cov][q] / se[x] - 1)
                bad += max(eb, es) > 1e-6
                print(f"  {cov:8}{x:10}{r['beta'][q]:14.8f}{b[x]:14.8f}  {eb:.1e}   se {r['se'][cov][q]:.8f} {se[x]:.8f}  {es:.1e}")
    print("\nРасхождений больше 1e-6:", bad)


if __name__ == "__main__":
    mode, a, b = sys.argv[1:4]
    (prepare if mode == "prepare" else compare)(Path(a), Path(b))
