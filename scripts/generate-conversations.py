#!/usr/bin/env python3
"""Resumable pre-calculator for JLPT N5-N3 sample conversations via Ollama."""

from __future__ import annotations

import argparse
import json
import os
import re
import signal
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


DEFAULT_MODEL = "gemma4:26b"
DEFAULT_URL = "http://127.0.0.1:11434"
DEFAULT_NUM_CTX = 2560
DEFAULT_OUTPUT = Path("public/data/sample_conversations.json")
MAX_ATTEMPTS_PER_SCENARIO = 3
REQUEST_TIMEOUT_SECONDS = 420


@dataclass(frozen=True)
class ScenarioSpec:
    id: str
    title: str
    title_jp: str
    jlpt: str
    category: str
    setting: str
    description: str
    prompt_notes: str


SCENARIOS: list[ScenarioSpec] = [
    # N5 (Complete Beginner / First-Timer)
    ScenarioSpec(
        id="n5_airport_suica",
        title="Getting a Suica / IC Card",
        title_jp="空港でICカードを買う",
        jlpt="N5",
        category="Transport",
        setting="Ticket counter at Narita/Haneda Airport",
        description="Buying and charging a Welcome Suica/ICOCA at Narita or Haneda airport.",
        prompt_notes="22yo Australian traveler arriving in Japan for the first time, buying and loading an IC card with polite simple N5 Japanese.",
    ),
    ScenarioSpec(
        id="n5_konbini_checkout",
        title="Konbini Checkout",
        title_jp="コンビニのレジ",
        jlpt="N5",
        category="Food & Errands",
        setting="Checkout register at a 7-Eleven convenience store",
        description="Buying an onigiri and iced coffee at 7-Eleven, handling heat-up, bag, and IC card questions.",
        prompt_notes="Traveler buying onigiri and iced coffee; clerk asks about warming/bag; traveler pays with Suica/IC card.",
    ),
    ScenarioSpec(
        id="n5_ramen_order",
        title="Ordering Ramen",
        title_jp="ラーメン屋で注文",
        jlpt="N5",
        category="Dining",
        setting="Counter seat at a cozy neighborhood ramen shop",
        description="Asking for a recommendation, then ordering ramen and water or a beer politely.",
        prompt_notes="Traveler asks what is popular/recommended and orders a bowl of ramen and water/beer.",
    ),
    ScenarioSpec(
        id="n5_station_directions",
        title="Finding the Right Platform",
        title_jp="駅でホームを聞く",
        jlpt="N5",
        category="Transport",
        setting="Ticket gate at a busy Tokyo train station",
        description="Asking station staff which platform goes to Shibuya or Shinjuku.",
        prompt_notes="Traveler asks which platform (nanban-sen) goes to Shibuya/Shinjuku and confirms.",
    ),
    ScenarioSpec(
        id="n5_hostel_checkin",
        title="Hostel Check-In",
        title_jp="ホステルのチェックイン",
        jlpt="N5",
        category="Accommodation",
        setting="Front desk of a backpacker hostel in Tokyo",
        description="Checking in with a passport, asking for the Wi-Fi password and check-out time.",
        prompt_notes="22yo traveler checking in with reservation and passport, asking for Wi-Fi password and checkout time.",
    ),
    ScenarioSpec(
        id="n5_aussie_intro",
        title="Quick Intro: From Australia",
        title_jp="オーストラリアから来ました",
        jlpt="N5",
        category="Social",
        setting="Common lounge at a hostel or casual cafe",
        description="Brief friendly chat saying you're 22 and visiting from Australia.",
        prompt_notes="Friendly young local asks where traveler is from; traveler says they are 22, from Australia, and excited to be in Japan.",
    ),
    # N4 (School-Studied / Everyday Travel)
    ScenarioSpec(
        id="n4_izakaya_order",
        title="Izakaya & Nomihoudai",
        title_jp="居酒屋で注文する",
        jlpt="N4",
        category="Nightlife & Dining",
        setting="Table at a lively local izakaya",
        description="Ordering yakitori, edamame, and asking about all-you-can-drink (飲み放題) with friends.",
        prompt_notes="Traveler and friends at an izakaya ordering yakitori and edamame, and asking about nomihoudai.",
    ),
    ScenarioSpec(
        id="n4_shinkansen_ticket",
        title="Booking a Shinkansen Seat",
        title_jp="新幹線の指定席を買う",
        jlpt="N4",
        category="Transport",
        setting="JR Midori-no-Madoguchi ticket office",
        description="Reserving a window seat (Mt. Fuji side) on the Shinkansen to Kyoto or Osaka.",
        prompt_notes="Traveler books a reserved window seat (E seat / Mt. Fuji side) on the Shinkansen to Kyoto.",
    ),
    ScenarioSpec(
        id="n4_taxfree_shopping",
        title="Tax-Free Clothing Shop",
        title_jp="免税で買い物",
        jlpt="N4",
        category="Shopping",
        setting="Casual clothing store in Harajuku/Shibuya",
        description="Trying on a jacket, asking for a different size, and requesting tax-free checkout.",
        prompt_notes="Traveler asks to try on a jacket, requests another size, and asks about tax-free (menzei) with passport.",
    ),
    ScenarioSpec(
        id="n4_karaoke_checkin",
        title="Karaoke Box Check-In",
        title_jp="カラオケの受付",
        jlpt="N4",
        category="Nightlife",
        setting="Reception desk at a karaoke box in Shinjuku",
        description="Booking a room for 2 hours, choosing a drink plan, and asking how the remote works.",
        prompt_notes="22yo traveler booking a karaoke room for 2 hours, picking a one-drink or drink-bar plan, and asking about the tablet remote.",
    ),
    ScenarioSpec(
        id="n4_cafe_allergy",
        title="Cafe & Dietary Request",
        title_jp="カフェとアレルギーの確認",
        jlpt="N4",
        category="Dining",
        setting="Counter at a specialty cafe in Kyoto",
        description="Ordering a matcha latte with oat or soy milk and checking if a dish contains nuts or shellfish.",
        prompt_notes="Traveler orders a matcha latte with soy/oat milk and checks politely for nuts or shellfish allergies.",
    ),
    ScenarioSpec(
        id="n4_onsen_etiquette",
        title="Onsen & Tattoo Check",
        title_jp="温泉の受付とマナー",
        jlpt="N4",
        category="Culture",
        setting="Reception counter at a local sento or onsen",
        description="Paying entry, renting a towel, and asking politely about covering a small tattoo or locker rules.",
        prompt_notes="Traveler pays entry, rents a towel, and politely asks if a small tattoo is okay when covered with a seal/patch.",
    ),
    # N3 (Confident / Natural Conversations)
    ScenarioSpec(
        id="n3_bar_making_friends",
        title="Chatting at a Local Bar",
        title_jp="バーで地元の人と話す",
        jlpt="N3",
        category="Social",
        setting="Cozy counter bar in Golden Gai or Osaka",
        description="Talking with a Japanese uni student or young local about where you're from in Australia and favorite Japanese food.",
        prompt_notes="Natural N3 chat between a 22yo Australian traveler and a young local about hometown in Australia, trip plans, and favorite Japanese food.",
    ),
    ScenarioSpec(
        id="n3_pharmacy_sick",
        title="Pharmacy: Cold or Sore Throat",
        title_jp="薬局で症状を伝える",
        jlpt="N3",
        category="Health",
        setting="Consultation counter at a Japanese drugstore",
        description="Explaining travel fatigue or a sore throat to a pharmacist and asking how often to take medicine.",
        prompt_notes="Traveler describes a mild sore throat and fatigue, asks for medicine without drowsiness, and confirms dosage timing.",
    ),
    ScenarioSpec(
        id="n3_lost_item_station",
        title="Lost Item at the Station",
        title_jp="駅で忘れ物を探す",
        jlpt="N3",
        category="Troubleshooting",
        setting="Station lost-and-found office",
        description="Reporting a forgotten umbrella or beanie left on the Yamanote Line.",
        prompt_notes="Traveler explains they left a black beanie or umbrella on the Yamanote Line ~30 minutes ago and asks how to check.",
    ),
    ScenarioSpec(
        id="n3_takkyubin_luggage",
        title="Forwarding Luggage (Takkyubin)",
        title_jp="荷物を次のホテルへ送る",
        jlpt="N3",
        category="Travel Logistics",
        setting="Hotel reception desk",
        description="Asking hotel staff to forward a suitcase to your next hotel in Kyoto or Tokyo and confirming arrival day.",
        prompt_notes="Traveler uses takkyubin luggage forwarding to send a suitcase to their Kyoto hotel and confirms it arrives tomorrow.",
    ),
    ScenarioSpec(
        id="n3_uni_student_chat",
        title="Australia vs Japan Small Talk",
        title_jp="日本の大学生と雑談",
        jlpt="N3",
        category="Social",
        setting="Casual cafe or park bench near a university",
        description="Casual-polite chat comparing Australian beach/coffee culture with Japanese city life and seasons.",
        prompt_notes="22yo Australian and Japanese uni student chatting about Australian beaches/coffee vs Japanese convenience stores, trains, and weather.",
    ),
    ScenarioSpec(
        id="n3_splitting_bill",
        title="Splitting the Bill & Dessert",
        title_jp="お会計と割り勘",
        jlpt="N3",
        category="Dining",
        setting="Register at a casual restaurant after dinner with friends",
        description="Asking a restaurant if you can pay separately (別々で払えますか) or split a group bill smoothly.",
        prompt_notes="Traveler and friends finish dinner, ask if separate payments (betsubetsu) are possible, and settle the bill smoothly.",
    ),
]

