import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Goal, Physio, ZoneSport } from '../shared/types.ts';
import { zonesFor } from '../server/analysis/hr.ts';
import { trainingPaces } from '../server/analysis/efforts.ts';
import { phaseFor, planWeek, type PlanContext } from '../server/coach/plan.ts';
import { EVIDENCE, RULES_OF_THUMB } from '../shared/evidence.ts';
import { adviseToday, computeReadiness } from '../server/coach/readiness.ts';
import { e1rm, EXERCISES, exercisesFor, suggestNext, TEMPLATES } from '../server/coach/strength.ts';
import { addDays, weekday, weekIndex } from '../server/dates.ts';
import type { WellnessRow } from '../server/store.ts';

const physio = (sport: ZoneSport): Physio => ({ sport, lthr: 172, lthrEstimated: false, lthrSource: '', lthrDate: null, lthrMargin: null, lt1InZones: false, lt1: null, lt2: null, hrMax: 192, hrMaxSource: '', hrRest: 50, hrRestSource: '', version: 1, zones: zonesFor(sport, 172, 192) });
const goal: Goal = { type: 'fitness', mainSport: 'run', otherSports: ['ride'], raceDistanceKm: null, raceDate: null, days: [1, 3, 5, 6], longDay: 6, strengthPerWeek: 2, maxHours: 8, level: 'intermediate' };
const ctx = (g: Partial<Goal> = {}, x: Partial<PlanContext> = {}): PlanContext => ({ monday: MONDAY, goal: { ...goal, ...g }, equipment: 'gym', recentLoad: 250, longest: { run: 80 }, physio: { run: physio('run'), ride: physio('ride'), swim: physio('swim') }, paces: trainingPaces(48), ...x });
/** Poniedziałek, od którego zaczyna się czterotygodniowy blok budowy. */
let MONDAY = '2026-01-05';
while (weekIndex(MONDAY) % 8 !== 4) MONDAY = addDays(MONDAY, 7);
const HARD = new Set(['tempo', 'threshold', 'vo2', 'long', 'race']);

test('plan trzyma się wybranych dni, a mocne sesje nie sąsiadują', () => {
  for (const days of [[1, 3, 5, 6], [0, 2, 4, 6], [0, 1, 3, 5, 6], [1, 3, 6]]) {
    const { sessions } = planWeek(ctx({ days }));
    assert.ok(sessions.every((s) => days.includes(weekday(s.date))), days.join());
    assert.equal(sessions.filter((s) => s.type === 'long').length, 1);
    assert.equal(sessions.filter((s) => s.type === 'strength').length, 2);
    const hard = sessions.filter((s) => HARD.has(s.type)).map((s) => weekday(s.date)).sort((a, b) => a - b);
    // Przy 3 mocnych sesjach i skupionych dniach sąsiedztwo bywa nieuniknione, ale nigdy trzy z rzędu.
    for (let i = 2; i < hard.length; i++) assert.ok(hard[i] - hard[i - 2] > 2, `${days}: ${hard}`);
  }
});

test('każda kombinacja dni, celu i poziomu daje sensowny tydzień', () => {
  for (let mask = 1; mask < 128; mask++) {
    const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => mask & (1 << d));
    for (const type of ['fitness', 'strength', 'weight'] as const) for (const level of ['beginner', 'advanced'] as const) for (const strengthPerWeek of [0, 3]) {
      const { sessions } = planWeek(ctx({ days, type, level, strengthPerWeek }));
      assert.ok(sessions.length > 0, `${days} ${type}`);
      for (const s of sessions) {
        assert.ok(days.includes(weekday(s.date)));
        assert.ok(Number.isFinite(s.durationMin) && s.durationMin >= 15 && s.durationMin <= 240, `${s.title}: ${s.durationMin}`);
        assert.ok(!/undefined|NaN|null/.test(s.title + s.description), s.description);
      }
      assert.equal(new Set(sessions.map((s) => `${s.date}${s.sport}`)).size, sessions.length, 'dwie sesje tego samego sportu w jednym dniu');
    }
  }
});

test('czwarty tydzień bloku jest lżejszy', () => {
  const load = (monday: string) => planWeek(ctx({}, { monday })).targetLoad;
  assert.equal(planWeek(ctx({}, { monday: addDays(MONDAY, 21) })).phase, 'regeneracja');
  assert.ok(load(addDays(MONDAY, 21)) < 0.75 * load(MONDAY));
});

test('długi bieg rośnie najwyżej o 10% względem ostatnich 30 dni', () => {
  const long = planWeek(ctx({ maxHours: 15 }, { recentLoad: 700, longest: { run: 80 } })).sessions.find((s) => s.type === 'long')!;
  assert.ok(long.durationMin <= 90, String(long.durationMin));
});

test('limit godzin i początkujący są respektowani', () => {
  assert.ok(planWeek(ctx({ maxHours: 3 }, { recentLoad: 600 })).targetLoad <= 165);
  const { sessions } = planWeek(ctx({ level: 'beginner' }, { recentLoad: 0, longest: {} }));
  assert.ok(!sessions.some((s) => s.type === 'vo2' || s.type === 'threshold'));
});

