export interface OllamaPingResult {
  reachable: boolean;
  models: string[];
}

interface OllamaTagsResponse {
  models?: Array<{ name?: string; model?: string }>;
}

export class OllamaError extends Error {
  status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'OllamaError';
    this.status = status;
  }
}

export interface OllamaChatOptions {
  temperature?: number;
  num_ctx?: number;
  num_predict?: number;
  top_p?: number;
  repeat_penalty?: number;
  stop?: string[];
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface OllamaChatChunk {
  error?: string;
  message?: {
    role?: string;
    content?: string;
    thinking?: string;
  };
  done?: boolean;
}

export function normalizeOllamaUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function pingOllamaTags(
  ollamaUrl: string,
  timeoutMs: number = 500,
): Promise<OllamaPingResult> {
  const baseUrl = normalizeOllamaUrl(ollamaUrl);
  if (!baseUrl) {
    return { reachable: false, models: [] };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${baseUrl}/api/tags`, {
      method: 'GET',
      signal: controller.signal,
    });

    if (!response.ok) {
      return { reachable: false, models: [] };
    }

    const data = (await response.json()) as OllamaTagsResponse;
    const models = (data.models ?? [])
      .map((entry) => entry.name ?? entry.model ?? '')
      .filter((name) => name.length > 0);

    return { reachable: true, models };
  } catch {
    // Silent failure: mobile/offline devices must never surface Ollama errors
    return { reachable: false, models: [] };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function parseChatLine(
  rawLine: string,
): { content?: string; done?: boolean } | null {
  const trimmed = rawLine.trim();
  if (!trimmed) {
    return null;
  }

  const chunk = JSON.parse(trimmed) as OllamaChatChunk;
  if (chunk.error) {
    throw new OllamaError(chunk.error);
  }

  return {
    content: chunk.message?.content,
    done: chunk.done,
  };
}

/**
 * Streaming chat client against POST ${ollamaUrl}/api/chat (NDJSON).
 */
export async function* streamOllamaChat(
  ollamaUrl: string,
  model: string,
  messages: ChatMessage[],
  signal?: AbortSignal,
  options?: OllamaChatOptions,
): AsyncGenerator<string, void, unknown> {
  const baseUrl = normalizeOllamaUrl(ollamaUrl);
  if (!baseUrl) {
    throw new OllamaError('Ollama URL is not configured.');
  }
  if (!model) {
    throw new OllamaError('No Ollama model is selected.');
  }

  const payload = {
    model,
    messages,
    stream: true,
    ...(options ? { options } : {}),
  };

  // Intentionally omit Content-Type so fetch sends the string body as text/plain.
  // That keeps this a CORS "simple request" (avoiding preflight / Private Network
  // Access issues), while Ollama's Gin ShouldBindJSON still parses the JSON body.
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    let errorMessage: string | undefined;
    if (text) {
      try {
        const parsed = JSON.parse(text) as { error?: string };
        errorMessage = parsed.error;
      } catch {
        // Non-JSON error body; fall back to status message below
      }
    }
    throw new OllamaError(
      errorMessage || `Ollama returned HTTP ${response.status}`,
      response.status,
    );
  }

  if (!response.body) {
    const text = await response.text();
    for (const line of text.split('\n')) {
      const parsed = parseChatLine(line);
      if (parsed?.content) {
        yield parsed.content;
      }
      if (parsed?.done) {
        return;
      }
    }
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const parsed = parseChatLine(line);
        if (parsed?.content) {
          yield parsed.content;
        }
        if (parsed?.done) {
          finished = true;
          return;
        }
      }
    }

    if (buffer.trim()) {
      const parsed = parseChatLine(buffer);
      if (parsed?.content) {
        yield parsed.content;
      }
    }
    finished = true;
  } finally {
    if (!finished) {
      await reader.cancel().catch(() => {});
    } else {
      reader.releaseLock();
    }
  }
}

export function stripThinking(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/<think>[\s\S]*$/g, '')
    .trimStart();
}

export function describeOllamaError(err: unknown, ollamaUrl: string): string {
  if (err instanceof OllamaError) {
    return err.message;
  }
  if (err instanceof TypeError) {
    const baseUrl = normalizeOllamaUrl(ollamaUrl) || ollamaUrl;
    return `Couldn't reach Ollama at ${baseUrl}. Is it still running?`;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'An unexpected error occurred while communicating with Ollama.';
}
