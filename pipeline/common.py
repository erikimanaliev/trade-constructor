"""Общие вещи для загрузчиков: пути, скачивание с повторами, запись JSON, паспорт источников."""
from __future__ import annotations

import datetime as dt
import json
import os
import ssl
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REFS = ROOT / "pipeline" / "refs"
DATA = ROOT / "data"
AGENT = "trade-constructor-pipeline/1.0"


class SourceError(RuntimeError):
    """Источник недоступен или отдал не то. Старые данные при этом не трогаем."""


class CheckError(RuntimeError):
    """Новые данные скачались, но не прошли проверку. Старые данные остаются на сайте."""


def _context() -> ssl.SSLContext:
    bundle = os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
    return ssl.create_default_context(cafile=bundle) if bundle else ssl.create_default_context()


def fetch(url: str, *, tries: int = 6, timeout: int = 90, headers: dict | None = None, data: bytes | None = None) -> bytes:
    """GET (или POST, если есть data) с повторами. На 429 ждём столько, сколько просит сервер."""
    pause = 3.0
    last: Exception | None = None
    for _ in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": AGENT, **(headers or {})})
            with urllib.request.urlopen(req, context=_context(), timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            last = e
            if e.code == 429 or e.code >= 500:
                wait = e.headers.get("Retry-After")
                time.sleep(float(wait) if wait and wait.isdigit() else pause)
                pause = min(pause * 2, 60)
                continue
            raise SourceError(f"{url.split('?')[0]}: ответ {e.code}") from e
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
            last = e
            time.sleep(pause)
            pause = min(pause * 2, 60)
    raise SourceError(f"{url.split('?')[0]}: не ответил после {tries} попыток ({last})")


def fetch_json(url: str, **kw):
    raw = fetch(url, **kw)
    try:
        return json.loads(raw)
    except ValueError as e:
        raise SourceError(f"{url.split('?')[0]}: вместо JSON пришло что-то другое") from e


def write_json(path: Path, obj, *, compact: bool = True) -> bool:
    """Пишет JSON, только если содержимое изменилось. Возвращает True, если файл обновлён."""
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":") if compact else (",", ": "), indent=None if compact else 1)
    if path.exists() and path.read_text(encoding="utf-8") == text + "\n":
        return False
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text + "\n", encoding="utf-8")
    tmp.replace(path)
    return True


def read_json(path: Path, default=None):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def today() -> str:
    return dt.datetime.now(dt.timezone.utc).date().isoformat()


def update_passport(source: str, **fields) -> None:
    """Паспорт набора в data/sources.json: период, дата обновления у источника, когда мы проверяли."""
    path = DATA / "sources.json"
    doc = read_json(path, {"sources": {}})
    cur = doc["sources"].setdefault(source, {})
    cur.update(fields)
    write_json(path, doc, compact=False)


def ensure(cond: bool, message: str) -> None:
    if not cond:
        raise CheckError(message)


def close(new: float, old: float, tol: float) -> bool:
    if old == 0:
        return new == 0
    return abs(new - old) <= abs(old) * tol
