"""Общие вещи для загрузчиков: пути, скачивание с повторами, запись JSON, паспорт источников."""
from __future__ import annotations

import datetime as dt
import http.client
import json
import os
import shutil
import ssl
import time
import urllib.error
import urllib.request
from email.utils import parsedate_to_datetime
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


def _ask(url: str, read, *, tries: int = 6, timeout: int = 90, method: str = "GET"):
    """Запрос с повторами. На 429 ждём столько, сколько просит сервер."""
    pause = 3.0
    last: Exception | None = None
    for _ in range(tries):
        try:
            req = urllib.request.Request(url, method=method, headers={"User-Agent": AGENT})
            with urllib.request.urlopen(req, context=_context(), timeout=timeout) as r:
                return read(r)
        except urllib.error.HTTPError as e:
            last = e
            if e.code == 429 or e.code >= 500:
                asked = e.headers.get("Retry-After") or ""
                wait = float(asked) if asked.isdigit() else pause
                if wait > 600:
                    raise SourceError(f"{url.split('?')[0]}: лимит запросов исчерпан, просит подождать {wait / 60:.0f} минут") from e
                time.sleep(wait)
                pause = min(pause * 2, 60)
                continue
            raise SourceError(f"{url.split('?')[0]}: ответ {e.code}") from e
        except (OSError, http.client.HTTPException) as e:  # нет связи, обрыв на середине, вышло время
            last = e
            time.sleep(pause)
            pause = min(pause * 2, 60)
    raise SourceError(f"{url.split('?')[0]}: не ответил после {tries} попыток ({last})")


def fetch(url: str, **kw) -> bytes:
    return _ask(url, lambda r: r.read(), **kw)


def published(url: str) -> str:
    """Дата файла на сервере источника: по ней видно, что файл перевыложили под прежним именем."""
    stamp = _ask(url, lambda r: r.headers.get("Last-Modified"), method="HEAD")
    if not stamp:
        raise SourceError(f"{url}: сервер не сообщил дату файла")
    return parsedate_to_datetime(stamp).date().isoformat()


def download(url: str, path: Path, tries: int = 3) -> None:
    """Большой файл сразу на диск. Оборванную загрузку видно по размеру: сама по себе она ошибки не даёт."""

    def save(r) -> None:
        with open(path, "wb") as f:
            shutil.copyfileobj(r, f, 1 << 22)
        want = int(r.headers.get("Content-Length") or 0)
        if want and path.stat().st_size != want:
            raise ConnectionError(f"пришло {path.stat().st_size} байт из {want}")

    _ask(url, save, tries=tries, timeout=300)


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
