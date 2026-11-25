/**
 * 受信メールのHTML本文を安全な表示形式へ整形するユーティリティ。
 * script / event handler / javascript: URL を除去し、<img> (https / data:image) や装飾レイアウトを保持する。
 */

export function sanitizeInboundEmailHtml(rawHtml: string): string {
  if (!rawHtml) return '';

  let html = String(rawHtml);

  // 危険なタグ・スクリプト系要素を除去
  html = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/<applet\b[^>]*>[\s\S]*?<\/applet>/gi, '')
    .replace(/<base\b[^>]*\/?>/gi, '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '');

  // on* イベント属性を除去
  html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // javascript: / vbscript: / data:text/html URLを無害化（data:image/* は許可）
  html = html.replace(
    /\b(href|src|action|poster|background)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (full, attr, q1, q2, q3) => {
      const val = String(q1 ?? q2 ?? q3 ?? '').trim();
      const lower = val.toLowerCase().replace(/[\s\u0000-\u001f]+/g, '');
      if (
        lower.startsWith('javascript:') ||
        lower.startsWith('vbscript:') ||
        (lower.startsWith('data:') && !lower.startsWith('data:image/'))
      ) {
        return `${attr}="#"`;
      }
      return full;
    },
  );

  // <a ...> を安全に別タブで開く設定を付与
  html = html.replace(/<a\b([^>]*)>/gi, (_full, attrs) => {
    const cleaned = String(attrs || '')
      .replace(/\s+target\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+rel\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `<a${cleaned} target="_blank" rel="noopener noreferrer">`;
  });

  return html;
}

export function buildInboundEmailSrcDoc(rawHtml: string): string {
  const safeBody = sanitizeInboundEmailHtml(rawHtml);
  const injectedStyles = `<style>
    html, body {
      margin: 0;
      padding: 16px;
      background: #ffffff;
      color: #1e293b;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Kaku Gothic ProN", "Hiragino Sans", Meiryo, sans-serif;
      font-size: 14px;
      line-height: 1.65;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    img {
      max-width: 100% !important;
      height: auto !important;
    }
    table {
      max-width: 100% !important;
    }
    pre {
      white-space: pre-wrap;
      word-break: break-word;
    }
    a {
      color: #0369a1;
    }
  </style>`;

  if (/<html\b/i.test(safeBody)) {
    if (/<\/head>/i.test(safeBody)) {
      return safeBody.replace(/<\/head>/i, `${injectedStyles}</head>`);
    }
    return safeBody.replace(/<html\b[^>]*>/i, (m) => `${m}<head><meta charset="utf-8">${injectedStyles}</head>`);
  }

  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">${injectedStyles}</head><body>${safeBody}</body></html>`;
}

export function hasRichEmailHtml(html?: string | null): boolean {
  const s = String(html || '').trim();
  if (!s) return false;
  return /<(?:img|table|tr|td|a|p|div|span|ul|ol|li|h[1-6]|blockquote|strong|b|br|hr)\b/i.test(s);
}
