"""Одна проверка источника: скачать, проверить, решить, что делать дальше. Запускают её файлы .github/workflows.

    python update.py cbr-rates

Итог проверки один из трёх:
    changed   данные новые и прошли проверку: коммит и публикация сайта
    same      нового нет: обновились только даты проверки в data/sources.json
    failed    источник не ответил или данные выглядят сломанными: файлы прежние, в репозитории открыто сообщение (issue)
"""
from __future__ import annotations

import json
import os
import sys
import traceback
from datetime import date

import baci
import brent
import cbr
import comtrade
import gravity
import macmap
import worldbank
from common import DATA, MANUAL, REFS, CheckError, SourceError, gh, read_json, today
from schedule import next_check

LOADERS = {
    "baci": baci.update,
    "wb": worldbank.update,
    "cbr-rates": cbr.rates,
    "cbr-settlement": cbr.settlement,
    "cbr-trade": cbr.trade,
    "comtrade": comtrade.update,
    "gravity": gravity.update,
    "macmap": macmap.update,
    "brent": brent.update,
}
# Какой файл из pipeline/manual разбирает проверка. Чужие файлы не трогаем: их ещё никто не прочитал
BY_HAND = {"cbr-settlement": "cur_str_new.xlsx", "cbr-trade": "trade.xls"}
MONTHS = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split()


def run(source: str) -> tuple[str, str]:
    """Итог проверки и, если не вышло, причина понятными словами."""
    try:
        return "changed" if LOADERS[source]() else "same", ""
    except SourceError as e:
        return "failed", f"Источник не отдал данные. {e}"
    except CheckError as e:
        return "failed", f"Данные скачались, но не прошли проверку. {e}"
    except Exception as e:  # чужой файл может поменять вид как угодно
        traceback.print_exc()
        return "failed", f"Скрипт не смог разобрать данные, похоже, источник поменял их вид. {type(e).__name__}: {e}"


def day(iso: str) -> str:
    d = date.fromisoformat(iso)
    return f"{d.day} {MONTHS[d.month - 1]} {d.year} года"


def span(period: list[str]) -> str:
    return period[0] if period[0] == period[1] else f"{period[0]}…{period[1]}"


def trouble(source: str, reason: str, passport: dict, run_url: str, workflow_url: str) -> str:
    """Текст сообщения для человека, который в программировании не силён."""
    about = read_json(REFS / "sources.json")[source]
    lines = [
        f"Проверка {day(today())} не получилась.",
        f"**Почему.** {reason}",
        f"**Что на сайте.** Прежние данные{', период ' + span(passport['period']) if 'period' in passport else ''}. Сайт работает, срочно чинить ничего не нужно.",
        f"**Что дальше.** Скрипт сам попробует ещё раз {day(next_check(source, today()))}. Если всё получится, это сообщение закроется само.",
        f"**Если не хочется ждать.** {about['manual']}",
        f"Проверить снова: [откройте страницу проверки]({workflow_url}) и нажмите Run workflow. "
        "Если вы посмотрели на источник и согласны, что старые числа и правда сильно изменились, поставьте там галочку «Принять большие изменения».",
        f"Источник: {about['url']}\nПодробности: [журнал запуска]({run_url})",
    ]
    return "\n\n".join(lines)


def tell(source: str, status: str, reason: str) -> None:
    """Одно открытое сообщение на источник: первая неудача открывает его, следующие дописывают, удача закрывает."""
    about = read_json(REFS / "sources.json")[source]
    title = f"Данные не обновились: {about['name']}"
    repo = f"{os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}"
    run_url = f"{repo}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
    found = [i["number"] for i in json.loads(gh("issue", "list", "--state", "open", "--limit", "200", "--json", "number,title")) if i["title"] == title]
    if status != "failed":
        for n in found:
            gh("issue", "close", str(n), "--comment", f"Источник снова в порядке: проверка {day(today())} прошла. [Журнал запуска]({run_url})")
        return
    passport = read_json(DATA / "sources.json")["sources"].get(source, {})
    text = trouble(source, reason, passport, run_url, f"{repo}/actions/workflows/{source}.yml")
    if found:
        gh("issue", "comment", str(found[0]), "--body", text)
    else:
        gh("issue", "create", "--title", title, "--body", text)


def main() -> None:
    source = sys.argv[1]
    name = read_json(REFS / "sources.json")[source]["name"]
    if not read_json(DATA / "sources.json")["sources"].get(source, {}).get("enabled", True):
        status, reason = "off", "Источник отключён в data/sources.json (enabled: false), проверять нечего."
    else:
        status, reason = run(source)
        if status != "failed" and source in BY_HAND:
            (MANUAL / BY_HAND[source]).unlink(missing_ok=True)  # файл, положенный руками, уже разобран

    passport = read_json(DATA / "sources.json")["sources"].get(source, {})
    summary = {
        "changed": f"{name}: новые данные, период {span(passport['period'])}",
        "same": f"{name}: проверено, нового нет",
        "failed": f"{name}: данные не обновились, на сайте прежние",
        "off": f"{name}: источник отключён",
    }[status]
    print(f"\n{summary}\n{reason}".rstrip())
    if "GITHUB_OUTPUT" not in os.environ:
        return
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
        f.write(f"status={status}\nsummary={summary}\n")
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
        f.write(f"### {summary}\n\n{reason}\n")
    if status == "failed":
        print(f"::warning title={name}::{reason}".replace("\n", " "))
    if status != "off":
        tell(source, status, reason)


if __name__ == "__main__":
    main()
