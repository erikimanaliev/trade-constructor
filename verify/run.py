"""Проверка всех расчётов сайта одной командой: python verify/run.py

Каждое число сайта считается второй раз другим кодом и из исходных данных, потом два ответа сравниваются.
Всё сошлось: отчёт в одну строку. Не сошлось: только список расхождений. Отчёт лежит в .verify/report.md.

    python verify/run.py                   всё
    python verify/run.py flows models-2    только эти части
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / ".verify"
OUT, LOG, CODE = WORK / "out", WORK / "log", WORK / "code"
PY = sys.executable
ENV = os.environ | {"PYTHONUTF8": "1", "PYTHONWARNINGS": "ignore", "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1", "NUMBA_NUM_THREADS": "1"}
if os.name != "nt":
    ENV["LC_ALL"] = "C.UTF-8"
NAMES = {
    "flows": "Показатели: потоки, доли, цены", "complex": "Сложные показатели", "simple-1": "Простые показатели, первая половина", "simple-2": "Простые показатели, вторая половина", "other": "Макроданные, пошлины, услуги, переводы, инвестиции",
    "formulas": "Своя формула", "laws": "Законы", "published": "Чужие публикации", "models-1": "Модели, первая половина", "models-2": "Модели, вторая половина", "tests-1": "Тесты к моделям, первая половина",
    "tests-2": "Тесты к моделям, вторая половина", "series": "Временные ряды", "words": "Выводы словами", "methods": "Методы по эталонам других программ", "code-py": "Код Python, который даёт сайт", "code-r": "Код R, который даёт сайт",
}  # fmt: skip
# Эти методы сверяются с готовыми ответами R и Python, которые лежат в tests/fixtures
METHODS = "gmm quantile synth sarima iv panel fit stats series.ardl series.breaks series.coint series.filters series.matrix series.misc series.unitroot series.var".split()
MOST = 60  # Столько расхождений печатать: дальше отчёт уже не читают


def rscript() -> str | None:
    """Rscript из переменной RSCRIPT, из PATH или из обычной папки R в Windows."""
    found = os.environ.get("RSCRIPT") or shutil.which("Rscript")
    return found or next((str(p) for p in sorted(Path("C:/Program Files/R").glob("R-*/bin/Rscript.exe"), reverse=True)), None)


def call(name: str, *command: str) -> tuple[int, str]:
    """Запускает команду. Весь её вывод уходит в журнал .verify/log."""
    log = LOG / f"{name}.log"
    with log.open("w", encoding="utf8") as f:
        code = subprocess.run(command, cwd=ROOT, env=ENV, stdout=f, stderr=subprocess.STDOUT).returncode
    return code, log.read_text("utf8", errors="replace")


def must(name: str, *command: str) -> None:
    code, text = call(name, *command)
    if code:
        sys.exit(f"Не удалось: {' '.join(command)}\n{text[-3000:]}")


def at_once(jobs: list) -> list:
    with ThreadPoolExecutor(os.cpu_count() or 2) as pool:
        return [f.result() for f in [pool.submit(*j) for j in jobs]]


def part(name: str, *command: str) -> None:
    """Одна часть проверки. Сама пишет .verify/out/<часть>.json; если упала, расхождением становится само падение."""
    t = time.time()
    code, text = call(name, *command)
    file = OUT / f"{name}.json"
    if code or not file.exists():
        fail(name, "часть упала: " + " / ".join(text.strip().splitlines()[-3:])[:500])
    print(f"  {NAMES[name]}: {time.time() - t:.0f} с", flush=True)


def fail(name: str, why: str) -> None:
    (OUT / f"{name}.json").write_text(json.dumps([{"what": name, "checked": 0, "bad": 1, "worst": [[why, None, None]]}], ensure_ascii=False), "utf8")


def methods() -> None:
    npx, out = shutil.which("npx"), WORK / "methods.json"
    out.unlink(missing_ok=True)
    code, _ = call("methods", npx, "vitest", "run", *(f"tests/{m}.test.ts" for m in METHODS), "--reporter=json", f"--outputFile={out.as_posix()}")
    if not out.exists():
        return fail("methods", "проверка не запустилась, смотрите .verify/log/methods.log")
    rows = method_rows(json.loads(out.read_text("utf8"))["testResults"], code)
    (OUT / "methods.json").write_text(json.dumps(rows, ensure_ascii=False), "utf8")


def method_rows(files: list[dict], code: int) -> list[dict]:
    """Ответ vitest по файлам. Пропущенный тест ничего не проверил, поэтому он не сверка, а отказ."""
    rows = []
    for f in files:
        tests = f["assertionResults"]
        bad = [t["fullName"] for t in tests if t["status"] == "failed"] or ([f.get("message", "файл не запустился")[:300]] if f["status"] == "failed" else [])
        bad += [f"{t['fullName']}: тест пропущен" for t in tests if t["status"] not in ("passed", "failed")]
        rows.append({"what": Path(f["name"]).name.split(".test")[0], "checked": sum(t["status"] == "passed" for t in tests), "bad": len(bad), "worst": [[b, None, None] for b in bad[:3]]})
    for m in sorted(set(METHODS) - {r["what"] for r in rows}):
        rows.append({"what": m, "checked": 0, "bad": 1, "worst": [["файл с тестами не запустился", None, None]]})
    # Ошибка вне тестов (например, необработанный отказ Promise) видна только по коду выхода
    if code and not any(r["bad"] for r in rows):
        rows.append({"what": "vitest", "checked": 0, "bad": 1, "worst": [[f"тесты прошли, но сам запуск закончился ошибкой (код {code}), смотрите .verify/log/methods.log", None, None]]})
    return rows


def code_for(name: str, lang: str, model: str, command: list[str]) -> dict:
    """Запускает код одной модели так, как его запустит человек, и сравнивает числа с сайтом."""
    code, text = call(f"{name}-{model}", *command, str(CODE), model)
    lines = text.splitlines()
    compared = [x for x in lines if x.startswith(f"{model} (")]
    bad = [x for x in lines if "<<<" in x or "ОШИБКА" in x or "НЕ РАЗБИРАЕТСЯ" in x or "получено" in x]
    if code and not bad:
        bad = [" / ".join(lines[-3:])[:400]]
    return {"what": f"{model}, код {lang}", "checked": len(compared), "bad": len(bad), "worst": [[b[:300], None, None] for b in bad[:3]]}


def codes(want, r: str | None) -> list:
    """Самые долгие модели первыми, чтобы в конце не ждать одну."""
    slow = ["p-distance-quantiles", "qrgrav", "p-china-to-cis"]
    models = sorted((d.name for d in CODE.iterdir() if d.is_dir()), key=lambda m: (slow.index(m) if m in slow else 9, m))
    folder = ROOT / "pipeline/crosscheck"
    langs = [(n, lang, cmd) for n, lang, cmd in (("code-py", "Python", [PY, str(folder / "run_code.py")]), ("code-r", "R", [r or "", str(folder / "run_code.R")])) if want(n)]
    return [(n, lang, m, cmd) for m in models for n, lang, cmd in langs]


def code_rows(done: list[dict], lost: list[str]) -> list[dict]:
    """Итог одного языка. Модель, которую сайт посчитать не смог, это отказ; если выгрузок нет совсем, проверять было нечего, и это тоже отказ."""
    rows = done + [{"what": x.split()[0], "checked": 0, "bad": 1, "worst": [[x[:300], None, None]]} for x in lost]
    return rows or [{"what": "код моделей", "checked": 0, "bad": 1, "worst": [["сайт не выгрузил ни одной модели", None, None]]}]


def number(x) -> str:
    return "нет данных" if x is None else f"{x:.7g}" if isinstance(x, (int, float)) else str(x)


def report(parts: list[str], skipped: list[str], began: float) -> int:
    rows = []
    for p in parts:  # Часть без единого расчёта ничего не доказала
        rows += [(p, r) for r in json.loads((OUT / f"{p}.json").read_text("utf8")) or [{"what": p, "checked": 0, "bad": 1, "worst": [["в этой части нет ни одного расчёта", None, None]]}]]
    # Сайт отказался считать: здесь это всегда ошибка, все эти расчёты он раньше делал
    lines, last = [], ""
    for p, r in rows:
        if not r["bad"] and not r.get("note"):
            continue
        if p != last:
            lines += ["", f"**{NAMES[p]}** (`{p}`)", ""]
            last = p
        if r.get("note"):
            lines.append(f"- {r['what']}: {r['note']}")
        if r["bad"]:  # одно худшее число на расчёт: этого хватает, чтобы найти место, остальное в .verify/out
            where, site, ours = r["worst"][0]
            tail = "" if site is None and ours is None else f": на сайте {number(site)}, второй расчёт {number(ours)}"
            more = f" (и ещё {r['bad'] - 1})" if r["bad"] > 1 else ""
            lines.append(f"- {r['what']}. {where}{tail}{more}")
    n, count = len(rows), sum(r["checked"] for _, r in rows)
    version = json.loads((ROOT / "data/baci.json").read_text("utf8"))["version"]
    total = f"{count:,}".replace(",", " ")
    about = f"расчётов {n}, сравнений {total}, BACI {version}, {(time.time() - began) / 60:.0f} мин"
    failed = len({(p, r["what"]) for p, r in rows if r["bad"] or r.get("note")})
    if not rows:
        lines = ["", "Ни одна часть не дала результата."]
    if lines:
        text = [f"❌ Не сошлось: {failed} из {n} ({about}).", *lines[:MOST]]
        if len(lines) > MOST:
            text.append(f"- и ещё строк: {len(lines) - MOST}, всё в папке .verify/out")
    else:
        text = [f"✅ Всё сошлось: {about}."]
    if skipped:
        text += ["", "Не проверено: " + "; ".join(skipped) + "."]
    (WORK / "report.md").write_text("\n".join(text) + "\n", "utf8")
    print("\n" + "\n".join(text))
    # На GitHub пропускать нечего: там стоит всё нужное
    return 1 if lines or (skipped and os.environ.get("CI")) else 0


def main(only: list[str]) -> int:
    began = time.time()
    if strange := set(only) - set(NAMES):
        sys.exit(f"Нет такой части: {', '.join(strange)}. Есть: {', '.join(NAMES)}")
    want = lambda name: not only or name in only
    npx, npm, r = shutil.which("npx"), shutil.which("npm"), rscript()
    if not npx or not npm:
        sys.exit("Нужен Node.js 24: https://nodejs.org")
    for folder in (OUT, CODE):
        shutil.rmtree(folder, ignore_errors=True)
    for folder in (OUT, LOG, CODE):
        folder.mkdir(parents=True, exist_ok=True)
    if not (ROOT / "node_modules").exists():
        must("npm", npm, "ci")
    skipped = []
    if not r:
        skipped = [NAMES[p] for p in NAMES if want(p) and p.startswith(("models", "tests", "series", "code-r"))]
        skipped = [f"нужен R (https://cran.r-project.org): {', '.join(skipped)}"] if skipped else []

    if only != ["words"]:  # Фразам исходные архивы не нужны
        print("Готовлю данные", flush=True)
        must("prepare", PY, "verify/prepare.py")

    print("Спрашиваю ответы у сайта", flush=True)
    site = lambda name, *a: (must, name, npx, "tsx", "verify/site.ts", *a)
    ask = []
    if any(map(want, ("flows", "complex", "simple-1", "simple-2", "other", "formulas"))):
        ask.append(site("site-indicators", "indicators"))
    if r:
        ask += [site(f"site-models-{n}", "models", f"{n}/2") for n in "12" if want(f"models-{n}") or want(f"tests-{n}")]
        ask += [site("site-series", "series")] if want("series") else []
    if want("words"):
        ask += [(must, "words-ru", npx, "tsx", "verify/words.ts", "ru"), (must, "words-en", shutil.which("node"), "scripts/en.mjs", "verify/words.ts", "en")]
    if want("code-py") or (r and want("code-r")):
        ask.append((must, "site-code", npx, "tsx", "scripts/dump-code.ts", str(CODE)))
    at_once(ask)

    print("Считаю второй раз", flush=True)
    jobs = [(part, p, PY, "verify/indicators.py", p) for p in ("simple-1", "simple-2", "flows", "complex", "other") if want(p)]
    if want("laws"):
        jobs.append((part, "laws", npx, "tsx", "verify/laws.ts"))
    if want("published"):
        jobs.append((part, "published", npx, "tsx", "verify/published.ts"))
    if want("words"):
        jobs.append((part, "words", PY, "verify/words.py"))
    if want("formulas"):
        jobs.append((part, "formulas", PY, "verify/formulas.py"))
    if r:
        for n in "12":
            jobs += [(part, f"models-{n}", r, "verify/models.R", n)] if want(f"models-{n}") else []
            jobs += [(part, f"tests-{n}", r, "verify/models-tests.R", n)] if want(f"tests-{n}") else []
        jobs += [(part, "series", r, "verify/series.R")] if want("series") else []
    jobs += [(methods,)] if want("methods") else []
    langs = [n for n in ("code-py", "code-r") if want(n) and (n != "code-r" or r)]
    todo = codes(langs.__contains__, r)
    # Модель, которую сайт посчитать не смог: кода от неё нет, и без этой строки пропажу никто бы не заметил
    lost = [x for x in (LOG / "site-code.log").read_text("utf8").splitlines() if " ERR " in x] if langs else []
    done = at_once(jobs + [(code_for, *t) for t in todo])[len(jobs) :]
    for name in langs:
        (OUT / f"{name}.json").write_text(json.dumps(code_rows([row for t, row in zip(todo, done) if t[0] == name], lost), ensure_ascii=False), "utf8")
    return report([p for p in NAMES if (OUT / f"{p}.json").exists()], skipped, began)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    sys.exit(main(sys.argv[1:]))
