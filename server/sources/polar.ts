import { randomBytes } from 'node:crypto';
import type { Num, Streams } from '../../shared/types.ts';
import { isoDuration } from '../dates.ts';
import { kvDelete, kvGet, kvSet, type DB } from '../db.ts';
import { sportFrom, type ParsedActivity } from '../parsers/types.ts';
import { distanceFromGps } from '../parsers/xml.ts';
import { ingest, type IngestSummary } from '../pipeline.ts';
import { saveWellness } from '../store.ts';
import { request, SourceError } from './http.ts';

const AUTHORIZE = 'https://flow.polar.com/oauth2/authorization';
const TOKEN = 'https://polarremote.com/v2/oauth2/token';
const API = 'https://www.polaraccesslink.com/v3';

interface PolarToken {
  accessToken: string;
  userId: number;
}
interface Raw {
  [key: string]: unknown;
}

export const polarConfigured = () => !!(process.env.POLAR_CLIENT_ID && process.env.POLAR_CLIENT_SECRET);
export const polarConnected = (db: DB) => !!kvGet<PolarToken>(db, 'polar.token');
export const disconnectPolar = (db: DB) => kvDelete(db, 'polar.token');

export function polarAuthUrl(db: DB, redirectUri: string): string {
  const state = randomBytes(16).toString('hex');
  kvSet(db, 'polar.state', state);
  return `${AUTHORIZE}?${new URLSearchParams({ response_type: 'code', client_id: process.env.POLAR_CLIENT_ID!, redirect_uri: redirectUri, scope: 'accesslink.read_all', state })}`;
}

export async function finishPolarAuth(db: DB, code: string, state: string, redirectUri: string): Promise<void> {
  const expected = kvGet<string>(db, 'polar.state');
  kvDelete(db, 'polar.state');
  if (!expected || expected !== state) throw new SourceError('Polar: nieprawidłowy stan logowania. Spróbuj połączyć ponownie.');
  const token = (await request(TOKEN, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${process.env.POLAR_CLIENT_ID}:${process.env.POLAR_CLIENT_SECRET}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
  }, 'Polar')) as Raw | null;
  if (typeof token?.access_token !== 'string') throw new SourceError('Polar: nie udało się odebrać tokenu.');
  const accessToken = token.access_token;
  await register(accessToken);
  kvSet(db, 'polar.token', { accessToken, userId: Number(token.x_user_id) } satisfies PolarToken);
}

