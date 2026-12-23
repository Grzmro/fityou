import { Hono, type Context } from 'hono';
import { streamText } from 'hono/streaming';
import type { Goal, ObservationStatus, Profile, Sport, ZoneSport } from '../shared/types.ts';
import { mean, resample, type Grid } from './analysis/series.ts';
import { askCoach, chatErrorMessage, chatHistory, clearChat } from './coach/chat.ts';
import { reviewActivity } from './coach/review.ts';
import { fitness, generateWeek, getCheckin, insights, listPlan, maintainPlan, readiness, runLevel, weekMeta } from './coach/service.ts';
import { e1rm, EXERCISES, exercisesFor, suggestNext, TEMPLATES, type LoggedSet } from './coach/strength.ts';
import { adviseToday } from './coach/readiness.ts';
import { addDays, isDate, mondayOf, today } from './dates.ts';
import { kvGet, kvSet, transaction, type DB } from './db.ts';
import { ImportError, parseFile } from './parsers/index.ts';
import { analyze, analyzeAll, ingest, mergedStreams, observeAll, USER_CONFIRMED, USER_REJECTED } from './pipeline.ts';
import { SourceError } from './sources/http.ts';
import { intervalsConfigured, syncIntervals } from './sources/intervals.ts';
import { disconnectPolar, finishPolarAuth, polarAuthUrl, polarConfigured, polarConnected, syncPolar } from './sources/polar.ts';
import { getActivity, getAnalysis, getPhysio, getProfile, listActivities, listWellness, setProfile } from './store.ts';

class BadRequest extends Error {}

const SPORTS: Sport[] = ['run', 'ride', 'swim', 'walk', 'strength', 'mobility', 'other'];
const ZONE_SPORTS: ZoneSport[] = ['run', 'ride', 'swim'];
const oneOf = <T extends string>(x: unknown, list: readonly T[], label: string): T => {
  if (!list.includes(x as T)) throw new BadRequest(`Nieprawidłowe pole: ${label}`);
  return x as T;
};
const number = (x: unknown, lo: number, hi: number, label: string): number => {
  const n = Number(x);
  if (x === '' || x == null || !Number.isFinite(n) || n < lo || n > hi) throw new BadRequest(`${label}: podaj liczbę od ${lo} do ${hi}`);
  return n;
};
const optional = (x: unknown, lo: number, hi: number, label: string) => (x == null || x === '' ? null : number(x, lo, hi, label));
const idParam = (c: Context) => number(c.req.param('id'), 1, Number.MAX_SAFE_INTEGER, 'id');
const body = async (c: Context) => {
  const x: unknown = await c.req.json().catch(() => null);
  if (typeof x !== 'object' || x === null) throw new BadRequest('Nieprawidłowe dane');
  return x as Record<string, unknown>;
};

const isLocal = (host: string) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);

export interface AppOptions {
  redirectUri: string;
  demo: boolean;
}