SCENARIO_INDEX: dict[str, ScenarioSpec] = {s.id: s for s in SCENARIOS}

_stop_requested = False


def _handle_signal(signum: int, _frame: Any) -> None:
    global _stop_requested
    _stop_requested = True
    print(f"\nReceived signal {signum}. Stopping after current step...", file=sys.stderr, flush=True)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def is_valid_conversation(entry: Any) -> bool:
    if not isinstance(entry, dict):
        return False
    turns = entry.get("turns")
    key_phrases = entry.get("keyPhrases")
    cultural_tip = entry.get("culturalTip")
    if not isinstance(turns, list) or not (4 <= len(turns) <= 6):
        return False
    for turn in turns:
        if not isinstance(turn, dict):
            return False
        if turn.get("speaker") not in ("local", "traveler"):
            return False
        for field in ("speakerLabel", "jp", "reading", "romaji", "en"):
            val = turn.get(field)
            if not isinstance(val, str) or not val.strip():
                return False
    if not isinstance(key_phrases, list) or not (3 <= len(key_phrases) <= 4):
        return False
    for phrase in key_phrases:
        if not isinstance(phrase, dict):
            return False
        for field in ("jp", "reading", "romaji", "en"):
            val = phrase.get(field)
            if not isinstance(val, str) or not val.strip():
                return False
    if not isinstance(cultural_tip, str) or not cultural_tip.strip():
        return False
    return True


