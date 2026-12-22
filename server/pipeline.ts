import type { ActivityAnalysis, Num, Physio, Streams, ZoneSport } from '../shared/types.ts';
import { bestEfforts } from './analysis/efforts.ts';
import { activityLoad, timeInZones, zoneSportOf, type HrModel } from './analysis/hr.ts';
import { mean, resample, type Grid } from './analysis/series.ts';
import { detectFromRr, detectLthr } from './analysis/threshold.ts';
import { transaction, type DB } from './db.ts';
import type { ParsedActivity } from './parsers/types.ts';
import { getActivity, getPhysio, getProfile, getStreams, upsertActivity } from './store.ts';

type PhysioOf = (sport: ZoneSport) => Physio;
/** Tętna i strefy zapamiętane na czas jednego przebiegu, bo ich wyliczenie przegląda całą historię. */
function physioCache(db: DB): PhysioOf {
  const known = new Map<ZoneSport, Physio>();
  return (sport) => {
    if (!known.has(sport)) known.set(sport, getPhysio(db, sport));
    return known.get(sport)!;
  };
}

export interface IngestSummary {
  added: number;
  updated: number;
  merged: number;
}

/** Zapis → scalenie duplikatów → analiza. Kolejność ma znaczenie: analiza widzi już tętno z opaski. */
export function ingest(db: DB, parsed: ParsedActivity[]): IngestSummary {
  const out: IngestSummary = { added: 0, updated: 0, merged: 0 };
  const roots = new Set<number>();
  for (const a of [...parsed].sort((x, y) => x.startMs - y.startMs)) {
    transaction(db, () => {
      const { id, status } = upsertActivity(db, a);
      if (status === 'deleted') return;
      if (status === 'new') out.added++;
      else out.updated++;
      const { root, merged } = mergeDuplicates(db, id);
      if (merged && status === 'new') out.merged++;
      roots.add(root);
    });
  }
  const ids = [...roots].filter((id) => (db.prepare('SELECT merged_into AS m FROM activities WHERE id = ?').get(id) as { m: number | null }).m == null);
  const before = physioCache(db);
  const hrMax = before('run').hrMax;
  transaction(db, () => ids.forEach((id) => analyze(db, id, before)));
  const after = physioCache(db);
  // Nowe najwyższe tętno zmienia strefy, więc cała historia musi być liczona tą samą miarą.
  if (after('run').hrMax !== hrMax) analyzeAll(db);
  transaction(db, () => ids.forEach((id) => {
    observe(db, id, after);
    linkToPlan(db, id);
  }));
  return out;
}

interface Member {
  id: number;
  source: string;
  sport: string;
  startMs: number;
  endMs: number;
  rpe: number | null;
  notes: string | null;
}

/**
 * Ten sam trening nagrany zegarkiem i opaską to jedna pozycja w dzienniku:
 * trasa i dystans z zegarka, tętno z opaski Polar.
 */
export function mergeDuplicates(db: DB, id: number): { root: number; merged: boolean } {
  const cols = 'id, source, sport, start_ms AS startMs, start_ms + CAST(duration_s * 1000 AS INTEGER) AS endMs, rpe, notes';
  const self = db.prepare(`SELECT ${cols}, merged_into AS m FROM activities WHERE id = ?`).get(id) as unknown as Member & { m: number | null };
  const near = db.prepare(`SELECT ${cols} FROM activities WHERE deleted = 0 AND id != ? AND start_ms BETWEEN ? AND ?`).all(id, self.startMs - 12 * 3_600_000, self.endMs) as unknown as Member[];
  const group = [self as Member, ...near.filter((o) => sameWorkout(self, o))];
  if (group.length === 1) {
    db.prepare('UPDATE activities SET merged_into = NULL, hr_from = NULL WHERE id = ?').run(id);
    return { root: id, merged: false };
  }
  const info = group.map((m) => {
    const s = getStreams(db, m.id);
    const moves = !!(s?.dist || s?.speed);
    return { m, hasHr: !!s?.hr, score: (moves ? 4 : 0) + (s?.lat ? 2 : 0) + (m.sport !== 'other' ? 1 : 0) + (s?.hr ? 0.5 : 0) + (m.source === 'manual' ? -3 : 0) };
  });
  info.sort((a, b) => b.score - a.score || a.m.id - b.m.id);
  const root = info[0];
  const strap = info.find((x) => x.m.source === 'polar' && x.hasHr) ?? info.find((x) => x.hasHr);
  const hrFrom = strap && strap !== root && (strap.m.source === 'polar' || !root.hasHr) ? strap.m.id : null;
  db.prepare('UPDATE activities SET merged_into = NULL, hr_from = ?, rpe = COALESCE(rpe, ?), notes = COALESCE(notes, ?) WHERE id = ?')
    .run(hrFrom, group.find((g) => g.rpe != null)?.rpe ?? null, group.find((g) => g.notes)?.notes ?? null, root.m.id);
  for (const x of info.slice(1)) {
    db.prepare('UPDATE activities SET merged_into = ?, hr_from = NULL WHERE id = ?').run(root.m.id, x.m.id);
    db.prepare('UPDATE plan_sessions SET activity_id = ? WHERE activity_id = ?').run(root.m.id, x.m.id);
    db.prepare('UPDATE strength_sets SET activity_id = ? WHERE activity_id = ?').run(root.m.id, x.m.id);
    db.prepare('DELETE FROM efforts WHERE activity_id = ?').run(x.m.id);
    db.prepare(`DELETE FROM observations WHERE activity_id = ? AND status IN ('pending', 'rejected')`).run(x.m.id);
  }
  return { root: root.m.id, merged: true };
}

