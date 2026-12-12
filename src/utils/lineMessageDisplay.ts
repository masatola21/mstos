import { renderPlaceholders } from './placeholders';

export interface LineMessageDisplayContext {
  friendDisplayName?: string | null;
  contactFullName?: string | null;
  companyName?: string | null;
  isAlreadySent?: boolean;
}

const HONORIFIC_FALLBACK = 'お客様';
const COMPANY_FALLBACK = '貴社';

function isLiteralPlaceholder(value: string): boolean {
  return /^\{[^{}]+\}$/.test(value.trim());
}

/**
 * Resolves the cleanest human-readable display name for a LINE / outbox recipient.
 */
export function resolveLineRecipientName(ctx: LineMessageDisplayContext): string | null {
  const candidates = [ctx.contactFullName, ctx.friendDisplayName];
  for (const raw of candidates) {
    const trimmed = String(raw || '').trim();
    if (trimmed && !isLiteralPlaceholder(trimmed)) {
      return trimmed;
    }
  }
  return ctx.isAlreadySent !== false ? HONORIFIC_FALLBACK : null;
}

/**
 * Resolves the cleanest company name for display if available.
 */
export function resolveLineCompanyName(ctx: LineMessageDisplayContext): string | null {
  const trimmed = String(ctx.companyName || '').trim();
  if (trimmed && !isLiteralPlaceholder(trimmed)) {
    return trimmed;
  }
  return ctx.isAlreadySent !== false ? COMPANY_FALLBACK : null;
}

/**
 * Replaces `{recipient_name}`, `{お名前}`, `{氏名}`, `{宛名}`, `{name}`,
 * `{company_name}`, `{会社名}`, etc. for LINE chat bubbles, previews, and outbox history.
 * When `isAlreadySent` is true (default), guarantees sent history never leaves raw `{recipient_name}` exposed.
 */
export function resolveLineDisplayBody(
  body: string | null | undefined,
  ctx: LineMessageDisplayContext = {},
): string {
  const raw = String(body ?? '');
  if (!raw) return '';

  const isAlreadySent = ctx.isAlreadySent !== false;
  const recipientName = resolveLineRecipientName({ ...ctx, isAlreadySent });
  const companyName = resolveLineCompanyName({ ...ctx, isAlreadySent });

  const values: Record<string, string> = {};
  if (recipientName) {
    values.recipient_name = recipientName;
    values.name = recipientName;
    values['お名前'] = recipientName;
    values['氏名'] = recipientName;
    values['宛名'] = recipientName;
  }
  if (companyName) {
    values.company_name = companyName;
    values['会社名'] = companyName;
    values['企業名'] = companyName;
    values['法人名'] = companyName;
  }

  let resolved = renderPlaceholders(raw, values);

  if (isAlreadySent) {
    const nameFallback = recipientName || HONORIFIC_FALLBACK;
    const compFallback = companyName || COMPANY_FALLBACK;
    resolved = resolved
      .replace(/\{\s*(?:recipient_name|お名前|氏名|宛名|name)\s*\}/gi, nameFallback)
      .replace(/\{\s*(?:company_name|会社名|企業名|法人名)\s*\}/gi, compFallback);
  }

  return resolved;
}

/**
 * Extracts readable preview text from an outbox message (handling Flex payloads if body_text is empty)
 * and resolves recipient/company placeholders cleanly.
 */
export function resolveOutboxDisplayText(
  text: string | null | undefined,
  ctx: LineMessageDisplayContext = {},
): string {
  return resolveLineDisplayBody(text, ctx);
}