/** Bez rejestracji AccessLink nie wydaje danych. 409 oznacza, że konto jest już zarejestrowane. */
async function register(accessToken: string): Promise<void> {
  const id = `fityou-${randomBytes(6).toString('hex')}`;
  const attempts = [
    { type: 'application/json', body: JSON.stringify({ 'member-id': id }) },
    { type: 'application/xml', body: `<register><member-id>${id}</member-id></register>` },
  ];
  for (const [i, a] of attempts.entries()) {
    try {
      await request(`${API}/users`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': a.type, Accept: 'application/json' }, body: a.body }, 'Polar');
      return;
    } catch (err) {
      if (!(err instanceof SourceError)) throw err;
      if (err.status === 409) return;
      if (err.status === 403) throw new SourceError('Polar: zaakceptuj wymagane zgody na koncie Polar Flow i połącz ponownie.', 403);
      if (i === attempts.length - 1 || (err.status !== 400 && err.status !== 415)) throw err;
    }
  }
}

export async function syncPolar(db: DB): Promise<IngestSummary> {
  const token = kvGet<PolarToken>(db, 'polar.token');
  if (!token) throw new SourceError('Polar: konto nie jest połączone.');
  const get = async (path: string) => {
    try {
      return await request(`${API}${path}`, { headers: { Authorization: `Bearer ${token.accessToken}`, Accept: 'application/json' } }, 'Polar');
    } catch (err) {
      if (err instanceof SourceError && err.status === 401) {
        disconnectPolar(db);
        throw new SourceError('Polar: dostęp wygasł. Połącz konto ponownie.', 401);
      }
      throw err;
    }
  };
  const exercises = (await get('/exercises?samples=true&route=true')) as Raw[] | null;
  const summary = ingest(db, (exercises ?? []).flatMap((x) => parseExercise(x) ?? []));

  // Nie każde urządzenie mierzy noc, więc brak tych danych nie przerywa synchronizacji.
  const optional = (path: string) => get(path).catch((err) => {
    if (err instanceof SourceError && err.status !== 401) return null;
    throw err;
  });
  const recharge = (await optional('/users/nightly-recharge')) as { recharges?: Raw[] } | null;
  for (const r of recharge?.recharges ?? []) {
    saveWellness(db, { date: String(r.date), source: 'polar', hrv: num(r.heart_rate_variability_avg), rhr: num(r.heart_rate_avg), respiration: num(r.breathing_rate_avg), ansCharge: num(r.ans_charge) });
  }
  const sleep = (await optional('/users/sleep')) as { nights?: Raw[] } | null;
  for (const s of sleep?.nights ?? []) {
    const parts = [s.light_sleep, s.deep_sleep, s.rem_sleep, s.unrecognized_sleep_stage].map((x) => num(x) ?? 0);
    saveWellness(db, { date: String(s.date), source: 'polar', sleepS: parts.reduce((a, b) => a + b, 0) || null, sleepScore: num(s.sleep_score) });
  }
  return summary;
}

const num = (x: unknown): number | null => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
/** Dokumentacja miesza zapis z myślnikiem i podkreśleniem. */
const pick = (o: Raw, key: string) => o[key] ?? o[key.replaceAll('_', '-')];

const SAMPLE_HR = 0;
const SAMPLE_SPEED = 1;
const SAMPLE_CADENCE = 2;
const SAMPLE_ALTITUDE = 3;
const SAMPLE_POWER = 4;
const SAMPLE_RUN_CADENCE = 8;
const SAMPLE_DISTANCE = 10;
const SAMPLE_RR = 11;

export function parseExercise(x: Raw): ParsedActivity | null {
  const tz = num(pick(x, 'start_time_utc_offset')) ?? 0;
  const localMs = Date.parse(`${String(pick(x, 'start_time')).replace(/Z$/, '')}Z`);
  const durationS = isoDuration(x.duration);
  if (!Number.isFinite(localMs) || !durationS) return null;
  const hr = (pick(x, 'heart_rate') ?? {}) as Raw;
  const sport = sportFrom(pick(x, 'detailed_sport_info'));
  return {
    source: 'polar',
    sourceId: String(x.id),
    origin: 'POLAR',
    sport: sport === 'other' ? sportFrom(x.sport) : sport,
    startMs: localMs - tz * 60_000,
    tzOffsetMin: tz,
    durationS,
    distanceM: num(x.distance),
    avgHr: num(hr.average),
    maxHr: num(hr.maximum),
    calories: num(x.calories),
    device: typeof x.device === 'string' ? x.device : 'Polar',
    streams: parseSamples(x),
  };
}

function parseSamples(x: Raw): Streams | null {
  const channels = new Map<number, { rate: number; data: Num[] }>();
  for (const s of (x.samples as Raw[] | undefined) ?? []) {
    const data = String(s.data ?? '').split(',').map((v) => (v.trim().toLowerCase() === 'null' ? null : num(v)));
    channels.set(Number(pick(s, 'sample_type')), { rate: num(pick(s, 'recording_rate')) || 1, data });
  }
  const base = [SAMPLE_HR, SAMPLE_SPEED, SAMPLE_DISTANCE].map((k) => channels.get(k)).find((c) => c?.data.length);
  const rr = channels.get(SAMPLE_RR)?.data.filter((v): v is number => v != null && v > 0);
  if (!base) return null;
  const s: Streams = { t: base.data.map((_, i) => i * base.rate) };
  const read = (type: number, map: (v: number) => number | null): Num[] | undefined => {
    const c = channels.get(type);
    if (!c?.data.some((v) => v != null)) return undefined;
    return s.t.map((t) => {
      const v = c.data[Math.floor(t / c.rate)];
      return v == null ? null : map(v);
    });
  };
  s.hr = read(SAMPLE_HR, (v) => (v > 0 ? v : null));
  s.speed = read(SAMPLE_SPEED, (v) => v / 3.6);
  s.dist = read(SAMPLE_DISTANCE, (v) => v);
  s.alt = read(SAMPLE_ALTITUDE, (v) => v);
  s.watts = read(SAMPLE_POWER, (v) => v);
  s.cad = read(SAMPLE_RUN_CADENCE, (v) => v) ?? read(SAMPLE_CADENCE, (v) => v);
  if (rr?.length) s.rr = rr;
  const route = x.route as Raw[] | undefined;
  if (route?.length) {
    const lat: Num[] = s.t.map(() => null);
    const lng: Num[] = s.t.map(() => null);
    for (const p of route) {
      const i = Math.round(isoDuration(p.time) / base.rate);
      if (i < s.t.length) {
        lat[i] = num(p.latitude);
        lng[i] = num(p.longitude);
      }
    }
    s.lat = lat;
    s.lng = lng;
    if (!s.dist) s.dist = distanceFromGps(lat, lng);
  }
  return s;
}
