# Architecture Specification: Offline Japanese N5–N3 Trainer PWA

## 1. Product Goal & Platform Split
An offline-first Progressive Web App (PWA) for learning JLPT N5–N3 Japanese focused on travel and everyday conversation. One codebase serves Windows/macOS, iOS, and Android, with intentional asymmetry:
- **Mobile (iOS / Android):** 100% offline drill app (FSRS flashcards, kana typing, sentence building). Zero AI UI shown.
- **PC (Windows / macOS):** Identical drill app + a **Conversation & Grammar Tutor** mode that unlocks automatically when a local Ollama server is detected at `http://localhost:11434`.

## 2. Tech Stack (Strict — Do Not Substitute)
- **Framework:** React 19 + TypeScript (strict mode) + Vite
- **Styling:** Tailwind CSS + `lucide-react` icons
- **Offline / PWA:** `vite-plugin-pwa` (Workbox `generateSW` strategy)
- **Local Storage:** `dexie` (IndexedDB wrapper)
- **Spaced Repetition:** `ts-fsrs`
- **Japanese Input:** `wanakana` (live romaji-to-kana conversion)
- **Audio:** Local `.opus` files in `public/audio/` with automatic fallback to browser Web Speech API (`ja-JP`)

## 3. Directory Structure
```text
├── docs/
│   ├── ARCHITECTURE.md
│   └── OLLAMA_TESTING.md
├── electron/                   # Desktop wrapper & native electron-updater
│   ├── main.cjs
│   └── preload.cjs
├── scripts/                    # Local Python data pipeline (excluded from Vite build)
│   ├── build_decks.py
│   └── mock_ollama.py          # Stdlib mock Ollama server for offline testing
├── public/
│   ├── audio/                  # Optional pre-generated .opus files
│   ├── icons/                  # 192x192, 512x512, apple-touch-icon.png
│   └── data/                   # Static curriculum JSON (never mutated by app)
│       ├── n5_travel.json
│       ├── n4_travel.json
│       └── n3_travel.json
├── src/
│   ├── types/
│   │   └── curriculum.ts       # Static JSON types & drill types
│   ├── db/
│   │   ├── database.ts         # Dexie schema (cardStates, reviewLogs, settings)
│   │   ├── fsrs.ts             # ts-fsrs scheduler wrapper
│   │   └── backup.ts           # JSON export/import for cross-device sync
│   ├── services/
│   │   ├── ollama.ts           # Localhost ping + streaming chat client
│   │   ├── repoUpdater.ts      # GitHub SHA check & deck JSON auto-updater
│   │   └── tutorPrompts.ts     # Roleplay scenarios, grammar prompts & reply parser
│   ├── engine/
│   │   ├── adaptiveEngine.ts   # Adaptive N5–N3 fast-tracking & spot-check sneak-ins
│   │   ├── masteryEngine.ts    # Education Perfect 0-3 star mastery & continuous picker
│   │   ├── relevanceScorer.ts  # Travel & everyday conversation priority weights
│   │   ├── sessionManager.ts   # Deck loading & multiple-choice distractor builder
│   │   └── answerChecker.ts    # Normalizes kana/kanji/romaji & punctuation
│   ├── components/
│   │   ├── AudioButton.tsx     # Listen / Slow / Stop button for word & sentence TTS
│   │   ├── FuriganaText.tsx    # Toggleable <ruby> renderer
│   │   ├── drills/
│   │   │   ├── MultipleChoice.tsx
│   │   │   ├── KanaTyping.tsx
│   │   │   └── SentenceBuilder.tsx
│   │   └── ai/
│   │       ├── GrammarExplainDrawer.tsx
│   │       └── SimpleMarkdown.tsx
│   ├── hooks/
│   │   ├── useAudio.ts
│   │   ├── useAutoUpdate.ts    # Startup & manual GitHub data auto-updater
│   │   ├── useLocalAI.ts       # Exposes { hasLocalAI, models, activeModel }
│   │   └── useOllamaStream.ts  # Streaming state, abort handling & error reporting
│   ├── pages/
│   │   ├── Dashboard.tsx
│   │   ├── StudySession.tsx
│   │   ├── Conversation.tsx    # PC-only; hidden when hasLocalAI === false
│   │   └── Settings.tsx
│   ├── App.tsx
│   └── main.tsx
├── jlpt_n5.csv                 # Archived upstream JLPT N5 CSV source
├── jlpt_n4.csv                 # Archived upstream JLPT N4 CSV source
├── jlpt_n3.csv                 # Archived upstream JLPT N3 CSV source
├── vite.config.ts
└── package.json

```

## 4. Data Separation & Schemas

### Static Curriculum (`public/data/*.json`)

Static JSON files are read-only so decks can be updated without wiping user progress.

```ts
export interface RubySegment {
  text: string;
  reading?: string; // Furigana (hiragana) if text contains kanji
}

export interface VocabItem {
  id: string;                // Stable unique ID, e.g., "n5_travel_001"
  deckId: string;            // e.g., "n5_travel"
  kanji: string;             // e.g., "切符"
  reading: string;           // e.g., "きっぷ"
  segments: RubySegment[];   // [{ text: "切符", reading: "きっぷ" }]
  meaning: string;           // Primary English gloss
  acceptedAnswers: string[]; // Synonyms / alternate readings
  jlpt: "N5" | "N4" | "N3";
  tags: string[];            // e.g., ["trains", "stations"]
  example?: {
    jp: string;
    segments: RubySegment[];
    en: string;
    tokens: string[];        // Shuffled for SentenceBuilder drill
  };
  audioFile?: string;        // e.g., "/audio/n5_travel_001.opus"
}

```

