export interface LineDisplayContext {
  contactFullName?: string | null;
  friendDisplayName?: string | null;
  companyName?: string | null;
  displayName?: string | null;
  isAlreadySent?: boolean;
}

function replaceMessageTemplateTokens(
  text: string,
  ctx?: LineDisplayContext,
): string {
  const recipientName =
    String(ctx?.contactFullName || ctx?.friendDisplayName || ctx?.displayName || '').trim() ||
    (ctx?.isAlreadySent ? 'ご担当者' : '');
  const companyName = String(ctx?.companyName || '').trim();
  let out = String(text || '');
  if (recipientName) {
    out = out.replace(/\{\{\s*(?:recipient_name|full_name|contact_name|お名前|氏名|宛名|name)\s*\}\}|\{\s*(?:recipient_name|full_name|contact_name|お名前|氏名|宛名|name)\s*\}/gi, recipientName);
  }
  if (companyName) {
    out = out.replace(/\{\{\s*(?:company_name|会社名|企業名|法人名)\s*\}\}|\{\s*(?:company_name|会社名|企業名|法人名)\s*\}/gi, companyName);
  }
  if (ctx?.isAlreadySent) {
    out = out
      .replace(/\{\{\s*(?:recipient_name|full_name|contact_name|お名前|氏名|宛名|name)\s*\}\}|\{\s*(?:recipient_name|full_name|contact_name|お名前|氏名|宛名|name)\s*\}/gi, 'ご担当者')
      .replace(/\{\{\s*(?:company_name|会社名|企業名|法人名)\s*\}\}|\{\s*(?:company_name|会社名|企業名|法人名)\s*\}/gi, '貴社')
      .replace(/\{\s*booking_url\s*\}/gi, 'https://timerex.net/s/mstcorp/c3dd3eea')
      .replace(/\{\s*material_url\s*\}/gi, 'https://corp.mstcorp.info/materials')
      .replace(/\{\s*link_url\s*\}/gi, 'https://corp.mstcorp.info/diagnosis');
  }
  return out;
}

export function resolveLineDisplayBody(body: string | null | undefined, ctx?: LineDisplayContext): string {
  return replaceMessageTemplateTokens(String(body || ''), ctx);
}

export function resolveOutboxDisplayText(text: string | null | undefined, ctx?: LineDisplayContext): string {
  return replaceMessageTemplateTokens(String(text || ''), ctx);
}
