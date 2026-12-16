export const ASHISTA_SIGNATURE_PROFILE = {
  businessLine: 'アシスタ大垣｜高齢者生活支援サービス（有限会社MST）',
  postalCode: '〒503-0981',
  address: '岐阜県大垣市桧町127番地',
  phone: '090-6807-3419',
  hours: '平日 9:00〜18:00',
  website: 'https://ashista.mstcorp.info',
  email: 'ashista@mstcorp.info',
  addressMarker: '桧町127番地',
} as const;

const RULE = '--------------------------------------------------';
const SIGNATURE_MAIL_RE = /^Mail:[ \t]*([^\s<>]+@[^\s<>]+)$/m;

export function buildAshistaSenderSignature(senderEmail: string = ASHISTA_SIGNATURE_PROFILE.email): string {
  const mail = String(senderEmail || ASHISTA_SIGNATURE_PROFILE.email).trim();
  return [
    RULE,
    ASHISTA_SIGNATURE_PROFILE.businessLine,
    `${ASHISTA_SIGNATURE_PROFILE.postalCode} ${ASHISTA_SIGNATURE_PROFILE.address}`,
    `TEL: ${ASHISTA_SIGNATURE_PROFILE.phone}（${ASHISTA_SIGNATURE_PROFILE.hours}）`,
    `HP: ${ASHISTA_SIGNATURE_PROFILE.website}`,
    `Mail: ${mail}`,
    RULE,
  ].join('\n');
}

export function extractAshistaEmailFooterParts(rawBody: string): {
  body: string;
  strippedSignature: boolean;
  hasAddressMarker: boolean;
  signatureEmail: string;
} {
  const normalized = String(rawBody || '').replace(/\r\n/g, '\n').replace(/\s+$/, '');
  let working = normalized;
  let strippedSignature = false;
  let signatureEmail = '';

  const idx = working.lastIndexOf(ASHISTA_SIGNATURE_PROFILE.addressMarker);
  if (idx >= 0) {
    const before = working.slice(0, idx);
    const ruleRe = /^[-－ー=━─]{10,}[ \t]*$/gm;
    let lastRule = -1;
    let m: RegExpExecArray | null;
    while ((m = ruleRe.exec(before)) !== null) lastRule = m.index;
    if (lastRule >= 0) {
      const tail = working.slice(lastRule);
      const lines = tail.split('\n');
      if (tail.length <= 400 && !lines.some((line) => line.length > 90)) {
        const mailMatch = tail.match(SIGNATURE_MAIL_RE);
        if (mailMatch) {
          signatureEmail = mailMatch[1].trim();
        }
        working = working.slice(0, lastRule).replace(/\s+$/, '');
        strippedSignature = true;
      }
    }
  }

  return {
    body: working,
    strippedSignature,
    hasAddressMarker: working.includes(ASHISTA_SIGNATURE_PROFILE.addressMarker),
    signatureEmail,
  };
}

function escapeEmailHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\/[^\s<>"']+$/i.test(String(url || '').trim());
}

function formatPlainLineWithLinks(line: string): string {
  const urlRe = /https?:\/\/[^\s<>"'（）()「」『』【】、。]+/g;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = urlRe.exec(line)) !== null) {
    const start = match.index;
    let rawUrl = match[0];
    if (start > lastIndex) {
      result += escapeEmailHtml(line.slice(lastIndex, start));
    }
    let trailing = '';
    while (rawUrl.length > 0 && /[.,;:!?)]$/.test(rawUrl)) {
      trailing = rawUrl.slice(-1) + trailing;
      rawUrl = rawUrl.slice(0, -1);
    }
    if (isSafeHttpUrl(rawUrl)) {
      const safeUrl = escapeEmailHtml(rawUrl);
      result += `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#0369a1;text-decoration:underline;word-break:break-all;">${safeUrl}</a>`;
    } else {
      result += escapeEmailHtml(rawUrl);
    }
    if (trailing) result += escapeEmailHtml(trailing);
    lastIndex = start + match[0].length;
  }

  if (lastIndex < line.length) {
    result += escapeEmailHtml(line.slice(lastIndex));
  }
  return result;
}

