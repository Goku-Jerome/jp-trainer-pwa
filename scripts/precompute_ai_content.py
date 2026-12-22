#!/usr/bin/env python3
"""
Overnight / batch pre-calculation script for jp-trainer-pwa.

Runs against a local or LAN Ollama server (tuned for Gemma 4 & Qwen 3.6 on a
16 GB GPU with num_ctx=4096 and streaming NDJSON) to pre-generate:
  1. trees   - Branching conversation trees (public/data/precomputed/branching_trees.json)
  2. intents - Guided intent-match phrases & keywords on tree choices
  3. samples - Listen & Shadow sample dialogues (public/data/precomputed/sample_dialogues.json)
  4. grammar - Precomputed grammar explanations (public/data/precomputed/grammar_<deck>.json)

Uses Python 3.10+ standard library only (no external pip dependencies).
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any

# Ensure Windows consoles don't crash on Japanese / emoji output
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

PREFERRED_MODELS = [
    "gemma4:26b",
    "qwen3.6:35b-a3b",
    "qwen3.6:27b",
    "gemma4:31b",
    "gemma4:12b",
    "qwen3.5:27b",
    "qwen3.5:35b-a3b",
    "qwen3:32b",
    "qwen3:14b",
]

LESSON_BLUEPRINTS: list[dict[str, Any]] = [
    {
        "id": "lesson-n5-particles-core",
        "topicId": "n5-particles-core",
        "jlpt": "N5",
        "title": "Core Sentence Glue: は, が, を, の",
        "titleJp": "基本の助詞（は・が・を・の）",
        "summary": "Master topic vs. subject, direct objects, and possession.",
        "grammarFocus": ["は (topic)", "が (subject)", "を (object)", "の (possessive)"],
        "relatedScenarioIds": ["train-ticket", "restaurant"],
        "estimatedMinutes": 10,
    },
    {
        "id": "lesson-n5-places-movement",
        "topicId": "n5-places-movement",
        "jlpt": "N5",
        "title": "Places & Movement: に, で, へ, から, まで",
        "titleJp": "場所と移動（に・で・へ・から・まで）",
        "summary": "Navigate stations, shops, and destinations with confidence.",
        "grammarFocus": ["に (destination/location)", "で (action place)", "へ (direction)", "から〜まで"],
        "relatedScenarioIds": ["train-ticket", "directions"],
        "estimatedMinutes": 12,
    },
    {
        "id": "lesson-n5-polite-requests",
        "topicId": "n5-polite-requests",
        "jlpt": "N5",
        "title": "Polite Requests & Ordering: 〜をください / 〜お願いします",
        "titleJp": "丁寧な注文とお願い",
        "summary": "Order food, buy tickets, and ask for help politely.",
        "grammarFocus": ["〜をください", "〜お願いします", "〜はありますか"],
        "relatedScenarioIds": ["restaurant", "konbini", "shopping"],
        "estimatedMinutes": 10,
    },
    {
        "id": "lesson-n5-adjectives-tense",
        "topicId": "n5-adjectives-tense",
        "jlpt": "N5",
        "title": "Describing Things: い & な Adjectives + Past/Negative",
        "titleJp": "形容詞と過去・否定",
        "summary": "Describe prices, sizes, tastes, and hotel rooms naturally.",
        "grammarFocus": ["い-adjectives", "な-adjectives", "〜かったです", "〜じゃありません"],
        "relatedScenarioIds": ["shopping", "hotel", "restaurant"],
        "estimatedMinutes": 12,
    },
    {
        "id": "lesson-n4-te-form-flow",
        "topicId": "n4-te-form-flow",
        "jlpt": "N4",
        "title": "て-Form Power Pack: Requests, Permission & Chaining",
        "titleJp": "て形の活用（依頼・許可・接続）",
        "summary": "Use 〜てください, 〜てもいいですか, and action sequences.",
        "grammarFocus": ["〜てください", "〜てもいいですか", "〜てから", "〜ています"],
        "relatedScenarioIds": ["hotel", "shopping", "directions"],
        "estimatedMinutes": 15,
    },
    {
        "id": "lesson-n4-desires-plans",
        "topicId": "n4-desires-plans",
        "jlpt": "N4",
        "title": "Expressing Plans & Wants: 〜たい, 〜つもり, 〜てみる",
        "titleJp": "希望と予定（〜たい・〜つもり・〜てみる）",
        "summary": "Talk about what you want to eat, try on, or visit.",
        "grammarFocus": ["〜たいです", "〜つもりです", "〜てみます"],
        "relatedScenarioIds": ["restaurant", "shopping", "train-ticket"],
        "estimatedMinutes": 14,
    },
    {
        "id": "lesson-n4-reasons-comparisons",
        "topicId": "n4-reasons-comparisons",
        "jlpt": "N4",
        "title": "Explaining Reasons & Comparing Options: から / ので / ほうが",
        "titleJp": "理由と比較（から・ので・ほうが）",
        "summary": "Explain preferences and compare train routes, dishes, or sizes.",
        "grammarFocus": ["〜から", "〜ので", "AよりBのほうが〜"],
        "relatedScenarioIds": ["train-ticket", "shopping", "hotel"],
        "estimatedMinutes": 14,
    },
    {
        "id": "lesson-n4-potential-problems",
        "topicId": "n4-potential-problems",
        "jlpt": "N4",
        "title": "Problem-Solving & Giving/Receiving: られる, 〜てくれますか",
        "titleJp": "可能形と授受表現",
        "summary": "Ask if something is possible and request favors politely.",
        "grammarFocus": ["potential form", "〜てくれますか", "〜ていただけますか"],
        "relatedScenarioIds": ["hotel", "konbini", "directions"],
        "estimatedMinutes": 15,
    },
    {
        "id": "lesson-n3-conditionals",
        "topicId": "n3-conditionals",
        "jlpt": "N3",
        "title": "Conditionals in Real Life: 〜たら, 〜ば, 〜なら, 〜と",
        "titleJp": "条件表現の使い分け",
        "summary": "Choose the right conditional for directions, recommendations, and rules.",
        "grammarFocus": ["〜たら", "〜ば", "〜なら", "〜と"],
        "relatedScenarioIds": ["directions", "train-ticket", "shopping"],
        "estimatedMinutes": 16,
    },
    {
        "id": "lesson-n3-nuance-softening",
        "topicId": "n3-nuance-softening",
        "jlpt": "N3",
        "title": "Softening & Nuance: 〜のですが, 〜ようです, 〜わけ",
        "titleJp": "配慮と推量の表現",
        "summary": "Sound natural and polite when asking questions or explaining issues.",
        "grammarFocus": ["〜のですが", "〜ようです", "〜はずです", "〜わけ"],
        "relatedScenarioIds": ["hotel", "train-ticket", "restaurant"],
        "estimatedMinutes": 16,
    },
    {
        "id": "lesson-n3-passive-causative",
        "topicId": "n3-passive-causative",
        "jlpt": "N3",
        "title": "Passive & Causative-Passive: 〜られる / 〜させられる",
        "titleJp": "受身と使役受身",
        "summary": "Understand announcements, wait times, and polite service phrasing.",
        "grammarFocus": ["passive 〜られる", "causative 〜させる", "〜させていただけますか"],
        "relatedScenarioIds": ["hotel", "restaurant", "konbini"],
        "estimatedMinutes": 18,
    },
    {
        "id": "lesson-n3-keigo-service",
        "topicId": "n3-keigo-service",
        "jlpt": "N3",
        "title": "Service Keigo Decoder: 尊敬語 & 謙譲語 in Shops & Hotels",
        "titleJp": "接客敬語の理解と対応",
        "summary": "Understand what staff say to you and respond smoothly.",
        "grammarFocus": ["いらっしゃいます", "お〜になります", "いたします", "ございます"],
        "relatedScenarioIds": ["hotel", "konbini", "train-ticket", "shopping"],
        "estimatedMinutes": 18,
    },
]

JLPT_LEVELS = ["N5", "N4", "N3"]
DEFAULT_DECKS = ["n5_travel", "n4_travel", "n3_travel"]

# Mirrored from src/services/tutorPrompts.ts
ROLEPLAY_SCENARIOS: list[dict[str, str]] = [
    {
        "id": "train-ticket",
        "title": "Train Ticket Counter",
        "titleJp": "駅の切符売り場",
        "description": "Buy a ticket to Kyoto and ask about the platform or time.",
        "aiRole": "a polite JR ticket office clerk",
        "setting": "The ticket counter at Tokyo Station",
        "learnerGoal": "buy a train ticket to Kyoto and confirm the platform or departure",
    },
    {
        "id": "restaurant",
        "title": "Ramen Shop",
        "titleJp": "ラーメン屋",
        "description": "Order food and a drink, then ask for the bill.",
        "aiRole": "friendly staff at a busy neighborhood ramen shop",
        "setting": "A cozy ramen shop counter in Japan",
        "learnerGoal": "order ramen and a drink, and ask to pay the bill",
    },
    {
        "id": "hotel",
        "title": "Hotel Check-In",
        "titleJp": "ホテルのチェックイン",
        "description": "Check in with your reservation and ask about breakfast or Wi-Fi.",
        "aiRole": "a courteous hotel front desk receptionist",
        "setting": "The lobby desk of a business hotel",
        "learnerGoal": "check in using your reservation and confirm a hotel detail",
    },
    {
        "id": "konbini",
        "title": "Convenience Store",
        "titleJp": "コンビニ",
        "description": "Pay for snacks, handle bag/heat-up questions, and choose payment.",
        "aiRole": "a brisk, polite convenience store (konbini) clerk",
        "setting": "The checkout register at a Japanese konbini",
        "learnerGoal": "complete checkout, answering about warming food, a bag, and payment",
    },
    {
        "id": "directions",
        "title": "Asking Directions",
        "titleJp": "道を聞く",
        "description": "Ask a local how to get to an exit or nearby landmark.",
        "aiRole": "a helpful local resident",
        "setting": "Outside near Shinjuku Station",
        "learnerGoal": "ask for and understand directions to the station exit or landmark",
    },
    {
        "id": "shopping",
        "title": "Clothing Shop",
        "titleJp": "服屋で買い物",
        "description": "Ask about sizes, prices, and whether you can try something on.",
        "aiRole": "an attentive clothing shop clerk",
        "setting": "A casual clothing store in Shibuya",
        "learnerGoal": "ask about sizes or prices, try something on, and decide to buy",
    },
]

GRAMMAR_SYSTEM_PROMPT = (
    "You are a patient, precise Japanese grammar and vocabulary teacher for "
    "English-speaking learners (JLPT N5–N3). "
    "Answer in clear English, putting hiragana/katakana readings in parentheses after kanji "
    "(e.g., 切符 (きっぷ)). "
    "If you are unsure about something, say so plainly rather than guessing. "
    "Format your response with simple markdown: ### headings, - bullet lists, and **bold** for key terms."
)

JLPT_GUIDANCE = {
    "N5": "Use simple, polite です/ます Japanese with basic JLPT N5 vocabulary and grammar.",
    "N4": "Use natural polite です/ます Japanese at JLPT N4 level (て-form requests, たい, んです, てもいいですか, etc.).",
    "N3": "Use natural polite Japanese at JLPT N3 level (〜ていただけますか, 〜でしょうか, polite keigo from staff, realistic travel nuances).",
}


def utc_now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def strip_thinking(text: str) -> str:
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", text, flags=re.IGNORECASE)
    open_idx = cleaned.lower().find("<think>")
    if open_idx != -1:
        cleaned = cleaned[:open_idx]
    return cleaned.strip()


def extract_json_payload(raw_text: str) -> Any:
    cleaned = strip_thinking(raw_text)
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        # Try slicing outermost JSON object or array
        obj_start = cleaned.find("{")
        obj_end = cleaned.rfind("}")
        arr_start = cleaned.find("[")
        arr_end = cleaned.rfind("]")
        candidates: list[str] = []
        if obj_start != -1 and obj_end > obj_start:
            candidates.append(cleaned[obj_start : obj_end + 1])
        if arr_start != -1 and arr_end > arr_start:
            candidates.append(cleaned[arr_start : arr_end + 1])
        for cand in candidates:
            try:
                return json.loads(cand)
            except json.JSONDecodeError:
                continue
        raise


def atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    content = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    try:
        tmp_path.write_text(content, encoding="utf-8")
        # Windows Defender / file watchers can briefly lock newly written or target files
        for attempt in range(8):
            try:
                os.replace(tmp_path, path)
                return
            except PermissionError:
                if attempt == 7:
                    raise
                time.sleep(0.15)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def load_json_if_exists(path: Path) -> Any:
    if not path.exists():
        return None
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def dedupe_strings(values: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for val in values:
        s = str(val).strip()
        if s and s.lower() not in seen:
            seen.add(s.lower())
            out.append(s)
    return out


def format_duration(seconds: float) -> str:
    if seconds < 0 or seconds != seconds:
        return "--"
    secs = int(seconds)
    hours, rem = divmod(secs, 3600)
    mins, s = divmod(rem, 60)
    if hours > 0:
        return f"{hours}h {mins:02d}m"
    if mins > 0:
        return f"{mins}m {s:02d}s"
    return f"{s}s"


@dataclass
class GenerationStats:
    calls: int = 0
    total_tokens: int = 0
    total_chars: int = 0
    total_seconds: float = 0.0

    def record(self, tokens: int, chars: int, elapsed: float) -> None:
        self.calls += 1
        self.total_tokens += tokens
        self.total_chars += chars
        self.total_seconds += max(0.001, elapsed)

    @property
    def avg_tps(self) -> float:
        if self.total_seconds <= 0:
            return 0.0
        if self.total_tokens > 0:
            return self.total_tokens / self.total_seconds
        return (self.total_chars / 3.5) / self.total_seconds

    @property
    def avg_call_seconds(self) -> float:
        return self.total_seconds / self.calls if self.calls > 0 else 0.0


class OllamaClient:
    def __init__(
        self,
        base_url: str,
        num_ctx: int = 4096,
        temperature: float = 0.4,
        timeout: int = 600,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.num_ctx = num_ctx
        self.temperature = temperature
        self.timeout = timeout
        self.supports_think_param = True
        self.stats = GenerationStats()

    def list_models(self) -> list[str]:
        req = urllib.request.Request(f"{self.base_url}/api/tags", method="GET")
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        models: list[str] = []
        for entry in data.get("models", []):
            name = entry.get("name") or entry.get("model") or ""
            if name:
                models.append(name)
        return models

    def pick_best_model(self) -> str:
        installed = self.list_models()
        if not installed:
            raise RuntimeError(
                f"No models found at {self.base_url}. Run `ollama pull gemma4:26b` or `ollama pull qwen3.6:35b-a3b` first."
            )
        lower_map = {m.lower(): m for m in installed}
        for preferred in PREFERRED_MODELS:
            if preferred.lower() in lower_map:
                return lower_map[preferred.lower()]
            prefix = preferred.lower()
            for inst in installed:
                if inst.lower().startswith(prefix):
                    return inst
        return installed[0]

    def chat_stream(
        self,
        model: str,
        messages: list[dict[str, str]],
        *,
        json_schema: dict[str, Any] | str | None = None,
        think: bool | None = None,
        temperature: float | None = None,
    ) -> str:
        payload: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "stream": True,
            "options": {
                "num_ctx": self.num_ctx,
                "temperature": self.temperature if temperature is None else temperature,
            },
        }
        if json_schema is not None:
            payload["format"] = json_schema
        if think is not None and self.supports_think_param:
            payload["think"] = think

        try:
            return self._execute_stream(payload)
        except urllib.error.HTTPError as err:
            body = ""
            try:
                body = err.read().decode("utf-8", errors="replace")
            except Exception:
                pass
            if err.code == 400 and "think" in payload and "think" in body.lower():
                # Older Ollama version or model doesn't support explicit `think` param
                self.supports_think_param = False
                payload.pop("think", None)
                return self._execute_stream(payload)
            raise RuntimeError(f"Ollama HTTP {err.code}: {body or err.reason}") from err

    def _execute_stream(self, payload: dict[str, Any]) -> str:
        raw_body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/api/chat",
            data=raw_body,
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        t0 = time.monotonic()
        chunks: list[str] = []
        eval_count = 0

        with urllib.request.urlopen(req, timeout=self.timeout) as resp:
            for raw_line in resp:
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                chunk = json.loads(line)
                if chunk.get("error"):
                    raise RuntimeError(f"Ollama error: {chunk['error']}")
                msg = chunk.get("message") or {}
                content = msg.get("content")
                if content:
                    chunks.append(content)
                    if getattr(self, "stream_tokens", False):
                        sys.stdout.write(content)
                        sys.stdout.flush()
                if chunk.get("done"):
                    if getattr(self, "stream_tokens", False):
                        sys.stdout.write("\n")
                        sys.stdout.flush()
                    eval_count = int(chunk.get("eval_count") or 0)
                    break

        elapsed = time.monotonic() - t0
        full_text = "".join(chunks)
        self.stats.record(eval_count, len(full_text), elapsed)
        return full_text

    def chat_json(
        self,
        model: str,
        messages: list[dict[str, str]],
        *,
        schema: dict[str, Any] | str,
        validator: Any,
        think: bool | None,
        retries: int = 3,
        temperature: float | None = None,
    ) -> Any:
        last_err: Exception | None = None
        current_messages = list(messages)

        for attempt in range(1, retries + 1):
            try:
                raw = self.chat_stream(
                    model,
                    current_messages,
                    json_schema=schema,
                    think=think,
                    temperature=temperature,
                )
                parsed = extract_json_payload(raw)
                validated = validator(parsed)
                return validated
            except Exception as exc:
                last_err = exc
                print(
                    f"    [retry {attempt}/{retries}] JSON validation failed: {exc}",
                    flush=True,
                )
                if attempt < retries:
                    current_messages = list(messages) + [
                        {
                            "role": "user",
                            "content": (
                                f"Your previous output failed validation ({exc}). "
                                "Output ONLY valid JSON matching the requested schema, with no extra commentary."
                            ),
                        }
                    ]
        raise RuntimeError(f"Failed after {retries} attempts: {last_err}")


def resolve_think_flag(mode: str, is_reasoning_heavy: bool) -> bool | None:
    if mode == "on":
        return True
    if mode == "off":
        return False
    # auto: keep thinking off for structured JSON tree/intent/sample tasks,
    # omit (use model default) for grammar & review passes.
    return None if is_reasoning_heavy else False


# ---------------------------------------------------------------------------
# JSON Schemas & Validators
# ---------------------------------------------------------------------------

def make_tree_node_schema(num_choices: int, is_terminal: bool) -> dict[str, Any]:
    if is_terminal or num_choices <= 0:
        return {
            "type": "object",
            "required": ["jp", "en", "tip"],
            "properties": {
                "jp": {"type": "string"},
                "en": {"type": "string"},
                "tip": {"type": ["string", "null"]},
            },
        }
    return {
        "type": "object",
        "required": ["jp", "en", "tip", "choices"],
        "properties": {
            "jp": {"type": "string"},
            "en": {"type": "string"},
            "tip": {"type": ["string", "null"]},
            "choices": {
                "type": "array",
                "minItems": num_choices,
                "maxItems": num_choices,
                "items": {
                    "type": "object",
                    "required": [
                        "intent",
                        "quality",
                        "labelJp",
                        "labelReading",
                        "labelEn",
                        "intentPhrases",
                        "keywords",
                    ],
                    "properties": {
                        "intent": {"type": "string"},
                        "quality": {
                            "type": "string",
                            "enum": ["natural", "alternative", "mistake"],
                        },
                        "labelJp": {"type": "string"},
                        "labelReading": {"type": "string"},
                        "labelEn": {"type": "string"},
                        "intentPhrases": {
                            "type": "array",
                            "items": {"type": "string"},
                        },
                        "keywords": {
                            "type": "array",
                            "items": {"type": "string"},
                        },
                    },
                },
            },
        },
    }


def validate_tree_node(
    data: Any, expected_choices: int, is_terminal: bool
) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise ValueError("Node payload must be a JSON object")
    jp = str(data.get("jp", "")).strip()
    en = str(data.get("en", "")).strip()
    tip_raw = data.get("tip")
    tip = str(tip_raw).strip() if isinstance(tip_raw, str) and tip_raw.strip() else None
    if not jp or not en:
        raise ValueError("Node must have non-empty 'jp' and 'en'")

    if is_terminal or expected_choices <= 0:
        return {"jp": jp, "en": en, "tip": tip, "choices": []}

    raw_choices = data.get("choices")
    if not isinstance(raw_choices, list) or len(raw_choices) < expected_choices:
        raise ValueError(
            f"Expected {expected_choices} choices, got {len(raw_choices) if isinstance(raw_choices, list) else type(raw_choices).__name__}"
        )

    cleaned_choices: list[dict[str, Any]] = []
    for idx, ch in enumerate(raw_choices[:expected_choices]):
        if not isinstance(ch, dict):
            raise ValueError(f"Choice {idx} is not an object")
        label_jp = str(ch.get("labelJp", "")).strip()
        label_en = str(ch.get("labelEn", "")).strip()
        if not label_jp or not label_en:
            raise ValueError(f"Choice {idx} missing labelJp or labelEn")
        quality = str(ch.get("quality", "natural")).strip().lower()
        if quality not in {"natural", "alternative", "mistake"}:
            quality = "natural" if idx == 0 else "alternative"
        intent = str(ch.get("intent", f"option_{idx + 1}")).strip()
        reading = str(ch.get("labelReading", "")).strip()
        phrases = dedupe_strings(
            [label_jp, reading, label_en] + [str(x) for x in (ch.get("intentPhrases") or [])]
        )
        keywords = dedupe_strings([str(x) for x in (ch.get("keywords") or [])])
        cleaned_choices.append(
            {
                "intent": intent,
                "quality": quality,
                "labelJp": label_jp,
                "labelReading": reading,
                "labelEn": label_en,
                "intentPhrases": phrases,
                "keywords": keywords,
            }
        )

    return {"jp": jp, "en": en, "tip": tip, "choices": cleaned_choices}


INTENT_ENRICH_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["choices"],
    "properties": {
        "choices": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["id", "intentPhrases", "keywords"],
                "properties": {
                    "id": {"type": "string"},
                    "intentPhrases": {"type": "array", "items": {"type": "string"}},
                    "keywords": {"type": "array", "items": {"type": "string"}},
                },
            },
        }
    },
}


def validate_intent_enrichment(
    data: Any, expected_ids: list[str]
) -> dict[str, dict[str, list[str]]]:
    if not isinstance(data, dict) or not isinstance(data.get("choices"), list):
        raise ValueError("Intent payload must contain a 'choices' array")
    by_id: dict[str, dict[str, list[str]]] = {}
    for entry in data["choices"]:
        if not isinstance(entry, dict):
            continue
        cid = str(entry.get("id", "")).strip()
        if not cid:
            continue
        phrases = dedupe_strings([str(x) for x in (entry.get("intentPhrases") or [])])
        keywords = dedupe_strings([str(x) for x in (entry.get("keywords") or [])])
        if phrases or keywords:
            by_id[cid] = {"intentPhrases": phrases, "keywords": keywords}
    missing = [cid for cid in expected_ids if cid not in by_id]
    if missing:
        raise ValueError(f"Missing intent enrichments for: {', '.join(missing)}")
    return by_id


SAMPLE_DIALOGUE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["title", "titleJp", "summary", "keyVocab", "turns"],
    "properties": {
        "title": {"type": "string"},
        "titleJp": {"type": "string"},
        "summary": {"type": "string"},
        "keyVocab": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["jp", "reading", "en"],
                "properties": {
                    "jp": {"type": "string"},
                    "reading": {"type": "string"},
                    "en": {"type": "string"},
                },
            },
        },
        "turns": {
            "type": "array",
            "minItems": 6,
            "items": {
                "type": "object",
                "required": ["speaker", "jp", "reading", "en"],
                "properties": {
                    "speaker": {"type": "string", "enum": ["partner", "learner"]},
                    "jp": {"type": "string"},
                    "reading": {"type": "string"},
                    "en": {"type": "string"},
                    "note": {"type": ["string", "null"]},
                },
            },
        },
    },
}


def validate_sample_dialogue(data: Any) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise ValueError("Sample dialogue must be a JSON object")
    title = str(data.get("title", "")).strip()
    title_jp = str(data.get("titleJp", "")).strip()
    summary = str(data.get("summary", "")).strip()
    if not title or not summary:
        raise ValueError("Sample dialogue requires title and summary")

    raw_turns = data.get("turns")
    if not isinstance(raw_turns, list) or len(raw_turns) < 4:
        raise ValueError("Sample dialogue must have at least 4 turns")

    turns: list[dict[str, Any]] = []
    for idx, t in enumerate(raw_turns):
        if not isinstance(t, dict):
            raise ValueError(f"Turn {idx} is not an object")
        speaker = str(t.get("speaker", "")).strip().lower()
        if speaker not in {"partner", "learner"}:
            speaker = "partner" if idx % 2 == 0 else "learner"
        jp = str(t.get("jp", "")).strip()
        reading = str(t.get("reading", "")).strip() or jp
        en = str(t.get("en", "")).strip()
        note_raw = t.get("note")
        note = str(note_raw).strip() if isinstance(note_raw, str) and note_raw.strip() else None
        if not jp or not en:
            raise ValueError(f"Turn {idx} missing jp or en")
        turns.append(
            {
                "speaker": speaker,
                "jp": jp,
                "reading": reading,
                "en": en,
                "note": note,
            }
        )

    key_vocab: list[dict[str, str]] = []
    for v in data.get("keyVocab") or []:
        if isinstance(v, dict) and v.get("jp") and v.get("en"):
            key_vocab.append(
                {
                    "jp": str(v["jp"]).strip(),
                    "reading": str(v.get("reading") or v["jp"]).strip(),
                    "en": str(v["en"]).strip(),
                }
            )

    return {
        "title": title,
        "titleJp": title_jp or title,
        "summary": summary,
        "keyVocab": key_vocab[:8],
        "turns": turns,
    }


# ---------------------------------------------------------------------------
# Prompt Builders
# ---------------------------------------------------------------------------

def build_node_prompt(
    scenario: dict[str, str],
    jlpt: str,
    history: list[dict[str, str]],
    depth: int,
    num_choices: int,
    is_terminal: bool,
) -> list[dict[str, str]]:
    system = (
        "You are designing a branching Japanese conversation trainer for English-speaking travelers.\n"
        f"Target level: JLPT {jlpt}. {JLPT_GUIDANCE[jlpt]}\n"
        f"AI partner role: {scenario['aiRole']}.\n"
        f"Setting: {scenario['setting']}.\n"
        f"Learner's goal: {scenario['learnerGoal']}.\n"
        "Respond ONLY with valid JSON matching the requested schema."
    )

    if not history:
        history_text = "(Start of conversation — generate the partner's opening greeting/question.)"
    else:
        lines = []
        for item in history:
            role_label = "Partner" if item["role"] == "partner" else "Learner"
            lines.append(f"- {role_label}: {item['text']}")
        history_text = "\n".join(lines)

    if is_terminal or num_choices <= 0:
        task_instruction = (
            f"This is turn depth {depth} (FINAL CLOSING TURN of this branch).\n"
            "- Generate the partner's natural closing Japanese line (`jp`), English translation (`en`), "
            "and an encouraging wrap-up `tip` in English praising the learner or summarizing a key takeaway.\n"
            "- If the learner's last reply was a mistake (`mistake`), gently correct it in `tip` while staying polite in `jp`."
        )
    else:
        quality_hint = (
            "Include 1 'natural' polite response, 1 'alternative' valid response (e.g., a different item/question), "
            "and 1 'mistake' response (a realistic beginner grammar/word-choice mistake or English/romaji fallback)."
            if num_choices >= 3
            else "Include 1 'natural' polite response and 1 'alternative' valid response (or a realistic beginner 'mistake' if helpful)."
        )
        task_instruction = (
            f"This is turn depth {depth}.\n"
            "- Generate the partner's next Japanese line (`jp`), English translation (`en`), and optional `tip` "
            "(if the learner's previous message had a mistake, explain the correction kindly in `tip`; otherwise omit or keep brief).\n"
            f"- Generate exactly {num_choices} distinct learner `choices` that logically follow the partner's line.\n"
            f"- {quality_hint}\n"
            "- For each choice, provide `intent` (short snake_case label), `quality`, `labelJp` (natural Japanese), "
            "`labelReading` (full hiragana/katakana reading), `labelEn` (English), "
            "`intentPhrases` (5-6 phrases a learner might type in kanji, hiragana, romaji, or English), "
            "and `keywords` (4-6 key words/stems in Japanese, romaji, or English)."
        )

    user = (
        f"Conversation so far:\n{history_text}\n\n"
        f"{task_instruction}"
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def build_review_node_prompt(
    scenario: dict[str, str],
    jlpt: str,
    node_data: dict[str, Any],
    is_terminal: bool,
) -> list[dict[str, str]]:
    system = (
        f"You are a strict native Japanese language editor reviewing JLPT {jlpt} roleplay content.\n"
        "Check that:\n"
        "1. All Japanese (`jp`, `labelJp`) is natural, polite, and fits the scene.\n"
        "2. All readings (`labelReading`) are 100% accurate hiragana/katakana.\n"
        "3. `en` and `tip` accurately explain the Japanese without hallucinated meanings.\n"
        "4. Fix any unnatural phrasing or reading errors and return the exact same JSON structure."
    )
    user = (
        f"Scenario: {scenario['title']} ({scenario['setting']}), JLPT {jlpt}, terminal={is_terminal}.\n"
        f"Review and polish this JSON:\n{json.dumps(node_data, ensure_ascii=False)}"
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def build_intent_enrich_prompt(
    scenario: dict[str, str],
    jlpt: str,
    node: dict[str, Any],
) -> list[dict[str, str]]:
    system = (
        "You generate intent-matching variations for a Japanese travel roleplay app.\n"
        "A learner may type their reply in kanji, hiragana, romaji, casual/polite Japanese, or English.\n"
        "For each choice, output:\n"
        "- `id`: exact choice id provided\n"
        "- `intentPhrases`: 8 to 12 realistic phrases the learner might type for THIS intent "
        "(include kanji, hiragana, romaji, short variants, and English equivalents)\n"
        "- `keywords`: 5 to 8 distinctive words/tokens (Japanese, kana, romaji, English) that distinguish "
        "this choice from the sibling choices at the same turn.\n"
        "Return ONLY valid JSON."
    )
    choices_summary = [
        {
            "id": ch["id"],
            "intent": ch.get("intent", ""),
            "quality": ch.get("quality", "natural"),
            "labelJp": ch["labelJp"],
            "labelReading": ch.get("labelReading", ""),
            "labelEn": ch["labelEn"],
        }
        for ch in node.get("choices", [])
    ]
    user = (
        f"Scenario: {scenario['title']} (JLPT {jlpt})\n"
        f"Partner line: {node['jp']} ({node['en']})\n"
        f"Learner choices at this turn:\n{json.dumps(choices_summary, ensure_ascii=False, indent=2)}"
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def build_sample_dialogue_prompt(
    scenario: dict[str, str],
    jlpt: str,
    variation_index: int,
    total_variations: int,
) -> list[dict[str, str]]:
    variation_focus = (
        "Standard, smooth interaction accomplishing the main goal."
        if variation_index == 1
        else f"Variation #{variation_index} of {total_variations}: include a realistic minor complication, "
        "clarification question, or alternative choice (e.g., sold out, different payment, asking for recommendation)."
    )
    system = (
        "You write realistic, natural Japanese Listen & Shadow roleplay dialogues for travelers.\n"
        f"Target level: JLPT {jlpt}. {JLPT_GUIDANCE[jlpt]}\n"
        f"Partner role: {scenario['aiRole']} at {scenario['setting']}.\n"
        f"Learner goal: {scenario['learnerGoal']}.\n"
        "Output ONLY valid JSON matching the requested schema."
    )
    user = (
        f"Write a complete 6 to 8 turn dialogue for '{scenario['title']}' at JLPT {jlpt}.\n"
        f"Scenario focus: {variation_focus}\n"
        "Requirements:\n"
        "- Alternate between `partner` (starting first) and `learner`.\n"
        "- Every turn must include `jp` (natural Japanese), `reading` (full hiragana/katakana reading of `jp`), "
        "`en` (natural English translation), and optional `note` (brief helpful grammar/cultural tip on 2-3 key turns).\n"
        "- Include 4-6 `keyVocab` items from the dialogue (`jp`, `reading`, `en`)."
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def build_grammar_explain_prompt(item: dict[str, Any]) -> str:
    lines = [
        f"Word: {item['kanji']} ({item['reading']}) — \"{item['meaning']}\"",
        f"JLPT level: {item['jlpt']}",
    ]
    example = item.get("example")
    if isinstance(example, dict) and example.get("jp"):
        lines.append(f"Example sentence: {example['jp']}")
        if example.get("en"):
            lines.append(f"Example meaning: {example['en']}")

    has_example = isinstance(example, dict) and bool(example.get("jp"))
    lines.extend(
        [
            "",
            "Explain this word concisely (under 250 words) using these 4 sections:",
            "1. ### Meaning & usage — nuance, politeness level, and how travelers use it.",
            (
                "2. ### Sentence breakdown — break down the example sentence piece by piece, explaining particles and conjugations."
                if has_example
                else "2. ### Typical patterns — common particles or sentence patterns used with this word."
            ),
            "3. ### More examples — 2 short travel/everyday sentences with kana readings and English translations.",
            "4. ### Common mistake — one frequent learner mistake to watch out for.",
        ]
    )
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Task Runners
# ---------------------------------------------------------------------------

def load_trees_dataset(path: Path) -> dict[str, Any]:
    existing = load_json_if_exists(path)
    if isinstance(existing, dict) and isinstance(existing.get("trees"), list):
        return existing
    return {"version": 1, "updatedAt": utc_now_iso(), "trees": []}


def save_trees_dataset(path: Path, dataset: dict[str, Any]) -> None:
    dataset["updatedAt"] = utc_now_iso()
    atomic_write_json(path, dataset)


def run_trees_task(
    client: OllamaClient,
    model: str,
    review_model: str | None,
    out_dir: Path,
    scenarios: list[dict[str, str]],
    levels: list[str],
    branching_schedule: list[int],
    args: argparse.Namespace,
) -> None:
    trees_path = out_dir / "branching_trees.json"
    dataset = load_trees_dataset(trees_path)
    tree_map: dict[str, dict[str, Any]] = {
        t["id"]: t for t in dataset["trees"] if isinstance(t, dict) and t.get("id")
    }

    total_targets = len(scenarios) * len(levels)
    if args.limit is not None:
        total_targets = min(total_targets, args.limit)

    think_gen = resolve_think_flag(args.think, is_reasoning_heavy=False)
    think_rev = resolve_think_flag(args.think, is_reasoning_heavy=True)

    processed = 0
    for scenario in scenarios:
        for jlpt in levels:
            if args.limit is not None and processed >= args.limit:
                break
            processed += 1

            tree_id = f"{scenario['id']}_{jlpt.lower()}"
            existing = tree_map.get(tree_id)
            if existing and not args.overwrite:
                if existing.get("source") == "ollama" and is_tree_complete(existing):
                    print(
                        f"[trees {processed}/{total_targets}] Skipping complete tree {tree_id}",
                        flush=True,
                    )
                    continue
                if existing.get("source") == "seed" and args.keep_seeds:
                    print(
                        f"[trees {processed}/{total_targets}] Keeping seed tree {tree_id}",
                        flush=True,
                    )
                    continue

            print(
                f"\n[trees {processed}/{total_targets}] Generating branching tree: {tree_id} "
                f"(schedule={branching_schedule})",
                flush=True,
            )
            if args.dry_run:
                continue

            # Reuse existing partial ollama tree if resuming without --overwrite
            if (
                existing
                and not args.overwrite
                and existing.get("source") == "ollama"
            ):
                tree = existing
            else:
                tree = {
                    "id": tree_id,
                    "scenarioId": scenario["id"],
                    "jlpt": jlpt,
                    "title": scenario["title"],
                    "titleJp": scenario["titleJp"],
                    "description": scenario["description"],
                    "rootNodeId": "n0",
                    "nodes": {},
                    "model": model,
                    "reviewModel": review_model,
                    "generatedAt": utc_now_iso(),
                    "source": "ollama",
                }
                tree_map[tree_id] = tree
                dataset["trees"] = list(tree_map.values())

            nodes: dict[str, dict[str, Any]] = tree["nodes"]

            # BFS queue: (node_id, depth, history_list)
            queue: deque[tuple[str, int, list[dict[str, str]]]] = deque()
            queue.append(("n0", 0, []))

            node_counter = len(nodes)
            while queue:
                node_id, depth, history = queue.popleft()
                is_terminal = depth >= len(branching_schedule)
                num_choices = 0 if is_terminal else branching_schedule[depth]

                existing_node = nodes.get(node_id)
                if (
                    existing_node
                    and not args.overwrite
                    and existing_node.get("source") == "ollama"
                    and (existing_node.get("isTerminal") or len(existing_node.get("choices", [])) == num_choices)
                ):
                    # Re-enqueue children so BFS continues through resumed branches
                    if not existing_node.get("isTerminal"):
                        for ch in existing_node.get("choices", []):
                            next_id = ch.get("nextNodeId")
                            if next_id:
                                next_hist = history + [
                                    {"role": "partner", "text": existing_node["jp"]},
                                    {"role": "learner", "text": ch["labelJp"]},
                                ]
                                queue.append((next_id, depth + 1, next_hist))
                    continue

                schema = make_tree_node_schema(num_choices, is_terminal)
                messages = build_node_prompt(
                    scenario, jlpt, history, depth, num_choices, is_terminal
                )
                generated = client.chat_json(
                    model,
                    messages,
                    schema=schema,
                    validator=lambda d, nc=num_choices, term=is_terminal: validate_tree_node(
                        d, nc, term
                    ),
                    think=think_gen,
                    retries=args.retries,
                )

                if review_model:
                    rev_messages = build_review_node_prompt(
                        scenario, jlpt, generated, is_terminal
                    )
                    generated = client.chat_json(
                        review_model,
                        rev_messages,
                        schema=schema,
                        validator=lambda d, nc=num_choices, term=is_terminal: validate_tree_node(
                            d, nc, term
                        ),
                        think=think_rev,
                        retries=args.retries,
                        temperature=0.2,
                    )

                built_choices: list[dict[str, Any]] = []
                if not is_terminal:
                    for idx, ch in enumerate(generated["choices"]):
                        next_id = f"{node_id}_c{idx + 1}"
                        choice_id = f"{node_id}_opt{idx + 1}"
                        built_choices.append(
                            {
                                "id": choice_id,
                                "intent": ch["intent"],
                                "quality": ch["quality"],
                                "labelJp": ch["labelJp"],
                                "labelReading": ch["labelReading"],
                                "labelEn": ch["labelEn"],
                                "intentPhrases": ch["intentPhrases"],
                                "keywords": ch["keywords"],
                                "nextNodeId": next_id,
                                "intentEnriched": False,
                            }
                        )
                        next_hist = history + [
                            {"role": "partner", "text": generated["jp"]},
                            {"role": "learner", "text": ch["labelJp"]},
                        ]
                        queue.append((next_id, depth + 1, next_hist))

                nodes[node_id] = {
                    "id": node_id,
                    "depth": depth,
                    "jp": generated["jp"],
                    "en": generated["en"],
                    "tip": generated["tip"],
                    "isTerminal": is_terminal or len(built_choices) == 0,
                    "choices": built_choices,
                    "source": "ollama",
                }
                node_counter += 1
                tree["model"] = model
                tree["reviewModel"] = review_model
                tree["generatedAt"] = utc_now_iso()
                tree["source"] = "ollama"
                dataset["trees"] = list(tree_map.values())
                save_trees_dataset(trees_path, dataset)
                print(
                    f"  saved {tree_id}:{node_id} (depth={depth}, nodes={len(nodes)}, "
                    f"avg={client.stats.avg_tps:.1f} tok/s)",
                    flush=True,
                )


def is_tree_complete(tree: dict[str, Any]) -> bool:
    nodes = tree.get("nodes") or {}
    root_id = tree.get("rootNodeId")
    if not root_id or root_id not in nodes:
        return False
    for node in nodes.values():
        if not node.get("isTerminal"):
            for ch in node.get("choices", []):
                if ch.get("nextNodeId") not in nodes:
                    return False
    return True


def run_intents_task(
    client: OllamaClient,
    model: str,
    out_dir: Path,
    scenarios: list[dict[str, str]],
    levels: list[str],
    args: argparse.Namespace,
) -> None:
    trees_path = out_dir / "branching_trees.json"
    dataset = load_trees_dataset(trees_path)
    trees: list[dict[str, Any]] = dataset.get("trees", [])
    if not trees:
        print("[intents] No branching trees found — run --tasks trees first.", flush=True)
        return

    scenario_map = {s["id"]: s for s in ROLEPLAY_SCENARIOS}
    allowed_scenarios = {s["id"] for s in scenarios}
    allowed_levels = set(levels)
    think_gen = resolve_think_flag(args.think, is_reasoning_heavy=False)

    targets: list[tuple[dict[str, Any], dict[str, Any]]] = []
    for tree in trees:
        if tree.get("scenarioId") not in allowed_scenarios:
            continue
        if tree.get("jlpt") not in allowed_levels:
            continue
        for node in (tree.get("nodes") or {}).values():
            choices = node.get("choices") or []
            if not choices:
                continue
            needs = args.overwrite or any(not ch.get("intentEnriched") for ch in choices)
            if needs:
                targets.append((tree, node))

    if args.limit is not None:
        targets = targets[: args.limit]

    print(f"\n[intents] {len(targets)} node(s) queued for guided intent enrichment.", flush=True)
    if args.dry_run or not targets:
        return

    for idx, (tree, node) in enumerate(targets, start=1):
        scenario = scenario_map.get(tree["scenarioId"]) or {
            "id": tree["scenarioId"],
            "title": tree.get("title", tree["scenarioId"]),
        }
        expected_ids = [ch["id"] for ch in node["choices"]]
        messages = build_intent_enrich_prompt(scenario, tree["jlpt"], node)
        enriched_map = client.chat_json(
            model,
            messages,
            schema=INTENT_ENRICH_SCHEMA,
            validator=lambda d, ids=expected_ids: validate_intent_enrichment(d, ids),
            think=think_gen,
            retries=args.retries,
        )

        for ch in node["choices"]:
            upd = enriched_map.get(ch["id"])
            if upd:
                ch["intentPhrases"] = dedupe_strings(
                    [ch["labelJp"], ch.get("labelReading", ""), ch["labelEn"]]
                    + ch.get("intentPhrases", [])
                    + upd["intentPhrases"]
                )
                ch["keywords"] = dedupe_strings(
                    ch.get("keywords", []) + upd["keywords"]
                )
                ch["intentEnriched"] = True

        save_trees_dataset(trees_path, dataset)
        eta = (len(targets) - idx) * client.stats.avg_call_seconds
        print(
            f"  [intents {idx}/{len(targets)}] enriched {tree['id']}:{node['id']} "
            f"(avg={client.stats.avg_tps:.1f} tok/s, ETA ~{format_duration(eta)})",
            flush=True,
        )


def load_samples_dataset(path: Path) -> dict[str, Any]:
    existing = load_json_if_exists(path)
    if isinstance(existing, dict) and isinstance(existing.get("dialogues"), list):
        return existing
    return {"version": 1, "updatedAt": utc_now_iso(), "dialogues": []}


def run_samples_task(
    client: OllamaClient,
    model: str,
    review_model: str | None,
    out_dir: Path,
    scenarios: list[dict[str, str]],
    levels: list[str],
    args: argparse.Namespace,
) -> None:
    samples_path = out_dir / "sample_dialogues.json"
    dataset = load_samples_dataset(samples_path)
    dialogue_map: dict[str, dict[str, Any]] = {
        d["id"]: d for d in dataset["dialogues"] if isinstance(d, dict) and d.get("id")
    }

    specs: list[tuple[dict[str, str], str, int]] = []
    for scenario in scenarios:
        for jlpt in levels:
            for var_idx in range(1, args.samples_per_scenario + 1):
                specs.append((scenario, jlpt, var_idx))

    if args.limit is not None:
        specs = specs[: args.limit]

    think_gen = resolve_think_flag(args.think, is_reasoning_heavy=False)
    think_rev = resolve_think_flag(args.think, is_reasoning_heavy=True)

    print(f"\n[samples] {len(specs)} sample dialogue(s) targeted.", flush=True)
    for idx, (scenario, jlpt, var_idx) in enumerate(specs, start=1):
        did = f"{scenario['id']}_{jlpt.lower()}_v{var_idx}"
        existing = dialogue_map.get(did)
        if existing and not args.overwrite:
            if existing.get("source") == "ollama":
                print(f"  [samples {idx}/{len(specs)}] Skipping {did}", flush=True)
                continue
            if existing.get("source") == "seed" and args.keep_seeds:
                print(f"  [samples {idx}/{len(specs)}] Keeping seed {did}", flush=True)
                continue

        if args.dry_run:
            print(f"  [samples {idx}/{len(specs)}] Would generate {did}", flush=True)
            continue

        messages = build_sample_dialogue_prompt(
            scenario, jlpt, var_idx, args.samples_per_scenario
        )
        generated = client.chat_json(
            model,
            messages,
            schema=SAMPLE_DIALOGUE_SCHEMA,
            validator=validate_sample_dialogue,
            think=think_gen,
            retries=args.retries,
        )

        if review_model:
            rev_messages = [
                {
                    "role": "system",
                    "content": (
                        f"You are a native Japanese editor verifying a JLPT {jlpt} dialogue. "
                        "Ensure natural Japanese, accurate kana readings, and accurate English translations. "
                        "Return ONLY valid JSON matching the same schema."
                    ),
                },
                {
                    "role": "user",
                    "content": json.dumps(generated, ensure_ascii=False),
                },
            ]
            generated = client.chat_json(
                review_model,
                rev_messages,
                schema=SAMPLE_DIALOGUE_SCHEMA,
                validator=validate_sample_dialogue,
                think=think_rev,
                retries=args.retries,
                temperature=0.2,
            )

        dialogue_map[did] = {
            "id": did,
            "scenarioId": scenario["id"],
            "jlpt": jlpt,
            "variationIndex": var_idx,
            "title": generated["title"],
            "titleJp": generated["titleJp"],
            "summary": generated["summary"],
            "keyVocab": generated["keyVocab"],
            "turns": generated["turns"],
            "model": model,
            "reviewModel": review_model,
            "generatedAt": utc_now_iso(),
            "source": "ollama",
        }
        dataset["dialogues"] = list(dialogue_map.values())
        dataset["updatedAt"] = utc_now_iso()
        atomic_write_json(samples_path, dataset)
        eta = (len(specs) - idx) * client.stats.avg_call_seconds
        print(
            f"  [samples {idx}/{len(specs)}] saved {did} ({len(generated['turns'])} turns, "
            f"avg={client.stats.avg_tps:.1f} tok/s, ETA ~{format_duration(eta)})",
            flush=True,
        )


def prioritize_vocab_items(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Put travel-tagged items first so interrupted overnight runs cover core travel vocab first."""
    def sort_key(item: dict[str, Any]) -> tuple[int, str]:
        tags = item.get("tags") or []
        has_travel_tags = 0 if len(tags) > 0 else 1
        return (has_travel_tags, str(item.get("id", "")))

    return sorted(items, key=sort_key)


