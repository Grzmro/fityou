import type { Num, Streams } from '../../shared/types.ts';
import { addDays, today } from '../dates.ts';
import { kvGet, kvSet, type DB } from '../db.ts';
import { sportFrom, type ParsedActivity } from '../parsers/types.ts';
import { ingest, type IngestSummary } from '../pipeline.ts';
import { saveWellness } from '../store.ts';
import { pause, request, SourceError } from './http.ts';

const BASE = 'https://intervals.icu/api/v1';
const STREAM_TYPES = 'time,heartrate,velocity_smooth,distance,altitude,cadence,watts,latlng';

export const intervalsConfigured = () => !!process.env.INTERVALS_API_KEY;

interface IcuActivity {
  id: string;
  source?: string;
  type?: string;
  name?: string;
  start_date?: string;
  start_date_local?: string;
  elapsed_time?: number;
  moving_time?: number;
  distance?: number;
  total_elevation_gain?: number;
  average_heartrate?: number;
  max_heartrate?: number;
  calories?: number;
  icu_average_watts?: number;
  device_name?: string;
  icu_sync_date?: string;
}
interface IcuStream {
  type: string;
  data: Num[];
  data2?: Num[];
}
interface IcuWellness {
  id: string;
  hrv?: number;
  restingHR?: number;
  sleepSecs?: number;
  sleepScore?: number;
  weight?: number;
  respiration?: number;
  steps?: number;
  vo2max?: number;
}

const get = (path: string) =>
  request(`${BASE}${path}`, { headers: { Authorization: `Basic ${Buffer.from(`API_KEY:${process.env.INTERVALS_API_KEY}`).toString('base64')}`, Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; fityou)' } }, 'intervals.icu')
    .catch((err) => {
      if (err instanceof SourceError && (err.status === 401 || err.status === 403)) throw new SourceError('intervals.icu: klucz API nie działa. Sprawdź INTERVALS_API_KEY w pliku .env.', err.status);
      throw err;
    });

/** Pierwszy raz pobiera rok, potem tylko ostatnie dni z zapasem na spóźnione synchronizacje zegarka. */
export async function syncIntervals(db: DB): Promise<IngestSummary & { skippedStrava: number }> {
  const last = kvGet<string>(db, 'intervals.lastSync');
  const oldest = last ? addDays(last, -7) : addDays(today(), -365);
  const newest = addDays(today(), 1);
  const list = ((await get(`/athlete/0/activities?oldest=${oldest}&newest=${newest}`)) ?? []) as IcuActivity[];

  const out = { added: 0, updated: 0, merged: 0, skippedStrava: 0 };
  const seen = kvGet<Record<string, string>>(db, 'intervals.seen') ?? {};
  for (const a of list) {
    if (a.source === 'STRAVA' || !a.start_date) {
      out.skippedStrava++;
      continue;
    }
    const stamp = `${a.icu_sync_date ?? ''}|${a.elapsed_time ?? ''}|${a.distance ?? ''}`;
    if (seen[a.id] === stamp) continue;
    const streams = toStreams(((await get(`/activity/${encodeURIComponent(a.id)}/streams.json?types=${STREAM_TYPES}`)) ?? []) as IcuStream[]);
    const r = ingest(db, [toActivity(a, streams)]);
    out.added += r.added;
    out.updated += r.updated;
    out.merged += r.merged;
    seen[a.id] = stamp;
    kvSet(db, 'intervals.seen', seen);
    await pause(150);
  }

  const wellness = ((await get(`/athlete/0/wellness.json?oldest=${oldest}&newest=${today()}`)) ?? []) as IcuWellness[];
  for (const w of wellness) {
    saveWellness(db, { date: w.id, source: 'intervals', hrv: w.hrv, rhr: w.restingHR, sleepS: w.sleepSecs, sleepScore: w.sleepScore, weight: w.weight, respiration: w.respiration, steps: w.steps, vo2max: w.vo2max });
  }
  kvSet(db, 'intervals.lastSync', today());
  return out;
}

export function toActivity(a: IcuActivity, streams: Streams | null): ParsedActivity {
  const startMs = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(a.start_date!) ? a.start_date! : `${a.start_date}Z`);
  const localMs = a.start_date_local ? Date.parse(`${a.start_date_local.replace(/Z$/, '')}Z`) : NaN;
  return {
    source: 'intervals',
    sourceId: a.id,
    origin: a.source ?? null,
    sport: sportFrom(a.type),
    name: a.name,
    startMs,
    tzOffsetMin: Number.isFinite(localMs) ? Math.round((localMs - startMs) / 60_000) : null,
    durationS: a.elapsed_time ?? a.moving_time ?? 0,
    movingS: a.moving_time,
    distanceM: a.distance,
    elevGainM: a.total_elevation_gain,
    avgHr: a.average_heartrate,
    maxHr: a.max_heartrate,
    calories: a.calories,
    avgPower: a.icu_average_watts,
    device: a.device_name,
    streams,
  };
}

export function toStreams(list: IcuStream[]): Streams | null {
  const by = new Map(list.map((s) => [s.type, s]));
  const t = by.get('time')?.data as number[] | undefined;
  if (!t?.length) return null;
  const s: Streams = { t };
  const map = { heartrate: 'hr', velocity_smooth: 'speed', distance: 'dist', altitude: 'alt', cadence: 'cad', watts: 'watts' } as const;
  for (const [from, to] of Object.entries(map) as [keyof typeof map, (typeof map)[keyof typeof map]][]) {
    const data = by.get(from)?.data;
    if (data?.length === t.length) s[to] = data;
  }
  const pos = by.get('latlng');
  if (pos?.data?.length === t.length && pos.data2?.length === t.length) {
    s.lat = pos.data;
    s.lng = pos.data2;
  }
  return s;
}