def load_checkpoint(path: Path) -> dict[str, dict[str, Any]]:
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"Warning: Could not parse existing checkpoint {path}: {exc}", file=sys.stderr)
        return {}

    conversations = raw.get("conversations") if isinstance(raw, dict) else None
    if not isinstance(conversations, list):
        return {}

    completed: dict[str, dict[str, Any]] = {}
    for item in conversations:
        if isinstance(item, dict) and isinstance(item.get("id"), str) and is_valid_conversation(item):
            completed[item["id"]] = item
    return completed


def save_checkpoint(path: Path, completed: dict[str, dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    ordered: list[dict[str, Any]] = []
    seen: set[str] = set()
    for spec in SCENARIOS:
        if spec.id in completed:
            ordered.append(completed[spec.id])
            seen.add(spec.id)
    for conv_id, conv in completed.items():
        if conv_id not in seen:
            ordered.append(conv)

    dataset = {
        "version": 1,
        "updatedAt": now_iso(),
        "conversations": ordered,
    }
    tmp_path = path.with_name(f"{path.name}.tmp")
    tmp_path.write_text(
        json.dumps(dataset, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    os.replace(tmp_path, path)


def build_messages(spec: ScenarioSpec) -> list[dict[str, str]]:
    if spec.jlpt == "N5":
        level_guidance = (
            "Use very simple, beginner-friendly JLPT N5 Japanese (short sentences, polite です/ます, "
            "minimal kanji, natural everyday words). Keep it approachable for someone who has never spoken Japanese."
        )
    elif spec.jlpt == "N4":
        level_guidance = (
            "Use practical JLPT N4 Japanese (polite です/ます, common travel expressions, ～ていただけますか / ～てもいいですか / ～たいです). "
            "Suitable for someone who studied some Japanese in school."
        )
    else:
        level_guidance = (
            "Use natural JLPT N3 Japanese (smooth polite-casual or polite conversation, natural connectors like 実は・ちなみに・～んですが). "
            "Realistic for a confident young traveler chatting or handling travel situations."
        )

    system_prompt = (
        "You generate realistic Japanese travel sample conversations for an offline study app.\n"
        "Target learner: a 22-year-old from Australia visiting Japan.\n"
        "Output ONLY a single valid JSON object matching the exact schema requested. No markdown fences, no commentary."
    )

    user_prompt = f"""Create a short, realistic Japanese sample conversation for this scenario:
- ID: {spec.id}
- Title: {spec.title} ({spec.title_jp})
- JLPT Level: {spec.jlpt}
- Category: {spec.category}
- Setting: {spec.setting}
- Scenario details: {spec.prompt_notes}
- Language guidance: {level_guidance}

Return a JSON object with this exact structure:
{{
  "turns": [
    {{
      "speaker": "local" or "traveler",
      "speakerLabel": "Short English role label, e.g. Staff or You (Alex)",
      "jp": "Natural Japanese line (kanji + kana)",
      "reading": "Full hiragana/katakana reading of the Japanese line (no kanji)",
      "romaji": "Clean Hepburn romaji pronunciation",
      "en": "Natural English translation",
      "note": "Optional short helpful tip in English (omit or empty string if not needed)"
    }}
  ],
  "keyPhrases": [
    {{
      "jp": "Key phrase in Japanese",
      "reading": "Full hiragana/katakana reading",
      "romaji": "Clean Hepburn romaji",
      "en": "English meaning"
    }}
  ],
  "culturalTip": "1-2 sentences of practical cultural/travel advice for a 22yo Australian in Japan for this situation."
}}

Requirements:
- "turns" must have 4 to 6 items alternating naturally between "local" and "traveler".
- "keyPhrases" must have 3 or 4 useful phrases from the conversation.
- Every "reading" must be pure kana (hiragana/katakana/punctuation), no kanji.
- Every "romaji" must be accurate Hepburn romaji.
- Keep it concise, authentic, and directly useful in Japan."""

    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]


def strip_thinking_and_fences(text: str) -> str:
    cleaned = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL | re.IGNORECASE).strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def extract_json_object(text: str) -> dict[str, Any]:
    cleaned = strip_thinking_and_fences(text)
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        parsed = json.loads(cleaned[start : end + 1])
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("Response did not contain a valid JSON object")


def call_ollama_chat(
    base_url: str,
    model: str,
    num_ctx: int,
    messages: list[dict[str, str]],
) -> str:
    url = f"{base_url.rstrip('/')}/api/chat"

    def _post(include_think: bool) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "model": model,
            "stream": False,
            "keep_alive": "15m",
            "options": {
                "num_ctx": num_ctx,
                "num_predict": 1600,
                "temperature": 0.7,
            },
            "messages": messages,
        }
        if include_think:
            payload["think"] = False

        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT_SECONDS) as resp:
            body = resp.read().decode("utf-8")
            return json.loads(body)

    try:
        result = _post(include_think=True)
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        if exc.code == 400 and "think" in err_body.lower():
            result = _post(include_think=False)
        else:
            raise RuntimeError(f"Ollama HTTP {exc.code}: {err_body}") from exc

    if isinstance(result, dict) and result.get("error"):
        raise RuntimeError(f"Ollama error: {result['error']}")

    message = result.get("message") if isinstance(result, dict) else None
    content = message.get("content") if isinstance(message, dict) else None
    if not isinstance(content, str) or not content.strip():
        raise RuntimeError("Ollama returned an empty response")
    return content