def load_grammar_deck(path: Path, deck_id: str) -> dict[str, Any]:
    existing = load_json_if_exists(path)
    if isinstance(existing, dict) and isinstance(existing.get("entries"), dict):
        return existing
    return {
        "version": 1,
        "deckId": deck_id,
        "updatedAt": utc_now_iso(),
        "entries": {},
    }


def run_grammar_task(
    client: OllamaClient,
    model: str,
    review_model: str | None,
    out_dir: Path,
    decks: list[str],
    args: argparse.Namespace,
) -> None:
    think_gen = resolve_think_flag(args.think, is_reasoning_heavy=True)
    think_rev = resolve_think_flag(args.think, is_reasoning_heavy=True)

    remaining_limit = args.limit
    for deck_id in decks:
        if remaining_limit is not None and remaining_limit <= 0:
            break

        source_path = Path("public/data") / f"{deck_id}.json"
        if not source_path.exists():
            print(f"[grammar] Deck not found: {source_path}", flush=True)
            continue

        items = prioritize_vocab_items(load_json_if_exists(source_path) or [])
        deck_out_path = out_dir / f"grammar_{deck_id}.json"
        deck_data = load_grammar_deck(deck_out_path, deck_id)
        entries: dict[str, dict[str, Any]] = deck_data["entries"]

        pending: list[dict[str, Any]] = []
        for item in items:
            item_id = str(item.get("id", ""))
            if not item_id:
                continue
            existing = entries.get(item_id)
            if existing and not args.overwrite:
                if existing.get("source") == "ollama":
                    continue
                if existing.get("source") == "seed" and args.keep_seeds:
                    continue
            pending.append(item)

        if remaining_limit is not None:
            pending = pending[:remaining_limit]
            remaining_limit -= len(pending)

        print(
            f"\n[grammar] {deck_id}: {len(pending)} item(s) pending "
            f"(already cached: {len(entries)}/{len(items)})",
            flush=True,
        )
        if args.dry_run or not pending:
            continue

        unsaved = 0
        try:
            for idx, item in enumerate(pending, start=1):
                item_id = item["id"]
                prompt = build_grammar_explain_prompt(item)
                messages = [
                    {"role": "system", "content": GRAMMAR_SYSTEM_PROMPT},
                    {"role": "user", "content": prompt},
                ]
                raw = client.chat_stream(model, messages, think=think_gen)
                markdown = strip_thinking(raw)

                if review_model and markdown:
                    rev_messages = [
                        {
                            "role": "system",
                            "content": (
                                "You are a strict Japanese teacher verifying a learner explanation. "
                                "Check all kanji readings in parentheses, example sentence translations, and particle explanations. "
                                "Output only the corrected markdown (keep the exact 4 ### sections)."
                            ),
                        },
                        {
                            "role": "user",
                            "content": f"Item: {item['kanji']} ({item['reading']}) — {item['meaning']}\n\n{markdown}",
                        },
                    ]
                    rev_raw = client.chat_stream(
                        review_model, rev_messages, think=think_rev, temperature=0.2
                    )
                    rev_cleaned = strip_thinking(rev_raw)
                    if rev_cleaned:
                        markdown = rev_cleaned

                if not markdown:
                    print(f"  [warn] Empty response for {item_id}, skipping", flush=True)
                    continue

                entries[item_id] = {
                    "itemId": item_id,
                    "markdown": markdown,
                    "model": model,
                    "reviewModel": review_model,
                    "generatedAt": utc_now_iso(),
                    "source": "ollama",
                }
                unsaved += 1

                if unsaved >= args.save_every or idx == len(pending):
                    deck_data["updatedAt"] = utc_now_iso()
                    atomic_write_json(deck_out_path, deck_data)
                    unsaved = 0

                if idx % max(1, min(args.save_every, 10)) == 0 or idx == len(pending):
                    eta = (len(pending) - idx) * client.stats.avg_call_seconds
                    print(
                        f"  [grammar {deck_id} {idx}/{len(pending)}] {item['kanji']} "
                        f"(avg={client.stats.avg_tps:.1f} tok/s, ETA ~{format_duration(eta)})",
                        flush=True,
                    )
        finally:
            if unsaved > 0:
                deck_data["updatedAt"] = utc_now_iso()
                atomic_write_json(deck_out_path, deck_data)


