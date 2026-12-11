import { extractVideoFromParagraph, type VideoEmbedSpec } from './videoEmbed';

export type InlineSegment =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'link'; label: string; href: string; isAutoLink?: boolean };

export type ChecklistItem = {
  checked: boolean;
  segments: InlineSegment[];
};

export type ArticleBlock =
  | { kind: 'video'; video: VideoEmbedSpec }
  | { kind: 'hr' }
  | { kind: 'h2'; segments: InlineSegment[] }
  | { kind: 'h3'; segments: InlineSegment[] }
  | { kind: 'checklist'; items: ChecklistItem[] }
  | { kind: 'ul'; items: InlineSegment[][] }
  | { kind: 'ol'; items: InlineSegment[][] }
  | { kind: 'paragraph'; segments: InlineSegment[] };

const CHECKLIST_LINE_RE = /^[-*・•]\s+\[([ xX✓✔]?)\]\s*(.+)$/;
const UNORDERED_LIST_LINE_RE = /^[-*・•]\s+/;
const ORDERED_LIST_LINE_RE = /^\d+\.\s+/;
const HR_LINE_RE = /^(?:-{3,}|\*{3,}|_{3,}|(?:-\s+){2,}-|(?:\*\s+){2,}\*)$/;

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

export function isHorizontalRuleLine(line: string): boolean {
  return HR_LINE_RE.test(String(line || '').trim());
}

export function matchChecklistLine(line: string): { checked: boolean; content: string } | null {
  const m = String(line || '').trim().match(CHECKLIST_LINE_RE);
  if (!m) return null;
  const mark = m[1].trim().toLowerCase();
  return {
    checked: mark === 'x' || mark === '✓' || mark === '✔',
    content: m[2].trim(),
  };
}

export function parseInlineSegments(text: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s<>「」『』（）()【】\[\]、。]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', text: text.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      segments.push({ kind: 'bold', text: token.slice(2, -2) });
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && isSafeHref(linkMatch[2])) {
        segments.push({ kind: 'link', label: linkMatch[1], href: linkMatch[2].trim() });
      } else {
        segments.push({ kind: 'text', text: token });
      }
    } else {
      const trailingMatch = token.match(/([.,;:!?]+)$/);
      const trailing = trailingMatch ? trailingMatch[1] : '';
      const cleanUrl = trailing ? token.slice(0, -trailing.length) : token;
      if (cleanUrl && isSafeHref(cleanUrl)) {
        segments.push({ kind: 'link', label: cleanUrl, href: cleanUrl, isAutoLink: true });
        if (trailing) {
          segments.push({ kind: 'text', text: trailing });
        }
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

      if (isHorizontalRuleLine(line)) {
        blocks.push({ kind: 'hr' });
        idx += 1;
        continue;
      }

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

      if (matchChecklistLine(line)) {
        const items: ChecklistItem[] = [];
        while (idx < lines.length) {
          const matched = matchChecklistLine(lines[idx]);
          if (!matched) break;
          items.push({
            checked: matched.checked,
            segments: parseInlineSegments(matched.content),
          });
          idx += 1;
        }
        blocks.push({ kind: 'checklist', items });
        continue;
      }

      if (UNORDERED_LIST_LINE_RE.test(line)) {
        const items: InlineSegment[][] = [];
        while (
          idx < lines.length &&
          UNORDERED_LIST_LINE_RE.test(lines[idx]) &&
          !matchChecklistLine(lines[idx]) &&
          !isHorizontalRuleLine(lines[idx])
        ) {
          items.push(parseInlineSegments(lines[idx].replace(UNORDERED_LIST_LINE_RE, '').trim()));
          idx += 1;
        }
        blocks.push({ kind: 'ul', items });
        continue;
      }

      if (ORDERED_LIST_LINE_RE.test(line)) {
        const items: InlineSegment[][] = [];
        while (idx < lines.length && ORDERED_LIST_LINE_RE.test(lines[idx])) {
          items.push(parseInlineSegments(lines[idx].replace(ORDERED_LIST_LINE_RE, '').trim()));
          idx += 1;
        }
        blocks.push({ kind: 'ol', items });
        continue;
      }

      // Accumulate normal text lines into one paragraph until a heading/list/hr/video line
      const textLines: string[] = [];
      while (
        idx < lines.length &&
        !isHorizontalRuleLine(lines[idx]) &&
        !lines[idx].startsWith('## ') &&
        !lines[idx].startsWith('### ') &&
        !matchChecklistLine(lines[idx]) &&
        !UNORDERED_LIST_LINE_RE.test(lines[idx]) &&
        !ORDERED_LIST_LINE_RE.test(lines[idx]) &&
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
