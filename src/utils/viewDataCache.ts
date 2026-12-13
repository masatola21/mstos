interface CacheEntry<T> {
  value: T;
  updatedAt: number;
  scope: string;
}

const memoryCache = new Map<string, CacheEntry<any>>();
let currentUserScope = 'anonymous';
const DEFAULT_TTL_MS = 10 * 60 * 1000;

export function setViewCacheUserScope(userId?: string | null): void {
  const nextScope = String(userId || 'anonymous').trim() || 'anonymous';
  if (nextScope !== currentUserScope) {
    memoryCache.clear();
    currentUserScope = nextScope;
  }
}

export function getViewCache<T>(key: string, maxAgeMs = DEFAULT_TTL_MS): T | null {
  const entry = memoryCache.get(`${currentUserScope}:${key}`);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > maxAgeMs) {
    memoryCache.delete(`${currentUserScope}:${key}`);
    return null;
  }
  return entry.value as T;
}

export function setViewCache<T>(key: string, value: T): void {
  memoryCache.set(`${currentUserScope}:${key}`, {
    value,
    updatedAt: Date.now(),
    scope: currentUserScope,
  });
}

export function clearViewCache(keyPrefix?: string): void {
  if (!keyPrefix) {
    memoryCache.clear();
    return;
  }
  for (const k of Array.from(memoryCache.keys())) {
    if (k.startsWith(`${currentUserScope}:${keyPrefix}`) || k === keyPrefix) {
      memoryCache.delete(k);
    }
  }
}
