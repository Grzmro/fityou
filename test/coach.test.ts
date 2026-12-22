import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Goal, Physio, ZoneSport } from '../shared/types.ts';
import { zonesFor } from '../server/analysis/hr.ts';
import { trainingPaces } from '../server/analysis/efforts.ts';
import { phaseFor, planWeek, type PlanContext } from '../server/coach/plan.ts';
import { adviseToday, computeReadiness } from '../server/coach/readiness.ts';
import { e1rm, EXERCISES, suggestNext } from '../server/coach/strength.ts';
import { addDays, weekday, weekIndex } from '../server/dates.ts';
import type { WellnessRow } from '../server/store.ts';

const physio = (sport: ZoneSport): Physio => ({ sport, lthr: 172, lthrEstimated: false, lthrSource: '', lthrDate: null, lt1: null, lt2: null, hrMax: 192, hrMaxSource: '', hrRest: 50, hrRestSource: '', version: 1, zones: zonesFor(sport, 172, 192) });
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

const DAY = '2026-12-20';
const nights = (hrv: number, last = hrv): WellnessRow[] => Array.from({ length: 40 }, (_, i) => ({ date: addDays(DAY, i - 39), source: 'polar', hrv: i >= 38 ? last : hrv + (i % 5) - 2, sleepS: 7.8 * 3600 }));

test('gotowość: norma na zielono, spadek HRV obniża ocenę', () => {
  const ok = computeReadiness({ date: DAY, wellness: nights(60), checkin: null, tsb: -5 });
  const low = computeReadiness({ date: DAY, wellness: nights(60, 40), checkin: null, tsb: -5 });
  assert.equal(ok.level, 'green');
  assert.ok(low.score! < ok.score! - 15, `${low.score} vs ${ok.score}`);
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
