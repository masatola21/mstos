export function hasRichEmailHtml(html?: string | null): boolean {
  const raw = String(html || '').trim();
  if (!raw) return false;
  return /<[a-z][\s\S]*>/i.test(raw);
}

export function buildInboundEmailSrcDoc(html: string): string {
  const body = String(html || '').replace(/<script[\s\S]*?<\/script>/gi, '');
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<base target="_blank" />
<style>
  body { margin: 0; padding: 14px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Hiragino Sans", sans-serif; font-size: 13px; line-height: 1.65; color: #1e293b; background: #ffffff; word-break: break-word; }
  img { max-width: 100%; height: auto; }
  table { max-width: 100%; border-collapse: collapse; }
  a { color: #7c3aed; }
  blockquote { border-left: 3px solid #cbd5e1; margin: 8px 0; padding-left: 10px; color: #475569; }
</style>
</head>
<body>${body}</body>
</html>`;
}