def normalize_conversation(spec: ScenarioSpec, model: str, raw_obj: dict[str, Any]) -> dict[str, Any]:
    turns_raw = raw_obj.get("turns")
    phrases_raw = raw_obj.get("keyPhrases")
    cultural_tip = raw_obj.get("culturalTip")

    turns: list[dict[str, Any]] = []
    if isinstance(turns_raw, list):
        for item in turns_raw:
            if not isinstance(item, dict):
                continue
            turn: dict[str, Any] = {
                "speaker": str(item.get("speaker", "")).strip().lower(),
                "speakerLabel": str(item.get("speakerLabel", "")).strip(),
                "jp": str(item.get("jp", "")).strip(),
                "reading": str(item.get("reading", "")).strip(),
                "romaji": str(item.get("romaji", "")).strip(),
                "en": str(item.get("en", "")).strip(),
            }
            note = item.get("note")
            if isinstance(note, str) and note.strip():
                turn["note"] = note.strip()
            turns.append(turn)

    key_phrases: list[dict[str, str]] = []
    if isinstance(phrases_raw, list):
        for item in phrases_raw:
            if not isinstance(item, dict):
                continue
            key_phrases.append(
                {
                    "jp": str(item.get("jp", "")).strip(),
                    "reading": str(item.get("reading", "")).strip(),
                    "romaji": str(item.get("romaji", "")).strip(),
                    "en": str(item.get("en", "")).strip(),
                }
            )

    candidate = {
        "id": spec.id,
        "title": spec.title,
        "titleJp": spec.title_jp,
        "jlpt": spec.jlpt,
        "category": spec.category,
        "setting": spec.setting,
        "description": spec.description,
        "model": model,
        "generatedAt": now_iso(),
        "turns": turns,
        "keyPhrases": key_phrases,
        "culturalTip": str(cultural_tip or "").strip(),
    }

    if not is_valid_conversation(candidate):
        raise ValueError("Generated conversation failed schema validation")
    return candidate


