export interface OllamaPingResult {
  reachable: boolean;
  models: string[];
}

interface OllamaTagsResponse {
  models?: Array<{ name?: string; model?: string }>;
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

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Phase 3 placeholder: streaming chat client against POST ${ollamaUrl}/api/chat.
 */
export async function* streamOllamaChat(
  _ollamaUrl: string,
  _model: string,
  _messages: ChatMessage[],
  _signal?: AbortSignal,
): AsyncGenerator<string, void, unknown> {
  // Implemented in Phase 3
}
