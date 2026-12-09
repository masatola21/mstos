export interface AiChatResponsePayload {
  text: string;
  usage?: any;
  model?: string;
  provider?: string;
  fallbackFrom?: { provider?: string; model?: string; reason?: string };
}

/**
 * /api/chat のレスポンス（SSEストリーム / JSON / サーバーエラー時の非JSONテキスト）を安全に読み取り、
 * HTMLや "A server error has occurred" 等の非JSON応答でも JSON.parse 例外を出さず分かりやすいエラーを返す。
 */
export async function readAiChatResponse(response: Response): Promise<AiChatResponsePayload> {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();

  if (response.ok && contentType.includes('text/event-stream') && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let collectedText = '';
    let usage: any;
    let model: string | undefined;
    let provider: string | undefined;
    let fallbackFrom: AiChatResponsePayload['fallbackFrom'];

    const processLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) return;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') return;
      let parsed: any;
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        return;
      }
      if (parsed?.error) {
        throw new Error(String(parsed.error));
      }
      if (parsed?.type === 'usage') {
        if (parsed.usage) usage = parsed.usage;
        if (typeof parsed.model === 'string') model = parsed.model;
        if (typeof parsed.provider === 'string') provider = parsed.provider;
        if (parsed.fallbackFrom) fallbackFrom = parsed.fallbackFrom;
        return;
      }
      if (typeof parsed?.text === 'string') {
        collectedText += parsed.text;
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        processLine(line);
      }
    }

    if (!collectedText.trim()) {
      throw new Error('AIからの応答が空でした。時間をおいて再度お試しください。');
    }
    return { text: collectedText, usage, model, provider, fallbackFrom };
  }

  const rawBody = await response.text();
  let parsedJson: any = null;
  try {
    parsedJson = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    parsedJson = null;
  }

  if (!response.ok) {
    const serverMsg =
      (parsedJson && typeof parsedJson.error === 'string' && parsedJson.error) ||
      (parsedJson && typeof parsedJson.message === 'string' && parsedJson.message) ||
      '';
    if (serverMsg) {
      throw new Error(serverMsg);
    }
    const snippet = rawBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (response.status === 504 || /FUNCTION_INVOCATION_TIMEOUT/i.test(rawBody)) {
      throw new Error(
        `AIサーバーでタイムアウトが発生しました（HTTP ${response.status}）。処理に時間がかかりすぎたため、少し時間をおいて再度お試しください。`
      );
    }
    throw new Error(
      `AIサーバーでエラーが発生しました（HTTP ${response.status}）${snippet ? `: ${snippet}` : ''}`
    );
  }

  if (parsedJson && typeof parsedJson.text === 'string') {
    return {
      text: parsedJson.text,
      usage: parsedJson.usage,
      model: parsedJson.model,
      provider: parsedJson.provider,
      fallbackFrom: parsedJson.fallbackFrom,
    };
  }

  if (parsedJson && typeof parsedJson.error === 'string') {
    throw new Error(parsedJson.error);
  }

  throw new Error('AI生成レスポンスの形式が正しくありません。再度お試しください。');
}

export async function readAiChatResponseText(response: Response): Promise<string> {
  const result = await readAiChatResponse(response);
  return result.text;
}

export function extractJsonObjectFromAiText<T = Record<string, any>>(aiText: string): T {
  const cleaned = String(aiText || '')
    .trim()
    .replace(/^`{3}(?:json)?\s*/i, '')
    .replace(/\s*`{3}$/i, '');
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  const candidate = jsonMatch ? jsonMatch[0] : cleaned;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    throw new Error(
      'AIの出力を記事形式（JSON）として読み取れませんでした。もう一度「AIで記事を一括作成」をお試しください。'
    );
  }
}