test('tydzień startowy: zawody we właściwym dniu, przedtem luźno, bez siły', () => {
  const raceDate = addDays(MONDAY, 5);
  const { sessions, phase } = planWeek(ctx({ type: 'race', raceDistanceKm: 10, raceDate }));
  assert.equal(phase, 'taper');
  assert.equal(sessions.find((s) => s.type === 'race')?.date, raceDate);
  assert.equal(sessions.find((s) => s.date === addDays(raceDate, -1))?.type, 'strides');
  assert.ok(!sessions.some((s) => s.type === 'strength' || s.type === 'long' || s.date > raceDate));
  assert.equal(phaseFor({ ...goal, type: 'race', raceDistanceKm: 10, raceDate: addDays(MONDAY, 30) }, MONDAY), 'szczyt');
});

test('taper: 2 tygodnie, przed maratonem 3, bez lżejszego tygodnia tuż przed nim', () => {
  const race = (km: number, days: number, monday = MONDAY) => phaseFor({ ...goal, type: 'race', raceDistanceKm: km, raceDate: addDays(monday, days) }, monday);
  assert.equal(race(10, 13), 'taper');
  assert.equal(race(21.1, 14), 'szczyt');
  assert.equal(race(42.195, 20), 'taper');
  assert.equal(race(42.195, 21), 'szczyt');
  const recovery = addDays(MONDAY, 21);
  assert.equal(race(10, 20, recovery), 'szczyt', 'lżejszy tydzień zlałby się z taperem');
  assert.equal(race(10, 27, recovery), 'regeneracja');
});

test('taper tnie objętość, ale zostawia krótki akcent i liczbę dni', () => {
  const g = { type: 'race', raceDistanceKm: 10, days: [0, 1, 3, 5, 6] } as const;
  const minutes = (s: { durationMin: number; type: string }[]) => s.filter((x) => x.type !== 'race' && x.type !== 'strength').reduce((a, x) => a + x.durationMin, 0);
  const normal = planWeek(ctx({ ...g, days: [...g.days], raceDate: addDays(MONDAY, 34) }));
  const before = planWeek(ctx({ ...g, days: [...g.days], raceDate: addDays(MONDAY, 13) }));
  const week = planWeek(ctx({ ...g, days: [...g.days], raceDate: addDays(MONDAY, 6) }));
  assert.ok(before.targetLoad <= 0.6 * 250 && week.targetLoad <= 0.4 * 250);
  assert.ok(minutes(week.sessions) < minutes(before.sessions) && minutes(before.sessions) < minutes(normal.sessions));
  assert.equal(new Set(before.sessions.map((s) => s.date)).size, new Set(normal.sessions.map((s) => s.date)).size);
  for (const w of [before, week]) assert.equal(w.sessions.filter((s) => s.type === 'vo2').length, 1);
  assert.ok(weekday(week.sessions.find((s) => s.type === 'vo2')!.date) <= 3);
  // Bez miejsca na 3 dni odstępu akcent wypada.
  assert.ok(!planWeek(ctx({ ...g, days: [3, 4, 5, 6], raceDate: addDays(MONDAY, 5) })).sessions.some((s) => s.type === 'vo2'));
});

test('żaden bieg nie przekracza najdłuższego z 30 dni o więcej niż 10%', () => {
  for (const longest of [45, 55, 70]) for (const level of ['intermediate', 'advanced'] as const) for (const w of [0, 7, 14]) {
    const { sessions } = planWeek(ctx({ level, maxHours: 14, otherSports: [] }, { monday: addDays(MONDAY, w), recentLoad: 600, longest: { run: longest } }));
    for (const s of sessions.filter((x) => x.sport === 'run')) assert.ok(s.durationMin <= longest * 1.1 + 2.5, `${s.title}: ${s.durationMin} min przy ${longest}`);
  }
});

test('VO₂max: 15 minut pracy, gdy jest miejsce, a czas sesji zgadza się z opisem', () => {
  const vo2 = (longest: number, recentLoad = 300) => planWeek(ctx({ days: [0, 1, 3, 5, 6] }, { recentLoad, longest: { run: longest } })).sessions.find((s) => s.type === 'vo2')!;
  const reps = (t: string) => Number(/(\d+) × 3 min/.exec(t)![1]);
  assert.ok(reps(vo2(90).title) >= 5, vo2(90).title);
  assert.ok(reps(vo2(40).title) >= 3 && reps(vo2(40).title) < 5, vo2(40).title);
  for (const s of [vo2(90), vo2(40), vo2(60, 800)]) {
    const [warm, cool] = [/Rozgrzewka (\d+)/, /schłodzenie (\d+)/].map((r) => Number(r.exec(s.description)![1]));
    assert.ok(s.durationMin >= warm + cool + reps(s.title) * 5 - 2 - 2.5, `${s.title} w ${s.durationMin} min`);
  }
});

