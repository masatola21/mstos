export interface LineFriendLike {
  id?: string;
  line_user_id?: string | null;
  status?: string | null;
  consent_status?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export function deduplicateLineFriends<T extends LineFriendLike>(friends: T[]): T[] {
  const map = new Map<string, T>();
  for (const f of friends || []) {
    if (!f) continue;
    const key = String(f.line_user_id || f.id || '').trim();
    if (!key) continue;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, f);
      continue;
    }
    const existingTs = Date.parse(String(existing.updated_at || existing.created_at || '')) || 0;
    const nextTs = Date.parse(String(f.updated_at || f.created_at || '')) || 0;
    if (nextTs >= existingTs) {
      map.set(key, f);
    }
  }
  return Array.from(map.values());
}

export function computeLineFriendStats(friends: LineFriendLike[]): {
  total: number;
  active: number;
  blocked: number;
  deliverable: number;
  optedOut: number;
} {
  const unique = deduplicateLineFriends(friends);
  let active = 0;
  let blocked = 0;
  let deliverable = 0;
  let optedOut = 0;

  for (const f of unique) {
    const status = String(f.status || 'active').toLowerCase();
    const consent = String(f.consent_status || 'consented').toLowerCase();
    const isBlocked = status === 'blocked' || status === 'unfollowed' || status === 'inactive';
    const isOptedOut = consent === 'opted_out' || consent === 'revoked';

    if (isBlocked) {
      blocked += 1;
    } else {
      active += 1;
    }
    if (isOptedOut) {
      optedOut += 1;
    }
    if (!isBlocked && !isOptedOut) {
      deliverable += 1;
    }
  }

  return {
    total: unique.length,
    active,
    blocked,
    deliverable,
    optedOut,
  };
}
