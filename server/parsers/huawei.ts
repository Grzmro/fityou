import type { Num, Sport, Streams } from '../../shared/types.ts';
import type { ParsedActivity } from './types.ts';
import { distanceFromGps, lastValue } from './xml.ts';

/** Kody dyscyplin z eksportu Huawei Health. */
const SPORTS: Record<number, Sport> = {
  2: 'walk', 3: 'ride', 4: 'run', 5: 'walk', 101: 'run', 102: 'swim', 103: 'ride', 104: 'swim',
  118: 'run', 145: 'strength', 262: 'swim', 282: 'walk',
};

/** Huawei zapisuje mapy z niecytowanymi kluczami liczbowymi, czego JSON nie dopuszcza. */
function lenientJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return JSON.parse(text.replace(/"(\w*[mM]ap)"\s*:\s*\{[^{}]*\}/g, '"$1":null'));
  }
}

interface Raw {
  [key: string]: unknown;
}
const isRaw = (x: unknown): x is Raw => typeof x === 'object' && x !== null && !Array.isArray(x);
const n = (x: unknown): number | null => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));

export function parseHuawei(text: string): ParsedActivity[] {
  const data = lenientJson(text);
  if (!Array.isArray(data)) return [];
  return data.filter(isRaw).flatMap((x) => (Array.isArray(x.motionPathData) ? x.motionPathData.filter(isRaw) : [x])).flatMap((x) => parseOne(x) ?? []);
}

function parseOne(raw: Raw): ParsedActivity | null {
  let detail = '';
  let summary: Raw = {};
  if (typeof raw.attribute === 'string') {
    const [head, tail] = raw.attribute.split('&&HW_EXT_TRACK_SIMPLIFY@is');
    detail = head.replace('HW_EXT_TRACK_DETAIL@is', '');
    summary = safeSummary(tail);
  } else if (typeof raw.detailData === 'string') {
    // Układ od listopada 2026: osobne pola zamiast jednego `attribute`.
    detail = raw.detailData;
    summary = safeSummary(raw.summaryData);
  }
  const all: Raw = { ...summary, ...raw };
  const startMs = n(all.startTime);
  if (!startMs) return null;
  const durationS = (n(all.totalTime) ?? 0) / 1000;
  const streams = parseTrack(detail, startMs);
  const calories = n(summary.totalCalories);
  const end = streams?.t.length ? streams.t[streams.t.length - 1] : 0;
  if (!durationS && !end) return null;
  return {
    source: 'huawei',
    sourceId: String(Math.round(startMs / 1000)),
    origin: 'HUAWEI',
    sport: SPORTS[n(all.sportType) ?? -1] ?? 'other',
    startMs,
    tzOffsetMin: parseTimeZone(all.timeZone),
    durationS: durationS || end,
    distanceM: n(all.totalDistance) || lastValue(streams?.dist),
    avgHr: n(summary.avgHeartRate) || null,
    maxHr: n(summary.maxHeartRate) || null,
    calories: calories ? calories / 1000 : null,
    device: 'Huawei',
    streams,
  };
}

function safeSummary(x: unknown): Raw {
  if (isRaw(x)) return x;
  if (typeof x !== 'string') return {};
  try {
    const parsed = lenientJson(x);
    return isRaw(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** '+0200' → 120 */
export function parseTimeZone(x: unknown): number | null {
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(String(x ?? ''));
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null;
}

/** Znacznik bywa w sekundach lub milisekundach epoki albo w sekundach od startu. */
function offset(k: number, startMs: number): number {
  if (k < 604_800) return k;
  let ms = k;
  while (ms < 1e12) ms *= 10;
  while (ms >= 1e13) ms /= 10;
  return (ms - startMs) / 1000;
}

function parseTrack(detail: string, startMs: number): Streams | null {
  const at = new Map<number, Partial<Record<'hr' | 'alt' | 'cad' | 'speed' | 'lat' | 'lng', number>>>();
  const put = (k: number | null, key: 'hr' | 'alt' | 'cad' | 'speed' | 'lat' | 'lng', v: number | null) => {
    if (k == null || v == null) return;
    const t = Math.round(offset(k, startMs));
    if (t < 0 || t > 172_800) return;
    const row = at.get(t) ?? {};
    row[key] = v;
    at.set(t, row);
  };
  for (const line of detail.split(/\r?\n|\\n/)) {
    const f: Record<string, string> = {};
    for (const part of line.split(';')) {
      const eq = part.indexOf('=');
      if (eq > 0) f[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
    }
    const k = n(f.k);
    const v = n(f.v);
    if (f.tp === 'h-r' && v != null && v > 0 && v < 255) put(k, 'hr', v);
    else if (f.tp === 'alti' && v != null && v > -1000 && v < 10_000) put(k, 'alt', v);
    else if (f.tp === 's-r' && v != null && v > 0) put(k, 'cad', v);
    else if (f.tp === 'rs' && v != null) put(k, 'speed', v / 10);
    else if (f.tp === 'lbs') {
      const lat = n(f.lat);
      const lng = n(f.lon);
      // 90/-80 to znacznik pauzy, nie pozycja.
      if (lat != null && lng != null && !(lat === 90 && lng === -80)) {
        put(n(f.t), 'lat', lat);
        put(n(f.t), 'lng', lng);
      }
    }
  }
  if (!at.size) return null;
  const t = [...at.keys()].sort((a, b) => a - b);
  const s: Streams = { t };
  for (const key of ['hr', 'alt', 'cad', 'speed', 'lat', 'lng'] as const) {
    const v: Num[] = t.map((k) => at.get(k)![key] ?? null);
    if (v.some((x) => x != null)) s[key] = v;
  }
  // Kanały mają różny krok, więc luki między próbkami wypełnia ostatnia wartość.
  for (const key of ['hr', 'alt', 'cad', 'speed'] as const) if (s[key]) s[key] = carry(t, s[key]);
  if (s.lat && s.lng) s.dist = distanceFromGps(s.lat, s.lng);
  else if (s.speed) {
    let sum = 0;
    s.dist = t.map((x, i) => (i ? (sum += (s.speed![i - 1] ?? 0) * Math.min(15, x - t[i - 1])) : 0));
  }
  return s;
}

function carry(t: number[], v: Num[]): Num[] {
  let last: Num = null;
  let at = -Infinity;
  return v.map((x, i) => {
    if (x != null) {
      last = x;
      at = t[i];
      return x;
    }
    return t[i] - at <= 15 ? last : null;
  });
}
