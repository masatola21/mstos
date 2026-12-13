export interface ExtractedSnsPost {
  title?: string;
  url: string;
  publishedAt?: string;
  excerpt?: string;
}

export function isIndividualPostUrl(url: string): boolean {
  if (!url) return false;
  return (
    /\/post\/[A-Za-z0-9_-]+/i.test(url) ||
    /\/status\/\d+/i.test(url) ||
    /\/(?:p|reel)\/[A-Za-z0-9_-]+/i.test(url) ||
    /\/n\/n[a-z0-9]+/i.test(url) ||
    /\/posts?\//i.test(url) ||
    /watch\?v=/i.test(url)
  );
}

export function extractThreadsPostsFromHtml(html: string, baseUrl: string): ExtractedSnsPost[] {
  if (!html) return [];
  const posts: ExtractedSnsPost[] = [];
  const seen = new Set<string>();
  const urlRegex = /https?:\/\/(?:www\.)?threads\.(?:net|com)\/@[A-Za-z0-9_.]+\/post\/[A-Za-z0-9_-]+/gi;
  let match: RegExpExecArray | null;
  while ((match = urlRegex.exec(html)) !== null) {
    const u = match[0];
    if (!seen.has(u)) {
      seen.add(u);
      posts.push({ url: u, title: 'Threads投稿' });
    }
  }
  if (posts.length === 0 && isIndividualPostUrl(baseUrl)) {
    posts.push({ url: baseUrl, title: 'Threads投稿' });
  }
  return posts.slice(0, 10);
}
