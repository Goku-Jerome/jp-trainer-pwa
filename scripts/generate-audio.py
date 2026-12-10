#!/usr/bin/env python3
"""Pre-generate MP3 pronunciation audio for all JLPT N5-N3 vocabulary items."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import subprocess
import sys
import tempfile
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

DATA_FILES = [
    Path("public/data/n5_travel.json"),
    Path("public/data/n4_travel.json"),
    Path("public/data/n3_travel.json"),
]
AUDIO_DIR = Path("public/audio")

HARUKA_VOICE = "Microsoft Haruka Desktop"
HARUKA_SHARDS = 4
ENCODE_WORKERS = 8
MP3_BITRATE_KBPS = 48

EDGE_VOICE = "ja-JP-NanamiNeural"
EDGE_CONCURRENCY = 4
EDGE_RETRIES = 5

HARUKA_PS1 = r"""param(
  [Parameter(Mandatory = $true)]
  [string]$ManifestPath
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

$jsonText = [System.IO.File]::ReadAllText($ManifestPath, [System.Text.Encoding]::UTF8)
$entries = $jsonText | ConvertFrom-Json

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $synth.SelectVoice('Microsoft Haruka Desktop')
  $count = 0
  $total = @($entries).Count
  foreach ($entry in $entries) {
    $synth.SetOutputToWaveFile($entry.wavPath)
    $synth.Speak($entry.text)
    $synth.SetOutputToNull()
    $count++
    if ($count % 100 -eq 0 -or $count -eq $total) {
      Write-Output "Shard synthesized: $count/$total"
    }
  }
} finally {
  $synth.SetOutputToNull()
  $synth.Dispose()
}
"""


def _clean_text(text: str) -> str:
    if not text:
        return ""
    # Handle patterns like ～(て) しまう -> てしまう, ～(に) よると -> によると
    cleaned = re.sub(r"[～~]+\s*[\(（](て|に)[\)）]\s*", r"\1", text)
    # Strip parenthetical annotations such as (する), (かん), (タイム), (マーケット)
    cleaned = re.sub(r"\s*[\(（][^\)）]*[\)）]", "", cleaned)
    # Strip remaining tilde markers and whitespace
    cleaned = re.sub(r"[～~]+", "", cleaned)
    cleaned = re.sub(r"\s+", "", cleaned).strip()
    return cleaned


def sanitize_for_tts(reading: str, kanji: str) -> str:
    """Return clean Japanese text suitable for TTS synthesis."""
    cleaned = _clean_text(reading)
    if cleaned:
        return cleaned
    return _clean_text(kanji)


def _encode_wav_lameenc(wav_path: Path, out_path: Path) -> None:
    import lameenc  # noqa: PLC0415

    with wave.open(str(wav_path), "rb") as wf:
        channels = wf.getnchannels()
        sample_rate = wf.getframerate()
        sampwidth = wf.getsampwidth()
        pcm = wf.readframes(wf.getnframes())

    if sampwidth != 2:
        raise RuntimeError(f"Unsupported WAV sample width {sampwidth} for {wav_path}")
    if not pcm:
        raise RuntimeError(f"Empty PCM data in {wav_path}")

    encoder = lameenc.Encoder()
    encoder.set_bit_rate(MP3_BITRATE_KBPS)
    encoder.set_in_sample_rate(sample_rate)
    encoder.set_channels(channels)
    encoder.set_quality(2)
    mp3_bytes = encoder.encode(pcm) + encoder.flush()
    if not mp3_bytes:
        raise RuntimeError(f"Empty MP3 output for {wav_path}")

    tmp_path = out_path.with_suffix(".mp3.tmp")
    try:
        tmp_path.write_bytes(mp3_bytes)
        if tmp_path.stat().st_size == 0:
            raise RuntimeError(f"Wrote 0-byte MP3 for {out_path}")
        os.replace(tmp_path, out_path)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def _encode_wav_ffmpeg(ffmpeg_exe: str, wav_path: Path, out_path: Path) -> None:
    tmp_path = out_path.with_suffix(".mp3.tmp")
    try:
        subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(wav_path),
                "-codec:a",
                "libmp3lame",
                "-b:a",
                f"{MP3_BITRATE_KBPS}k",
                "-ac",
                "1",
                str(tmp_path),
            ],
            check=True,
        )
        if not tmp_path.exists() or tmp_path.stat().st_size == 0:
            raise RuntimeError(f"Empty MP3 output for {out_path}")
        os.replace(tmp_path, out_path)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def _get_wav_encoder():
    try:
        import lameenc  # noqa: F401, PLC0415

        return _encode_wav_lameenc
    except ImportError:
        import imageio_ffmpeg  # noqa: PLC0415

        ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
        return lambda wav_path, out_path: _encode_wav_ffmpeg(
            ffmpeg_exe, wav_path, out_path
        )


def generate_all_haruka(items: list[dict], force: bool) -> tuple[int, int, int]:
    """Synthesize all items locally using Windows Microsoft Haruka Desktop."""
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    encode_fn = _get_wav_encoder()

    pending: list[tuple[str, str, Path]] = []
    skipped = 0
    failed = 0

    for item in items:
        item_id = item["id"]
        out_path = AUDIO_DIR / f"{item_id}.mp3"
        if not force and out_path.exists() and out_path.stat().st_size > 0:
            skipped += 1
            continue
        text = sanitize_for_tts(item.get("reading", ""), item.get("kanji", ""))
        if not text:
            print(f"FAILED {item_id}: empty text after sanitization", file=sys.stderr)
            failed += 1
            continue
        pending.append((item_id, text, out_path))

    if not pending:
        return 0, skipped, failed

    print(
        f"Synthesizing {len(pending)} items with {HARUKA_VOICE} "
        f"across {min(HARUKA_SHARDS, len(pending))} worker(s)...",
        flush=True,
    )

    generated = 0
    with tempfile.TemporaryDirectory() as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        ps1_path = tmp_dir / "synthesize.ps1"
        ps1_path.write_text(HARUKA_PS1, encoding="utf-8")

        shard_count = min(HARUKA_SHARDS, len(pending))
        shards: list[list[dict[str, str]]] = [[] for _ in range(shard_count)]
        jobs: list[tuple[str, Path, Path]] = []

        for idx, (item_id, text, out_path) in enumerate(pending):
            wav_path = tmp_dir / f"{item_id}.wav"
            shards[idx % shard_count].append(
                {"id": item_id, "text": text, "wavPath": str(wav_path)}
            )
            jobs.append((item_id, wav_path, out_path))

        procs: list[subprocess.Popen[str]] = []
        for shard_idx, shard in enumerate(shards):
            manifest_path = tmp_dir / f"shard_{shard_idx}.json"
            manifest_path.write_text(
                json.dumps(shard, ensure_ascii=False), encoding="utf-8"
            )
            proc = subprocess.Popen(
                [
                    "powershell",
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    str(ps1_path),
                    str(manifest_path),
                ],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            procs.append(proc)

        for shard_idx, proc in enumerate(procs):
            stdout, stderr = proc.communicate()
            if stdout.strip():
                for line in stdout.strip().splitlines():
                    print(f"[shard {shard_idx}] {line}", flush=True)
            if proc.returncode != 0:
                raise RuntimeError(
                    f"Haruka shard {shard_idx} failed (code {proc.returncode}): {stderr}"
                )

        print(f"Encoding {len(jobs)} WAV files to {MP3_BITRATE_KBPS} kbps MP3...", flush=True)

        def encode_job(job: tuple[str, Path, Path]) -> bool:
            item_id, wav_path, out_path = job
            try:
                if not wav_path.exists() or wav_path.stat().st_size == 0:
                    raise RuntimeError(f"Missing or empty WAV for {item_id}")
                encode_fn(wav_path, out_path)
                return True
            except Exception as exc:  # noqa: BLE001
                print(f"FAILED {item_id}: {exc}", file=sys.stderr)
                return False

        with ThreadPoolExecutor(max_workers=ENCODE_WORKERS) as pool:
            for idx, ok in enumerate(pool.map(encode_job, jobs), start=1):
                if ok:
                    generated += 1
                else:
                    failed += 1
                if idx % 500 == 0 or idx == len(jobs):
                    print(
                        f"Encoded {idx}/{len(jobs)} "
                        f"(generated={generated}, failed={failed})",
                        flush=True,
                    )

    return generated, skipped, failed


async def _edge_generate_one(
    edge_tts,
    semaphore: asyncio.Semaphore,
    item_id: str,
    text: str,
    out_path: Path,
    force: bool,
) -> str:
    if not force and out_path.exists() and out_path.stat().st_size > 0:
        return "skipped"

    tmp_path = out_path.with_suffix(".mp3.tmp")
    async with semaphore:
        last_error: Exception | None = None
        for attempt in range(EDGE_RETRIES):
            try:
                communicate = edge_tts.Communicate(
                    text, voice=EDGE_VOICE, connect_timeout=20, receive_timeout=30
                )
                await communicate.save(str(tmp_path))
                if not tmp_path.exists() or tmp_path.stat().st_size == 0:
                    raise RuntimeError(f"Generated empty audio for {item_id}")
                os.replace(tmp_path, out_path)
                await asyncio.sleep(0.05)
                return "generated"
            except Exception as exc:  # noqa: BLE001
                last_error = exc
                if tmp_path.exists():
                    tmp_path.unlink(missing_ok=True)
                if attempt < EDGE_RETRIES - 1:
                    await asyncio.sleep(2**attempt)

        print(f"FAILED {item_id} ({text!r}): {last_error}", file=sys.stderr)
        return "failed"


async def generate_all_edge(items: list[dict], force: bool) -> tuple[int, int, int]:
    import edge_tts  # noqa: PLC0415

    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    semaphore = asyncio.Semaphore(EDGE_CONCURRENCY)

    total = len(items)
    generated = 0
    skipped = 0
    failed = 0
    completed = 0

    async def run_item(item: dict) -> str:
        item_id = item["id"]
        text = sanitize_for_tts(item.get("reading", ""), item.get("kanji", ""))
        if not text:
            print(f"FAILED {item_id}: empty text after sanitization", file=sys.stderr)
            return "failed"
        out_path = AUDIO_DIR / f"{item_id}.mp3"
        return await _edge_generate_one(
            edge_tts, semaphore, item_id, text, out_path, force
        )

    tasks = [asyncio.create_task(run_item(item)) for item in items]
    for coro in asyncio.as_completed(tasks):
        status = await coro
        completed += 1
        if status == "generated":
            generated += 1
        elif status == "skipped":
            skipped += 1
        else:
            failed += 1

        if completed % 100 == 0 or completed == total:
            print(
                f"Progress: {completed}/{total} "
                f"(generated={generated}, skipped={skipped}, failed={failed})",
                flush=True,
            )

    return generated, skipped, failed


def load_all_decks() -> tuple[dict[Path, list[dict]], list[dict]]:
    """Load all deck JSON files and return per-file mapping plus flat item list."""
    per_file: dict[Path, list[dict]] = {}
    all_items: list[dict] = []
    for path in DATA_FILES:
        with path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
        per_file[path] = data
        all_items.extend(data)
    return per_file, all_items


def update_deck_jsons(per_file: dict[Path, list[dict]]) -> None:
    """Set audioFile on every item in each deck JSON."""
    for path, items in per_file.items():
        for item in items:
            item["audioFile"] = f"audio/{item['id']}.mp3"
        with path.open("w", encoding="utf-8", newline="\n") as fh:
            json.dump(items, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        print(f"Updated {path} ({len(items)} items)")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--engine",
        choices=("haruka", "edge"),
        default="haruka",
        help="TTS engine to use (default: haruka)",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Regenerate MP3 files even if they already exist",
    )
    parser.add_argument(
        "--update-json",
        action="store_true",
        help="Update audioFile fields in public/data/*.json",
    )
    args = parser.parse_args()

    per_file, all_items = load_all_decks()
    print(f"Loaded {len(all_items)} items across {len(DATA_FILES)} decks.")

    if args.engine == "haruka":
        generated, skipped, failed = generate_all_haruka(all_items, force=args.force)
    else:
        generated, skipped, failed = asyncio.run(
            generate_all_edge(all_items, force=args.force)
        )

    total_bytes = sum(
        p.stat().st_size for p in AUDIO_DIR.glob("*.mp3") if p.is_file()
    )
    total_mb = total_bytes / (1024 * 1024)
    print(
        f"Summary: total={len(all_items)}, generated={generated}, "
        f"skipped={skipped}, failed={failed}, total_size={total_mb:.2f} MB"
    )

    if args.update_json:
        update_deck_jsons(per_file)

    return 1 if failed > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())
