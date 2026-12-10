import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  AI_PROVIDERS,
  type AIModelSetting,
  type AIModelTarget,
  type AIProviderId,
  buildModelChain,
  describeTarget,
} from '../src/data/aiModels.js';
import { buildAttachmentContextText } from '../src/utils/chatAttachments.js';

export interface ProviderAttachment {
  fileName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'text';
  dataBase64?: string;
  extractedText?: string;
}

export interface ProviderMessage {
  role: 'user' | 'model';
  content: string;
  attachments?: ProviderAttachment[];
}

export interface ProviderUsage {
  promptTokens: number | null;
  candidatesTokens: number | null;
  totalTokens: number | null;
  status: 'acquired' | 'unacquired';
}

export type AIThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface ProviderRequest {
  systemInstruction?: string;
  messages: ProviderMessage[];
  temperature: number;
  signal?: AbortSignal;
  thinkingLevel?: AIThinkingLevel;
}

export interface ProviderResult {
  text: string;
  usage: ProviderUsage;
  provider: AIProviderId;
  model: string;
  /** 主モデルから切り替わった場合のみ設定される */
  fallbackFrom?: { provider: AIProviderId; model: string; reason: string };
}

/**
 * Vercel Serverless Function の maxDuration (60秒) 内で確実にフォールバック・応答完了させるための総予算。
 * 認証やDB確認のオーバーヘッドを除いた 50秒 を上限とする。
 */
export const TOTAL_REQUEST_BUDGET_MS = 56_000;
export const FIRST_TOKEN_TIMEOUT_WITH_FALLBACK_MS = 9_000;
export const FIRST_TOKEN_TIMEOUT_LAST_RESORT_MS = 22_000;
export const MIN_ATTEMPT_BUDGET_MS = 3_000;
const NO_USAGE: ProviderUsage = { promptTokens: null, candidatesTokens: null, totalTokens: null, status: 'unacquired' };

const OPENAI_COMPATIBLE: Partial<Record<AIProviderId, { baseUrl: string; extraHeaders?: Record<string, string> }>> = {
  groq: { baseUrl: 'https://api.groq.com/openai/v1' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', extraHeaders: { 'X-Title': 'MST AI Management OS' } },
};

export function isProviderConfigured(provider: AIProviderId): boolean {
  return Boolean(process.env[AI_PROVIDERS[provider].envKey]?.trim());
}

export function getProviderStatus() {
  return Object.values(AI_PROVIDERS).map((provider) => ({
    id: provider.id,
    label: provider.label,
    envKey: provider.envKey,
    configured: isProviderConfigured(provider.id),
    suggestedModels: provider.suggestedModels,
    pricingUrl: provider.pricingUrl,
  }));
}

let geminiClient: GoogleGenAI | null = null;
function getGemini(): GoogleGenAI {
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return geminiClient;
}

function geminiUsage(meta: any): ProviderUsage {
  if (!meta || meta.totalTokenCount === undefined || meta.totalTokenCount === null) return NO_USAGE;
  return {
    promptTokens: meta.promptTokenCount ?? null,
    candidatesTokens: meta.candidatesTokenCount ?? null,
    totalTokens: meta.totalTokenCount ?? null,
    status: 'acquired',
  };
}

function openAiUsage(usage: any): ProviderUsage {
  if (!usage || usage.total_tokens === undefined || usage.total_tokens === null) return NO_USAGE;
  return {
    promptTokens: usage.prompt_tokens ?? null,
    candidatesTokens: usage.completion_tokens ?? null,
    totalTokens: usage.total_tokens ?? null,
    status: 'acquired',
  };
}

function cleanErrorMessage(raw: string): string {
  try {
    let current = raw.trim();
    for (let depth = 0; depth < 3; depth++) {
      if (current.startsWith('{') && current.endsWith('}')) {
        const parsed = JSON.parse(current);
        if (parsed.error?.message) {
          const innerMsg = cleanErrorMessage(String(parsed.error.message).trim());
          const code = parsed.error.code ? `HTTP ${parsed.error.code}` : '';
          const status = parsed.error.status || '';
          const tag = [code, status].filter(Boolean).join(' ');
          return tag ? `[${tag}] ${innerMsg.replace(/^\[[^\]]+\]\s*/, '')}` : innerMsg;
        }
        if (parsed.message) {
          current = String(parsed.message).trim();
          continue;
        }
      }
      break;
    }
    return current;
  } catch {
    return raw;
  }
}

function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const cleaned = cleanErrorMessage(message);
  return cleaned.replace(/\s+/g, ' ').slice(0, 300);
}