export function formatAshistaPlainBodyAsEmailHtml(text: string): string {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trimEnd();
  if (!normalized) return '';
  return normalized
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n').map(formatPlainLineWithLinks).join('<br />');
      return `<p style="margin:0 0 14px 0;line-height:1.75;color:#1e293b;text-align:left;">${lines}</p>`;
    })
    .join('\n');
}

export function buildAshistaHtmlSenderSignature(senderEmail: string = ASHISTA_SIGNATURE_PROFILE.email): string {
  const mail = escapeEmailHtml(String(senderEmail || ASHISTA_SIGNATURE_PROFILE.email).trim());
  const website = escapeEmailHtml(ASHISTA_SIGNATURE_PROFILE.website);
  const businessLine = escapeEmailHtml(ASHISTA_SIGNATURE_PROFILE.businessLine);
  const addressLine = escapeEmailHtml(`${ASHISTA_SIGNATURE_PROFILE.postalCode} ${ASHISTA_SIGNATURE_PROFILE.address}`);
  const telLine = escapeEmailHtml(`${ASHISTA_SIGNATURE_PROFILE.phone}（${ASHISTA_SIGNATURE_PROFILE.hours}）`);

  return [
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-top:24px;border-top:1px solid #cbd5e1;padding-top:16px;border-collapse:separate;">',
    '  <tr>',
    '    <td valign="middle" style="padding:14px 0 0 0;font-size:12px;line-height:1.65;color:#334155;">',
    `      <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:2px;">${businessLine}</div>`,
    `      <div>${addressLine}</div>`,
    `      <div>TEL: ${telLine}</div>`,
    `      <div>HP: <a href="${website}" target="_blank" rel="noopener noreferrer" style="color:#0369a1;text-decoration:underline;">${website}</a></div>`,
    `      <div>Mail: <a href="mailto:${mail}" style="color:#0369a1;text-decoration:underline;">${mail}</a></div>`,
    '    </td>',
    '  </tr>',
    '</table>',
  ].join('\n');
}

export function prepareAshistaEmailPayload(
  rawBody: string,
  opts: { senderEmail?: string; skipSignature?: boolean } = {},
): {
  bodyWithoutSignature: string;
  shouldIncludeSignature: boolean;
  text: string;
  html: string;
} {
  const senderEmail = String(opts.senderEmail || ASHISTA_SIGNATURE_PROFILE.email).trim();
  const parsed = extractAshistaEmailFooterParts(rawBody);
  const cleanBody = parsed.body;
  const shouldIncludeSignature = !opts.skipSignature && (parsed.strippedSignature || !parsed.hasAddressMarker);

  const textParts = [cleanBody];
  if (shouldIncludeSignature) {
    textParts.push(buildAshistaSenderSignature(senderEmail));
  }

  const bodyHtml = formatAshistaPlainBodyAsEmailHtml(cleanBody);
  const signatureHtml = shouldIncludeSignature ? buildAshistaHtmlSenderSignature(senderEmail) : '';

  const html = [
    '<!DOCTYPE html>',
    '<html lang="ja">',
    '<head>',
    '  <meta charset="UTF-8" />',
    '  <meta name="viewport" content="width=device-width,initial-scale=1.0" />',
    '</head>',
    '<body style="margin:0;padding:0;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,\'Hiragino Sans\',\'Hiragino Kaku Gothic ProN\',\'Yu Gothic\',Meiryo,sans-serif;color:#1e293b;font-size:14px;line-height:1.75;text-align:left;">',
    '  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" align="left" style="margin:0;padding:0;border-collapse:collapse;text-align:left;max-width:680px;">',
    '    <tr>',
    '      <td align="left" style="margin:0;padding:12px 0 20px 0;text-align:left;font-family:-apple-system,BlinkMacSystemFont,\'Hiragino Sans\',\'Hiragino Kaku Gothic ProN\',\'Yu Gothic\',Meiryo,sans-serif;color:#1e293b;font-size:14px;line-height:1.75;">',
    bodyHtml,
    signatureHtml,
    '      </td>',
    '    </tr>',
    '  </table>',
    '</body>',
    '</html>',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    bodyWithoutSignature: cleanBody,
    shouldIncludeSignature,
    text: textParts.filter(Boolean).join('\n\n'),
    html,
  };
}