test('ciężka siła i skoki tylko dla biegaczy z doświadczeniem', () => {
  const squat = (g: Partial<Goal>, t = 'gym-A') => exercisesFor(t, { ...goal, ...g });
  assert.deepEqual(squat({}).find((e) => e.id === 'squat')!.reps, [4, 6]);
  assert.equal(squat({})[0].id, 'pogo');
  assert.deepEqual(squat({ level: 'beginner' }).map((e) => e.id), TEMPLATES['gym-A'].exercises);
  assert.deepEqual(squat({ mainSport: 'ride' }).find((e) => e.id === 'squat')!.reps, [5, 8]);
  assert.equal(EXERCISES.squat.reps[1], 8, 'zakresy bazowe zostają nietknięte');
  assert.match(suggestNext(EXERCISES.pogo, [{ date: DAY, exercise: 'pogo', weight: 0, reps: 10, rpe: 8 }]).reason, /Nie dokładaj/);
});

test('każda reguła ma źródło, a odnośniki się nie powtarzają', () => {
  const papers = [...EVIDENCE, ...RULES_OF_THUMB].flatMap((e) => e.papers);
  assert.ok(EVIDENCE.every((e) => e.papers.length && e.rule && e.finding && e.limits));
  assert.ok(papers.every((p) => /^https:\/\/(doi\.org\/10\.\d{4,}\/\S+|ddracopo\.github\.io\/)/.test(p.url)));
  assert.equal(new Set(papers.map((p) => p.url)).size, papers.length);
});

const DAY = '2026-12-20';
const nights = (hrv: number, last = hrv): WellnessRow[] => Array.from({ length: 40 }, (_, i) => ({ date: addDays(DAY, i - 39), source: 'polar', hrv: i >= 38 ? last : hrv + (i % 5) - 2, sleepS: 7.8 * 3600 }));

test('gotowość: norma na zielono, spadek HRV obniża ocenę', () => {
  const ok = computeReadiness({ date: DAY, wellness: nights(60), checkin: null, tsb: -5 });
  const low = computeReadiness({ date: DAY, wellness: nights(60, 40), checkin: null, tsb: -5 });
  assert.equal(ok.level, 'green');
  assert.ok(low.score! < ok.score! - 15, `${low.score} vs ${ok.score}`);
});

test('jedna słaba noc nie zmienia planu, tydzień poniżej normy zdejmuje akcent', () => {
  const wellness = nights(60).map((w) => (w.date === DAY ? { ...w, hrv: 56 } : w));
  assert.equal(computeReadiness({ date: DAY, wellness, checkin: null, tsb: -5 }).level, 'green');
  const low = nights(60).map((w) => (w.date > addDays(DAY, -7) ? { ...w, hrv: 52 } : w));
  assert.equal(computeReadiness({ date: DAY, wellness: low, checkin: null, tsb: -5 }).level, 'amber');
  const checkin = { date: DAY, sleep: 5, energy: 5, soreness: 1, stress: 1, pain: false, note: null };
  assert.equal(computeReadiness({ date: DAY, wellness: low, checkin, tsb: -5 }).level, 'green', 'dobre samopoczucie przeważa');
  assert.equal(computeReadiness({ date: DAY, wellness: low, checkin: { ...checkin, energy: 2, sleep: 2, soreness: 3 }, tsb: -5 }).level, 'amber');
});

test('ból zatrzymuje trening niezależnie od dobrych liczb', () => {
  const r = computeReadiness({ date: DAY, wellness: nights(60), checkin: { date: DAY, sleep: 5, energy: 5, soreness: 1, stress: 1, pain: true, note: null }, tsb: 10 });
  assert.equal(r.level, 'red');
  const [a] = adviseToday([{ id: 1, date: DAY, sport: 'run', type: 'easy', title: 'Bieg spokojny', description: '', durationMin: 40, targetLoad: 30, status: 'planned', activityId: null, template: null }], r);
  assert.match(a.text, /lekarz/);
});

test('bez danych gotowość jest nieznana, a nie zmyślona', () => assert.equal(computeReadiness({ date: DAY, wellness: [], checkin: null, tsb: null }).level, 'unknown'));

test('progresja siłowa: dokłada po pełnym zakresie, cofa po spadku', () => {
  const squat = EXERCISES.squat;
  const day = (reps: number[], weight = 80, rpe = 8) => reps.map((r) => ({ date: DAY, exercise: 'squat', weight, reps: r, rpe }));
  assert.equal(suggestNext(squat, []).weight, null);
  assert.equal(suggestNext(squat, day([8, 8, 8])).weight, 85);
  assert.equal(suggestNext(squat, day([8, 7, 6])).weight, 80);
  assert.ok(suggestNext(squat, day([5, 4, 3])).weight! < 80);
  assert.equal(suggestNext(squat, day([8, 8, 8], 80, 10)).weight, 80);
  assert.equal(Math.round(e1rm(100, 6)), 120);
});
