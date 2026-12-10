# Pre-Calculating Offline AI Content (GPU PC Guide)

Use this guide on your GPU machine after `git pull` to pre-generate offline content for users who don't have Ollama:

1. **Branching Roleplay Trees** (`public/data/precomputed/branching_trees.json`)
2. **Guided Intent-Match Phrases & Keywords** (enriched directly on tree choices)
3. **Listen & Shadow Sample Dialogues** (`public/data/precomputed/sample_dialogues.json`)
4. **Grammar Explanations** (`public/data/precomputed/grammar_{deckId}.json`)

The generator script (`scripts/precompute_ai_content.py`) uses **Python 3.10+ standard library only** (no `pip install` needed), streams NDJSON so slow overnight runs never time out, and writes atomically so you can stop and resume safely anytime.

---

## 1. Pull Recommended Models (16 GB GPU, ~13–14.5 GB Free VRAM)

- **Best all-around overnight MoE (natural Japanese dialogue):**
  ```bash
  ollama pull gemma4:26b
  ```
- **Best for Japanese grammar accuracy & strict JSON (MoE, partial RAM offload):**
  ```bash
  ollama pull qwen3.6:35b-a3b
  ```
- **Maximum dense accuracy (slowest, full-day run):**
  ```bash
  ollama pull qwen3.6:27b
  ```
- **Fast zero-spill model for quick testing:**
  ```bash
  ollama pull gemma4:12b
  ```

> **Tip:** The script defaults to `--num-ctx 4096` so the KV cache stays compact and leaves maximum VRAM for model layers.

---

## 2. Quick Smoke Test (2–3 Minutes)

Verify everything end-to-end on one scenario and 1–2 vocab cards before kicking off an overnight batch:

```bash
git pull
python scripts/precompute_ai_content.py \
  --model gemma4:12b \
  --tasks all \
  --levels N5 \
  --scenarios train-ticket \
  --decks n5_travel \
  --limit 1 \
  --branching 2,2 \
  --samples-per-scenario 1
```

---

## 3. Overnight / Full-Day Generation Commands

### Option A: Single-Model Run (Recommended Starting Point)
Runs all 4 tasks across N5–N3 (replaces `"source": "seed"` starter items, skips any already-completed `"source": "ollama"` items):

```bash
python scripts/precompute_ai_content.py --model gemma4:26b --tasks all
```

Or using npm:
```bash
npm run precompute:ai -- --model gemma4:26b --tasks all
```

### Option B: Two-Pass Quality Run (Generate + Native-Editor Review)
Generate natural dialogue with `gemma4:26b` and verify Japanese/readings/JLPT level with `qwen3.6:35b-a3b`:

```bash
python scripts/precompute_ai_content.py \
  --model gemma4:26b \
  --review-model qwen3.6:35b-a3b \
  --tasks trees,intents,samples
```

### Option C: Run Tasks Separately
If you want conversations done first and grammar explanations overnight:

```bash
# 1. Branching trees + guided intent phrases + sample dialogues (~30-90 mins)
python scripts/precompute_ai_content.py --model gemma4:26b --tasks trees,intents,samples

# 2. Grammar explanations for all N5/N4/N3 decks (prioritizes travel-tagged words first)
python scripts/precompute_ai_content.py --model qwen3.6:35b-a3b --tasks grammar
```

---

## 4. Resuming, Stopping, and Checking Output

- **Safe to interrupt:** Press `Ctrl+C` anytime. Progress is saved atomically after every tree node, sample dialogue, and every 5 grammar entries (`--save-every 5`).
- **Resume seamlessly:** Re-run the exact same command; items already marked `"source": "ollama"` are skipped automatically. Pass `--overwrite` only if you want to regenerate them.
- **Check counts:** Inspect `public/data/precomputed/manifest.json` after a run.

When finished, verify the PWA build and push back to git:

```bash
npm run build
git add public/data/precomputed/
git commit -m "Add precomputed offline AI conversations and grammar guides"
git push
```
