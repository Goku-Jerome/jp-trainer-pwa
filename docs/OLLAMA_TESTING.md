# Testing Local AI (Ollama) Mode

Phase 3 unlocks the **Conversation** tab and the **Explain Grammar** drawer whenever the app detects an Ollama-compatible server at the configured URL (default `http://localhost:11434`).

## 1. Testing Without Ollama (Mock Server)

If this machine does not have Ollama installed, you can run the stdlib-only Python mock server:

```bash
# Windows
python scripts/mock_ollama.py

# macOS / Linux
python3 scripts/mock_ollama.py
```

Then start the app in a second terminal and reload the browser:

```bash
npm run dev
```

When the mock server is listening on `127.0.0.1:11434`, the app automatically detects `mock-tutor:latest` and enables the **Conversation** tab and **Explain Grammar** button.

Useful mock flags and triggers:
- `--think`: Prefixes every streamed reply with `<think>mock reasoning...</think>` so you can verify reasoning blocks are stripped from the UI.
- `--delay 0.05`: Adjusts the delay (in seconds) between streamed 3-character chunks.
- Type `/error` in a Conversation message or Grammar follow-up to simulate an Ollama mid-stream failure and test the **Retry** banner.

## 2. Running on a PC With Real Ollama

1. Install Ollama and pull a Japanese-capable model (for example `qwen2.5:7b`, `qwen3`, or `gemma3`):

   ```bash
   ollama pull qwen2.5:7b
   ```

2. Ensure Ollama is running, then start the app:

   ```bash
   npm run dev
   ```

3. Ollama allows `http://localhost` origins by default. If you have multiple models installed, choose which one to use under **Settings → Local AI (Ollama) → Model**.

## 3. Non-Localhost Origins (LAN IP or HTTPS Deployment)

If you access the PWA from another origin (such as a LAN IP or a deployed `https://` site), configure `OLLAMA_ORIGINS` before starting Ollama and restart the Ollama service:

```bash
# Example: allow a specific origin (or "*" for testing)
OLLAMA_ORIGINS="https://your-site.example" ollama serve
```

> **Browser note:** Chrome and Edge are recommended when connecting to `http://localhost:11434` from an `https://` page, as Safari may block mixed-content requests to `http://localhost`.

## 4. Reasoning Models

Models that emit `<think>...</think>` blocks (such as `qwen3` or DeepSeek-R1 variants) are supported automatically: `stripThinking()` removes both completed and in-progress `<think>` sections before displaying tutor replies and grammar explanations.