### Mutable User State (Dexie / IndexedDB)

* `cardStates`: Primary key `itemId`. Stores `deckId`, `due` (Date), `fsrsCard` (serialized `ts-fsrs` `Card` object), plus optional `stars` (`0–3`), `introducedDate`, and `lastReviewedAt`.
* `reviewLogs`: Auto-increment `id`. Stores `itemId`, `rating` (1–4), `reviewedAt` (Date).
* `cachedDecks`: Primary key `deckId`. Stores GitHub auto-updated `VocabItem[]` overrides (`sha`, `filename`, `items`, `updatedAt`) without mutating user progress.
* `settings`: Singleton key `"user"`. Stores:
* `showFurigana`: `"always" | "on-error" | "never"`
* `dailyNewCards`: `number` (default `15`)
* `autoPlayAudio`: `boolean` (default `true`)
* `speechRate`: `number` (default `1.0`)
* `adaptive`: `AdaptiveProfile` (`enabled`, `currentLevel`, `skippedItemIds`, streak counters)
* `dailyCohort`: `DailyCohort | null` (today's `YYYY-MM-DD` word IDs)
* `repoUpdate`: `RepoUpdateSettings` (`enabled`, `repo`, `branch`, `lastCheckedAt`, `lastUpdatedAt`, `deckShas`)
* `ollamaUrl`: `string` (default `"http://localhost:11434"`)
* `ollamaModel`: `string` (default `""`, auto-picks first installed model)



## 5. Core Drill Loop

1. **Multiple Choice:** Prompt with Japanese (audio + text) → pick 1 of 4 English meanings (or vice versa).
2. **Kana Typing:** Prompt with English meaning → user types romaji, `wanakana` converts to hiragana/katakana live → validated against `reading` and `kanji`.
3. **Sentence Builder:** Prompt with `example.en` → user taps shuffled `example.tokens` chips to assemble `example.jp`.
4. **Grading:** Correct on first try = FSRS `Good (3)` (with optional `Easy (4)` button). Wrong = FSRS `Again (1)` and card re-queues at the end of the current session.

## 6. PC-Only Local AI (Ollama Progressive Enhancement)

* On app mount, `useLocalAI` sends `GET ${ollamaUrl}/api/tags` with an `AbortController` timeout of **500ms**.
* **If reachable:** `hasLocalAI = true`. Navigation reveals the **Conversation** tab (travel roleplay scenarios seeded with the user's recently studied vocab) and study cards show an **"Explain Grammar"** button.
* **If unreachable / timed out:** `hasLocalAI = false`. All AI tabs, buttons, and error banners are completely hidden. Never show a "Failed to connect to Ollama" error on mobile.
* **Streaming client (`src/services/ollama.ts` & `useOllamaStream`):** Streams NDJSON from `POST ${ollamaUrl}/api/chat`, omits `Content-Type` so requests stay CORS-simple, strips `<think>...</think>` reasoning blocks, and supports mid-stream cancellation via `AbortController`.
* **Conversation Tutor (`Conversation.tsx`):** Offers 6 travel roleplay scenarios seeded with up to 12 recently studied items from Dexie `reviewLogs`, parses replies into Japanese, toggleable English translation (`EN:`), and coaching callouts (`Tip:`), and supports optional live romaji-to-kana input via `wanakana`.
* **Grammar Explain Drawer (`GrammarExplainDrawer.tsx`):** Streams a structured markdown explanation (meaning, breakdown, examples, common mistake) rendered safely with `SimpleMarkdown`, with follow-up questions and regeneration. See `docs/OLLAMA_TESTING.md` for local and mock testing instructions.

## 7. Offline & iOS PWA Requirements

* `vite-plugin-pwa` configured with `registerType: "autoUpdate"` and `workbox.globPatterns` covering `**/*.{js,css,html,ico,png,svg,json,opus}`.
* `manifest.webmanifest` must set `display: "standalone"`, `orientation: "portrait-primary"`, and include `apple-touch-icon`.
* Call `navigator.storage?.persist?.()` once on startup to reduce iOS Safari IndexedDB eviction risk.
* `Settings.tsx` must include **Export Progress (JSON)** and **Import Progress (JSON)** buttons for manual cross-device sync.

## 8. Phased Implementation Plan

* **Phase 1 (Foundation):** Vite + React + TS + Tailwind + PWA setup, Dexie + `ts-fsrs` layer, 10-card mock `public/data/n5_travel.json`, `Dashboard`, `StudySession` (Multiple Choice only), `Settings` (furigana toggle + JSON export/import), and `useLocalAI` silent ping.
* **Phase 2 (Drills & Audio):** Add `KanaTyping` (`wanakana`), `SentenceBuilder`, `FuriganaText`, and `useAudio` (`.opus` + Web Speech API fallback).
* **Phase 3 (PC Ollama Mode):** Build `src/services/ollama.ts`, `Conversation.tsx` (travel roleplay), and `GrammarExplainDrawer.tsx`.
* **Phase 4 (Real Data):** Implemented and ran `scripts/build_decks.py` to populate full JLPT N5–N3 decks (`public/data/n5_travel.json`, `n4_travel.json`, `n3_travel.json`) using open-source vocabulary from `jamsinclair/open-anki-jlpt-decks` (MIT / CC-BY) merged with the curated travel seed items.
