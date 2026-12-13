/**
 * RFC 5545 iCalendar Parser for Google Calendar and other ICS feeds
 * Supports:
 * - Line unfolding
 * - TZID timezone conversion to Asia/Tokyo (JST)
 * - UTC ('Z') to JST conversion
 * - STATUS:CANCELLED filtering
 * - RRULE recurrence expansion (DAILY, WEEKLY, MONTHLY, YEARLY, INTERVAL, COUNT, UNTIL, BYDAY)
 * - EXDATE & RECURRENCE-ID exclusions
 */

export interface ParsedIcalEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD (JST)
  startTime?: string; // HH:mm (JST)
  endTime?: string; // HH:mm (JST)
  isAllDay: boolean;
  location?: string;
  meetUrl?: string;
  notes?: string;
  calendarName?: string;
  rawUid?: string;
  status?: string;
}

interface ParsedDateTime {
  date: string;
  time?: string;
  isAllDay: boolean;
  utcMs: number;
}

interface RawVEvent {
  id?: string;
  rawUid?: string;
  title?: string;
  status?: string;
  location?: string;
  meetUrl?: string;
  notes?: string;
  dtStart?: ParsedDateTime;
  dtEnd?: ParsedDateTime;
  rrule?: string;
  exdates: string[];
  recurrenceIdDate?: string;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

const WINDOWS_TZ_MAP: Record<string, string> = {
  'Tokyo Standard Time': 'Asia/Tokyo',
  'UTC': 'UTC',
  'Coordinated Universal Time': 'UTC',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'GMT Standard Time': 'Europe/London',
};

function unescapeIcalText(text: string): string {
  return text
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatUtcMsAsJst(utcMs: number): { date: string; time: string } {
  const jst = new Date(utcMs + JST_OFFSET_MS);
  const y = jst.getUTCFullYear();
  const m = pad2(jst.getUTCMonth() + 1);
  const d = pad2(jst.getUTCDate());
  const hh = pad2(jst.getUTCHours());
  const mm = pad2(jst.getUTCMinutes());
  return { date: `${y}-${m}-${d}`, time: `${hh}:${mm}` };
}

function extractParam(keyPart: string, paramName: string): string | undefined {
  const segments = keyPart.split(';').slice(1);
  const upperTarget = `${paramName.toUpperCase()}=`;
  for (const seg of segments) {
    if (seg.toUpperCase().startsWith(upperTarget)) {
      return seg.slice(upperTarget.length).replace(/^["']|["']$/g, '').trim();
    }
  }
  return undefined;
}

/**
 * Convert wall-clock time in an arbitrary IANA/Windows TZID to UTC epoch ms.
 */
function wallClockTzToUtcMs(
  y: number,
  m: number,
  d: number,
  hh: number,
  mm: number,
  ss: number,
  tzid?: string
): number {
  const cleanTz = tzid ? (WINDOWS_TZ_MAP[tzid] || tzid) : '';
  if (!cleanTz || cleanTz === 'Asia/Tokyo' || cleanTz === 'JST') {
    return Date.UTC(y, m - 1, d, hh, mm, ss) - JST_OFFSET_MS;
  }
  if (cleanTz === 'UTC' || cleanTz === 'Etc/UTC' || cleanTz === 'GMT') {
    return Date.UTC(y, m - 1, d, hh, mm, ss);
  }
  try {
    const naiveUtcMs = Date.UTC(y, m - 1, d, hh, mm, ss);
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: cleanTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(new Date(naiveUtcMs));
    const getNum = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
    const tzWallAsUtc = Date.UTC(
      getNum('year'),
      getNum('month') - 1,
      getNum('day'),
      getNum('hour') === 24 ? 0 : getNum('hour'),
      getNum('minute'),
      getNum('second')
    );
    const offsetMs = tzWallAsUtc - naiveUtcMs;
    return naiveUtcMs - offsetMs;
  } catch {
    return Date.UTC(y, m - 1, d, hh, mm, ss) - JST_OFFSET_MS;
  }
}

export function parseIcalDateTime(value: string, tzid?: string): ParsedDateTime {
  const clean = value.trim();

  // Date-only: "20261023"
  if (/^\d{8}$/.test(clean)) {
    const y = Number(clean.slice(0, 4));
    const m = Number(clean.slice(4, 6));
    const d = Number(clean.slice(6, 8));
    return {
      date: `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`,
      isAllDay: true,
      utcMs: Date.UTC(y, m - 1, d, 0, 0, 0) - JST_OFFSET_MS,
    };
  }

  // UTC dateTime: "20261023T090000Z"
  if (/^\d{8}T\d{6}Z$/i.test(clean)) {
    const y = parseInt(clean.slice(0, 4), 10);
    const m = parseInt(clean.slice(4, 6), 10);
    const d = parseInt(clean.slice(6, 8), 10);
    const hh = parseInt(clean.slice(9, 11), 10);
    const mm = parseInt(clean.slice(11, 13), 10);
    const ss = parseInt(clean.slice(13, 15), 10);

    const utcMs = Date.UTC(y, m - 1, d, hh, mm, ss);
    const jst = formatUtcMsAsJst(utcMs);
    return {
      date: jst.date,
      time: jst.time,
      isAllDay: false,
      utcMs,
    };
  }

  // Local or TZID dateTime: "20261023T090000"
  if (/^\d{8}T\d{6}/.test(clean)) {
    const y = parseInt(clean.slice(0, 4), 10);
    const m = parseInt(clean.slice(4, 6), 10);
    const d = parseInt(clean.slice(6, 8), 10);
    const hh = parseInt(clean.slice(9, 11), 10);
    const mm = parseInt(clean.slice(11, 13), 10);
    const ss = parseInt(clean.slice(13, 15), 10) || 0;

    const utcMs = wallClockTzToUtcMs(y, m, d, hh, mm, ss, tzid);
    const jst = formatUtcMsAsJst(utcMs);
    return {
      date: jst.date,
      time: jst.time,
      isAllDay: false,
      utcMs,
    };
  }

  try {
    const parsed = new Date(clean);
    if (!isNaN(parsed.getTime())) {
      const jst = formatUtcMsAsJst(parsed.getTime());
      return {
        date: jst.date,
        time: jst.time,
        isAllDay: false,
        utcMs: parsed.getTime(),
      };
    }
  } catch {
    // Ignore
  }

  return {
    date: clean.slice(0, 10),
    isAllDay: true,
    utcMs: Date.now(),
  };
}

const BYDAY_INDEX: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

function addDaysToYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function getDayOfWeekFromYmd(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function expandRruleDates(
  startYmd: string,
  rruleStr: string,
  windowStartYmd: string,
  windowEndYmd: string
): string[] {
  const parts: Record<string, string> = {};
  for (const token of rruleStr.split(';')) {
    const eq = token.indexOf('=');
    if (eq > 0) {
      parts[token.slice(0, eq).toUpperCase().trim()] = token.slice(eq + 1).trim();
    }
  }

  const freq = parts.FREQ?.toUpperCase();
  if (!freq) return [startYmd];

  const interval = Math.max(1, parseInt(parts.INTERVAL || '1', 10) || 1);
  const countLimit = parts.COUNT ? Math.max(1, parseInt(parts.COUNT, 10) || 1) : 365;
  let untilYmd = windowEndYmd;
  if (parts.UNTIL) {
    const parsedUntil = parseIcalDateTime(parts.UNTIL);
    if (parsedUntil.date < untilYmd) untilYmd = parsedUntil.date;
  }

  const byDays = parts.BYDAY
    ? parts.BYDAY.split(',')
        .map((s) => s.replace(/^[-+]?\d+/, '').trim().toUpperCase())
        .filter((s) => s in BYDAY_INDEX)
    : [];

  const results: string[] = [];
  let generatedCount = 0;

  if (freq === 'DAILY') {
    let cur = startYmd;
    for (let i = 0; i < 1500 && cur <= untilYmd && generatedCount < countLimit; i++) {
      generatedCount++;
      if (cur >= windowStartYmd && cur <= windowEndYmd) results.push(cur);
      cur = addDaysToYmd(cur, interval);
    }
    return results;
  }

  if (freq === 'WEEKLY') {
    const targetDows =
      byDays.length > 0 ? byDays.map((d) => BYDAY_INDEX[d]) : [getDayOfWeekFromYmd(startYmd)];
    const startDow = getDayOfWeekFromYmd(startYmd);
    const startSunday = addDaysToYmd(startYmd, -startDow);

    for (let weekIdx = 0; weekIdx < 400 && generatedCount < countLimit; weekIdx++) {
      const weekBase = addDaysToYmd(startSunday, weekIdx * 7 * interval);
      if (weekBase > untilYmd) break;
      const sortedDows = [...new Set(targetDows)].sort((a, b) => a - b);
      for (const dow of sortedDows) {
        const candidate = addDaysToYmd(weekBase, dow);
        if (candidate < startYmd) continue;
        if (candidate > untilYmd || generatedCount >= countLimit) break;
        generatedCount++;
        if (candidate >= windowStartYmd && candidate <= windowEndYmd) {
          results.push(candidate);
        }
      }
    }
    return results;
  }

  if (freq === 'MONTHLY') {
    const [sy, sm, sd] = startYmd.split('-').map(Number);
    const byMonthDay = parts.BYMONTHDAY ? parseInt(parts.BYMONTHDAY, 10) : sd;
    for (let i = 0; i < 240 && generatedCount < countLimit; i++) {
      const targetMonthZero = sm - 1 + i * interval;
      const y = sy + Math.floor(targetMonthZero / 12);
      const m = (targetMonthZero % 12) + 1;
      const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
      if (byMonthDay > daysInMonth || byMonthDay < 1) continue;
      const candidate = `${y}-${pad2(m)}-${pad2(byMonthDay)}`;
      if (candidate < startYmd) continue;
      if (candidate > untilYmd) break;
      generatedCount++;
      if (candidate >= windowStartYmd && candidate <= windowEndYmd) {
        results.push(candidate);
      }
    }
    return results;
  }

  if (freq === 'YEARLY') {
    const [sy, sm, sd] = startYmd.split('-').map(Number);
    for (let i = 0; i < 60 && generatedCount < countLimit; i++) {
      const y = sy + i * interval;
      const daysInMonth = new Date(Date.UTC(y, sm, 0)).getUTCDate();
      if (sd > daysInMonth) continue;
      const candidate = `${y}-${pad2(sm)}-${pad2(sd)}`;
      if (candidate < startYmd) continue;
      if (candidate > untilYmd) break;
      generatedCount++;
      if (candidate >= windowStartYmd && candidate <= windowEndYmd) {
        results.push(candidate);
      }
    }
    return results;
  }

  return [startYmd];
}

export function parseIcalendar(
  icsString: string,
  referenceNowMs: number = Date.now()
): { calendarName: string; events: ParsedIcalEvent[] } {
  // Step 1: Unfold lines (RFC 5545: CRLF/LF followed by single space or tab)
  const unfolded = icsString.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  let calendarName = 'Google カレンダー';
  const rawEvents: RawVEvent[] = [];

  let inEvent = false;
  let depthOther = 0; // Ignore nested VALARM blocks
  let current: RawVEvent = { exdates: [] };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (!inEvent && trimmed.startsWith('X-WR-CALNAME:')) {
      calendarName = unescapeIcalText(trimmed.slice('X-WR-CALNAME:'.length)) || calendarName;
      continue;
    }

    if (trimmed === 'BEGIN:VEVENT') {
      inEvent = true;
      depthOther = 0;
      current = { exdates: [] };
      continue;
    }

    if (trimmed === 'END:VEVENT') {
      if (inEvent) rawEvents.push(current);
      inEvent = false;
      depthOther = 0;
      current = { exdates: [] };
      continue;
    }

    if (!inEvent) continue;

    if (trimmed.startsWith('BEGIN:')) {
      depthOther++;
      continue;
    }
    if (trimmed.startsWith('END:')) {
      depthOther = Math.max(0, depthOther - 1);
      continue;
    }
    if (depthOther > 0) continue;

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;

    const keyPart = trimmed.slice(0, colonIdx);
    const valuePart = trimmed.slice(colonIdx + 1);
    const keyName = keyPart.split(';')[0].toUpperCase();
    const tzid = extractParam(keyPart, 'TZID');

    switch (keyName) {
      case 'UID':
        current.rawUid = valuePart;
        current.id = `google-${valuePart.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)}`;
        break;

      case 'STATUS':
        current.status = unescapeIcalText(valuePart).toUpperCase();
        break;

      case 'SUMMARY':
        current.title = unescapeIcalText(valuePart);
        break;

      case 'DESCRIPTION': {
        const desc = unescapeIcalText(valuePart);
        current.notes = desc;
        const meetMatch = desc.match(/https:\/\/(meet\.google\.com\/[a-z0-9-]+|zoom\.us\/j\/[0-9]+[^\s]*)/i);
        if (meetMatch && !current.meetUrl) {
          current.meetUrl = meetMatch[0];
        }
        break;
      }

      case 'LOCATION': {
        const loc = unescapeIcalText(valuePart);
        current.location = loc;
        if (loc.includes('meet.google.com') || loc.includes('zoom.us')) {
          current.meetUrl = loc;
        }
        break;
      }

      case 'DTSTART':
        current.dtStart = parseIcalDateTime(valuePart, tzid);
        break;

      case 'DTEND':
        current.dtEnd = parseIcalDateTime(valuePart, tzid);
        break;

      case 'RRULE':
        current.rrule = valuePart.trim();
        break;

      case 'RECURRENCE-ID': {
        const parsedRec = parseIcalDateTime(valuePart, tzid);
        current.recurrenceIdDate = parsedRec.date;
        break;
      }

      case 'EXDATE': {
        for (const item of valuePart.split(',')) {
          if (item.trim()) {
            const ex = parseIcalDateTime(item.trim(), tzid);
            current.exdates.push(ex.date);
          }
        }
        break;
      }

      default:
        break;
    }
  }

  // Collect recurrence overrides (including CANCELLED ones) per UID
  const overriddenDatesByUid = new Map<string, Set<string>>();
  for (const ev of rawEvents) {
    if (ev.rawUid && ev.recurrenceIdDate) {
      const set = overriddenDatesByUid.get(ev.rawUid) || new Set<string>();
      set.add(ev.recurrenceIdDate);
      overriddenDatesByUid.set(ev.rawUid, set);
    }
  }

  const windowStartYmd = formatUtcMsAsJst(referenceNowMs - 60 * 86400_000).date;
  const windowEndYmd = formatUtcMsAsJst(referenceNowMs + 365 * 86400_000).date;

  const events: ParsedIcalEvent[] = [];

  for (const ev of rawEvents) {
    if (ev.status === 'CANCELLED') continue;
    if (!ev.dtStart?.date || !ev.title) continue;

    const baseId = ev.id || `google-sync-${events.length + 1}-${referenceNowMs}`;
    const startTime = ev.dtStart.time;
    const endTime = ev.dtEnd?.time;

    if (ev.rrule && !ev.recurrenceIdDate) {
      const exSet = new Set(ev.exdates);
      const overrideSet = ev.rawUid ? overriddenDatesByUid.get(ev.rawUid) : undefined;
      const occurrences = expandRruleDates(ev.dtStart.date, ev.rrule, windowStartYmd, windowEndYmd);

      for (const occDate of occurrences) {
        if (exSet.has(occDate) || overrideSet?.has(occDate)) continue;
        events.push({
          id: `${baseId}__${occDate}`,
          title: ev.title,
          date: occDate,
          startTime,
          endTime,
          isAllDay: ev.dtStart.isAllDay,
          location: ev.location,
          meetUrl: ev.meetUrl,
          notes: ev.notes,
          calendarName,
          rawUid: ev.rawUid,
          status: ev.status,
        });
      }
    } else {
      events.push({
        id: ev.recurrenceIdDate ? `${baseId}__override_${ev.recurrenceIdDate}` : baseId,
        title: ev.title,
        date: ev.dtStart.date,
        startTime,
        endTime,
        isAllDay: ev.dtStart.isAllDay,
        location: ev.location,
        meetUrl: ev.meetUrl,
        notes: ev.notes,
        calendarName,
        rawUid: ev.rawUid,
        status: ev.status,
      });
    }
  }

  events.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return (a.startTime || '99:99').localeCompare(b.startTime || '99:99');
  });

  return { calendarName, events };
}
