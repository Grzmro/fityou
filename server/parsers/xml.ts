import { XMLParser } from 'fast-xml-parser';
import type { Num, Streams } from '../../shared/types.ts';
import { haversine } from '../analysis/series.ts';
import { sportFrom, type ParsedActivity } from './types.ts';

const LISTS = new Set(['Activity', 'Lap', 'Track', 'Trackpoint', 'trk', 'trkseg', 'trkpt']);
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (name) => LISTS.has(name),
});

const num = (x: unknown): Num => {
  if (x == null || x === '') return null;
  const n = Number(typeof x === 'object' ? (x as Record<string, unknown>)['#text'] : x);
  return Number.isFinite(n) ? n : null;
};
const total = (v: Num[]): number | null => (v.some((x) => x != null) ? v.reduce<number>((a, b) => a + (b ?? 0), 0) : null);

export function parseTcx(text: string): ParsedActivity[] {
  const root: any = parser.parse(text);
  const list: any[] = root?.TrainingCenterDatabase?.Activities?.Activity ?? [];
  return list.flatMap((act) => {
    const laps: any[] = act.Lap ?? [];
    const points: any[] = laps.flatMap((l) => (l.Track ?? []).flatMap((t: any) => t.Trackpoint ?? []));
    const timed = points.map((p) => ({ p, ms: Date.parse(p.Time) })).filter((x) => Number.isFinite(x.ms)).sort((a, b) => a.ms - b.ms);
    const startMs = Date.parse(laps[0]?.['@StartTime'] ?? act.Id) || timed[0]?.ms;
    if (!startMs) return [];
    const streams = timed.length
      ? toStreams(timed.map(({ p, ms }) => ({
          ms,
          hr: num(p.HeartRateBpm?.Value),
          dist: num(p.DistanceMeters),
          alt: num(p.AltitudeMeters),
          cad: num(p.Cadence) ?? num(p.Extensions?.TPX?.RunCadence),
          speed: num(p.Extensions?.TPX?.Speed),
          watts: num(p.Extensions?.TPX?.Watts),
          lat: num(p.Position?.LatitudeDegrees),
          lng: num(p.Position?.LongitudeDegrees),
        })), startMs)
      : null;
    const moving = total(laps.map((l) => num(l.TotalTimeSeconds)));
    const elapsed = timed.length ? (timed[timed.length - 1].ms - startMs) / 1000 : 0;
    return [{
      source: 'file' as const,
      sourceId: String(Math.round(startMs / 1000)),
      sport: sportFrom(act['@Sport']),
      startMs,
      durationS: Math.max(elapsed, moving ?? 0),
      movingS: moving,
      distanceM: total(laps.map((l) => num(l.DistanceMeters))) || lastValue(streams?.dist),
      calories: total(laps.map((l) => num(l.Calories))),
      device: typeof act.Creator?.Name === 'string' ? act.Creator.Name : null,
      streams,
    }];
  });
}

export function parseGpx(text: string): ParsedActivity[] {
  const root: any = parser.parse(text);
  const tracks: any[] = root?.gpx?.trk ?? [];
  return tracks.flatMap((trk) => {
    const points: any[] = (trk.trkseg ?? []).flatMap((s: any) => s.trkpt ?? []);
    const timed = points.map((p) => ({ p, ms: Date.parse(p.time) })).filter((x) => Number.isFinite(x.ms)).sort((a, b) => a.ms - b.ms);
    if (timed.length < 2) return [];
    const startMs = timed[0].ms;
    const streams = toStreams(timed.map(({ p, ms }) => {
      const ext = p.extensions?.TrackPointExtension ?? p.extensions ?? {};
      return {
        ms,
        hr: num(ext.hr),
        cad: num(ext.cad),
        watts: num(p.extensions?.power),
        speed: num(ext.speed),
        alt: num(p.ele),
        dist: null,
        lat: num(p['@lat']),
        lng: num(p['@lon']),
      };
    }), startMs);
    return [{
      source: 'file' as const,
      sourceId: String(Math.round(startMs / 1000)),
      sport: sportFrom(trk.type ?? trk.name),
      name: typeof trk.name === 'string' ? trk.name : null,
      startMs,
      durationS: (timed[timed.length - 1].ms - startMs) / 1000,
      distanceM: lastValue(streams.dist),
      device: root.gpx['@creator'] ?? null,
      streams,
    }];
  });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface Point {
  ms: number;
  hr: Num;
  dist: Num;
  alt: Num;
  cad: Num;
  speed: Num;
  watts: Num;
  lat: Num;
  lng: Num;
}

export function lastValue(v?: Num[]): number | null {
  if (v) for (let i = v.length - 1; i >= 0; i--) if (v[i] != null) return v[i];
  return null;
}

/** Brakujący dystans dolicza ze współrzędnych GPS. */
export function toStreams(points: Point[], startMs: number): Streams {
  const s: Streams = { t: points.map((p) => (p.ms - startMs) / 1000) };
  for (const key of ['hr', 'dist', 'alt', 'cad', 'speed', 'watts', 'lat', 'lng'] as const) {
    if (points.some((p) => p[key] != null)) s[key] = points.map((p) => p[key]);
  }
  if (!s.dist && s.lat && s.lng) s.dist = distanceFromGps(s.lat, s.lng);
  return s;
}

export function distanceFromGps(lat: Num[], lng: Num[]): Num[] {
  let sum = 0;
  let prev = -1;
  return lat.map((la, i) => {
    const ln = lng[i];
    if (la == null || ln == null) return null;
    if (prev >= 0) sum += haversine(lat[prev]!, lng[prev]!, la, ln);
    prev = i;
    return sum;
  });
}
