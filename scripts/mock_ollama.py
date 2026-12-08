#!/usr/bin/env python3
"""Local mock Ollama HTTP server (stdlib-only) for testing Phase 3 without Ollama."""

from __future__ import annotations

import argparse
import datetime
import json
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

MODEL_NAME = "mock-tutor:latest"

ROLEPLAY_REPLIES = [
    (
        "いらっしゃいませ。ご用件は何ですか？\n"
        "EN: Welcome. How can I help you today?\n"
        "Tip: Try replying politely with 〜をお願いします or 〜をください。"
    ),
    (
        "かしこまりました。少々お待ちくださいませ。\n"
        "EN: Certainly. Please wait just a moment."
    ),
    (
        "お待たせいたしました。こちらでよろしいでしょうか？\n"
        "EN: Thank you for waiting. Will this one be alright?\n"
        "Tip: You can confirm with はい、お願いします (Yes, please) or ask a follow-up with すみません。"
    ),
    (
        "全部で千円になります。お支払いはいかがなさいますか？\n"
        "EN: The total comes to 1,000 yen. How would you like to pay?"
    ),
    (
        "ありがとうございます！またのお越しをお待ちしております。\n"
        "EN: Thank you very much! We look forward to seeing you again.\n"
        "Tip: Great job completing the interaction! Try another scenario or click Restart."
    ),
]


def utc_now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_grammar_reply(user_messages: list[str]) -> str:
    if len(user_messages) > 1:
        last_question = user_messages[-1].strip()
        return (
            f"### Follow-up\n"
            f"Regarding **\"{last_question}\"**:\n\n"
            f"- In polite travel Japanese, keep **です / ます** endings when speaking to staff or strangers.\n"
            f"- Put the topic or object particle (**は**, **を**, **で**) clearly after the noun.\n"
            f"- Short example: **これをください** (*Kore o kudasai* — Please give me this)."
        )

    first_prompt = user_messages[0] if user_messages else ""
    match = re.search(r"^Word:\s*(.+)$", first_prompt, flags=re.MULTILINE)
    word_label = match.group(1).strip() if match else "this vocabulary item"

    return (
        f"### Meaning & usage\n"
        f"**{word_label}** is a practical, high-frequency expression for everyday travel in Japan. "
        f"It works naturally in polite **です / ます** conversations.\n\n"
        f"### Sentence breakdown\n"
        f"- **Noun / Phrase**: Introduces the core item you are asking about or requesting.\n"
        f"- **Particle (を / で / に)**: Marks the object, location, or target in the sentence.\n"
        f"- **Polite verb ending (〜ます / 〜ください)**: Keeps the tone courteous.\n\n"
        f"### More examples\n"
        f"1. **すみません、これをください。** — Excuse me, please give me this.\n"
        f"2. **駅 (えき) はどこですか。** — Where is the station?\n\n"
        f"### Common mistake\n"
        f"- Dropping particles in polite requests can sound abrupt; keep **を** or **は** clear when speaking slowly."
    )


def pick_reply(messages: list[dict[str, Any]], think: bool) -> tuple[str, bool]:
    system_text = "\n".join(
        str(m.get("content", "")) for m in messages if m.get("role") == "system"
    )
    user_messages = [
        str(m.get("content", "")) for m in messages if m.get("role") == "user"
    ]
    last_user = user_messages[-1] if user_messages else ""

    simulate_error = "/error" in last_user

    if simulate_error:
        reply = "申し訳ありません、接続中に問題が…"
    elif "roleplay" in system_text.lower():
        turn_index = max(0, len(user_messages) - 1) % len(ROLEPLAY_REPLIES)
        reply = ROLEPLAY_REPLIES[turn_index]
    else:
        reply = build_grammar_reply(user_messages)

    if think:
        reply = f"<think>mock reasoning for turn {len(user_messages)}</think>\n{reply}"

    return reply, simulate_error


class MockOllamaServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        delay: float,
        think: bool,
    ) -> None:
        self.delay = delay
        self.think = think
        super().__init__(server_address, MockOllamaHandler)


