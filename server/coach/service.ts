import type { Checkin, FitnessDay, Insight, PlanSession, Readiness, Sport } from '../../shared/types.ts';
import { predictMarathon, predictSeconds, trainingPaces, vdot, type Paces } from '../analysis/efforts.ts';
import { fitnessSeries } from '../analysis/fitness.ts';
import { addDays, daysBetween, mondayOf, today } from '../dates.ts';
import { kvGet, kvSet, transaction, type DB } from '../db.ts';
import { getPhysio, getProfile, listActivities, listWellness } from '../store.ts';
import { planWeek, type Phase } from './plan.ts';
import { computeReadiness } from './readiness.ts';

export function dailyLoads(db: DB): Map<string, number> {
  const rows = db.prepare(`SELECT substr(start_local, 1, 10) AS date, SUM(load) AS load FROM activities WHERE merged_into IS NULL AND deleted = 0 GROUP BY 1`).all() as { date: string; load: number | null }[];
  return new Map(rows.map((r) => [r.date, r.load ?? 0]));
}

export function fitness(db: DB, to = today()): FitnessDay[] {
  const loads = dailyLoads(db);
  if (!loads.size) return [];
  const first = [...loads.keys()].sort()[0];
  return first <= to ? fitnessSeries(loads, first, to) : [];
}

export function getCheckin(db: DB, date: string): Checkin | null {
  const r = db.prepare('SELECT * FROM checkins WHERE date = ?').get(date) as (Omit<Checkin, 'pain'> & { pain: number }) | undefined;
  return r ? { ...r, pain: !!r.pain } : null;
}

/** Tyle dni historii potrzebuje forma, żeby porównywać ją ze zmęczeniem. */
const SETTLED_DAYS = 42;

export function readiness(db: DB, date = today()): Readiness {
  const f = fitness(db, date);
  const last = f.at(-1);
  return computeReadiness({ date, wellness: listWellness(db, addDays(date, -60), date), checkin: getCheckin(db, date), tsb: last && f.length >= SETTLED_DAYS && last.ctl >= 10 ? last.tsb : null });
}

export interface RunLevel {
  vdot: number;
  from: { distance: number; seconds: number; date: string; activityId: number };
  paces: Paces;
  predictions: { km: number; seconds: number }[];
  /** Średni kilometraż biegowy z 8 tygodni; od niego zależy prognoza maratonu. */
  weeklyKm: number;
}

const MARATHON = 42.195;
function weeklyRunKm(db: DB): number {
  const now = today();
  const runs = listActivities(db, { sport: 'run', from: addDays(now, -56) }).filter((a) => a.distanceM);
  if (!runs.length) return 0;
  const weeks = Math.min(8, Math.max(1, daysBetween(runs.at(-1)!.startLocal.slice(0, 10), now) / 7));
  return runs.reduce((s, a) => s + a.distanceM!, 0) / 1000 / weeks;
}

/** Poziom biegowy z najlepszego odcinka 3–21 km z ostatnich 120 dni. */
export function runLevel(db: DB): RunLevel | null {
  const rows = db.prepare(`SELECT e.target, e.value, substr(a.start_local, 1, 10) AS date, a.id FROM efforts e JOIN activities a ON a.id = e.activity_id
    WHERE e.sport = 'run' AND e.kind = 'distance' AND e.target BETWEEN 3000 AND 21098 AND a.start_local >= ? AND a.merged_into IS NULL AND a.deleted = 0`).all(addDays(today(), -120)) as { target: number; value: number; date: string; id: number }[];
  let best: RunLevel | null = null;
  for (const r of rows) {
    const v = vdot(r.target, r.value);
    if (!best || v > best.vdot) best = { vdot: v, from: { distance: r.target, seconds: r.value, date: r.date, activityId: r.id }, paces: trainingPaces(v), predictions: [], weeklyKm: 0 };
  }
  if (!best) return null;
  const { vdot: v, from } = best;
  best.weeklyKm = weeklyRunKm(db);
  best.predictions = [5, 10, 21.0975].map((km) => ({ km, seconds: predictSeconds(v, km * 1000) }));
  best.predictions.push({ km: MARATHON, seconds: Math.max(predictSeconds(v, MARATHON * 1000), predictMarathon(from.distance, from.seconds, best.weeklyKm)) });
  return best;
}