export function createApi(db: DB, opts: AppOptions): Hono {
  const api = new Hono();

  // Aplikacja nie ma logowania, więc odrzuca żądania podszywające się pod localhost z obcych stron.
  api.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    if (!isLocal(c.req.header('host') ?? '') || (origin && origin !== 'null' && !isLocal(new URL(origin).host))) return c.json({ error: 'Dostęp tylko z tego komputera' }, 403);
    await next();
  });
  api.onError((err, c) => {
    if (err instanceof BadRequest || err instanceof ImportError) return c.json({ error: err.message }, 400);
    if (err instanceof SourceError) return c.json({ error: err.message }, 502);
    console.error(err);
    return c.json({ error: 'Coś poszło nie tak po stronie aplikacji. Szczegóły są w konsoli serwera.' }, 500);
  });

  api.get('/overview', (c) => {
    maintainPlan(db);
    const now = today();
    const monday = mondayOf(now);
    const r = readiness(db, now);
    const plan = listPlan(db, monday, addDays(monday, 6));
    const f = fitness(db);
    const week = listActivities(db, { from: monday });
    return c.json({
      date: now,
      goalSet: getProfile(db).goalSet,
      readiness: r,
      checkin: getCheckin(db, now),
      today: plan.filter((s) => s.date === now),
      advice: adviseToday(plan.filter((s) => s.date === now), r),
      next: plan.find((s) => s.date > now && s.status === 'planned') ?? listPlan(db, addDays(monday, 7), addDays(monday, 13))[0] ?? null,
      week: { sessions: plan, meta: weekMeta(db, monday), load: week.reduce((a, x) => a + (x.load ?? 0), 0), seconds: week.reduce((a, x) => a + (x.movingS ?? x.durationS), 0), count: week.length, activities: week },
      fitness: f.slice(-90),
      insights: insights(db),
      recent: listActivities(db, { limit: 5 }),
    });
  });

  api.get('/activities', (c) => {
    const sport = c.req.query('sport');
    const limit = number(c.req.query('limit') ?? 40, 1, 200, 'limit');
    const offset = number(c.req.query('offset') ?? 0, 0, 1e9, 'offset');
    const rows = listActivities(db, { sport: sport ? oneOf(sport, SPORTS, 'sport') : undefined, limit: limit + 1, offset });
    return c.json({ items: rows.slice(0, limit), more: rows.length > limit });
  });

  api.get('/activities/:id', (c) => {
    const id = idParam(c);
    const a = getActivity(db, id);
    if (!a) return c.json({ error: 'Nie ma takiego treningu' }, 404);
    const merged = mergedStreams(db, id);
    const grid = merged ? resample(merged.streams) : null;
    const analysis = getAnalysis(db, id);
    const link = db.prepare('SELECT date FROM plan_sessions WHERE activity_id = ?').get(id) as { date: string } | undefined;
    const session = link ? (listPlan(db, link.date, link.date).find((s) => s.activityId === id) ?? null) : null;
    const s = merged?.streams;
    const route = s?.lat && s.lng ? s.lat.map((la, i) => [la, s.lng![i]] as const).filter((p): p is readonly [number, number] => p[0] != null && p[1] != null) : [];
    const step = Math.max(1, Math.ceil(route.length / 600));
    return c.json({
      activity: a,
      analysis,
      zones: getPhysio(db, a.sport === 'ride' ? 'ride' : a.sport === 'swim' ? 'swim' : 'run').zones,
      session,
      review: reviewActivity(a, analysis, session),
      series: grid ? downsample(grid, s?.alt ? resample({ t: s.t, dist: s.alt }).dist : null, 480) : null,
      splits: grid && a.sport === 'run' ? splits(grid) : [],
      route: route.filter((_, i) => i % step === 0),
      sources: db.prepare('SELECT id, source, origin, device FROM activities WHERE id = ? OR merged_into = ?').all(id, id),
      efforts: db.prepare('SELECT kind, target, value FROM efforts WHERE activity_id = ? ORDER BY target').all(id),
      sets: db.prepare('SELECT exercise, set_no AS setNo, weight, reps, rpe FROM strength_sets WHERE activity_id = ? ORDER BY id').all(id).map((x) => ({ ...x, name: EXERCISES[x.exercise as string]?.name ?? x.exercise, kind: EXERCISES[x.exercise as string]?.kind ?? 'weight' })),
    });
  });

  api.post('/activities', async (c) => {
    const b = await body(c);
    const start = String(b.start ?? '');
    const startMs = Date.parse(start);
    if (!Number.isFinite(startMs) || startMs > Date.now() + 86_400_000) throw new BadRequest('Podaj poprawną datę i godzinę');
    const sport = oneOf(b.sport, SPORTS, 'sport');
    const km = optional(b.distanceKm, 0, 2000, 'Dystans');
    ingest(db, [{ source: 'manual', sourceId: `m-${startMs}`, sport, name: String(b.name ?? '').slice(0, 120), startMs, durationS: number(b.durationMin, 1, 2880, 'Czas') * 60, distanceM: km == null ? null : km * 1000, avgHr: optional(b.avgHr, 40, 230, 'Średnie tętno') }]);
    const row = db.prepare(`SELECT id, merged_into AS m FROM activities WHERE source = 'manual' AND source_id = ?`).get(`m-${startMs}`) as { id: number; m: number | null };
    const id = row.m ?? row.id;
    const rpe = optional(b.rpe, 1, 10, 'RPE');
    if (rpe != null) {
      db.prepare('UPDATE activities SET rpe = ? WHERE id = ?').run(rpe, id);
      analyze(db, id);
    }
    return c.json({ id });
  });

  api.patch('/activities/:id', async (c) => {
    const id = idParam(c);
    const a = getActivity(db, id);
    if (!a) return c.json({ error: 'Nie ma takiego treningu' }, 404);
    const b = await body(c);
    if ('rpe' in b) db.prepare('UPDATE activities SET rpe = ? WHERE id = ?').run(optional(b.rpe, 1, 10, 'RPE'), id);
    if ('notes' in b) db.prepare('UPDATE activities SET notes = ? WHERE id = ?').run(String(b.notes ?? '').slice(0, 2000) || null, id);
    if ('sport' in b) {
      const sport = oneOf(b.sport, SPORTS, 'sport');
      if (sport !== a.sport) db.prepare('UPDATE activities SET sport = ?, sport_fixed = 1 WHERE id = ?').run(sport, id);
    }
    analyze(db, id);
    return c.json({ ok: true });
  });

  api.delete('/activities/:id', (c) => {
    const id = idParam(c);
    transaction(db, () => {
      // Znacznik zamiast kasowania, inaczej następna synchronizacja przywróciłaby trening.
      db.prepare('UPDATE activities SET deleted = 1 WHERE id = ? OR merged_into = ?').run(id, id);
      db.prepare('DELETE FROM efforts WHERE activity_id = ?').run(id);
      db.prepare(`DELETE FROM observations WHERE activity_id = ? AND status != 'accepted'`).run(id);
      db.prepare(`UPDATE plan_sessions SET activity_id = NULL, status = CASE WHEN date < ? THEN 'missed' ELSE 'planned' END WHERE activity_id = ?`).run(today(), id);
    });
    return c.json({ ok: true });
  });

  api.get('/records', (c) => {
    const rows = db.prepare(`SELECT e.sport, e.kind, e.target, e.value, a.id AS activityId, substr(a.start_local, 1, 10) AS date FROM efforts e JOIN activities a ON a.id = e.activity_id
      WHERE a.merged_into IS NULL AND a.deleted = 0`).all() as { sport: string; kind: string; target: number; value: number; activityId: number; date: string }[];
    const better = (kind: string, a: number, b: number) => (kind === 'power' ? a > b : a < b);
    const since = addDays(today(), -90);
    const best = new Map<string, { all: (typeof rows)[number]; recent: (typeof rows)[number] | null }>();
    for (const r of rows) {
      const key = `${r.sport}|${r.kind}|${r.target}`;
      const cur = best.get(key);
      const recent = r.date >= since ? r : null;
      if (!cur) best.set(key, { all: r, recent });
      else {
        if (better(r.kind, r.value, cur.all.value)) cur.all = r;
        if (recent && (!cur.recent || better(r.kind, r.value, cur.recent.value))) cur.recent = recent;
      }
    }
    const top = (col: string, sport: string) => db.prepare(`SELECT id AS activityId, substr(start_local, 1, 10) AS date, ${col} AS value FROM activities WHERE merged_into IS NULL AND deleted = 0 AND sport = ? AND ${col} > 0 ORDER BY ${col} DESC LIMIT 1`).get(sport) ?? null;
    return c.json({
      efforts: [...best.values()].sort((a, b) => a.all.target - b.all.target),
      longest: ZONE_SPORTS.map((s) => ({ sport: s, distance: top('distance_m', s), duration: top('duration_s', s), climb: s === 'swim' ? null : top('elev_gain_m', s) })),
      level: runLevel(db),
      strength: Object.values(EXERCISES).filter((e) => e.kind === 'weight').flatMap((e) => {
        const sets = db.prepare('SELECT date, weight, reps FROM strength_sets WHERE exercise = ? AND weight > 0').all(e.id) as { date: string; weight: number; reps: number }[];
        if (!sets.length) return [];
        const m = sets.reduce((a, b) => (e1rm(b.weight, b.reps) > e1rm(a.weight, a.reps) ? b : a));
        return [{ exercise: e.id, name: e.name, ...m, e1rm: e1rm(m.weight, m.reps) }];
      }),
    });
  });

  api.get('/zones', (c) => {
    const sport = oneOf(c.req.query('sport') ?? 'run', ZONE_SPORTS, 'sport');
    return c.json({
      physio: getPhysio(db, sport),
      observations: db.prepare('SELECT id, sport, date, kind, value, method, quality, status, reason, activity_id AS activityId FROM observations WHERE sport = ? ORDER BY date DESC, id DESC LIMIT 60').all(sport),
      paces: sport === 'run' ? (runLevel(db)?.paces ?? null) : null,
    });
  });

  api.post('/observations/:id/:action', (c) => {
    const id = idParam(c);
    const action = oneOf(c.req.param('action'), ['accept', 'reject'] as const, 'akcja');
    const o = db.prepare('SELECT sport, kind, value FROM observations WHERE id = ?').get(id) as { sport: string; kind: string; value: number | null } | undefined;
    if (!o) return c.json({ error: 'Nie ma takiego pomiaru' }, 404);
    if (action === 'accept' && o.value == null) throw new BadRequest('Ten pomiar nie ma wartości, którą można zatwierdzić');
    setObservation(id, o.sport, o.kind, action === 'accept' ? 'accepted' : 'rejected');
    if (action === 'accept') {
      analyzeAll(db);
      observeAll(db);
    }
    return c.json({ ok: true });
  });

  function setObservation(id: number, sport: string, kind: string, status: ObservationStatus) {
    transaction(db, () => {
      if (status === 'accepted') db.prepare(`UPDATE observations SET status = 'superseded', reason = 'Zastąpione nowszym pomiarem' WHERE sport = ? AND kind = ? AND status = 'accepted' AND id != ?`).run(sport, kind, id);
      db.prepare('UPDATE observations SET status = ?, reason = ? WHERE id = ?').run(status, status === 'accepted' ? USER_CONFIRMED : USER_REJECTED, id);
    });
  }

  api.post('/observations', async (c) => {
    const b = await body(c);
    const sport = oneOf(b.sport, ZONE_SPORTS, 'sport');
    const kind = oneOf(b.kind, ['LTHR', 'LT1', 'LT2'] as const, 'próg');
    const r = db.prepare(`INSERT INTO observations (sport, date, kind, value, method, status, reason) VALUES (?, ?, ?, ?, 'WPIS_RĘCZNY', 'pending', '')`).run(sport, today(), kind, Math.round(number(b.value, 80, 220, 'Tętno')));
    setObservation(Number(r.lastInsertRowid), sport, kind, 'accepted');
    analyzeAll(db);
    observeAll(db);
    return c.json({ ok: true });
  });

  api.post('/zones/recompute', (c) => {
    observeAll(db);
    return c.json({ analyzed: analyzeAll(db) });
  });

  api.get('/fitness', (c) => {
    const days = number(c.req.query('days') ?? 180, 14, 1500, 'days');
    const from = addDays(today(), -days);
    return c.json({
      days: fitness(db).filter((d) => d.date >= from),
      wellness: listWellness(db, from),
      zones: db.prepare(`SELECT substr(start_local, 1, 10) AS date, json_extract(analysis, '$.zoneSeconds') AS zones FROM activities WHERE merged_into IS NULL AND deleted = 0 AND start_local >= ? AND sport IN ('run', 'ride', 'swim')`).all(from)
        .flatMap((r) => (r.zones ? [{ date: r.date as string, zones: JSON.parse(r.zones as string) as number[] }] : [])),
      level: runLevel(db),
    });
  });

  api.get('/profile', (c) => c.json(getProfile(db)));
  api.put('/profile', async (c) => {
    const b = await body(c);
    const g = (b.goal ?? {}) as Record<string, unknown>;
    const old = getProfile(db);
    const days = (Array.isArray(g.days) ? g.days : []).map((d) => number(d, 0, 6, 'Dni'));
    if (!days.length) throw new BadRequest('Wybierz przynajmniej jeden dzień treningowy');
    const type = oneOf(g.type, ['race', 'fitness', 'weight', 'strength'] as const, 'cel');
    if (type === 'race' && (!isDate(g.raceDate) || g.raceDate < today())) throw new BadRequest('Podaj datę startu, dzisiejszą lub przyszłą');
    const goal: Goal = {
      type,
      mainSport: oneOf(g.mainSport, ZONE_SPORTS, 'główny sport'),
      otherSports: (Array.isArray(g.otherSports) ? g.otherSports : []).map((s) => oneOf(s, SPORTS, 'inne sporty')),
      raceDistanceKm: type === 'race' ? number(g.raceDistanceKm, 0.4, 400, 'Dystans startu') : null,
      raceDate: type === 'race' ? (g.raceDate as string) : null,
      days: [...new Set(days)].sort(),
      longDay: days.includes(Number(g.longDay)) ? Number(g.longDay) : Math.max(...days),
      strengthPerWeek: number(g.strengthPerWeek, 0, 4, 'Siła w tygodniu'),
      maxHours: number(g.maxHours, 1, 30, 'Godziny w tygodniu'),
      level: oneOf(g.level, ['beginner', 'intermediate', 'advanced'] as const, 'poziom'),
    };
    const profile: Profile = {
      sex: b.sex == null ? null : oneOf(b.sex, ['m', 'f'] as const, 'płeć'),
      birthYear: optional(b.birthYear, 1920, new Date().getFullYear() - 10, 'Rok urodzenia'),
      weightKg: optional(b.weightKg, 30, 250, 'Waga'),
      hrMax: optional(b.hrMax, 120, 230, 'HRmax'),
      hrRest: optional(b.hrRest, 28, 110, 'Tętno spoczynkowe'),
      equipment: oneOf(b.equipment, ['gym', 'home'] as const, 'sprzęt'),
      aiEnabled: b.aiEnabled === true,
      goalSet: true,
      goal,
    };
    setProfile(db, profile);
    if (['sex', 'birthYear', 'hrMax', 'hrRest'].some((k) => old[k as keyof Profile] !== profile[k as keyof Profile])) analyzeAll(db);
    if (!old.goalSet || JSON.stringify(old.goal) !== JSON.stringify(goal) || old.equipment !== profile.equipment) {
      const monday = mondayOf(today());
      for (const m of [monday, addDays(monday, 7)]) generateWeek(db, m);
    }
    return c.json(profile);
  });

  api.get('/plan', (c) => {
    maintainPlan(db);
    const week = c.req.query('week');
    const monday = mondayOf(isDate(week) ? week : today());
    const sunday = addDays(monday, 6);
    const now = today();
    const sessions = listPlan(db, monday, sunday);
    const r = readiness(db, now);
    return c.json({ monday, today: now, sessions, meta: weekMeta(db, monday), goalSet: getProfile(db).goalSet, goal: getProfile(db).goal, activities: listActivities(db, { from: monday, to: sunday }), readiness: r, advice: adviseToday(sessions.filter((s) => s.date === now), r) });
  });
  api.post('/plan/generate', async (c) => {
    const b = await body(c);
    if (!isDate(b.week)) throw new BadRequest('Podaj tydzień');
    const monday = mondayOf(b.week);
    if (addDays(monday, 6) < today()) throw new BadRequest('Nie układam tygodni, które już minęły');
    generateWeek(db, monday);
    return c.json({ ok: true });
  });
  api.patch('/plan/:id', async (c) => {
    const b = await body(c);
    const id = idParam(c);
    if ('status' in b) db.prepare('UPDATE plan_sessions SET status = ? WHERE id = ?').run(oneOf(b.status, ['planned', 'done', 'skipped'] as const, 'status'), id);
    if ('date' in b) {
      if (!isDate(b.date) || b.date < today()) throw new BadRequest('Sesję można przenieść tylko na dziś lub później');
      db.prepare(`UPDATE plan_sessions SET date = ?, status = 'planned' WHERE id = ? AND activity_id IS NULL`).run(b.date, id);
    }
    return c.json({ ok: true });
  });

  api.post('/checkin', async (c) => {
    const b = await body(c);
    const v = (k: string) => Math.round(number(b[k], 1, 5, k));
    db.prepare(`INSERT INTO checkins (date, sleep, energy, soreness, stress, pain, note) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (date) DO UPDATE SET sleep = excluded.sleep, energy = excluded.energy, soreness = excluded.soreness, stress = excluded.stress, pain = excluded.pain, note = excluded.note`)
      .run(today(), v('sleep'), v('energy'), v('soreness'), v('stress'), b.pain ? 1 : 0, String(b.note ?? '').slice(0, 500) || null);
    return c.json(readiness(db));
  });

  api.get('/strength', (c) => {
    const sets = db.prepare('SELECT date, exercise, weight, reps, rpe FROM strength_sets ORDER BY date, id').all() as unknown as LoggedSet[];
    const { equipment, goal } = getProfile(db);
    const planned = listPlan(db, today(), addDays(today(), 13)).find((s) => s.type === 'strength' && s.status === 'planned');
    return c.json({
      templates: Object.entries(TEMPLATES).filter(([k]) => k.startsWith(equipment)).map(([id, t]) => ({
        id, name: t.name,
        exercises: exercisesFor(id, goal).map((e) => ({ ...e, suggestion: suggestNext(e, sets.filter((s) => s.exercise === e.id)), last: lastSets(sets, e.id) })),
      })),
      suggested: planned?.template ?? `${equipment}-A`,
      history: [...new Set(sets.map((s) => s.exercise))].map((e) => ({ exercise: e, name: EXERCISES[e]?.name ?? e, kind: EXERCISES[e]?.kind ?? 'weight', points: progress(sets.filter((s) => s.exercise === e)) })),
    });
  });
  api.post('/strength', async (c) => {
    const b = await body(c);
    const date = isDate(b.date) && b.date <= today() ? b.date : today();
    const minutes = number(b.durationMin, 5, 300, 'Czas');
    const rpe = number(b.rpe, 1, 10, 'RPE');
    const sets = (Array.isArray(b.sets) ? b.sets : []).map((s: Record<string, unknown>) => ({
      exercise: oneOf(s.exercise, Object.keys(EXERCISES), 'ćwiczenie'),
      weight: number(s.weight ?? 0, 0, 600, 'Ciężar'),
      reps: Math.round(number(s.reps, 1, 600, 'Powtórzenia')),
      rpe: optional(s.rpe, 1, 10, 'RPE serii'),
    }));
    if (!sets.length) throw new BadRequest('Wpisz przynajmniej jedną serię');
    // Gdy zegarek już nagrał ten trening, serie dopisują się do niego zamiast tworzyć drugi.
    let id = listActivities(db, { sport: 'strength', from: date, to: date }).find((a) => !db.prepare('SELECT 1 FROM strength_sets WHERE activity_id = ?').get(a.id))?.id;
    if (!id) {
      const startMs = date === today() ? Date.now() - minutes * 60_000 : new Date(`${date}T18:00:00`).getTime();
      const sourceId = `s-${startMs}`;
      ingest(db, [{ source: 'manual', sourceId, sport: 'strength', name: TEMPLATES[String(b.template)]?.name ?? 'Trening siłowy', startMs, durationS: minutes * 60 }]);
      const row = db.prepare(`SELECT id, merged_into AS m FROM activities WHERE source = 'manual' AND source_id = ?`).get(sourceId) as { id: number; m: number | null };
      id = row.m ?? row.id;
    }
    transaction(db, () => {
      const add = db.prepare('INSERT INTO strength_sets (date, exercise, set_no, weight, reps, rpe, activity_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
      sets.forEach((s, i) => add.run(date, s.exercise, i + 1, s.weight, s.reps, s.rpe, id!));
      db.prepare('UPDATE activities SET rpe = ? WHERE id = ?').run(rpe, id!);
    });
    analyze(db, id);
    return c.json({ id });
  });

  api.post('/import', async (c) => {
    const name = decodeURIComponent(c.req.header('x-file-name') ?? '');
    const password = c.req.header('x-zip-password');
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (!name || !bytes.length) throw new BadRequest('Pusty plik');
    const parsed = await parseFile(name, bytes, password ? decodeURIComponent(password) : undefined).catch((err: unknown) => {
      if (err instanceof ImportError) throw err;
      throw new ImportError(`Nie udało się odczytać pliku ${name}: ${(err as Error).message}`);
    });
    if (!parsed.activities.length && !parsed.failed.length) throw new ImportError(`W pliku ${name} nie ma treningów.`);
    return c.json({ ...ingest(db, parsed.activities), failed: parsed.failed });
  });

  api.get('/sources', (c) => {
    const count = (where: string) => db.prepare(`SELECT COUNT(*) AS n, MAX(start_local) AS last FROM activities WHERE deleted = 0 AND ${where}`).get();
    return c.json({
      demo: opts.demo,
      redirectUri: opts.redirectUri,
      intervals: { configured: intervalsConfigured(), ...count(`source = 'intervals'`) },
      polar: { configured: polarConfigured(), connected: polarConnected(db), ...count(`source = 'polar'`) },
      strava: count(`source = 'strava'`),
      files: count(`source IN ('file', 'huawei')`),
      lastSync: kvGet<number>(db, 'lastSync'),
      aiEnabled: getProfile(db).aiEnabled,
    });
  });

  let syncing = false;
  api.post('/sync', async (c) => {
    if (opts.demo) throw new BadRequest('To dane przykładowe. Uruchom „npm start”, żeby synchronizować swoje.');
    if (syncing) throw new BadRequest('Synchronizacja już trwa');
    const jobs = [intervalsConfigured() && (['Huawei', syncIntervals] as const), polarConnected(db) && (['Polar', syncPolar] as const)].filter((j) => !!j);
    if (!jobs.length) throw new BadRequest('Najpierw połącz źródło danych w zakładce Źródła');
    syncing = true;
    try {
      const results = [];
      for (const [name, run] of jobs) {
        try {
          results.push({ name, ...(await run(db)) });
        } catch (err) {
          if (!(err instanceof SourceError)) throw err;
          results.push({ name, error: err.message });
        }
      }
      kvSet(db, 'lastSync', Date.now());
      return c.json({ results });
    } finally {
      syncing = false;
    }
  });

  api.get('/polar/connect', (c) => (polarConfigured() ? c.redirect(polarAuthUrl(db, opts.redirectUri)) : c.redirect('/zrodla?blad=polar-konfiguracja')));
  api.get('/polar/callback', async (c) => {
    const code = c.req.query('code');
    if (!code) return c.redirect('/zrodla?blad=polar-odmowa');
    try {
      await finishPolarAuth(db, code, c.req.query('state') ?? '', opts.redirectUri);
      return c.redirect('/zrodla?polar=ok');
    } catch (err) {
      return c.redirect(`/zrodla?blad=${encodeURIComponent(err instanceof SourceError ? err.message : 'Polar: nieznany błąd')}`);
    }
  });
  api.delete('/polar', (c) => {
    disconnectPolar(db);
    return c.json({ ok: true });
  });

  api.get('/chat', (c) => c.json({ enabled: getProfile(db).aiEnabled, messages: chatHistory(db) }));
  api.delete('/chat', (c) => {
    clearChat(db);
    return c.json({ ok: true });
  });
  api.post('/chat', async (c) => {
    if (!getProfile(db).aiEnabled) throw new BadRequest('Najpierw włącz rozmowę z trenerem AI');
    const question = String((await body(c)).question ?? '').trim().slice(0, 4000);
    if (!question) throw new BadRequest('Wpisz pytanie');
    c.header('Content-Type', 'application/x-ndjson; charset=utf-8');
    return streamText(c, async (out) => {
      try {
        for await (const text of askCoach(db, question)) await out.write(`${JSON.stringify({ text })}\n`);
      } catch (err) {
        await out.write(`${JSON.stringify({ error: chatErrorMessage(err) })}\n`);
      }
    });
  });

  api.all('*', (c) => c.json({ error: 'Nie ma takiego adresu' }, 404));
  return api;
}