function isTransientError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('spikes in demand') ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('504') ||
    msg.includes('gateway') ||
    msg.includes('overloaded') ||
    msg.includes('try again later') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('timeout') ||
    msg.includes('タイムアウト')
  );
}

function isThinkingConfigUnsupportedError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    (msg.includes('thinking') || msg.includes('thinkinglevel') || msg.includes('thinking_level')) &&
    (msg.includes('400') || msg.includes('invalid_argument') || msg.includes('not support') || msg.includes('unknown'))
  );
}

function mapThinkingLevel(level: AIThinkingLevel): ThinkingLevel {
  switch (level) {
    case 'minimal':
      return ThinkingLevel.MINIMAL;
    case 'low':
      return ThinkingLevel.LOW;
    case 'medium':
      return ThinkingLevel.MEDIUM;
    case 'high':
      return ThinkingLevel.HIGH;
  }
}

function createAbortError(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  return new Error(typeof reason === 'string' && reason ? reason : 'タイムアウト');
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(createAbortError(signal.reason));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError(signal.reason));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

interface AttemptSignalHandle {
  signal: AbortSignal;
  remainingMs: number;
  markFirstTokenReceived: () => void;
  didFirstTokenTimeout: () => boolean;
  didBudgetTimeout: () => boolean;
  clear: () => void;
}

function createAttemptSignal(options: {
  parent?: AbortSignal;
  deadlineMs: number;
  firstTokenTimeoutMs: number;
}): AttemptSignalHandle {
  const controller = new AbortController();
  let firstTokenReceived = false;
  let firstTokenTimedOut = false;
  let budgetTimedOut = false;

  const remainingMs = Math.max(1, options.deadlineMs - Date.now());
  const budgetTimer = setTimeout(() => {
    budgetTimedOut = true;
    controller.abort(new Error('AIサーバーの処理時間が上限（タイムアウト）に達しました'));
  }, remainingMs);

  const effectiveFtMs = Math.min(options.firstTokenTimeoutMs, remainingMs);
  const firstTokenTimer = setTimeout(() => {
    if (!firstTokenReceived) {
      firstTokenTimedOut = true;
      controller.abort(new Error('AIの初回応答待機がタイムアウトしました'));
    }
  }, effectiveFtMs);

  const onParentAbort = () => controller.abort(options.parent?.reason);
  if (options.parent) {
    if (options.parent.aborted) onParentAbort();
    else options.parent.addEventListener('abort', onParentAbort, { once: true });
  }

  return {
    signal: controller.signal,
    remainingMs,
    markFirstTokenReceived: () => {
      if (!firstTokenReceived) {
        firstTokenReceived = true;
        clearTimeout(firstTokenTimer);
      }
    },
    didFirstTokenTimeout: () => firstTokenTimedOut,
    didBudgetTimeout: () => budgetTimedOut,
    clear: () => {
      clearTimeout(budgetTimer);
      clearTimeout(firstTokenTimer);
      options.parent?.removeEventListener('abort', onParentAbort);
    },
  };
}

interface TargetExecutionOptions {
  deadlineMs: number;
  hasRemainingFallback: boolean;
}

// ---- 各接続先の1回分の呼び出し（テキストが出るたびに onText を呼ぶ）----

