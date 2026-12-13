import { parseVideoEmbed, type ParsedVideoEmbed } from './videoEmbed';

export type InlineSegment =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'link'; href: string; label: string; isAutoLink?: boolean };

export type ArticleBlock =
  | { kind: 'video'; video: ParsedVideoEmbed }
  | { kind: 'hr' }
  | { kind: 'h2'; segments: InlineSegment[] }
  | { kind: 'h3'; segments: InlineSegment[] }
  | { kind: 'checklist'; items: Array<{ checked: boolean; segments: InlineSegment[] }> }
  | { kind: 'ul'; items: InlineSegment[][] }
  | { kind: 'ol'; items: InlineSegment[][] }
  | { kind: 'p'; segments: InlineSegment[] };

function isSafeHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function formatAutoLinkLabel(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();

    if (host === 'corp.mstcorp.info' || host === 'mstcorp.info') {
      if (path.startsWith('/diagnosis')) return '3分無料・経営ボトルネック診断はこちら →';
      if (path.startsWith('/materials')) return '経営改善実務ガイド・資料請求はこちら →';
      if (path.startsWith('/contact')) return 'お問い合わせ・無料相談はこちら →';
      if (path.startsWith('/services')) return '支援サービス一覧・詳細を見る →';
      if (path.startsWith('/products')) return 'MST経営OS・仕組み一覧を見る →';
      if (path.startsWith('/media')) return '関連記事・メディアを見る →';
      if (path.startsWith('/company')) return '会社概要・代表挨拶を見る →';
      if (path.startsWith('/ogaki')) return '大垣・西濃エリアの対面支援を見る →';
      if (path.startsWith('/manga')) return '代表の自己紹介漫画を読む →';
      if (path === '/' || path === '') return '有限会社MST 公式サイトを見る →';
      return '有限会社MST 関連ページを見る →';
    }
    if (host === 'business.mstcorp.info') {
      return '介護保険外サービス開業パッケージ専用ページを見る →';
    }
    if (host === 'lin.ee') {
      return '公式LINEで無料相談する →';
    }
    if (host.includes('youtube.com') || host === 'youtu.be') {
      return 'YouTubeで解説動画を見る →';
    }
    return `${parsed.hostname} の関連ページを見る →`;
  } catch {
    return rawUrl;
  }
}

export function parseInlineSegments(raw: string): InlineSegment[] {
  const input = String(raw || '');
  if (!input) return [];

  const segments: InlineSegment[] = [];
  const tokenRe = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|(https?:\/\/[^\s<>"'）】」』、。]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', text: input.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined && match[2] !== undefined) {
      const label = match[1];
      const href = match[2];
      if (isSafeHref(href)) {
        segments.push({ kind: 'link', href, label, isAutoLink: false });
      } else {
        segments.push({ kind: 'text', text: match[0] });
      }
    } else if (match[3] !== undefined) {
      segments.push({ kind: 'bold', text: match[3] });
    } else if (match[4] !== undefined) {
      const url = match[4];
      const label = formatAutoLinkLabel(url);
      segments.push({ kind: 'link', href: url, label, isAutoLink: label === url });
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ kind: 'text', text: input.slice(lastIndex) });
  }

  return segments;
}

function isStandaloneVideoUrl(line: string): ParsedVideoEmbed | null {
  const trimmed = line.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return null;
  const parsed = parseVideoEmbed(trimmed);
  if (!parsed) return null;
  if (parsed.provider === 'youtube' || parsed.provider === 'vimeo' || parsed.provider === 'direct') {
    return parsed;
  }
  return null;
}

export function parseArticleBlocks(content: string | string[]): ArticleBlock[] {
  const rawLines = Array.isArray(content)
    ? content.flatMap((chunk, idx) => {
        const lines = String(chunk || '').split(/\r?\n/);
        return idx === 0 ? lines : ['', ...lines];
      })
    : String(content || '').split(/\r?\n/);

  const blocks: ArticleBlock[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) {
      blocks.push({ kind: 'hr' });
      i++;
      continue;
    }

    const video = isStandaloneVideoUrl(line);
    if (video) {
      blocks.push({ kind: 'video', video });
      i++;
      continue;
    }

    if (/^###+\s+/.test(line)) {
      blocks.push({ kind: 'h3', segments: parseInlineSegments(line.replace(/^###+\s+/, '')) });
      i++;
      continue;
    }

    if (/^#{1,2}\s+/.test(line)) {
      blocks.push({ kind: 'h2', segments: parseInlineSegments(line.replace(/^#{1,2}\s+/, '')) });
      i++;
      continue;
    }

    if (/^(?:[-*・])\s+\[([ xX])\]\s+/.test(line)) {
      const items: Array<{ checked: boolean; segments: InlineSegment[] }> = [];
      while (i < rawLines.length) {
        const cur = rawLines[i].trim();
        const m = /^(?:[-*・])\s+\[([ xX])\]\s+(.*)$/.exec(cur);
        if (!m) break;
        items.push({
          checked: m[1].toLowerCase() === 'x',
          segments: parseInlineSegments(m[2]),
        });
        i++;
      }
      blocks.push({ kind: 'checklist', items });
      continue;
    }

    if (/^(?:[-*・])\s+/.test(line)) {
      const items: InlineSegment[][] = [];
      while (i < rawLines.length) {
        const cur = rawLines[i].trim();
        const m = /^(?:[-*・])\s+(.*)$/.exec(cur);
        if (!m || /^\[([ xX])\]\s+/.test(m[1])) break;
        items.push(parseInlineSegments(m[1]));
        i++;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: InlineSegment[][] = [];
      while (i < rawLines.length) {
        const cur = rawLines[i].trim();
        const m = /^\d+\.\s+(.*)$/.exec(cur);
        if (!m) break;
        items.push(parseInlineSegments(m[1]));
        i++;
      }
      blocks.push({ kind: 'ol', items });
      continue;
    }

    const paragraphLines: string[] = [line];
    i++;
    while (i < rawLines.length) {
      const next = rawLines[i].trim();
      if (
        !next ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(next) ||
        /^#{1,4}\s+/.test(next) ||
        /^(?:[-*・])\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        isStandaloneVideoUrl(next)
      ) {
        break;
      }
      paragraphLines.push(next);
      i++;
    }
    blocks.push({ kind: 'p', segments: parseInlineSegments(paragraphLines.join(' ')) });
  }

  return blocks;
}
