"""Когда следующая проверка источника.

Расписание живёт в одном месте: в строках cron файла .github/workflows/{источник}.yml. Отсюда же берём дату для сайта,
чтобы обещанное не расходилось с настоящим.

    python schedule.py dist/data/sources.json   освежить даты перед публикацией, хватает одного голого Python
"""
from __future__ import annotations

import datetime as dt
import json
import re
import sys
from pathlib import Path

WORKFLOWS = Path(__file__).resolve().parent.parent / ".github" / "workflows"


def field(text: str, low: int, high: int) -> set[int]:
    """Поле cron: «*», «5», «5,15», «6-12»."""
    out: set[int] = set()
    for part in text.split(","):
        a, _, b = part.partition("-")
        out |= set(range(low, high + 1)) if part == "*" else set(range(int(a), int(b or a) + 1))
    return out


def crons(source: str) -> list[tuple[set[int], set[int]]]:
    """Дни и месяцы каждой строки расписания."""
    text = (WORKFLOWS / f"{source}.yml").read_text(encoding="utf-8")
    out = []
    for line in re.findall(r'^\s*- cron: "([^"]+)"', text, re.M):
        _, _, day, month, week = line.split()
        assert week == "*", f"{source}: дни недели в расписании не поддерживаются"
        out.append((field(day, 1, 31), field(month, 1, 12)))
    assert out, f"{source}: в расписании нет ни одной даты"
    return out


def next_check(source: str, after: str) -> str:
    """Первая дата проверки позже указанного дня."""
    lines = crons(source)
    day = dt.date.fromisoformat(after)
    while True:
        day += dt.timedelta(days=1)
        if any(day.day in days and day.month in months for days, months in lines):
            return day.isoformat()


def refresh(doc: dict, today: str) -> None:
    """Между публикациями проверки идут своим чередом, и записанная дата успевает пройти."""
    yesterday = (dt.date.fromisoformat(today) - dt.timedelta(days=1)).isoformat()
    for source, passport in doc["sources"].items():
        passport["next"] = next_check(source, max(passport["checked"], yesterday))


if __name__ == "__main__":
    path = Path(sys.argv[1])
    sources = json.loads(path.read_text(encoding="utf-8"))
    refresh(sources, dt.datetime.now(dt.timezone.utc).date().isoformat())
    path.write_text(json.dumps(sources, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