async function callGemini(
  target: AIModelTarget,
  request: ProviderRequest,
  onText: (chunk: string) => void,
  options: TargetExecutionOptions
): Promise<ProviderUsage> {
  const isGemini3or4 = /^gemini-[34]/.test(target.model);
  const baseConfig: Record<string, any> = {};
  if (request.systemInstruction) baseConfig.systemInstruction = request.systemInstruction;
  // Gemini 3.8 / 4 は sampling parameters (temperature, topP, topK) が非推奨
  if (!isGemini3or4 && typeof request.temperature === 'number') {
    baseConfig.temperature = request.temperature;
  }

  let allowThinkingConfig = Boolean(isGemini3or4 && request.thinkingLevel);
  // 次のフォールバック候補が残っている場合は、混雑中の同モデル再試行に時間を使わず即座に次モデルへ切り替える
  const maxAttempts = options.hasRemainingFallback ? 1 : 2;
  let lastError: unknown = null;
  let extraThinkingRetryUsed = false;

  const contents = request.messages.map((m) => {
    const attachmentText = buildAttachmentContextText(m.attachments);
    const combinedText = attachmentText ? `${m.content}\n\n${attachmentText}` : m.content;
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
      { text: combinedText },
    ];
    if (Array.isArray(m.attachments)) {
      for (const att of m.attachments) {
        if ((att.kind === 'image' || att.kind === 'pdf') && att.dataBase64) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.dataBase64,
            },
          });
        }
      }
    }
    return { role: m.role, parts };
  });

  for (let attemptIdx = 1; attemptIdx <= maxAttempts; attemptIdx++) {
    const remainingBeforeAttempt = options.deadlineMs - Date.now();
    if (remainingBeforeAttempt < MIN_ATTEMPT_BUDGET_MS) {
      throw lastError ?? new Error('AIサーバーの処理時間が上限（タイムアウト）に達しました');
    }

    const firstTokenTimeoutMs = options.hasRemainingFallback
      ? FIRST_TOKEN_TIMEOUT_WITH_FALLBACK_MS
      : FIRST_TOKEN_TIMEOUT_LAST_RESORT_MS;

    const attempt = createAttemptSignal({
      parent: request.signal,
      deadlineMs: options.deadlineMs,
      firstTokenTimeoutMs,
    });

    const attemptConfig: Record<string, any> = {
      ...baseConfig,
      abortSignal: attempt.signal,
      httpOptions: { timeout: attempt.remainingMs },
    };
    if (allowThinkingConfig && request.thinkingLevel) {
      attemptConfig.thinkingConfig = { thinkingLevel: mapThinkingLevel(request.thinkingLevel) };
    }

    let emitted = false;
    try {
      const stream = await raceWithAbort(
        getGemini().models.generateContentStream({
          model: target.model,
          contents,
          config: attemptConfig,
        }),
        attempt.signal
      );
      let usageMetadata: any = null;
      const iterator = stream[Symbol.asyncIterator]();
      while (true) {
        const step = await raceWithAbort(iterator.next(), attempt.signal);
        if (step.done) break;
        const chunk = step.value;
        if (request.signal?.aborted) break;
        if (chunk.usageMetadata) usageMetadata = chunk.usageMetadata;
        if (chunk.text) {
          if (!emitted) {
            emitted = true;
            attempt.markFirstTokenReceived();
          }
          onText(chunk.text);
        }
      }
      return geminiUsage(usageMetadata);
    } catch (err) {
      lastError = err;
      if (request.signal?.aborted || emitted) {
        throw err;
      }
      if (allowThinkingConfig && !extraThinkingRetryUsed && isThinkingConfigUnsupportedError(err)) {
        allowThinkingConfig = false;
        extraThinkingRetryUsed = true;
        attemptIdx -= 1;
        continue;
      }
      // タイムアウトや残り時間不足のときに同じモデルを再試行せず、即座に次のフォールバックモデルへ渡す
      if (attempt.didBudgetTimeout() || attempt.didFirstTokenTimeout()) {
        throw err;
      }
      const remainingAfterErr = options.deadlineMs - Date.now();
      const minRetryBudget = options.hasRemainingFallback ? 18_000 : 8_000;
      if (attemptIdx < maxAttempts && remainingAfterErr > minRetryBudget && isTransientError(err)) {
        const backoffMs = 500 + Math.floor(Math.random() * 300);
        console.warn(`[AI Gemini] 一時的高負荷・エラーのため再試行 (${target.model} attempt ${attemptIdx}/${maxAttempts}, ${backoffMs}ms待機):`, shortError(err));
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        continue;
      }
      throw err;
    } finally {
      attempt.clear();
    }
  }

  throw lastError;
}