export function sameWorkout(a: Pick<Member, 'source' | 'sport' | 'startMs' | 'endMs'>, b: Pick<Member, 'source' | 'sport' | 'startMs' | 'endMs'>): boolean {
  const vague = (s: string) => s === 'other';
  const alike = a.sport === b.sport || vague(a.sport) || vague(b.sport) || (['run', 'walk'].includes(a.sport) && ['run', 'walk'].includes(b.sport));
  const overlap = Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);
  const shorter = Math.min(a.endMs - a.startMs, b.endMs - b.startMs);
  return alike && shorter > 0 && overlap >= 0.6 * shorter && Math.abs(a.startMs - b.startMs) <= 15 * 60_000;
}

export interface MergedStreams {
  streams: Streams;
  strapVsWatch: ActivityAnalysis['strapVsWatch'];
}

/** Strumienie treningu z tętnem podmienionym na opaskę, gdy jest dostępna. */
export function mergedStreams(db: DB, id: number): MergedStreams | null {
  const a = getActivity(db, id);
  const own = getStreams(db, id);
  if (!a || !a.hrFrom) return own ? { streams: own, strapVsWatch: null } : null;
  const strapRow = getActivity(db, a.hrFrom);
  const strap = getStreams(db, a.hrFrom);
  if (!strapRow || !strap?.hr) return own ? { streams: own, strapVsWatch: null } : null;
  if (!own?.t.length) return { streams: strap, strapVsWatch: null };

  const strapHr = resample({ t: strap.t, hr: strap.hr }).hr ?? [];
  const shift = Math.round((a.startMs - strapRow.startMs) / 1000);
  const watchHr = own.hr ? resample({ t: own.t, hr: own.hr }).hr : null;
  const lag = watchHr ? alignLag(watchHr, strapHr, shift) : { lagS: 0, meanAbsDiff: null };
  const at = (t: number): Num => strapHr[Math.round(t) + shift + lag.lagS] ?? null;
  const hr = own.t.map((t, i) => at(t) ?? own.hr?.[i] ?? null);
  return {
    streams: { ...own, hr, rr: strap.rr ?? own.rr },
    strapVsWatch: lag.meanAbsDiff == null ? null : { meanAbsDiff: lag.meanAbsDiff, lagS: lag.lagS },
  };
}

/** Zegary urządzeń rzadko są zgodne co do sekundy, więc szuka przesunięcia z najmniejszą różnicą tętna. */
export function alignLag(watch: Num[], strap: Num[], shift: number): { lagS: number; meanAbsDiff: number | null } {
  let best = { lagS: 0, meanAbsDiff: Infinity };
  for (let lag = -60; lag <= 60; lag++) {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < watch.length; i += 5) {
      const w = watch[i];
      const s = strap[i + shift + lag];
      if (w == null || s == null) continue;
      sum += Math.abs(w - s);
      n++;
    }
    if (n < 30) continue;
    const diff = sum / n;
    if (diff < best.meanAbsDiff - 1e-9 || (diff < best.meanAbsDiff + 1e-9 && Math.abs(lag) < Math.abs(best.lagS))) best = { lagS: lag, meanAbsDiff: diff };
  }
  return Number.isFinite(best.meanAbsDiff) ? best : { lagS: 0, meanAbsDiff: null };
}

export function analyze(db: DB, id: number, physioOf: PhysioOf = physioCache(db)): void {
  const a = getActivity(db, id);
  if (!a) return;
  const merged = mergedStreams(db, id);
  const grid = merged ? resample(merged.streams) : null;
  const p = physioOf(zoneSportOf(a.sport));
  const model: HrModel = { hrRest: p.hrRest, hrMax: p.hrMax, lthr: p.lthr, sex: getProfile(db).sex };
  const hrPeak = grid?.hr ? sustainedPeak(grid.hr) : null;
  const avgHr = grid?.hr && a.hrFrom ? mean(grid.hr) : a.avgHr;
  const { load, method } = activityLoad({ ...a, avgHr }, grid?.hr ?? null, model);
  const analysis: ActivityAnalysis = {
    zoneSeconds: grid?.hr ? timeInZones(grid.hr, p.zones) : null,
    ...(grid ? endurance(grid) : { decoupling: null, efficiency: null }),
    hrPeak,
    strapVsWatch: merged?.strapVsWatch ?? null,
  };
  db.prepare('UPDATE activities SET load = ?, load_method = ?, analysis = ?, avg_hr = ?, max_hr = ? WHERE id = ?')
    .run(load, method, JSON.stringify(analysis), avgHr, a.hrFrom && hrPeak ? hrPeak : a.maxHr, id);
  db.prepare('DELETE FROM efforts WHERE activity_id = ?').run(id);
  if (grid) {
    const add = db.prepare('INSERT INTO efforts (activity_id, sport, kind, target, value, start_s) VALUES (?, ?, ?, ?, ?, ?)');
    for (const e of bestEfforts(a.sport, grid)) add.run(id, a.sport, e.kind, e.target, e.value, e.startS);
  }
}

