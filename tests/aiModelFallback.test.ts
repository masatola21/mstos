import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MODEL_SETTING, buildModelChain, AI_PROVIDERS } from '../src/data/aiModels.js';
import {
  TOTAL_REQUEST_BUDGET_MS,
  FIRST_TOKEN_TIMEOUT_WITH_FALLBACK_MS,
  FIRST_TOKEN_TIMEOUT_LAST_RESORT_MS,
  buildEffectiveFallbackChain,
} from '../server/aiProviders.js';
import { readAiChatResponse } from '../src/utils/aiChatResponse.js';

describe('AI Model Fallback & Error Handling Tests', () => {
  it('Test 1: DEFAULT_MODEL_SETTING includes gemini-3.1-flash-lite and gemini-2.5-flash fallbacks', () => {
    assert.equal(DEFAULT_MODEL_SETTING.primary.model, 'gemini-3.8-flash');
    assert.ok(DEFAULT_MODEL_SETTING.fallbacks.length >= 2, 'Should have multi-tier Gemini fallbacks');
    assert.equal(DEFAULT_MODEL_SETTING.fallbacks[0].model, 'gemini-3.1-flash-lite');
    assert.equal(DEFAULT_MODEL_SETTING.fallbacks[0].provider, 'gemini');
    assert.equal(DEFAULT_MODEL_SETTING.fallbacks[1].model, 'gemini-2.5-flash');
  });

  it('Test 2: buildModelChain deduplicates and preserves chain order', () => {
    const chain = buildModelChain(DEFAULT_MODEL_SETTING);
    assert.equal(chain.length, 3);
    assert.equal(chain[0].model, 'gemini-3.8-flash');
    assert.equal(chain[1].model, 'gemini-3.1-flash-lite');
    assert.equal(chain[2].model, 'gemini-2.5-flash');
  });

  it('Test 3: Suggested models for Gemini contains flash, flash-lite, and 2.5-flash', () => {
    const models = AI_PROVIDERS.gemini.suggestedModels;
    assert.ok(models.includes('gemini-3.8-flash'));
    assert.ok(models.includes('gemini-3.1-flash-lite'));
    assert.ok(models.includes('gemini-2.5-flash'));
  });

  it('Test 4: Error unwrapper parses nested 503 error cleanly', () => {
    const rawError = JSON.stringify({
      error: {
        message: JSON.stringify({
          error: {
            code: 503,
            message: 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.',
            status: 'UNAVAILABLE',
          },
        }),
      },
    });

    // Test logic from cleanErrorMessage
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

    const cleaned = cleanErrorMessage(rawError);
    assert.ok(cleaned.includes('[HTTP 503 UNAVAILABLE]'));
    assert.ok(cleaned.includes('This model is currently experiencing high demand'));
    assert.ok(!cleaned.startsWith('{'), 'Should not be raw JSON');
  });

  it('Test 5: Server AI execution budget stays inside Vercel 60s maxDuration with fast TTFT failover', () => {
    assert.ok(TOTAL_REQUEST_BUDGET_MS < 60_000, 'Total AI budget must leave headroom under Vercel 60s limit');
    assert.ok(
      FIRST_TOKEN_TIMEOUT_WITH_FALLBACK_MS < TOTAL_REQUEST_BUDGET_MS / 2,
      'TTFT failover timeout must trigger early enough for fallback model to run'
    );
    assert.ok(FIRST_TOKEN_TIMEOUT_LAST_RESORT_MS < TOTAL_REQUEST_BUDGET_MS);
  });

  it('Test 6: readAiChatResponse handles HTTP 504 FUNCTION_INVOCATION_TIMEOUT and SSE keepalive + usage events cleanly', async () => {
    const timeoutRes = new Response(
      'An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT\n\nhnd1::5gpfn-test',
      { status: 504, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
    );
    await assert.rejects(
      () => readAiChatResponse(timeoutRes),
      (err: any) => !(err instanceof SyntaxError) && /HTTP 504/.test(err.message) && /タイムアウト/.test(err.message)
    );

    const encoder = new TextEncoder();
    const sseStream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(': connected\n\n: keepalive\n\n'));
        controller.enqueue(encoder.encode('data: {"text":"テスト"}\n\n'));
        controller.enqueue(encoder.encode('data: {"text":"回答"}\n\n'));
        controller.enqueue(
          encoder.encode('data: {"type":"usage","model":"gemini-3.1-flash-lite","provider":"gemini","usage":{"totalTokens":42,"status":"acquired"}}\n\n')
        );
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const sseRes = new Response(sseStream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    });
    const parsed = await readAiChatResponse(sseRes);
    assert.equal(parsed.text, 'テスト回答');
    assert.equal(parsed.model, 'gemini-3.1-flash-lite');
    assert.equal(parsed.provider, 'gemini');
    assert.equal(parsed.usage?.totalTokens, 42);
  });

  it('Test 7: buildEffectiveFallbackChain automatically routes across Gemini tiers, Groq, and OpenRouter when configured', () => {
    // Even if user only saved Gemini 3.8 + 3.1-lite, server auto-appends Gemini 2.5, Groq, and OpenRouter when configured
    const legacySetting = {
      primary: { provider: 'gemini' as const, model: 'gemini-3.8-flash' },
      fallbacks: [{ provider: 'gemini' as const, model: 'gemini-3.1-flash-lite' }],
    };
    const allConfigured = buildEffectiveFallbackChain(legacySetting, {
      configuredProviders: { gemini: true, groq: true, openrouter: true },
      hasBinaryImages: false,
    });
    assert.deepEqual(
      allConfigured.map((t) => `${t.provider}:${t.model}`),
      [
        'gemini:gemini-3.8-flash',
        'gemini:gemini-3.1-flash-lite',
        'gemini:gemini-2.5-flash',
        'groq:llama-3.3-70b-versatile',
        'openrouter:openai/gpt-4o-mini',
        'openrouter:openrouter/auto',
      ]
    );

    // When binary images are attached, skips text-only Groq auto-append while keeping Gemini 2.5 and OpenRouter
    const withImages = buildEffectiveFallbackChain(legacySetting, {
      configuredProviders: { gemini: true, groq: true, openrouter: true },
      hasBinaryImages: true,
    });
    assert.ok(!withImages.some((t) => t.provider === 'groq'));
    assert.ok(withImages.some((t) => t.provider === 'gemini' && t.model === 'gemini-2.5-flash'));
    assert.ok(withImages.some((t) => t.provider === 'openrouter' && t.model === 'openai/gpt-4o-mini'));
    assert.ok(withImages.some((t) => t.provider === 'openrouter' && t.model === 'openrouter/auto'));

    // When only Gemini is configured, does not append unconfigured Groq/OpenRouter
    const geminiOnly = buildEffectiveFallbackChain(legacySetting, {
      configuredProviders: { gemini: true, groq: false, openrouter: false },
    });
    assert.deepEqual(
      geminiOnly.map((t) => `${t.provider}:${t.model}`),
      [
        'gemini:gemini-3.8-flash',
        'gemini:gemini-3.1-flash-lite',
        'gemini:gemini-2.5-flash',
      ]
    );
  });
});