async function callOpenAiCompatible(
  target: AIModelTarget,
  request: ProviderRequest,
  onText: (chunk: string) => void,
  options: TargetExecutionOptions
): Promise<ProviderUsage> {
  const config = OPENAI_COMPATIBLE[target.provider]!;
  const apiKey = process.env[AI_PROVIDERS[target.provider].envKey]!.trim();
  const attempt = createAttemptSignal({
    parent: request.signal,
    deadlineMs: options.deadlineMs,
    firstTokenTimeoutMs: options.hasRemainingFallback
      ? FIRST_TOKEN_TIMEOUT_WITH_FALLBACK_MS
      : FIRST_TOKEN_TIMEOUT_LAST_RESORT_MS,
  });
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: attempt.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...config.extraHeaders,
      },
      body: JSON.stringify({
        model: target.model,
        stream: true,
        stream_options: { include_usage: true },
        temperature: request.temperature,
        ...(target.provider === 'openrouter' ? { provider: { sort: 'throughput' } } : {}),
        messages: [
          ...(request.systemInstruction ? [{ role: 'system', content: request.systemInstruction }] : []),
          ...request.messages.map((m) => {
            const role = m.role === 'model' ? 'assistant' : 'user';
            const attachmentText = buildAttachmentContextText(m.attachments);
            const pdfNotice = (m.attachments || [])
              .filter((att) => att.kind === 'pdf')
              .map((att) => `[注意: 添付PDF「${att.fileName}」の直接読込にはGeminiモデルが必要です。]`)
              .join('\n');
            const fullText = [m.content, attachmentText, pdfNotice].filter(Boolean).join('\n\n');
            const imageParts = (m.attachments || [])
              .filter((att) => att.kind === 'image' && att.dataBase64)
              .map((att) => ({
                type: 'image_url' as const,
                image_url: { url: `data:${att.mimeType};base64,${att.dataBase64}` },
              }));
            if (imageParts.length > 0 && role === 'user') {
              return {
                role,
                content: [{ type: 'text', text: fullText }, ...imageParts],
              };
            }
            return { role, content: fullText };
          }),
        ],
      }),
    });

    if (!response.ok || !response.body) {
      const detail = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let usage: ProviderUsage = NO_USAGE;

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return; // コメント行（": OPENROUTER PROCESSING" など）は無視
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      let json: any;
      try {
        json = JSON.parse(payload);
      } catch {
        return;
      }
      if (json.error) throw new Error(json.error.message || JSON.stringify(json.error));
      const text = json.choices?.[0]?.delta?.content;
      if (typeof text === 'string' && text) {
        attempt.markFirstTokenReceived();
        onText(text);
      }
      const reported = json.usage ?? json.x_groq?.usage;
      if (reported) usage = openAiUsage(reported);
    };

    while (true) {
      const { done, value } = await raceWithAbort(reader.read(), attempt.signal);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      lines.forEach(handleLine);
    }
    if (buffer) handleLine(buffer);
    return usage;
  } finally {
    attempt.clear();
  }
}

async function callTarget(
  target: AIModelTarget,
  request: ProviderRequest,
  onText: (chunk: string) => void,
  options: TargetExecutionOptions
) {
  if (!isProviderConfigured(target.provider)) {
    throw new Error(`${AI_PROVIDERS[target.provider].envKey} がサーバーに設定されていません`);
  }
  return target.provider === 'gemini'
    ? callGemini(target, request, onText, options)
    : callOpenAiCompatible(target, request, onText, options);
}