function lastSets(sets: LoggedSet[], exercise: string) {
  const own = sets.filter((s) => s.exercise === exercise);
  const date = own.at(-1)?.date;
  return date ? { date, sets: own.filter((s) => s.date === date).map(({ weight, reps }) => ({ weight, reps })) } : null;
}

function progress(sets: LoggedSet[]) {
  return [...new Set(sets.map((s) => s.date))].map((date) => {
    const day = sets.filter((s) => s.date === date);
    return { date, e1rm: Math.max(...day.map((s) => e1rm(s.weight, s.reps))), reps: Math.max(...day.map((s) => s.reps)), volume: day.reduce((a, s) => a + s.weight * s.reps, 0) };
  });
}

function downsample(g: Grid, alt: (number | null)[] | null, points: number) {
  const step = Math.max(1, Math.ceil(g.n / points));
  const pick = (v: (number | null)[] | null) => {
    if (!v) return null;
    const out: (number | null)[] = [];
    for (let i = 0; i < g.n; i += step) out.push(mean(v, i, Math.min(g.n, i + step)));
    return out;
  };
  return { step, hr: pick(g.hr), speed: pick(g.speed), alt: pick(alt), watts: pick(g.watts) };
}

function splits(g: Grid) {
  if (!g.dist) return [];
  const out: { km: number; meters: number; seconds: number; hr: number | null }[] = [];
  let from = 0;
  let start = 0;
  for (let i = 0; i < g.n; i++) {
    const d = g.dist[i];
    if (d == null) continue;
    if (d - start >= 1000 || i === g.n - 1) {
      const meters = d - start;
      if (meters > 50) out.push({ km: out.length + 1, meters, seconds: i - from, hr: g.hr ? mean(g.hr, from, i) : null });
      from = i;
      start = d;
    }
  }
  return out;
}
