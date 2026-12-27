"""Готовит исходные данные: сырые архивы BACI с сайта CEPII и куски BACI, по которым считает сайт.

Скачивается один раз на версию BACI (около 4,5 ГБ, на диске остаётся около 8 ГБ), дальше берётся из папки .verify.
"""

from __future__ import annotations

import hashlib
import http.client
import json
import re
import shutil
import sys
import tarfile
import time
import urllib.request
import zipfile
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / ".verify"
RAW = WORK / "raw"
PIN = json.loads((ROOT / "data/baci.json").read_text("utf8"))


def fetch(url: str, to: Path) -> None:
    """Обрыв связи лечится повтором. Отказ (403) нет: CEPII не пускает этот адрес, и на GitHub следующая попытка идёт с другого сервера."""
    print(f"скачиваю {url}", flush=True)
    for pause in (30, 60, 120, 0):
        try:
            return once(url, to)
        except (OSError, http.client.HTTPException, RuntimeError) as e:  # отказ сервера, обрыв связи, неполный файл
            if not pause or getattr(e, "code", None) == 403:
                raise
            print(f"  не вышло ({e}), повторю через {pause} с", flush=True)
            time.sleep(pause)


def once(url: str, to: Path) -> None:
    part = to.with_suffix(".part")
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "trade-constructor-verify/1.0"}), timeout=120) as r, part.open("wb") as f:
        shutil.copyfileobj(r, f, 1 << 22)
        want = r.headers.get("Content-Length")
    if want and part.stat().st_size != int(want):
        raise RuntimeError(f"{url}: файл скачался не полностью")
    part.replace(to)


# В длинном ряду есть прежние страны; их торговлю сайт показывает у наследника (docs/data.md)
# Записи о территориях 697 и 849 не принадлежат ни одной стране справочника, сайт их не берёт
NOWHERE = "not in ('697', '849')"
HEIRS = "case {0} when 58 then 56 when 711 then 710 when 736 then 729 when 891 then 688 when 530 then 531 else {0} end"


def tables(names: list[str], hs: str, version: str) -> list[str]:
    """Годовые таблицы архива. Имя каждой, например BACI_HS12_Y2012_V202601.csv, обязано назвать тот ряд и тот выпуск, который нужен: старый архив не должен получить метку нового."""
    found = sorted(n for n in names if n.startswith("BACI_"))
    alien = [n for n in found if not re.fullmatch(rf"BACI_{hs}_Y\d{{4}}_V{version}\.csv", n)]
    if alien or not found:
        raise RuntimeError(f"В архиве {hs} не выпуск {version}: {', '.join(alien[:3]) or 'таблиц нет'}")
    return found


def baci(hs: str) -> None:
    """Сырые записи CEPII как есть, только из csv в parquet: t, i, j, k, v, q."""
    out = RAW / hs
    stamp = out / "version.txt"
    con = duckdb.connect()
    con.execute("set preserve_insertion_order=false")
    con.execute("set enable_progress_bar=false")
    if not stamp.exists() or stamp.read_text() != PIN["version"]:
        shutil.rmtree(out, ignore_errors=True)
        (out / "x").mkdir(parents=True)
        zipped = RAW / f"{hs}.zip"
        if not zipped.exists():
            fetch(f"https://www.cepii.fr/DATA_DOWNLOAD/baci/data/BACI_{hs}_V{PIN['version']}.zip", zipped)
        with zipfile.ZipFile(zipped) as z:
            for name in tables(z.namelist(), hs, PIN["version"]):
                csv = Path(z.extract(name, out))
                year = name.split("_Y")[1][:4]
                con.execute(f"""copy (select t::smallint t, ({HEIRS.format("i::int")})::smallint i, ({HEIRS.format("j::int")})::smallint j, k::int k, v::double v,
                    coalesce(try_cast(trim(q) as double), 0) q from read_csv('{csv.as_posix()}', header=true, all_varchar=true)
                    where trim(i) {NOWHERE} and trim(j) {NOWHERE} order by i, k)
                    to '{(out / "x" / year).as_posix()}.parquet' (format parquet, compression zstd)""")
                csv.unlink()
        # Страна, товар, год без партнёров: w это стоимость записей, где известен вес
        total = " union all ".join(
            f"select '{flow}' flow, {me} c, k, t, sum(v) v, sum(q) q, sum(case when q > 0 then v else 0 end) w from '{(out / 'x').as_posix()}/*.parquet' group by all"
            for flow, me in (("x", "i"), ("m", "j"))
        )
        con.execute(f"copy ({total}) to '{(out / 'countries.parquet').as_posix()}' (format parquet, compression zstd)")
        con.execute(f"""copy (select k, t, sum(v) v, sum(q) q, sum(w) w from '{(out / "countries.parquet").as_posix()}' where flow = 'x' group by all)
            to '{(out / "world.parquet").as_posix()}' (format parquet, compression zstd)""")
        zipped.unlink()
        stamp.write_text(PIN["version"])
    # Вторая копия, по покупателю: так отбор ввоза одной страны не читает весь файл. На GitHub она не хранится, а делается заново
    (out / "m").mkdir(exist_ok=True)
    for file in sorted((out / "x").glob("*.parquet")):
        if not (out / "m" / file.name).exists():
            part = out / "m" / f"{file.stem}.part"
            con.execute(f"copy (select * from '{file.as_posix()}' order by j, k) to '{part.as_posix()}' (format parquet, compression zstd)")
            part.replace(out / "m" / file.name)


def tiles() -> None:
    """Куски BACI, с которыми работает сайт, лежат файлом релиза."""
    folder = ROOT / ".baci"
    stamp = folder / "verify-sha256.txt"
    if stamp.exists() and stamp.read_text() == PIN["sha256"]:
        return
    tar = WORK / PIN["asset"]
    fetch(f"https://github.com/erikimanaliev/trade-constructor/releases/download/{PIN['tag']}/{PIN['asset']}", tar)
    if hashlib.file_digest(tar.open("rb"), "sha256").hexdigest() != PIN["sha256"]:
        raise RuntimeError("Архив с кусками BACI не совпал с контрольной суммой")
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir()
    with tarfile.open(tar) as t:
        t.extractall(folder, filter="data")
    tar.unlink()
    stamp.write_text(PIN["sha256"])


if __name__ == "__main__":
    RAW.mkdir(parents=True, exist_ok=True)
    # Со словом raw только архивы CEPII: так их скачивает отдельный шаг на GitHub
    if "raw" not in sys.argv:
        tiles()
    for hs in ("HS12", "HS92"):
        baci(hs)
