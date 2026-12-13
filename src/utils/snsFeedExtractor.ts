import { decodeHtmlEntities } from './htmlEntityDecoder.js';

export interface ExtractedPostItem {
  title: string;
  url: string;
  publishedAt: string;
  excerpt: string;
}

/**
 * URL自体が「アカウントのプロフィールページ」ではなく「個別の投稿・動画・記事ページ」かを判定する
 */
export function isIndividualPostUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();

    if (host.includes('x.com') || host.includes('twitter.com')) {
      return /\/status\/\d+/.test(path);
    }
    if (host.includes('threads.net') || host.includes('threads.com')) {
      return /\/@[^/]+\/post\/[^/]+/.test(path) || /\/t\/[^/]+/.test(path);
    }
    if (host.includes('instagram.com') || host.includes('instagr.am')) {
      return /^\/(?:p|reel|reels|tv)\/[^/]+/.test(path);
    }
    if (host.includes('facebook.com') || host.includes('fb.com')) {
      return /\/posts\/|\/permalink\/|\/videos\/|\/reel\//.test(path);
    }
    if (host.includes('linkedin.com')) {
      return /\/posts\/|\/feed\/update\/|\/pulse\//.test(path);
    }
    if (host.includes('tiktok.com')) {
      return /\/video\/\d+/.test(path);
    }
    if (host === 'note.com' || host.endsWith('.note.com')) {
      return /\/n\/n[a-z0-9]+/.test(path);
    }
    if (host.includes('youtube.com') || host === 'youtu.be') {
      return host === 'youtu.be' || path.startsWith('/watch') || path.startsWith('/shorts/');
    }
    return false;
  } catch {
    return false;
  }
}

export function isGenericSnsLoginText(text: unknown): boolean {
  const s = decodeHtmlEntities(String(text || '')).trim();
  if (!s) return false;
  return /(?:see photos and videos from|see more on instagram|log in to instagram|sign up to see photos|create an account or log in|アカウントをお持ちでない場合|続行するにはログイン|写真や動画をチェック|写真や動画を見るにはログイン|instagramに戻る|threadsでフォロー|登録する\s*[^\w]|login\s*[•・]\s*instagram|instagramアカウントを作成)/i.test(
    s
  );
}

/**
 * 過去の誤判定で「アカウントの自己紹介文（og:description）」が latestPost に保存されたものを検出する
 */
export function isAutoBioSavedAsLatestPost(raw: {
  url?: unknown;
  latestPostUrl?: unknown;
  latestPostDate?: unknown;
  latestPostTitle?: unknown;
  latestPostExcerpt?: unknown;
  fetchedTitle?: unknown;
  fetchedSummary?: unknown;
}): boolean {
  const latestTitle = String(raw.latestPostTitle || '').trim();
  const latestExcerpt = String(raw.latestPostExcerpt || '').trim();
  if (!latestTitle && !latestExcerpt) return false;

  const decodedLatestTitle = decodeHtmlEntities(latestTitle);
  const decodedLatestExcerpt = decodeHtmlEntities(latestExcerpt);

  if (isGenericSnsLoginText(decodedLatestTitle) || isGenericSnsLoginText(decodedLatestExcerpt)) {
    return true;
  }

  const latestDate = String(raw.latestPostDate || '').trim();
  const targetUrl = String(raw.latestPostUrl || raw.url || '').trim();

  // 投稿日時が付与済み、または明確な個別投稿URLの場合は実投稿として維持
  if (latestDate || isIndividualPostUrl(targetUrl)) {
    return false;
  }

  const fetchedTitle = decodeHtmlEntities(String(raw.fetchedTitle || '')).trim();
  const fetchedSummary = decodeHtmlEntities(String(raw.fetchedSummary || '')).trim();

  if (
    fetchedSummary &&
    /^(アカウント\/投稿|アカウント概要|ページ名|概要):/.test(fetchedSummary) &&
    (!decodedLatestExcerpt || fetchedSummary.includes(decodedLatestExcerpt.slice(0, 40)))
  ) {
    return true;
  }

  if (
    fetchedTitle &&
    decodedLatestTitle === fetchedTitle &&
    (!raw.latestPostUrl || String(raw.latestPostUrl).trim() === String(raw.url || '').trim())
  ) {
    return true;
  }

  if (/^(Xユーザーの|Instagram\(|Threads\s*[•・])/i.test(decodedLatestTitle)) {
    return true;
  }

  return false;
}

interface RawThreadCandidate {
  code: string;
  username: string;
  text: string;
  takenAt: number;
}

/**
 * Threads公開ページのHTML内に埋め込まれた thread_items JSON から実際の最新投稿一覧を抽出する
 */
export function extractThreadsPostsFromHtml(
  html: string,
  fallbackUrl: string
): ExtractedPostItem[] {
  if (!html || typeof html !== 'string' || !html.includes('thread_items')) {
    return [];
  }

  const candidates: RawThreadCandidate[] = [];
  const seenKeys = new Set<string>();
  const scriptRegex = /<script[^>]*>([\s\S]*?)<\/script>/gi;

  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const body = match[1];
    if (!body || !body.includes('thread_items')) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      continue;
    }

    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }

      const obj = node as Record<string, unknown>;
      if (Array.isArray(obj.thread_items)) {
        for (const ti of obj.thread_items) {
          if (!ti || typeof ti !== 'object') continue;
          const post = ((ti as Record<string, unknown>).post || ti) as Record<string, unknown>;
          const code = typeof post.code === 'string' ? post.code.trim() : '';
          const captionObj =
            post.caption && typeof post.caption === 'object'
              ? (post.caption as Record<string, unknown>)
              : null;
          const rawText = captionObj && typeof captionObj.text === 'string' ? captionObj.text : '';
          const text = decodeHtmlEntities(rawText).trim();
          const userObj =
            post.user && typeof post.user === 'object'
              ? (post.user as Record<string, unknown>)
              : null;
          const username =
            userObj && typeof userObj.username === 'string' ? userObj.username.trim() : '';
          const takenAt =
            typeof post.taken_at === 'number' && Number.isFinite(post.taken_at) ? post.taken_at : 0;

          if (!text && !code) continue;
          const dedupKey = code || text.slice(0, 80);
          if (seenKeys.has(dedupKey)) continue;
          seenKeys.add(dedupKey);

          candidates.push({ code, username, text, takenAt });
        }
      }

      for (const val of Object.values(obj)) {
        if (val && typeof val === 'object') {
          walk(val);
        }
      }
    };

    walk(parsed);
  }

  candidates.sort((a, b) => b.takenAt - a.takenAt);

  return candidates
    .filter((c) => c.text.length > 0)
    .slice(0, 5)
    .map((c) => {
      const firstLine =
        c.text
          .split('\n')
          .map((l) => l.trim())
          .find(Boolean) || 'Threads投稿';
      const title = firstLine.length > 60 ? `${firstLine.slice(0, 60)}…` : firstLine;
      const publishedAt =
        c.takenAt > 0 ? new Date(c.takenAt * 1000).toISOString().slice(0, 10) : '';
      const url =
        c.code && c.username
          ? `https://www.threads.net/@${encodeURIComponent(c.username)}/post/${encodeURIComponent(c.code)}`
          : fallbackUrl;
      return {
        title,
        url,
        publishedAt,
        excerpt: c.text.slice(0, 600),
      };
    });
}
