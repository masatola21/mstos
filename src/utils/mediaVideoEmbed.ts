export type VideoEmbedSpec =
  | {
      kind: 'iframe';
      provider: 'youtube' | 'vimeo';
      embedUrl: string;
      sourceUrl: string;
      isVertical?: boolean;
    }
  | {
      kind: 'video';
      provider: 'direct';
      videoUrl: string;
      sourceUrl: string;
    };

export function parseVideoEmbed(rawUrl?: string | null): VideoEmbedSpec | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

  // YouTube (watch, youtu.be, shorts, embed, live)
  if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtube-nocookie.com' ||
    host === 'youtu.be'
  ) {
    let videoId = '';
    let isVertical = false;
    const segments = parsed.pathname.split('/').filter(Boolean);

    if (host === 'youtu.be') {
      videoId = segments[0] || '';
    } else if (parsed.pathname === '/watch') {
      videoId = parsed.searchParams.get('v') || '';
    } else if (segments[0] === 'shorts' && segments[1]) {
      videoId = segments[1];
      isVertical = true;
    } else if ((segments[0] === 'embed' || segments[0] === 'live') && segments[1]) {
      videoId = segments[1];
    }

    if (/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      return {
        kind: 'iframe',
        provider: 'youtube',
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
        sourceUrl: trimmed,
        isVertical,
      };
    }
    return null;
  }

  // Vimeo
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const segments = parsed.pathname.split('/').filter(Boolean);
    const candidate = host === 'player.vimeo.com' && segments[0] === 'video' ? segments[1] : segments[0];
    if (candidate && /^\d{5,15}$/.test(candidate)) {
      return {
        kind: 'iframe',
        provider: 'vimeo',
        embedUrl: `https://player.vimeo.com/video/${candidate}`,
        sourceUrl: trimmed,
      };
    }
    return null;
  }

  // Direct MP4 / WebM / MOV / M4V over HTTPS
  if (parsed.protocol === 'https:' && /\.(mp4|webm|mov|m4v)$/i.test(parsed.pathname)) {
    return {
      kind: 'video',
      provider: 'direct',
      videoUrl: trimmed,
      sourceUrl: trimmed,
    };
  }

  return null;
}

export function extractVideoFromParagraph(paragraph: string): VideoEmbedSpec | null {
  const trimmed = (paragraph || '').trim();
  if (!trimmed) return null;

  const directiveMatch = trimmed.match(/^\{\{\s*video\s*:\s*(https?:\/\/[^\s}]+)\s*\}\}$/i);
  if (directiveMatch) {
    return parseVideoEmbed(directiveMatch[1]);
  }

  const markdownMatch = trimmed.match(/^\[video\]\(\s*(https?:\/\/[^\s)]+)\s*\)$/i);
  if (markdownMatch) {
    return parseVideoEmbed(markdownMatch[1]);
  }

  if (/\s/.test(trimmed)) {
    return null;
  }

  return parseVideoEmbed(trimmed);
}
