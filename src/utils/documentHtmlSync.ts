export interface PendingRichVarGuard {
  key: string;
  startOffset?: number;
}

const DOC_VAR_SPAN_REGEX = /<span\b[^>]*data-doc-var="([^"]+)"[^>]*>([\s\S]*?)<\/span>/gi;
const PLACEHOLDER_REGEX = /\{\{([a-zA-Z0-9_]+)\}\}/g;

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function decodeHtmlEntitiesBasic(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\u00a0/g, ' ');
}

export function hasDocVarMarkers(html?: string | null): boolean {
  if (!html) return false;
  return /data-doc-var=["'][^"']+["']/i.test(html);
}

export function extractDocVarTextFromHtml(html?: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!html) return result;
  DOC_VAR_SPAN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DOC_VAR_SPAN_REGEX.exec(html)) !== null) {
    const key = match[1]?.trim();
    if (!key) continue;
    result[key] = decodeHtmlEntitiesBasic(match[2] || '').trim();
  }
  return result;
}

export function findMissingDocVarKeys(customHtml: string, templateHtml: string): string[] {
  const templateKeys = new Set<string>();
  let m: RegExpExecArray | null;
  PLACEHOLDER_REGEX.lastIndex = 0;
  while ((m = PLACEHOLDER_REGEX.exec(templateHtml)) !== null) {
    if (m[1]) templateKeys.add(m[1]);
  }
  DOC_VAR_SPAN_REGEX.lastIndex = 0;
  while ((m = DOC_VAR_SPAN_REGEX.exec(templateHtml)) !== null) {
    if (m[1]) templateKeys.add(m[1]);
  }

  const presentKeys = new Set<string>(Object.keys(extractDocVarTextFromHtml(customHtml)));
  PLACEHOLDER_REGEX.lastIndex = 0;
  while ((m = PLACEHOLDER_REGEX.exec(customHtml)) !== null) {
    if (m[1]) presentKeys.add(m[1]);
  }

  return Array.from(templateKeys).filter((key) => key !== 'apply_url' && !presentKeys.has(key));
}

export function replacePlaceholderWithDocVar(html: string, key: string, formattedHtmlValue: string): string {
  const safeKey = escapeAttr(key);
  const token = `{{${key}}}`;
  const wrapped = `<span data-doc-var="${safeKey}">${formattedHtmlValue}</span>`;
  return html.split(token).join(wrapped);
}

function patchSingleDocVarHtml(html: string, key: string, formattedHtmlValue: string): { html: string; matched: boolean } {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const markerRegex = new RegExp(
    `(<span\\b[^>]*data-doc-var=["']${escapedKey}["'][^>]*>)([\\s\\S]*?)(<\\/span>)`,
    'gi',
  );
  if (markerRegex.test(html)) {
    markerRegex.lastIndex = 0;
    return {
      html: html.replace(markerRegex, (_m, open, _inner, close) => `${open}${formattedHtmlValue}${close}`),
      matched: true,
    };
  }
  const replaced = replacePlaceholderWithDocVar(html, key, formattedHtmlValue);
  return { html: replaced, matched: replaced !== html };
}

export function patchDocVarHtml(html: string, key: string, formattedHtmlValue: string): string;
export function patchDocVarHtml(
  html: string,
  updates: Record<string, string>,
  formatFn?: (key: string, val: string) => string,
): { html: string; hasMarkers: boolean };
export function patchDocVarHtml(
  html: string,
  keyOrUpdates: string | Record<string, string>,
  valueOrFormatter?: string | ((key: string, val: string) => string),
): string | { html: string; hasMarkers: boolean } {
  if (typeof keyOrUpdates === 'string') {
    return patchSingleDocVarHtml(html, keyOrUpdates, String(valueOrFormatter ?? '')).html;
  }

  let currentHtml = html;
  let hasMarkers = hasDocVarMarkers(html);
  const formatter = typeof valueOrFormatter === 'function' ? valueOrFormatter : (_k: string, v: string) => v;

  for (const [key, rawVal] of Object.entries(keyOrUpdates)) {
    const formatted = formatter(key, rawVal ?? '');
    const res = patchSingleDocVarHtml(currentHtml, key, formatted);
    currentHtml = res.html;
    if (res.matched) hasMarkers = true;
  }

  return { html: currentHtml, hasMarkers };
}

export function toInteractiveRichDom(html: string): string {
  if (!html) return '';
  return html.replace(
    /<span\b([^>]*data-doc-var="[^"]+"[^>]*)>/gi,
    (_full, attrs) => {
      if (/data-rich-var=/i.test(attrs)) return `<span${attrs}>`;
      return `<span${attrs} data-rich-var="1" style="border-bottom: 1px dashed rgba(147,51,234,0.35); border-radius: 2px;">`;
    },
  );
}

export function fromInteractiveRichDom(rootEl: HTMLElement): string {
  const clone = rootEl.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('span[data-doc-var]').forEach((el) => {
    el.removeAttribute('data-rich-var');
    const style = el.getAttribute('style') || '';
    const cleaned = style
      .replace(/border-bottom:\s*1px dashed rgba\(147,\s*51,\s*234,\s*0\.35\);?/gi, '')
      .replace(/border-radius:\s*2px;?/gi, '')
      .trim();
    if (cleaned) {
      el.setAttribute('style', cleaned);
    } else {
      el.removeAttribute('style');
    }
  });
  return clone.innerHTML;
}

export function extractDocVarTextFromElement(rootEl: HTMLElement): Record<string, string> {
  const result: Record<string, string> = {};
  rootEl.querySelectorAll('span[data-doc-var]').forEach((el) => {
    const key = el.getAttribute('data-doc-var')?.trim();
    if (!key) return;
    const text = decodeHtmlEntitiesBasic(el.innerHTML).replace(/\n{3,}/g, '\n\n').trim();
    result[key] = text;
  });
  return result;
}

export function rehydrateLegacyDocumentHtml(html: string, _templateId?: string): string {
  if (!html) return '';
  if (hasDocVarMarkers(html)) return html;
  return html.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_full, key: string) => {
    if (key === 'apply_url') return '{{apply_url}}';
    return `<span data-doc-var="${escapeAttr(key)}"></span>`;
  });
}

export function prepareRichDocVarBeforeInput(
  rootEl: HTMLElement,
  _inputType?: string,
): PendingRichVarGuard | null {
  if (typeof window === 'undefined') return null;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  let node: Node | null = sel.anchorNode;
  while (node && node !== rootEl) {
    if (node instanceof HTMLElement && node.hasAttribute('data-doc-var')) {
      const key = node.getAttribute('data-doc-var') || '';
      if (key) {
        return { key, startOffset: sel.anchorOffset };
      }
    }
    node = node.parentNode;
  }
  return null;
}

export function repairRichDocVarsAfterInput(
  rootEl: HTMLElement,
  guard: PendingRichVarGuard | null,
): void {
  if (!guard?.key) return;
  const existing = rootEl.querySelector(`span[data-doc-var="${CSS?.escape ? CSS.escape(guard.key) : guard.key}"]`);
  if (existing) return;
  if (typeof window === 'undefined') return;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const anchor = sel.anchorNode;
  if (anchor && rootEl.contains(anchor) && anchor.nodeType === Node.TEXT_NODE) {
    const parent = anchor.parentElement;
    if (parent && parent !== rootEl && !parent.hasAttribute('data-doc-var')) {
      parent.setAttribute('data-doc-var', guard.key);
      parent.setAttribute('data-rich-var', '1');
    }
  }
}