/** Najwyższe tętno utrzymane przez 5 s, żeby pojedynczy skok czujnika nie podniósł HRmax. */
function sustainedPeak(hr: Num[]): number | null {
  let best = 0;
  for (let i = 0; i + 5 <= hr.length; i++) {
    let low = Infinity;
    for (let j = i; j < i + 5; j++) low = Math.min(low, hr[j] ?? 0);
    if (low > best) best = low;
  }
  return best || null;
}

function endurance(g: Grid): { decoupling: number | null; efficiency: number | null } {
  if (!g.hr || !(g.watts ?? g.speed)) return { decoupling: null, efficiency: null };
  const output = g.watts ?? g.speed!;
  const ratio = (from: number, to: number) => {
    let o = 0;
    let h = 0;
    for (let i = from; i < to; i++) {
      const x = output[i];
      const y = g.hr![i];
      if (x != null && y != null && x > 0.4) {
        o += x;
        h += y;
      }
    }
    return h > 0 ? o / h : null;
  };
  const from = Math.min(600, Math.floor(g.n / 6));
  const mid = Math.floor((from + g.n) / 2);
  const first = ratio(from, mid);
  const second = ratio(mid, g.n);
  const all = ratio(from, g.n);
  return {
    decoupling: g.n >= 2400 && first && second ? (100 * (first - second)) / first : null,
    efficiency: all && !g.watts ? all * 60 : null,
  };
}

/** Szuka progów w treningu i odkłada je do zatwierdzenia. Decyzji użytkownika nie nadpisuje. */
export function observe(db: DB, id: number, physioOf: PhysioOf = physioCache(db)): void {
  const a = getActivity(db, id);
  if (!a || !['run', 'ride', 'swim'].includes(a.sport)) return;
  const sport = a.sport as ZoneSport;
  const merged = mergedStreams(db, id);
  if (!merged) return;
  const p = physioOf(sport);
  const found = [detectLthr(sport, resample(merged.streams), p.hrMax, p.lthr, !p.lthrEstimated), ...(merged.streams.rr ? detectFromRr(merged.streams.rr) : [])].filter((f) => f != null);
  db.prepare(`DELETE FROM observations WHERE activity_id = ? AND status IN ('pending', 'rejected') AND reason != ?`).run(id, USER_REJECTED);
  const save = db.prepare(`INSERT INTO observations (sport, date, kind, value, method, quality, status, reason, activity_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (activity_id, kind, method) DO NOTHING`);
  for (const f of found) save.run(sport, a.startLocal.slice(0, 10), f.kind, f.value, f.method, f.quality, f.status, f.reason, id);
}

export const USER_REJECTED = 'Odrzucone przez Ciebie';
export const USER_CONFIRMED = 'Potwierdzone przez Ciebie';

export function analyzeAll(db: DB): number {
  const ids = db.prepare('SELECT id FROM activities WHERE merged_into IS NULL AND deleted = 0').all() as { id: number }[];
  const physioOf = physioCache(db);
  transaction(db, () => ids.forEach(({ id }) => analyze(db, id, physioOf)));
  return ids.length;
}

export function observeAll(db: DB): void {
  const ids = db.prepare(`SELECT id FROM activities WHERE merged_into IS NULL AND deleted = 0 ORDER BY start_ms`).all() as { id: number }[];
  const physioOf = physioCache(db);
  transaction(db, () => ids.forEach(({ id }) => observe(db, id, physioOf)));
}

/** Odhacza zaplanowaną sesję, gdy tego dnia pojawi się trening tej samej dyscypliny. */
export function linkToPlan(db: DB, id: number): void {
  const a = getActivity(db, id);
  if (!a || db.prepare('SELECT 1 FROM plan_sessions WHERE activity_id = ?').get(id)) return;
  const match = db.prepare(`SELECT id FROM plan_sessions WHERE date = ? AND sport = ? AND activity_id IS NULL AND status IN ('planned', 'missed') ORDER BY ABS(duration_min - ?) LIMIT 1`)
    .get(a.startLocal.slice(0, 10), a.sport, a.durationS / 60) as { id: number } | undefined;
  if (match) db.prepare(`UPDATE plan_sessions SET status = 'done', activity_id = ? WHERE id = ?`).run(id, match.id);
}
