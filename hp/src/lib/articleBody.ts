import { extractVideoFromParagraph, type VideoEmbedSpec } from './videoEmbed';

export type InlineSegment =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'link'; label: string; href: string };

export type ArticleBlock =
  | { kind: 'video'; video: VideoEmbedSpec }
  | { kind: 'h2'; segments: InlineSegment[] }
  | { kind: 'h3'; segments: InlineSegment[] }
  | { kind: 'ul'; items: InlineSegment[][] }
  | { kind: 'ol'; items: InlineSegment[][] }
  | { kind: 'paragraph'; segments: InlineSegment[] };

function isSafeHref(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function parseInlineSegments(text: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', text: text.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      segments.push({ kind: 'bold', text: token.slice(2, -2) });
    } else {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && isSafeHref(linkMatch[2])) {
        segments.push({ kind: 'link', label: linkMatch[1], href: linkMatch[2].trim() });
      } else {
        segments.push({ kind: 'text', text: token });
      }
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', text: text.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ kind: 'text', text }];
}

export function parseArticleBlocks(paragraphs: string[]): ArticleBlock[] {
  const blocks: ArticleBlock[] = [];

  for (const rawBlock of paragraphs) {
    const trimmed = (rawBlock || '').trim();
    if (!trimmed) continue;

    const standaloneVideo = extractVideoFromParagraph(trimmed);
    if (standaloneVideo) {
      blocks.push({ kind: 'video', video: standaloneVideo });
      continue;
    }

    const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;

    let idx = 0;
    while (idx < lines.length) {
      const line = lines[idx];

      const lineVideo = extractVideoFromParagraph(line);
      if (lineVideo) {
        blocks.push({ kind: 'video', video: lineVideo });
        idx += 1;
        continue;
      }

      // Check markdown link to a video URL on its own line: [title](https://youtube.com/...)
      const mdLinkOnly = line.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (mdLinkOnly) {
        const linkedVideo = extractVideoFromParagraph(mdLinkOnly[2]);
        if (linkedVideo) {
          blocks.push({ kind: 'video', video: linkedVideo });
          idx += 1;
          continue;
        }
      }

      if (line.startsWith('### ')) {
        blocks.push({ kind: 'h3', segments: parseInlineSegments(line.slice(4).trim()) });
        idx += 1;
        continue;
      }

      if (line.startsWith('## ')) {
        blocks.push({ kind: 'h2', segments: parseInlineSegments(line.slice(3).trim()) });
        idx += 1;
        continue;
      }

      if (/^[-*・]\s+/.test(line)) {
        const items: InlineSegment[][] = [];
        while (idx < lines.length && /^[-*・]\s+/.test(lines[idx])) {
          items.push(parseInlineSegments(lines[idx].replace(/^[-*・]\s+/, '').trim()));
          idx += 1;
        }
        blocks.push({ kind: 'ul', items });
        continue;
      }

      if (/^\d+\.\s+/.test(line)) {
        const items: InlineSegment[][] = [];
        while (idx < lines.length && /^\d+\.\s+/.test(lines[idx])) {
          items.push(parseInlineSegments(lines[idx].replace(/^\d+\.\s+/, '').trim()));
          idx += 1;
        }
        blocks.push({ kind: 'ol', items });
        continue;
      }

      // Accumulate normal text lines into one paragraph until a heading/list/video line
      const textLines: string[] = [];
      while (
        idx < lines.length &&
        !lines[idx].startsWith('## ') &&
        !lines[idx].startsWith('### ') &&
        !/^[-*・]\s+/.test(lines[idx]) &&
        !/^\d+\.\s+/.test(lines[idx]) &&
        !extractVideoFromParagraph(lines[idx])
      ) {
        textLines.push(lines[idx]);
        idx += 1;
      }
      if (textLines.length > 0) {
        blocks.push({ kind: 'paragraph', segments: parseInlineSegments(textLines.join(' ')) });
      }
    }
  }

  return blocks;
}