def rebuild_manifest(out_dir: Path) -> None:
    models_used: set[str] = set()

    trees_data = load_json_if_exists(out_dir / "branching_trees.json") or {}
    trees = trees_data.get("trees") if isinstance(trees_data, dict) else []
    trees = trees if isinstance(trees, list) else []

    tree_nodes = 0
    enriched_choices = 0
    for tree in trees:
        if tree.get("model"):
            models_used.add(str(tree["model"]))
        if tree.get("reviewModel"):
            models_used.add(str(tree["reviewModel"]))
        nodes = tree.get("nodes") or {}
        tree_nodes += len(nodes)
        for node in nodes.values():
            for ch in node.get("choices") or []:
                if ch.get("intentEnriched"):
                    enriched_choices += 1

    samples_data = load_json_if_exists(out_dir / "sample_dialogues.json") or {}
    dialogues = samples_data.get("dialogues") if isinstance(samples_data, dict) else []
    dialogues = dialogues if isinstance(dialogues, list) else []
    for d in dialogues:
        if d.get("model"):
            models_used.add(str(d["model"]))
        if d.get("reviewModel"):
            models_used.add(str(d["reviewModel"]))

    grammar_by_deck: dict[str, int] = {}
    for deck_file in sorted(out_dir.glob("grammar_*.json")):
        deck_data = load_json_if_exists(deck_file) or {}
        deck_id = str(deck_data.get("deckId") or deck_file.stem.replace("grammar_", "", 1))
        entries = deck_data.get("entries") or {}
        grammar_by_deck[deck_id] = len(entries)
        for entry in entries.values():
            if isinstance(entry, dict):
                if entry.get("model"):
                    models_used.add(str(entry["model"]))
                if entry.get("reviewModel"):
                    models_used.add(str(entry["reviewModel"]))

    lessons_data = load_json_if_exists(out_dir / "lessons.json") or {}
    lessons = lessons_data.get("lessons") if isinstance(lessons_data, dict) else []
    lessons = lessons if isinstance(lessons, list) else []
    for lesson in lessons:
        if lesson.get("model"):
            models_used.add(str(lesson["model"]))
        if lesson.get("reviewModel"):
            models_used.add(str(lesson["reviewModel"]))

    manifest = {
        "version": 1,
        "updatedAt": utc_now_iso(),
        "modelsUsed": sorted(models_used),
        "counts": {
            "trees": len(trees),
            "treeNodes": tree_nodes,
            "enrichedChoices": enriched_choices,
            "sampleDialogues": len(dialogues),
            "lessons": len(lessons),
            "grammarByDeck": grammar_by_deck,
        },
    }
    atomic_write_json(out_dir / "manifest.json", manifest)
    print(f"\nManifest updated at {out_dir / 'manifest.json'}:", flush=True)
    print(json.dumps(manifest["counts"], ensure_ascii=False, indent=2), flush=True)


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------