class MockOllamaHandler(BaseHTTPRequestHandler):
    server: MockOllamaServer

    def log_message(self, format: str, *args: Any) -> None:
        msg = format % args
        print(f"[mock-ollama] {self.address_string()} {msg}", flush=True)

    def _send_cors_headers(self) -> None:
        origin = self.headers.get("Origin") or "*"
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers", "Content-Type, Authorization"
        )
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_text(self, status: int, text: str) -> None:
        body = text.encode("utf-8")
        self.send_response(status)
        self._send_cors_headers()
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/":
            self._send_text(200, "Ollama is running")
        elif path == "/api/version":
            self._send_json(200, {"version": "0.0.0-mock"})
        elif path == "/api/tags":
            self._send_json(
                200,
                {
                    "models": [
                        {
                            "name": MODEL_NAME,
                            "model": MODEL_NAME,
                            "modified_at": "2026-01-01T00:00:00Z",
                            "size": 0,
                            "digest": "mock",
                            "details": {
                                "family": "mock",
                                "parameter_size": "0B",
                                "quantization_level": "none",
                            },
                        }
                    ]
                },
            )
        else:
            self._send_json(404, {"error": f"not found: {path}"})

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        if path != "/api/chat":
            self._send_json(404, {"error": f"not found: {path}"})
            return

        length_header = self.headers.get("Content-Length", "0")
        try:
            content_length = int(length_header)
        except ValueError:
            content_length = 0

        raw_body = self.rfile.read(content_length) if content_length > 0 else b"{}"
        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "invalid JSON request body"})
            return

        model = str(payload.get("model", ""))
        if model != MODEL_NAME:
            self._send_json(
                404, {"error": f'model "{model}" not found, try pulling it first'}
            )
            return

        messages = payload.get("messages") or []
        stream = payload.get("stream", True)
        reply, simulate_error = pick_reply(messages, self.server.think)

        if not stream:
            if simulate_error:
                self._send_json(500, {"error": "mock: simulated failure"})
                return
            self._send_json(
                200,
                {
                    "model": MODEL_NAME,
                    "created_at": utc_now_iso(),
                    "message": {"role": "assistant", "content": reply},
                    "done": True,
                    "done_reason": "stop",
                    "eval_count": len(reply),
                },
            )
            return

        self.send_response(200)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/x-ndjson")
        self.end_headers()

        chunk_size = 3
        chunks = [
            reply[i : i + chunk_size] for i in range(0, len(reply), chunk_size)
        ]

        try:
            if simulate_error:
                for chunk in chunks[:4]:
                    line = (
                        json.dumps(
                            {
                                "model": MODEL_NAME,
                                "created_at": utc_now_iso(),
                                "message": {"role": "assistant", "content": chunk},
                                "done": False,
                            },
                            ensure_ascii=False,
                        )
                        + "\n"
                    )
                    self.wfile.write(line.encode("utf-8"))
                    self.wfile.flush()
                    if self.server.delay > 0:
                        time.sleep(self.server.delay)

                err_line = (
                    json.dumps(
                        {"error": "mock: simulated failure"},
                        ensure_ascii=False,
                    )
                    + "\n"
                )
                self.wfile.write(err_line.encode("utf-8"))
                self.wfile.flush()
                return

            for chunk in chunks:
                line = (
                    json.dumps(
                        {
                            "model": MODEL_NAME,
                            "created_at": utc_now_iso(),
                            "message": {"role": "assistant", "content": chunk},
                            "done": False,
                        },
                        ensure_ascii=False,
                    )
                    + "\n"
                )
                self.wfile.write(line.encode("utf-8"))
                self.wfile.flush()
                if self.server.delay > 0:
                    time.sleep(self.server.delay)

            done_line = (
                json.dumps(
                    {
                        "model": MODEL_NAME,
                        "created_at": utc_now_iso(),
                        "message": {"role": "assistant", "content": ""},
                        "done": True,
                        "done_reason": "stop",
                        "eval_count": len(chunks),
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )
            self.wfile.write(done_line.encode("utf-8"))
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # Client aborted mid-stream (for example, Stop button or drawer closed)
            pass


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Mock Ollama server for testing Phase 3 offline."
    )
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=11434, help="Bind port (default: 11434)")
    parser.add_argument(
        "--delay",
        type=float,
        default=0.03,
        help="Seconds between streamed chunks (default: 0.03)",
    )
    parser.add_argument(
        "--think",
        action="store_true",
        help="Prefix replies with <think>mock reasoning...</think> to test stripping",
    )
    args = parser.parse_args()

    server = MockOllamaServer((args.host, args.port), args.delay, args.think)
    print(
        f"Mock Ollama server running at http://{args.host}:{args.port} "
        f"(model: {MODEL_NAME}, delay: {args.delay}s, think: {args.think})",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down mock Ollama server.", flush=True)
        server.server_close()


if __name__ == "__main__":
    main()
