import { gunzipSync, gzipSync } from 'node:zlib';
import type { ActivityAnalysis, ActivityRow, Physio, Profile, Streams, ZoneSport } from '../shared/types.ts';
import { elevationGain, median } from './analysis/series.ts';
import { usableLt1, zonesFor } from './analysis/hr.ts';
import { DFA_MARGIN, TEST_MARGIN } from './analysis/threshold.ts';
import { addDays, toLocalIso, today } from './dates.ts';
import { kvGet, kvSet, type DB } from './db.ts';
import type { ParsedActivity } from './parsers/types.ts';

export const DEFAULT_PROFILE: Profile = {
  sex: null,
  birthYear: null,
  weightKg: null,
  hrMax: null,
  hrRest: null,
  equipment: 'gym',
  aiEnabled: false,
  goalSet: false,
  goal: {
    type: 'fitness',
    mainSport: 'run',
    otherSports: ['ride'],
    raceDistanceKm: null,
    raceDate: null,
    days: [1, 3, 5, 6],
    longDay: 6,
    strengthPerWeek: 2,
    maxHours: 6,
    level: 'intermediate',
  },
};

export function getProfile(db: DB): Profile {
  const saved = kvGet<Partial<Profile>>(db, 'profile');
  return { ...DEFAULT_PROFILE, ...saved, goal: { ...DEFAULT_PROFILE.goal, ...saved?.goal } };
}
export const setProfile = (db: DB, p: Profile) => kvSet(db, 'profile', p);

const COLUMNS = `id, source, origin, sport, name, start_ms AS startMs, start_local AS startLocal, duration_s AS durationS,
  moving_s AS movingS, distance_m AS distanceM, elev_gain_m AS elevGainM, avg_hr AS avgHr, max_hr AS maxHr, calories,
  avg_power AS avgPower, rpe, notes, load, load_method AS loadMethod, hr_from AS hrFrom, device`;
/** Bez duplikatów scalonych z innym nagraniem i bez usuniętych. */
const VISIBLE = 'merged_into IS NULL AND deleted = 0';

export function getActivity(db: DB, id: number): ActivityRow | null {
  return (db.prepare(`SELECT ${COLUMNS} FROM activities WHERE id = ? AND deleted = 0`).get(id) as unknown as ActivityRow | undefined) ?? null;
}

export function listActivities(db: DB, opts: { sport?: string; from?: string; to?: string; limit?: number; offset?: number } = {}): ActivityRow[] {
  const where = [VISIBLE];
  const args: (string | number)[] = [];
  if (opts.sport) {
    where.push('sport = ?');
    args.push(opts.sport);
  }
  if (opts.from) {
    where.push('start_local >= ?');
    args.push(opts.from);
  }
  if (opts.to) {
    where.push('start_local < ?');
    args.push(addDays(opts.to, 1));
  }
  args.push(opts.limit ?? -1, opts.offset ?? 0);
  return db.prepare(`SELECT ${COLUMNS} FROM activities WHERE ${where.join(' AND ')} ORDER BY start_ms DESC LIMIT ? OFFSET ?`).all(...args) as unknown as ActivityRow[];
}

export function getAnalysis(db: DB, id: number): ActivityAnalysis | null {
  const row = db.prepare('SELECT analysis FROM activities WHERE id = ?').get(id) as { analysis: string | null } | undefined;
  return row?.analysis ? (JSON.parse(row.analysis) as ActivityAnalysis) : null;
}

export function getStreams(db: DB, id: number): Streams | null {
  const row = db.prepare('SELECT data FROM streams WHERE activity_id = ?').get(id) as { data: Uint8Array } | undefined;
  return row ? (JSON.parse(gunzipSync(row.data).toString('utf8')) as Streams) : null;
}

function saveStreams(db: DB, id: number, s: Streams): void {
  db.prepare('INSERT INTO streams (activity_id, data) VALUES (?, ?) ON CONFLICT (activity_id) DO UPDATE SET data = excluded.data').run(id, gzipSync(JSON.stringify(s)));
}

const DAY_PART = (hour: number) => (hour < 11 ? 'Poranny' : hour < 14 ? 'Południowy' : hour < 18 ? 'Popołudniowy' : 'Wieczorny');
const NOUN: Record<string, string> = { run: 'bieg', ride: 'przejazd', swim: 'trening pływacki', walk: 'marsz', strength: 'trening siłowy', mobility: 'trening mobilności', other: 'trening' };

