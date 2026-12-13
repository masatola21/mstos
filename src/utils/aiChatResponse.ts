export interface ParsedAiChatResponse {
  text: string;
  usage?: any;
  model?: string;
  provider?: string;
  fallbackFrom?: { provider?: string; model?: string } | null;
  raw?: any;
}

export async function readAiChatResponse(response: Response): Promise<ParsedAiChatResponse> {
  const contentType = response.headers.get('content-type') || '';

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    try {
      const parsed = JSON.parse(errText);
      throw new Error(parsed?.error || parsed?.message || `AIリクエストエラー (${response.status})`);
    } catch (e: any) {
      if (e instanceof Error && e.message && !e.message.startsWith('Unexpected')) throw e;
      throw new Error(errText || `AIリクエストエラー (${response.status})`);
    }
  }

  if (contentType.includes('text/event-stream') && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '';
    let usage: any;
    let model: string | undefined;
    let provider: string | undefined;
    let fallbackFrom: { provider?: string; model?: string } | null | undefined;
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payloadStr = trimmed.slice(5).trim();
        if (!payloadStr || payloadStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payloadStr);
          if (typeof parsed.delta === 'string') fullText += parsed.delta;
          else if (typeof parsed.text === 'string') fullText += parsed.text;
          else if (typeof parsed.content === 'string') fullText += parsed.content;
          if (parsed.usage) usage = parsed.usage;
          if (parsed.model) model = parsed.model;
          if (parsed.provider) provider = parsed.provider;
          if (parsed.fallbackFrom) fallbackFrom = parsed.fallbackFrom;
        } catch {
          // ignore partial JSON chunks
        }
      }
    }

    return { text: fullText, usage, model, provider, fallbackFrom };
  }

  const json = (await response.json().catch(() => ({}))) as any;
  const text =
    typeof json?.text === 'string'
      ? json.text
      : typeof json?.reply === 'string'
      ? json.reply
      : typeof json?.content === 'string'
      ? json.content
      : typeof json?.message?.content === 'string'
      ? json.message.content
      : '';
  return {
    text,
    usage: json?.usage,
    model: json?.model,
    provider: json?.provider,
    fallbackFrom: json?.fallbackFrom ?? null,
    raw: json,
  };
}

export async function readAiChatResponseText(response: Response): Promise<string> {
  const parsed = await readAiChatResponse(response);
  return parsed.text || '';
}

export function extractJsonObjectFromAiText<T = Record<string, any>>(text: string): T {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('AIからの応答が空でした。');

  const fencedMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const candidate = fencedMatch ? fencedMatch[1].trim() : raw;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as T;
    }
    throw new Error('AI応答からJSONデータを抽出できませんでした。');
  }
}