def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Pre-calculate offline Japanese tutor content using Ollama (Gemma 4 / Qwen 3.6)."
    )
    parser.add_argument(
        "--ollama-url",
        default="http://127.0.0.1:11434",
        help="Ollama base URL (default: http://127.0.0.1:11434)",
    )
    parser.add_argument(
        "--model",
        default=None,
        help="Generator model (e.g. gemma4:26b, qwen3.6:35b-a3b, qwen3.6:27b). Auto-detects if omitted.",
    )
    parser.add_argument(
        "--review-model",
        default=None,
        help="Optional second-pass verification model (e.g. qwen3.6:35b-a3b).",
    )
    parser.add_argument(
        "--tasks",
        default="all",
        help="Comma-separated tasks: trees,intents,samples,grammar or 'all' (default: all)",
    )
    parser.add_argument(
        "--scenarios",
        default="all",
        help="Comma-separated scenario IDs or 'all' (default: all)",
    )
    parser.add_argument(
        "--levels",
        default="N5,N4,N3",
        help="Comma-separated JLPT levels (default: N5,N4,N3)",
    )
    parser.add_argument(
        "--decks",
        default=",".join(DEFAULT_DECKS),
        help="Comma-separated deck IDs for grammar task (default: n5_travel,n4_travel,n3_travel)",
    )
    parser.add_argument(
        "--branching",
        default="3,2,2",
        help="Choices per depth for trees (default: 3,2,2 -> depth 3 terminal)",
    )
    parser.add_argument(
        "--samples-per-scenario",
        type=int,
        default=2,
        help="Sample dialogues per scenario x JLPT level (default: 2)",
    )
    parser.add_argument(
        "--num-ctx",
        type=int,
        default=4096,
        help="Ollama context window (default: 4096 for 16 GB GPU headroom)",
    )
    parser.add_argument(
        "--temperature",
        type=float,
        default=0.4,
        help="Sampling temperature (default: 0.4)",
    )
    parser.add_argument(
        "--think",
        choices=["auto", "on", "off"],
        default="auto",
        help="Thinking mode: auto (off for JSON, default for grammar/review), on, or off",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=600,
        help="HTTP stream timeout in seconds (default: 600)",
    )
    parser.add_argument(
        "--retries",
        type=int,
        default=3,
        help="Retries for malformed JSON outputs (default: 3)",
    )
    parser.add_argument(
        "--save-every",
        type=int,
        default=5,
        help="Save grammar progress every N items (default: 5)",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Optional cap on items/trees/dialogues per task for smoke testing",
    )
    parser.add_argument(
        "--out-dir",
        default="public/data/precomputed",
        help="Output directory (default: public/data/precomputed)",
    )
    parser.add_argument(
        "--overwrite",
        action="store_true",
        help="Regenerate even items already marked source='ollama'",
    )
    parser.add_argument(
        "--keep-seeds",
        action="store_true",
        help="Do not replace starter items marked source='seed'",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print plan without calling Ollama or writing data",
    )
    parser.add_argument(
        "--stream-tokens",
        action="store_true",
        help="Print every generated token to stdout in real time",
    )
    return parser.parse_args(argv)


