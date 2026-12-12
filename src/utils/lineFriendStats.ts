export interface LineFriendLike {
  id?: string | null;
  line_user_id?: string | null;
  contact_id?: string | null;
  display_name?: string | null;
  status?: string | null;
  consent_status?: string | null;
  updated_at?: string | null;
  followed_at?: string | null;
  last_message_at?: string | null;
}

export interface LineFriendStats {
  total: number;
  active: number;
  deliverable: number;
  inactive: number;
}

function timestampOf(row: LineFriendLike): number {
  const candidates = [row.updated_at, row.last_message_at, row.followed_at];
  for (const raw of candidates) {
    if (!raw) continue;
    const ms = Date.parse(String(raw));
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function richnessScore(row: LineFriendLike): number {
  let score = 0;
  if (row.contact_id) score += 20;
  if (row.display_name && String(row.display_name).trim()) score += 10;
  if (row.status === 'active') score += 5;
  if (row.consent_status === 'opted_in') score += 5;
  return score;
}

export function deduplicateLineFriends<T extends LineFriendLike>(rows: T[]): T[] {
  const map = new Map<string, T>();
  for (const row of rows) {
    if (!row) continue;
    const lineUserId = String(row.line_user_id || '').trim();
    if (!lineUserId) continue;

    const existing = map.get(lineUserId);
    if (!existing) {
      map.set(lineUserId, { ...row, line_user_id: lineUserId });
      continue;
    }

    const rowTime = timestampOf(row);
    const existingTime = timestampOf(existing);
    const takeIncoming =
      rowTime > existingTime ||
      (rowTime === existingTime && richnessScore(row) > richnessScore(existing));

    const winner = takeIncoming ? row : existing;
    const loser = takeIncoming ? existing : row;
    map.set(lineUserId, {
      ...loser,
      ...winner,
      line_user_id: lineUserId,
      contact_id: winner.contact_id || loser.contact_id || null,
      display_name: winner.display_name || loser.display_name || null,
    });
  }
  return Array.from(map.values());
}

export function computeLineFriendStats(rows: LineFriendLike[]): LineFriendStats {
  const deduped = deduplicateLineFriends(rows);
  let active = 0;
  let deliverable = 0;

  for (const friend of deduped) {
    const status = String(friend.status || 'active').toLowerCase();
    const isActive = status === 'active' || status === 'unknown';
    if (isActive) {
      active += 1;
      if (String(friend.consent_status || '').toLowerCase() === 'opted_in') {
        deliverable += 1;
      }
    }
  }

  return {
    total: deduped.length,
    active,
    deliverable,
    inactive: Math.max(0, deduped.length - active),
  };
}
