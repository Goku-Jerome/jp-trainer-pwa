#!/usr/bin/env python3
"""Phase 4 data pipeline: builds full JLPT N5-N3 decks into public/data/*.json.

Fetches open-source JLPT vocabulary CSVs from jamsinclair/open-anki-jlpt-decks
(MIT / CC-BY derived from Jonathan Waller's JLPT lists), preserves any existing
hand-curated travel seed items (`{level}_travel_NNN`), deduplicates across levels
in N5 -> N4 -> N3 order, and writes compact UTF-8 JSON files for offline PWA use.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import re
import urllib.request
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"

LEVEL_CONFIGS = [
    {
        "level": "N5",
        "key": "n5",
        "deck_id": "n5_travel",
        "filename": "n5_travel.json",
        "csv_file": "jlpt_n5.csv",
        "csv_url": "https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n5.csv",
    },
    {
        "level": "N4",
        "key": "n4",
        "deck_id": "n4_travel",
        "filename": "n4_travel.json",
        "csv_file": "jlpt_n4.csv",
        "csv_url": "https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n4.csv",
    },
    {
        "level": "N3",
        "key": "n3",
        "deck_id": "n3_travel",
        "filename": "n3_travel.json",
        "csv_file": "jlpt_n3.csv",
        "csv_url": "https://raw.githubusercontent.com/jamsinclair/open-anki-jlpt-decks/main/src/n3.csv",
    },
]

KANJI_RE = re.compile(r"[\u4e00-\u9fff々ヶヵ]")
PARENS_RE = re.compile(r"\s*\([^)]*\)")
READING_SPLIT_RE = re.compile(r"[、,;；/]+")
GLOSS_SPLIT_RE = re.compile(r"[,;]+")


def is_kana(ch: str) -> bool:
    code = ord(ch)
    return (
        0x3040 <= code <= 0x309F
        or 0x30A0 <= code <= 0x30FF
        or ch == "ー"
    )


def kata_to_hira(text: str) -> str:
    out: list[str] = []
    for ch in text:
        code = ord(ch)
        if 0x30A1 <= code <= 0x30F6:
            out.append(chr(code - 0x60))
        else:
            out.append(ch)
    return "".join(out)


def build_ruby_segments(kanji: str, reading: str) -> list[dict[str, str]]:
    if not KANJI_RE.search(kanji):
        return [{"text": kanji}]

    k_start = 0
    k_end = len(kanji)
    r_start = 0
    r_end = len(reading)

    while (
        k_start < k_end - 1
        and r_start < r_end - 1
        and is_kana(kanji[k_start])
        and kata_to_hira(kanji[k_start]) == kata_to_hira(reading[r_start])
    ):
        k_start += 1
        r_start += 1

    while (
        k_end - 1 > k_start
        and r_end - 1 > r_start
        and is_kana(kanji[k_end - 1])
        and kata_to_hira(kanji[k_end - 1]) == kata_to_hira(reading[r_end - 1])
    ):
        k_end -= 1
        r_end -= 1

    segments: list[dict[str, str]] = []
    if k_start > 0:
        segments.append({"text": kanji[:k_start]})

    mid_kanji = kanji[k_start:k_end]
    mid_reading = reading[r_start:r_end] or reading
    segments.append({"text": mid_kanji, "reading": mid_reading})

    if k_end < len(kanji):
        segments.append({"text": kanji[k_end:]})

    assert "".join(seg["text"] for seg in segments) == kanji
    return segments


def normalize_meaning_and_answers(
    raw_meaning: str, extra_readings: list[str]
) -> tuple[str, list[str]]:
    cleaned = " ".join(raw_meaning.split())
    parts = [p.strip() for p in GLOSS_SPLIT_RE.split(cleaned) if p.strip()]

    if len(cleaned) <= 80:
        display_meaning = cleaned
    else:
        chosen: list[str] = []
        total_len = 0
        for part in parts:
            next_len = total_len + len(part) + (2 if chosen else 0)
            if chosen and next_len > 78:
                break
            chosen.append(part)
            total_len = next_len
        display_meaning = ", ".join(chosen) if chosen else cleaned[:77].rstrip() + "..."

    answers: list[str] = []
    seen_answers: set[str] = set()

    def add_answer(val: str) -> None:
        norm = " ".join(val.split()).strip()
        if not norm:
            return
        lower = norm.lower()
        if lower not in seen_answers:
            seen_answers.add(lower)
            answers.append(norm)

    for part in parts:
        add_answer(part)
        stripped = PARENS_RE.sub("", part).strip()
        if stripped and stripped != part:
            add_answer(stripped)

    for r in extra_readings:
        add_answer(r)

    if not answers:
        add_answer(display_meaning)

    return display_meaning, answers[:8]


def normalize_tags(raw_tags: str, level_key: str) -> list[str]:
    tags: list[str] = [f"jlpt-{level_key}"]
    for token in raw_tags.split():
        low = token.strip().lower()
        if not low or low.startswith("jlpt"):
            continue
        if low not in tags:
            tags.append(low)
        if len(tags) >= 3:
            break
    return tags


def load_curated_seeds(path: Path, key: str) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    seed_id_re = re.compile(rf"^{re.escape(key)}_travel_\d+$")
    data = json.loads(path.read_text(encoding="utf-8"))
    return [item for item in data if isinstance(item, dict) and seed_id_re.match(str(item.get("id", "")))]


def load_csv_rows(csv_path: Path, url: str, fetch: bool) -> list[dict[str, str]]:
    if fetch or not csv_path.exists():
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "jp-trainer-pwa-deck-builder/1.0"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw_text = resp.read().decode("utf-8-sig")
        csv_path.write_text(raw_text, encoding="utf-8")
        print(f"Saved source CSV: {csv_path.name}", flush=True)
        text = raw_text
    else:
        text = csv_path.read_text(encoding="utf-8-sig")
    return list(csv.DictReader(io.StringIO(text)))


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build JLPT N5-N3 JSON decks from archived root CSVs."
    )
    parser.add_argument(
        "--fetch",
        action="store_true",
        help="Re-download jlpt_n5/n4/n3.csv into the repo root before building",
    )
    args = parser.parse_args()

    DATA_DIR.mkdir(parents=True, exist_ok=True)

    curated_by_key: dict[str, list[dict[str, Any]]] = {}
    seen_keys: set[tuple[str, str]] = set()
    seen_kanji: set[str] = set()

    # Load and register all curated seeds first so CSV imports never duplicate them
    for cfg in LEVEL_CONFIGS:
        path = DATA_DIR / cfg["filename"]
        seeds = load_curated_seeds(path, cfg["key"])
        curated_by_key[cfg["key"]] = seeds
        for item in seeds:
            kanji = str(item.get("kanji", "")).strip()
            reading = str(item.get("reading", "")).strip()
            if kanji:
                seen_kanji.add(kanji)
                seen_keys.add((kanji, reading))

    total_items = 0
    for cfg in LEVEL_CONFIGS:
        key = cfg["key"]
        level = cfg["level"]
        deck_id = cfg["deck_id"]
        out_path = DATA_DIR / cfg["filename"]
        csv_path = REPO_ROOT / cfg["csv_file"]

        seeds = curated_by_key[key]
        rows = load_csv_rows(csv_path, cfg["csv_url"], fetch=args.fetch)

        imported: list[dict[str, Any]] = []
        seq = 1

        for row in rows:
            kanji = (row.get("expression") or "").strip()
            raw_meaning = (row.get("meaning") or "").strip()
            if not kanji or not raw_meaning:
                continue

            raw_reading = (row.get("reading") or "").strip() or kanji
            reading_parts = [
                p.strip() for p in READING_SPLIT_RE.split(raw_reading) if p.strip()
            ]
            primary_reading = reading_parts[0] if reading_parts else kanji
            extra_readings = reading_parts[1:]

            dedupe_key = (kanji, primary_reading)
            if dedupe_key in seen_keys or kanji in seen_kanji:
                continue

            seen_keys.add(dedupe_key)
            seen_kanji.add(kanji)

            meaning, accepted_answers = normalize_meaning_and_answers(
                raw_meaning, extra_readings
            )
            segments = build_ruby_segments(kanji, primary_reading)
            tags = normalize_tags(row.get("tags") or "", key)

            imported.append(
                {
                    "id": f"{key}_jlpt_{seq:04d}",
                    "deckId": deck_id,
                    "kanji": kanji,
                    "reading": primary_reading,
                    "segments": segments,
                    "meaning": meaning,
                    "acceptedAnswers": accepted_answers,
                    "jlpt": level,
                    "tags": tags,
                }
            )
            seq += 1

        combined = [*seeds, *imported]
        encoded = json.dumps(combined, ensure_ascii=False, separators=(",", ":"))
        out_path.write_text(encoded, encoding="utf-8")

        size_kb = out_path.stat().st_size / 1024
        total_items += len(combined)
        print(
            f"{cfg['filename']}: {len(seeds)} curated + {len(imported)} imported "
            f"= {len(combined)} total ({size_kb:.1f} KB)",
            flush=True,
        )

    print(f"Done. Total JLPT N5-N3 items: {total_items}", flush=True)


if __name__ == "__main__":
    main()