def run_lessons_task(
    client: OllamaClient,
    model: str,
    review_model: str | None,
    out_dir: Path,
    levels: list[str],
    args: argparse.Namespace,
) -> None:
    out_path = out_dir / "lessons.json"
    existing_data = load_json_if_exists(out_path) or {}
    existing_list = existing_data.get("lessons") if isinstance(existing_data, dict) else []
    by_id: dict[str, dict[str, Any]] = {}
    if isinstance(existing_list, list):
        for item in existing_list:
            if isinstance(item, dict) and item.get("id"):
                by_id[str(item["id"])] = item

    targets = [bp for bp in LESSON_BLUEPRINTS if bp["jlpt"] in levels]
    print(f"\n[lessons] {len(targets)} lesson blueprints for levels {', '.join(levels)}", flush=True)

    system_prompt = (
        "You are a precise Japanese language curriculum author for English-speaking travelers.\n"
        "Output ONLY a single valid JSON object. No markdown fences, no commentary, no extra text."
    )

    for idx, bp in enumerate(targets, 1):
        lesson_id = bp["id"]
        existing = by_id.get(lesson_id)
        if existing and not args.overwrite and existing.get("source") == "ollama":
            print(f"  [{idx}/{len(targets)}] {lesson_id} (skip: already generated)", flush=True)
            continue

        if args.dry_run:
            print(f"  [{idx}/{len(targets)}] {lesson_id} (dry-run)", flush=True)
            continue

        user_prompt = (
            f"Create a structured 4-step Japanese lesson for JLPT {bp['jlpt']} travelers.\n"
            f"Title: {bp['title']} ({bp['titleJp']})\n"
            f"Summary: {bp['summary']}\n"
            f"Grammar focus: {', '.join(bp['grammarFocus'])}\n\n"
            "Return ONLY valid JSON matching this exact schema:\n"
            "{\n"
            '  "steps": [\n'
            '    {\n'
            '      "id": "step-concept",\n'
            '      "title": "Core Concept",\n'
            '      "kind": "concept",\n'
            '      "markdown": "Clear English explanation with ### headings, - bullets, **bold** patterns, and hiragana readings in parentheses after kanji e.g. 切符 (きっぷ).",\n'
            '      "examples": [],\n'
            '      "check": null\n'
            '    },\n'
            '    {\n'
            '      "id": "step-examples",\n'
            '      "title": "Guided Examples",\n'
            '      "kind": "examples",\n'
            '      "markdown": "Short intro to the travel examples.",\n'
            '      "examples": [\n'
            '        {"jp": "Japanese sentence", "reading": "full hiragana/katakana reading", "en": "English translation", "note": "brief grammar note"}\n'
            '      ],\n'
            '      "check": null\n'
            '    },\n'
            '    {\n'
            '      "id": "step-practice",\n'
            '      "title": "Interactive Check",\n'
            '      "kind": "practice",\n'
            '      "markdown": "Try translating or completing this travel phrase.",\n'
            '      "examples": [],\n'
            '      "check": {\n'
            '        "prompt": "English prompt for the learner to say in Japanese",\n'
            '        "hint": "short grammar hint",\n'
            '        "sampleAnswerJp": "Natural Japanese answer",\n'
            '        "sampleAnswerReading": "hiragana/katakana reading",\n'
            '        "sampleAnswerEn": "English translation",\n'
            '        "explanation": "Why this answer works"\n'
            '      }\n'
            '    },\n'
            '    {\n'
            '      "id": "step-summary",\n'
            '      "title": "Wrap-Up & Takeaways",\n'
            '      "kind": "summary",\n'
            '      "markdown": "Concise bullet summary of key patterns and common mistakes to avoid.",\n'
            '      "examples": [],\n'
            '      "check": null\n'
            '    }\n'
            "  ]\n"
            "}\n"
            "Include 3 realistic travel examples in step-examples. Keep JSON strictly valid."
        )

        print(f"  [{idx}/{len(targets)}] Generating {lesson_id} ...", flush=True)
        t0 = time.time()
        def _validate_lesson(d: Any) -> dict[str, Any]:
            if not isinstance(d, dict) or not isinstance(d.get("steps"), list) or len(d["steps"]) < 3:
                raise ValueError("Expected JSON object with at least 3 steps")
            return d

        raw = client.chat_json(
            model=model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            schema="json",
            validator=_validate_lesson,
            think=False if args.think == "off" else (True if args.think == "on" else None),
        )
        steps = raw.get("steps") if isinstance(raw, dict) else None
        if not isinstance(steps, list) or len(steps) < 3:
            raise RuntimeError(f"Invalid steps returned for {lesson_id}: {raw}")

        by_id[lesson_id] = {
            "id": lesson_id,
            "topicId": bp["topicId"],
            "jlpt": bp["jlpt"],
            "title": bp["title"],
            "titleJp": bp["titleJp"],
            "summary": bp["summary"],
            "grammarFocus": bp["grammarFocus"],
            "relatedScenarioIds": bp["relatedScenarioIds"],
            "estimatedMinutes": bp["estimatedMinutes"],
            "steps": steps,
            "model": model,
            "reviewModel": review_model,
            "generatedAt": utc_now_iso(),
            "source": "ollama",
        }
        ordered = [by_id[b["id"]] for b in LESSON_BLUEPRINTS if b["id"] in by_id]
        atomic_write_json(
            out_path,
            {"version": 1, "updatedAt": utc_now_iso(), "lessons": ordered},
        )
        print(f"    -> saved {lesson_id} ({len(steps)} steps) in {time.time() - t0:.1f}s", flush=True)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    out_dir = Path(args.out_dir)

    raw_tasks = [t.strip().lower() for t in args.tasks.split(",") if t.strip()]
    if "all" in raw_tasks:
        tasks = ["trees", "intents", "samples", "grammar", "lessons"]
    else:
        valid_tasks = {"trees", "intents", "samples", "grammar", "lessons"}
        unknown = [t for t in raw_tasks if t not in valid_tasks]
        if unknown:
            print(f"Unknown tasks: {', '.join(unknown)}", file=sys.stderr)
            return 2
        tasks = raw_tasks

    if args.scenarios.strip().lower() == "all":
        scenarios = ROLEPLAY_SCENARIOS
    else:
        wanted = {s.strip() for s in args.scenarios.split(",") if s.strip()}
        scenarios = [s for s in ROLEPLAY_SCENARIOS if s["id"] in wanted]
        if not scenarios:
            print(f"No matching scenarios for: {args.scenarios}", file=sys.stderr)
            return 2

    levels = [lvl.strip().upper() for lvl in args.levels.split(",") if lvl.strip()]
    invalid_levels = [lvl for lvl in levels if lvl not in JLPT_LEVELS]
    if invalid_levels:
        print(f"Invalid JLPT levels: {', '.join(invalid_levels)}", file=sys.stderr)
        return 2

    decks = [d.strip() for d in args.decks.split(",") if d.strip()]
    branching_schedule = [
        int(x.strip()) for x in args.branching.split(",") if x.strip()
    ]
    if not branching_schedule or any(n <= 0 for n in branching_schedule):
        print(f"Invalid --branching schedule: {args.branching}", file=sys.stderr)
        return 2

    client = OllamaClient(
        args.ollama_url,
        num_ctx=args.num_ctx,
        temperature=args.temperature,
        timeout=args.timeout,
    )
    client.stream_tokens = bool(args.stream_tokens)

    model = args.model
    if not model:
        if args.dry_run:
            model = "auto-detect"
        else:
            model = client.pick_best_model()

    print(
        f"Precompute config:\n"
        f"  Ollama URL:   {args.ollama_url}\n"
        f"  Model:        {model}\n"
        f"  Review model: {args.review_model or 'none'}\n"
        f"  Tasks:        {', '.join(tasks)}\n"
        f"  Levels:       {', '.join(levels)}\n"
        f"  Scenarios:    {', '.join(s['id'] for s in scenarios)}\n"
        f"  Decks:        {', '.join(decks)}\n"
        f"  num_ctx:      {args.num_ctx} | think={args.think} | out={out_dir}",
        flush=True,
    )

    try:
        if "trees" in tasks:
            run_trees_task(
                client, model, args.review_model, out_dir, scenarios, levels, branching_schedule, args
            )
        if "intents" in tasks:
            run_intents_task(client, model, out_dir, scenarios, levels, args)
        if "samples" in tasks:
            run_samples_task(
                client, model, args.review_model, out_dir, scenarios, levels, args
            )
        if "grammar" in tasks:
            run_grammar_task(client, model, args.review_model, out_dir, decks, args)
        if "lessons" in tasks:
            run_lessons_task(client, model, args.review_model, out_dir, levels, args)
    except KeyboardInterrupt:
        print("\nInterrupted by user — partial progress was saved atomically.", flush=True)
    finally:
        if not args.dry_run and out_dir.exists():
            rebuild_manifest(out_dir)

    return 0


if __name__ == "__main__":
    sys.exit(main())