export function buildEffectiveFallbackChain(
  setting: AIModelSetting,
  options: {
    configuredProviders?: Partial<Record<AIProviderId, boolean>>;
    hasBinaryImages?: boolean;
  } = {}
): AIModelTarget[] {
  const isConfigured = (provider: AIProviderId) =>
    options.configuredProviders ? Boolean(options.configuredProviders[provider]) : isProviderConfigured(provider);

  const chain = buildModelChain(setting);
  const seen = new Set(chain.map((t) => `${t.provider}:${t.model}`));
  const effectiveChain = [...chain];

  const appendIfConfigured = (target: AIModelTarget) => {
    const key = `${target.provider}:${target.model}`;
    if (seen.has(key) || !isConfigured(target.provider)) return;
    seen.add(key);
    effectiveChain.push(target);
  };

  // Gemini 3.x 系が高負荷 (503) の場合、同世代軽量版 → 2.5系 → 別プロバイダー (Groq / OpenRouter 高速モデル) へ自動迂回
  appendIfConfigured({ provider: 'gemini', model: 'gemini-3.1-flash-lite' });
  appendIfConfigured({ provider: 'gemini', model: 'gemini-2.5-flash' });
  if (!options.hasBinaryImages) {
    appendIfConfigured({ provider: 'groq', model: 'llama-3.3-70b-versatile' });
  }
  appendIfConfigured({ provider: 'openrouter', model: 'openai/gpt-4o-mini' });
  appendIfConfigured({ provider: 'openrouter', model: 'openrouter/auto' });

  return effectiveChain;
}

/**
 * 主モデル→切り替え先の順に実行する。
 * 切り替えるのは「まだ1文字も出力していない段階での失敗」のみ。
 * 途中まで出力した後の失敗は、内容が混ざらないようそのままエラーにする。
 */
export async function runWithFallback(
  setting: AIModelSetting,
  request: ProviderRequest,
  onText: (chunk: string) => void = () => {}
): Promise<ProviderResult> {
  const hasBinaryImages = request.messages.some((m) =>
    m.attachments?.some((att) => att.kind === 'image' && Boolean(att.dataBase64))
  );
  const effectiveChain = buildEffectiveFallbackChain(setting, { hasBinaryImages });

  const deadlineMs = Date.now() + TOTAL_REQUEST_BUDGET_MS;
  const failures: Array<{ target: AIModelTarget; reason: string }> = [];

  for (let idx = 0; idx < effectiveChain.length; idx++) {
    const target = effectiveChain[idx];
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs < MIN_ATTEMPT_BUDGET_MS) {
      failures.push({ target, reason: '処理時間の上限に近づいたためスキップしました' });
      break;
    }

    let emitted = false;
    let text = '';
    try {
      const usage = await callTarget(
        target,
        request,
        (chunk) => {
          emitted = true;
          text += chunk;
          onText(chunk);
        },
        {
          deadlineMs,
          hasRemainingFallback: idx < effectiveChain.length - 1,
        }
      );
      return {
        text,
        usage,
        provider: target.provider,
        model: target.model,
        fallbackFrom: failures.length
          ? { provider: failures[0].target.provider, model: failures[0].target.model, reason: failures[0].reason }
          : undefined,
      };
    } catch (error) {
      if (request.signal?.aborted) throw error;
      const reason = shortError(error);
      console.error(`[AI] ${describeTarget(target)} failed:`, reason);
      if (emitted) throw new Error(`${describeTarget(target)} の応答が途中で中断されました: ${reason}`);
      failures.push({ target, reason });
    }
  }

  const summary = failures.map((f) => `${describeTarget(f.target)}（${f.reason}）`).join(' / ');
  throw new Error(`利用できるモデルがありませんでした: ${summary}`);
}

/**
 * テキストから高次元ベクトル埋め込み（text-embedding-004）を生成する
 */
export async function getEmbedding(text: string): Promise<number[] | null> {
  if (!isProviderConfigured('gemini')) return null;
  try {
    const ai = getGemini();
    const response = await ai.models.embedContent({
      model: 'text-embedding-004',
      contents: text.slice(0, 2048),
    });
    return (response as any).embedding?.values || null;
  } catch (error) {
    console.warn('Embedding generation warning:', error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * コサイン類似度（-1.0 〜 1.0）を計算する
 */
export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length || vecA.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}
