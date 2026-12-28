#!/usr/bin/env python3
"""Convert the fetched potato CSV into data/campus/current.json."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

TEXT_LIMIT = 6000
RETENTION_DAYS = 15
SOURCE_NAME = "土豆🥔28.27.26.25届岗位投递表②"
SOURCE_URL = "https://docs.qq.com/sheet/DRG12ZmNtSkJQbVdS?tab=BB08J2"


def china_today() -> date:
    return datetime.now(timezone(timedelta(hours=8))).date()


def clip(value: str) -> str:
    return value[:TEXT_LIMIT]


def parse_date(value: str) -> str | None:
    text = value.strip().replace(".", "/")
    match = re.fullmatch(r"(\d{4})[-/](\d{1,2})[-/](\d{1,2})", text)
    if not match:
        return None
    try:
        parsed = date(int(match[1]), int(match[2]), int(match[3]))
    except ValueError:
        return None
    return parsed.isoformat()


def parse_url(value: str) -> str | None:
    text = value.strip()
    if not text:
        return None
    parsed = urlparse(text)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    return text[:4000]


def split_list(value: str) -> list[str]:
    parts = [clip(item.strip()) for item in re.split(r"[,，;；、/|]+", value) if item.strip()]
    return list(dict.fromkeys(parts))[:20]


def parse_targets(value: str) -> list[str]:
    years = [f"{year}届" for year in re.findall(r"20\d{2}", value)]
    unique = list(dict.fromkeys(years))
    return unique[:20] if unique else split_list(value)


def record_id(company: str, types: list[str], positions: str, location: str) -> str:
    payload = "\n".join(["potato", company, "|".join(types), positions, location]).encode("utf-8")
    return "td-" + hashlib.sha1(payload).hexdigest()[:16]


def stale(deadline: str | None, today: date) -> bool:
    if not deadline:
        return False
    parsed = date.fromisoformat(deadline)
    return parsed + timedelta(days=RETENTION_DAYS) < today


def rows_from_csv(text: str) -> list[list[str]]:
    return list(csv.reader(io.StringIO(text)))


def convert(text: str, today: date) -> dict:
    records = []
    seen: dict[str, dict] = {}
    for index, cells in enumerate(rows_from_csv(text)):
        cells = list(cells) + [""] * max(0, 12 - len(cells))
        if (cells[0] or "").replace(" ", "") == "更新时间" and "公司" in (cells[2] or ""):
            continue
        company = clip(re.sub(r"\s+", " ", cells[2]).strip())
        if not company:
            continue
        types = split_list(cells[4])
        positions = clip(re.sub(r"\s+", " ", cells[5]).strip())
        location = clip(re.sub(r"\s+", " ", cells[9]).strip())
        deadline_raw = clip(cells[8].strip())
        deadline_date = parse_date(deadline_raw)
        if stale(deadline_date, today):
            continue
        apply_url = parse_url(cells[7])
        notice_url = parse_url(cells[6])
        notes = "；".join(item for item in [
            clip(cells[11].strip()),
            f"公告原文：{clip(cells[6].strip())}" if cells[6].strip() and not notice_url else "",
            f"投递原文：{clip(cells[7].strip())}" if cells[7].strip() and not apply_url else "",
        ] if item)
        item = {
            "id": record_id(company, types, positions, location),
            "company": company,
            "companyType": clip(cells[1].strip()),
            "industry": clip(cells[3].strip()),
            "recruitmentTypes": types,
            "targets": parse_targets(cells[10]),
            "location": location,
            "positions": positions,
            "updatedAt": parse_date(cells[0]),
            "deadlineRaw": deadline_raw,
            "deadlineDate": deadline_date,
            "applyUrl": apply_url,
            "noticeUrl": notice_url,
            "exams": [],
            "reviewNote": notes,
            "sourceRows": f"potato:{index + 1}",
        }
        current = seen.get(item["id"])
        if not current or (item["updatedAt"] or "") >= (current["updatedAt"] or ""):
            seen[item["id"]] = item
    records = sorted(seen.values(), key=lambda item: (-len(item["updatedAt"] or ""), item["updatedAt"] or "", item["company"], item["id"]), reverse=False)
    records.sort(key=lambda item: ((item["updatedAt"] or ""), item["company"], item["id"]), reverse=True)
    records.sort(key=lambda item: item["updatedAt"] or "", reverse=True)
    return {
        "schemaVersion": 1,
        "sourceName": SOURCE_NAME,
        "sourceUrl": SOURCE_URL,
        "preparedAt": today.isoformat(),
        "records": records,
    }


def main() -> None:
    csv_path = Path(sys.argv[1] if len(sys.argv) > 1 else "data/campus/potato.raw.csv")
    out_path = Path(sys.argv[2] if len(sys.argv) > 2 else "data/campus/current.json")
    dataset = convert(csv_path.read_text(encoding="utf-8"), china_today())
    next_path = out_path.with_suffix(".json.next")
    next_path.write_text(json.dumps(dataset, ensure_ascii=False) + "\n", encoding="utf-8")
    next_path.replace(out_path)
    print(f"Wrote {len(dataset['records'])} records to {out_path} ({dataset['preparedAt']})")


if __name__ == "__main__":
    main()
