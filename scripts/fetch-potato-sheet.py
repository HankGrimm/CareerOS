#!/usr/bin/env python3
"""Fetch the public potato campus sheet through the authorized Tencent Docs MCP."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILL = Path.home() / ".workbuddy/plugins/cache/workbuddy-builtin/tencent-docs-plugin"
sys.path.insert(0, str(next(SKILL.glob("*/skills/tencent-docs"))))

import tencentdocs  # noqa: E402

FILE_ID = "DRG12ZmNtSkJQbVdS"
SHEET_ID = "BB08J2"
CHUNK = 800
LAST_COL = 11


def structured(result):
    payload = result.get("result") or {}
    if payload.get("structuredContent"):
        return payload["structuredContent"]
    for item in payload.get("content") or []:
        text = item.get("text")
        if text:
            return json.loads(text)
    raise RuntimeError(json.dumps(result, ensure_ascii=False)[:500])


def call(tool, arguments):
    result, error = tencentdocs.call_tool("sheet-mcp", tool, arguments, timeout=120)
    if error:
        raise RuntimeError(error)
    return structured(result)


def main():
    output = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "data/campus/potato.raw.csv"
    output.parent.mkdir(parents=True, exist_ok=True)
    info = call("get_sheet_info", {"file_id": FILE_ID})
    sheet = next((item for item in info.get("sheets") or [] if item.get("sheet_id") == SHEET_ID), None)
    if not sheet:
        raise RuntimeError("potato sheet BB08J2 not found")
    total = int((sheet.get("used_range") or {}).get("row_count") or 0)
    print(f"rows={total}", flush=True)
    chunks = []
    start = 0
    while start < total:
        end = min(total - 1, start + CHUNK - 1)
        page = call("get_cell_data", {
            "file_id": FILE_ID,
            "sheet_id": SHEET_ID,
            "start_row": start,
            "start_col": 0,
            "end_row": end,
            "end_col": LAST_COL,
            "return_csv": True,
        })
        csv_data = page.get("csv_data") or ""
        chunks.append(csv_data.rstrip("\n"))
        print(f"fetched {start + 1}-{end + 1}/{total}", flush=True)
        start = end + 1
    output.write_text("\n".join(chunks) + "\n", encoding="utf-8")
    print(f"wrote {output} bytes={output.stat().st_size}", flush=True)


if __name__ == "__main__":
    main()