export function defaultName(sport: string, startLocal: string): string {
  return `${DAY_PART(Number(startLocal.slice(11, 13)))} ${NOUN[sport] ?? 'trening'}`;
}

/** Zapisuje trening. Ponowny import tego samego źródła aktualizuje dane, ale nie rusza Twoich notatek i RPE. */
export function upsertActivity(db: DB, a: ParsedActivity): { id: number; status: 'new' | 'updated' | 'deleted' } {
  const known = db.prepare('SELECT id, deleted FROM activities WHERE source = ? AND source_id = ?').get(a.source, a.sourceId) as { id: number; deleted: number } | undefined;
  if (known?.deleted) return { id: known.id, status: 'deleted' };
  const startLocal = toLocalIso(a.startMs, a.tzOffsetMin);
  const s = a.streams;
  const hr = s?.hr?.filter((x): x is number => x != null && x > 30);
  const avgHr = a.avgHr ?? (hr?.length ? hr.reduce((x, y) => x + y, 0) / hr.length : null);
  const maxHr = a.maxHr ?? (hr?.length ? hr.reduce((x, y) => Math.max(x, y), 0) : null);
  const values = {
    origin: a.origin ?? null,
    sport: a.sport,
    name: a.name?.trim() || defaultName(a.sport, startLocal),
    start_ms: Math.round(a.startMs),
    start_local: startLocal,
    duration_s: a.durationS,
    moving_s: a.movingS ?? null,
    distance_m: a.distanceM || null,
    elev_gain_m: a.elevGainM ?? (s?.alt ? elevationGain(s.alt) : null),
    avg_hr: avgHr,
    max_hr: maxHr,
    calories: a.calories ?? null,
    avg_power: a.avgPower ?? null,
    device: a.device ?? null,
  };
  const keys = Object.keys(values);
  let id: number;
  if (known) {
    id = known.id;
    // Dyscyplina poprawiona ręcznie zostaje, nawet gdy źródło przyśle starą.
    db.prepare(`UPDATE activities SET ${keys.map((k) => (k === 'sport' ? 'sport = CASE WHEN sport_fixed THEN sport ELSE ? END' : `${k} = ?`)).join(', ')} WHERE id = ?`).run(...Object.values(values), id);
  } else {
    const r = db.prepare(`INSERT INTO activities (source, source_id, ${keys.join(', ')}) VALUES (?, ?, ${keys.map(() => '?').join(', ')})`).run(a.source, a.sourceId, ...Object.values(values));
    id = Number(r.lastInsertRowid);
  }
  if (s?.t.length) saveStreams(db, id, s);
  return { id, status: known ? 'updated' : 'new' };
}

export interface WellnessRow {
  date: string;
  source: string;
  hrv?: number | null;
  rhr?: number | null;
  sleepS?: number | null;
  sleepScore?: number | null;
  weight?: number | null;
  respiration?: number | null;
  ansCharge?: number | null;
  steps?: number | null;
  vo2max?: number | null;
}

const WELLNESS_COLUMNS = { hrv: 'hrv', rhr: 'rhr', sleepS: 'sleep_s', sleepScore: 'sleep_score', weight: 'weight', respiration: 'respiration', ansCharge: 'ans_charge', steps: 'steps', vo2max: 'vo2max' } as const;

/** Uzupełnia dobę: puste pole nie kasuje wartości zapisanej wcześniej. */
export function saveWellness(db: DB, w: WellnessRow): void {
  const entries = Object.entries(WELLNESS_COLUMNS).map(([k, col]) => [col, w[k as keyof typeof WELLNESS_COLUMNS] ?? null] as const);
  if (entries.every(([, v]) => v == null)) return;
  db.prepare(`INSERT INTO wellness (date, source, ${entries.map(([c]) => c).join(', ')}) VALUES (?, ?, ${entries.map(() => '?').join(', ')})
    ON CONFLICT (date, source) DO UPDATE SET ${entries.map(([c]) => `${c} = COALESCE(excluded.${c}, ${c})`).join(', ')}`)
    .run(w.date, w.source, ...entries.map(([, v]) => v));
}