const PLAN = `id, date, sport, type, title, description, duration_min AS durationMin, target_load AS targetLoad, status, activity_id AS activityId, template`;
export function listPlan(db: DB, from: string, to: string): PlanSession[] {
  return db.prepare(`SELECT ${PLAN} FROM plan_sessions WHERE date BETWEEN ? AND ? ORDER BY date, id`).all(from, to) as unknown as PlanSession[];
}

export interface WeekMeta {
  phase: Phase;
  targetLoad: number;
  why: string;
}
export const weekMeta = (db: DB, monday: string) => kvGet<WeekMeta>(db, `plan.${monday}`);

/** Układa tydzień od nowa. Rusza tylko niezrobione sesje od dziś w przód. */
export function generateWeek(db: DB, monday: string): void {
  const p = getProfile(db);
  const now = today();
  const since = addDays(now, -28);
  const recent = listActivities(db, { from: since, to: addDays(now, -1) });
  const firstDate = listActivities(db).at(-1)?.startLocal.slice(0, 10);
  // Przy krótkiej historii dzieli przez faktyczną liczbę tygodni, żeby nie zaniżyć średniej.
  const weeks = firstDate ? Math.min(4, Math.max(1, daysBetween(firstDate, now) / 7)) : 4;
  const longest: Partial<Record<Sport, number>> = {};
  for (const a of listActivities(db, { from: addDays(now, -30), to: addDays(now, -1) })) longest[a.sport] = Math.max(longest[a.sport] ?? 0, (a.movingS ?? a.durationS) / 60);
  const plan = planWeek({
    monday,
    goal: p.goal,
    equipment: p.equipment,
    recentLoad: recent.reduce((s, a) => s + (a.load ?? 0), 0) / weeks,
    longest,
    physio: { run: getPhysio(db, 'run'), ride: getPhysio(db, 'ride'), swim: getPhysio(db, 'swim') },
    paces: runLevel(db)?.paces ?? null,
  });
  transaction(db, () => {
    const sunday = addDays(monday, 6);
    const from = monday > now ? monday : now;
    db.prepare(`DELETE FROM plan_sessions WHERE date BETWEEN ? AND ? AND status = 'planned' AND activity_id IS NULL`).run(from, sunday);
    const kept = new Set(listPlan(db, monday, sunday).map((s) => `${s.date}|${s.sport}`));
    const add = db.prepare('INSERT INTO plan_sessions (date, sport, type, title, description, duration_min, target_load, template) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const s of plan.sessions) {
      if (s.date < from || kept.has(`${s.date}|${s.sport}`)) continue;
      add.run(s.date, s.sport, s.type, s.title, s.description, s.durationMin, s.targetLoad, s.template);
    }
    kvSet(db, `plan.${monday}`, { phase: plan.phase, targetLoad: plan.targetLoad, why: plan.why } satisfies WeekMeta);
  });
}

/** Zamyka minione sesje i pilnuje, żeby bieżący i następny tydzień były ułożone. */
export function maintainPlan(db: DB): void {
  if (!getProfile(db).goalSet) return;
  const now = today();
  db.prepare(`UPDATE plan_sessions SET status = 'missed' WHERE status = 'planned' AND date < ?`).run(now);
  const monday = mondayOf(now);
  for (const m of [monday, addDays(monday, 7)]) if (!weekMeta(db, m)) generateWeek(db, m);
}

const pl = (x: number, d = 0) => x.toFixed(d).replace('.', ',');