def print_status(completed: dict[str, dict[str, Any]]) -> None:
    done_count = sum(1 for s in SCENARIOS if s.id in completed)
    print(f"Sample conversation status: {done_count}/{len(SCENARIOS)} completed")
    for spec in SCENARIOS:
        mark = "DONE   " if spec.id in completed else "PENDING"
        print(f"  [{mark}] {spec.jlpt} | {spec.id:<22} | {spec.title}")


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Resumable pre-calculator for JLPT N5-N3 sample conversations using Ollama.",
    )
    parser.add_argument("--model", default=DEFAULT_MODEL, help=f"Ollama model (default: {DEFAULT_MODEL})")
    parser.add_argument("--url", default=DEFAULT_URL, help=f"Ollama base URL (default: {DEFAULT_URL})")
    parser.add_argument(
        "--num-ctx",
        type=int,
        default=DEFAULT_NUM_CTX,
        help=f"Context window size per conversation (default: {DEFAULT_NUM_CTX})",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT,
        help=f"Output JSON path (default: {DEFAULT_OUTPUT})",
    )
    parser.add_argument("--limit", type=int, default=None, help="Stop after generating N new conversations")
    parser.add_argument("--only", default=None, help="Comma-separated scenario IDs to process")
    parser.add_argument("--force", action="store_true", help="Regenerate even if already completed")
    parser.add_argument("--status", action="store_true", help="Show done vs pending status and exit")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv if argv is not None else sys.argv[1:])

    signal.signal(signal.SIGINT, _handle_signal)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _handle_signal)

    completed = load_checkpoint(args.output)

    if args.status:
        print_status(completed)
        return 0

    if args.only:
        requested_ids = [part.strip() for part in args.only.split(",") if part.strip()]
        unknown = [cid for cid in requested_ids if cid not in SCENARIO_INDEX]
        if unknown:
            print(f"Error: Unknown scenario ID(s): {', '.join(unknown)}", file=sys.stderr)
            return 2
        targets = [SCENARIO_INDEX[cid] for cid in requested_ids]
    else:
        targets = list(SCENARIOS)

    pending = [spec for spec in targets if args.force or spec.id not in completed]
    done_total = sum(1 for s in SCENARIOS if s.id in completed)
    print(
        f"Loaded {done_total}/{len(SCENARIOS)} completed conversations. {len(pending)} remaining in queue.",
        flush=True,
    )

    if not pending:
        print("All requested conversations are already pre-calculated.")
        return 0

    generated_this_run = 0
    for spec in pending:
        if _stop_requested:
            print("Stopped before starting next conversation. Checkpoint preserved.", flush=True)
            break
        if args.limit is not None and generated_this_run >= args.limit:
            print(f"Reached --limit {args.limit}. Checkpoint preserved.", flush=True)
            break

        print(f"Generating [{spec.jlpt}] {spec.id} ({spec.title}) with {args.model} (num_ctx={args.num_ctx})...", flush=True)
        started = time.monotonic()
        last_error: Exception | None = None
        saved = False

        for attempt in range(1, MAX_ATTEMPTS_PER_SCENARIO + 1):
            if _stop_requested:
                break
            try:
                raw_text = call_ollama_chat(
                    base_url=args.url,
                    model=args.model,
                    num_ctx=args.num_ctx,
                    messages=build_messages(spec),
                )
                parsed = extract_json_object(raw_text)
                conv = normalize_conversation(spec, args.model, parsed)
                completed[spec.id] = conv
                save_checkpoint(args.output, completed)
                elapsed = time.monotonic() - started
                generated_this_run += 1
                done_now = sum(1 for s in SCENARIOS if s.id in completed)
                print(
                    f"[{done_now}/{len(SCENARIOS)}] Saved {spec.id} ({elapsed:.1f}s)",
                    flush=True,
                )
                saved = True
                break
            except KeyboardInterrupt:
                print("\nInterrupted mid-request. Existing checkpoint untouched.", file=sys.stderr, flush=True)
                return 130
            except Exception as exc:  # noqa: BLE001
                last_error = exc
                print(
                    f"  Attempt {attempt}/{MAX_ATTEMPTS_PER_SCENARIO} failed for {spec.id}: {exc}",
                    file=sys.stderr,
                    flush=True,
                )

        if _stop_requested:
            print("Stop requested. Checkpoint preserved.", flush=True)
            break

        if not saved:
            print(
                f"Failed to generate {spec.id} after {MAX_ATTEMPTS_PER_SCENARIO} attempts: {last_error}",
                file=sys.stderr,
                flush=True,
            )
            return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
