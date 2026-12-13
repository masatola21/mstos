export interface ParsedVideoEmbed {
  provider: 'youtube' | 'vimeo' | 'direct' | 'external';
  kind: 'iframe' | 'video';
  isVertical?: boolean;
  embedUrl: string;
  videoUrl: string;
  watchUrl: string;
  thumbnailUrl?: string;
}

export function parseVideoEmbed(rawUrl?: string | null): ParsedVideoEmbed | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();

    // YouTube
    if (host.includes('youtube.com') || host.includes('youtu.be')) {
      let videoId = '';
      let isVertical = false;
      if (host.includes('youtu.be')) {
        videoId = parsed.pathname.split('/').filter(Boolean)[0] || '';
      } else if (parsed.pathname.startsWith('/shorts/')) {
        videoId = parsed.pathname.split('/')[2] || '';
        isVertical = true;
      } else if (parsed.pathname.startsWith('/embed/')) {
        videoId = parsed.pathname.split('/')[2] || '';
      } else {
        videoId = parsed.searchParams.get('v') || '';
      }
      if (videoId) {
        return {
          provider: 'youtube',
          kind: 'iframe',
          isVertical,
          embedUrl: `https://www.youtube.com/embed/${videoId}`,
          videoUrl: trimmed,
          watchUrl: trimmed,
          thumbnailUrl: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
        };
      }
    }

    // Vimeo
    if (host.includes('vimeo.com')) {
      const idMatch = parsed.pathname.match(/\/(\d+)/);
      if (idMatch?.[1]) {
        return {
          provider: 'vimeo',
          kind: 'iframe',
          isVertical: false,
          embedUrl: `https://player.vimeo.com/video/${idMatch[1]}`,
          videoUrl: trimmed,
          watchUrl: trimmed,
        };
      }
    }

    // Direct MP4 / WebM
    if (/\.(mp4|webm|mov)(\?.*)?$/i.test(parsed.pathname)) {
      return {
        provider: 'direct',
        kind: 'video',
        isVertical: false,
        embedUrl: trimmed,
        videoUrl: trimmed,
        watchUrl: trimmed,
      };
    }

    return {
      provider: 'external',
      kind: 'iframe',
      isVertical: false,
      embedUrl: trimmed,
      videoUrl: trimmed,
      watchUrl: trimmed,
    };
  } catch {
    return null;
  }
}