/** Wskazówki z liczb. Każda mówi, skąd się wzięła i co z nią zrobić. */
export function insights(db: DB): Insight[] {
  const out: Insight[] = [];
  const now = today();
  const f = fitness(db);
  const all = listActivities(db, { from: addDays(now, -42) });
  if (!all.length) return out;
  const last = f.at(-1)!;
  const weekAgo = f.at(-8);

  const settled = f.length >= SETTLED_DAYS;
  if (weekAgo && settled && last.ctl > 15) {
    const ramp = last.ctl - weekAgo.ctl;
    if (ramp > 7) out.push({ tone: 'info', title: 'Obciążenie rośnie szybko', text: `Forma wzrosła o ${pl(ramp, 1)} pkt w tydzień. To nie jest zbadana granica kontuzji, tylko znak, że zmęczenie się zbiera. Sprawdź samopoczucie i nie wydłużaj teraz pojedynczych biegów.` });
    else if (ramp >= 1.5) out.push({ tone: 'good', title: 'Forma rośnie', text: `+${pl(ramp, 1)} pkt w tydzień.` });
    else if (ramp < -4) out.push({ tone: 'info', title: 'Forma spada', text: `${pl(ramp, 1)} pkt w tydzień. Przy planowanym odpoczynku to w porządku, w innym razie wróć do regularności.`.replace('-', '−') });
  }
  if (settled && last.ctl > 15 && last.tsb < -25) out.push({ tone: 'warn', title: 'Duże zmęczenie', text: `Świeżość ${pl(last.tsb).replace('-', '−')}. To rachunek z treningów, nie pomiar, więc zestaw go z samopoczuciem. Jeśli też je czujesz, zrób 2–3 lżejsze dni przed kolejnym akcentem.` });

  const zones = [0, 0, 0, 0, 0];
  for (const r of db.prepare(`SELECT json_extract(analysis, '$.zoneSeconds') AS z FROM activities WHERE merged_into IS NULL AND deleted = 0 AND sport IN ('run', 'ride', 'swim') AND start_local >= ?`).all(addDays(now, -28)) as { z: string | null }[]) {
    if (r.z) (JSON.parse(r.z) as number[]).forEach((s, i) => (zones[i] += s));
  }
  const total = zones.reduce((a, b) => a + b, 0);
  if (total > 4 * 3600) {
    const easy = ((zones[0] + zones[1]) / total) * 100;
    if (easy < 70) out.push({ tone: 'warn', title: 'Za mało spokojnego treningu', text: `Tylko ${pl(easy)}% czasu z 28 dni to Z1–Z2. Dobrze zbadane plany, piramidalny i spolaryzowany, trzymają tam około 80%. Zacznij od zwolnienia łatwych treningów.` });
    else out.push({ tone: 'good', title: 'Dobry rozkład intensywności', text: `${pl(easy)}% czasu z 28 dni w Z1–Z2.` });
  }

  const runs = all.filter((a) => a.sport === 'run' && a.distanceM);
  if (runs.length >= 4) {
    // Lista jest od najnowszych, więc wcześniejsze biegi leżą za bieżącym.
    const jumps = runs.flatMap((r, i) => {
      const date = r.startLocal.slice(0, 10);
      const prior = Math.max(0, ...runs.slice(i + 1).filter((x) => x.startLocal >= addDays(date, -30)).map((x) => x.distanceM!));
      return date >= addDays(now, -7) && prior && r.distanceM! - prior > 500 ? [{ date, jump: (r.distanceM! / prior - 1) * 100 }] : [];
    });
    const top = jumps.sort((a, b) => b.jump - a.jump)[0];
    if (top?.jump > 10) out.push({ tone: 'warn', title: 'Skok długości biegu', text: `Bieg z ${Number(top.date.slice(8))}.${top.date.slice(5, 7)} był o ${pl(top.jump)}% dłuższy niż najdłuższy z 30 poprzednich dni. W badaniu 5205 biegaczy skoki powyżej 10% wiązały się z większą liczbą kontuzji. Następne biegi skróć i obserwuj ścięgna oraz łydki.` });
  }
  const p = getProfile(db);
  const lastStrength = listActivities(db, { sport: 'strength', limit: 1 })[0];
  if (p.goalSet && p.goal.strengthPerWeek > 0) {
    const gap = lastStrength ? daysBetween(lastStrength.startLocal.slice(0, 10), now) : null;
    if (gap == null || gap > 9) out.push({ tone: 'info', title: 'Siła czeka', text: gap == null ? 'Nie mam jeszcze żadnego treningu siłowego. Zacznij od szablonu A w zakładce Siła.' : `Ostatni trening siłowy był ${gap} dni temu. Wystarczą dwa krótkie w tygodniu.` });
  }
  const guess = getPhysio(db, p.goal.mainSport);
  if (guess.lthrEstimated) out.push({ tone: 'info', title: 'Strefy oparte na szacunku', text: 'Zrób test: 30 minut równo i mocno, solo. Średnie tętno z ostatnich 20 minut to Twój próg. Aplikacja wykryje go sama i poprosi o potwierdzenie. Do tego czasu granice stref mogą być przesunięte o kilkanaście uderzeń.' });
  const pending = (db.prepare(`SELECT COUNT(*) AS n FROM observations WHERE status = 'pending'`).get() as { n: number }).n;
  if (pending) out.push({ tone: 'info', title: 'Nowy pomiar progu do potwierdzenia', text: `Czeka ${pending}. Otwórz Strefy i zdecyduj, czy to był miarodajny wysiłek.` });
  const order = { warn: 0, info: 1, good: 2 };
  return out.sort((a, b) => order[a.tone] - order[b.tone]);
}
