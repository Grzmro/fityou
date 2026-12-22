import type { Num, Streams } from '../../shared/types.ts';
import { isoDuration } from '../dates.ts';
import { sportFrom, type ParsedActivity } from './types.ts';

interface Raw {
  [key: string]: unknown;
}
const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/**
 * Trening z eksportu konta Polar Flow (training-session-*.json). Pozwala wciągnąć historię
 * sprzed podłączenia aplikacji, której API AccessLink nie udostępnia.
 */
export function parsePolarFlow(text: string): ParsedActivity[] {
  const root = JSON.parse(text) as Raw;
  if (!Array.isArray(root.exercises)) return [];
  return (root.exercises as Raw[]).flatMap((ex) => {
    const startText = String(ex.startTime ?? root.startTime ?? '');
    const tz = n(ex.timezoneOffset);
    const localMs = Date.parse(tz == null ? startText : `${startText.replace(/Z$/, '')}Z`);
    if (!Number.isFinite(localMs)) return [];
    const startMs = tz == null ? localMs : localMs - tz * 60_000;
    const samples = (ex.samples ?? {}) as Record<string, Raw[] | undefined>;
    const at = new Map<number, Partial<Record<string, number>>>();
    const put = (key: string, rows: Raw[] | undefined, pick: (r: Raw) => number | null) => {
      for (const r of rows ?? []) {
        const ms = Date.parse(tz == null ? String(r.dateTime) : `${String(r.dateTime).replace(/Z$/, '')}Z`);
        const v = pick(r);
        if (!Number.isFinite(ms) || v == null) continue;
        const t = Math.round((ms - localMs) / 1000);
        if (t < 0) continue;
        const row = at.get(t) ?? {};
        row[key] = v;
        at.set(t, row);
      }
    };
    put('hr', samples.heartRate, (r) => n(r.value) || null);
    put('speed', samples.speed, (r) => (n(r.value) == null ? null : n(r.value)! / 3.6));
    put('dist', samples.distance, (r) => n(r.value));
    put('alt', samples.altitude, (r) => n(r.value));
    put('cad', samples.cadence, (r) => n(r.value));
    put('lat', samples.recordedRoute, (r) => n(r.latitude));
    put('lng', samples.recordedRoute, (r) => n(r.longitude));

    let streams: Streams | null = null;
    if (at.size) {
      const t = [...at.keys()].sort((a, b) => a - b);
      streams = { t };
      for (const key of ['hr', 'speed', 'dist', 'alt', 'cad', 'lat', 'lng'] as const) {
        const v: Num[] = t.map((k) => at.get(k)![key] ?? null);
        if (v.some((x) => x != null)) streams[key] = v;
      }
    }
    const hr = (ex.heartRate ?? {}) as Raw;
    return [{
      source: 'polar' as const,
      sourceId: `flow-${Math.round(startMs / 1000)}`,
      origin: 'POLAR',
      sport: sportFrom(ex.sport ?? root.name),
      name: typeof root.name === 'string' && root.name ? root.name : null,
      startMs,
      tzOffsetMin: tz,
      durationS: isoDuration(ex.duration ?? root.duration),
      distanceM: n(ex.distance) ?? n(root.distance),
      elevGainM: n(ex.ascent),
      avgHr: n(hr.avg) ?? n(root.averageHeartRate),
      maxHr: n(hr.max) ?? n(root.maximumHeartRate),
      calories: n(ex.kiloCalories) ?? n(root.kiloCalories),
      device: 'Polar',
      streams,
    }];
  }).filter((a) => a.durationS > 0);
}