export function listWellness(db: DB, from: string, to = today()): WellnessRow[] {
  return db.prepare(`SELECT date, source, hrv, rhr, sleep_s AS sleepS, sleep_score AS sleepScore, weight, respiration, ans_charge AS ansCharge, steps, vo2max
    FROM wellness WHERE date BETWEEN ? AND ? ORDER BY date`).all(from, to) as unknown as WellnessRow[];
}

/** Tętna i strefy obowiązujące dziś. Wartości bez pomiaru są oznaczone jako szacunek. */
export function getPhysio(db: DB, sport: ZoneSport): Physio {
  const p = getProfile(db);
  const tanaka = p.birthYear ? Math.round(208 - 0.7 * (new Date().getFullYear() - p.birthYear)) : null;
  const observed = (db.prepare(`SELECT MAX(CAST(json_extract(analysis, '$.hrPeak') AS REAL)) AS v FROM activities WHERE ${VISIBLE} AND start_local >= ?`).get(addDays(today(), -730)) as { v: number | null }).v;
  // Same spokojne treningi nie pokazują tętna maksymalnego, więc niski szczyt nie zastępuje szacunku.
  let hrMax = 190;
  let hrMaxSource = 'szacunek domyślny';
  if (p.hrMax) [hrMax, hrMaxSource] = [p.hrMax, 'wpisane ręcznie'];
  else if (observed && observed >= 0.95 * (tanaka ?? hrMax)) [hrMax, hrMaxSource] = [Math.round(observed), 'najwyższe z treningów'];
  else if (tanaka) [hrMax, hrMaxSource] = [tanaka, 'szacunek z wieku, ±11 bpm'];

  const rhr = median(listWellness(db, addDays(today(), -21)).filter((w) => w.rhr && w.source !== 'polar').map((w) => w.rhr!));
  let hrRest = 60;
  let hrRestSource = 'szacunek domyślny';
  if (p.hrRest) [hrRest, hrRestSource] = [p.hrRest, 'wpisane ręcznie'];
  else if (rhr) [hrRest, hrRestSource] = [Math.round(rhr), 'mediana z 21 dni'];

  const accepted = db.prepare(`SELECT sport, kind, value, method, date FROM observations WHERE status = 'accepted' ORDER BY date DESC, id DESC`).all() as { sport: string; kind: string; value: number; method: string; date: string }[];
  const LAB = 'WPIS_RĘCZNY';
  // Najnowszy test albo laboratorium; LT2 z opaski jest mniej dokładne, więc zastępuje dopiero szacunek z HRmax.
  const threshold = (s: ZoneSport) => {
    const mine = accepted.filter((o) => o.sport === s);
    return mine.find((o) => o.kind === 'LTHR' || (o.kind === 'LT2' && o.method === LAB)) ?? mine.find((o) => o.kind === 'LT2');
  };
  const own = threshold(sport);
  const run = sport === 'run' ? undefined : threshold('run');
  const strapOnly = own?.kind === 'LT2' && own.method !== LAB;
  let lthr = Math.round(0.9 * hrMax);
  let lthrSource = 'szacunek: 90% HRmax';
  if (own) [lthr, lthrSource] = [own.value, strapOnly ? 'LT2 z HRV opaski' : own.method];
  else if (run) [lthr, lthrSource] = [run.value - (sport === 'ride' ? 7 : 10), 'szacunek z progu biegowego'];
  if (!own && !run && sport !== 'run') lthr -= sport === 'ride' ? 7 : 10;

  const version = (db.prepare(`SELECT COUNT(*) AS n FROM observations WHERE sport = ? AND (kind = 'LTHR' OR method = '${LAB}') AND status IN ('accepted', 'superseded')`).get(sport) as { n: number }).n;
  const latest = (kind: string, method?: string) => accepted.find((o) => o.sport === sport && o.kind === kind && (!method || o.method === method))?.value ?? null;
  const labLt1 = latest('LT1', LAB);
  return {
    sport, lthr, lthrEstimated: !own || strapOnly, lthrSource, lthrDate: own?.date ?? null,
    lthrMargin: strapOnly ? DFA_MARGIN : own?.method === 'PROG_30_MIN' ? TEST_MARGIN : null,
    lt1InZones: usableLt1(labLt1, lthr),
    lt1: labLt1 ?? latest('LT1'),
    lt2: latest('LT2', LAB) ?? latest('LT2'),
    hrMax, hrMaxSource, hrRest, hrRestSource, version,
    zones: zonesFor(sport, lthr, hrMax, labLt1),
  };
}
