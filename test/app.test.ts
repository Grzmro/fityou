import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createApi } from '../server/api.ts';
import { maintainPlan } from '../server/coach/service.ts';
import { addDays, mondayOf, today } from '../server/dates.ts';
import { openDb, type DB } from '../server/db.ts';
import type { ParsedActivity } from '../server/parsers/types.ts';
import { alignLag, ingest, mergedStreams } from '../server/pipeline.ts';
import { getActivity, getPhysio, listActivities, saveWellness } from '../server/store.ts';
import { effort } from './helpers.ts';

let db: DB;
let api: ReturnType<typeof createApi>;
beforeEach(() => {
  db = openDb(':memory:');
  api = createApi(db, { redirectUri: 'http://localhost:8080/api/polar/callback', demo: false });
});
const call = async (method: string, path: string, json?: unknown, headers: Record<string, string> = {}) => {
  const res = await api.request(`http://localhost:8080${path}`, { method, headers: { host: 'localhost:8080', 'Content-Type': 'application/json', ...headers }, body: json === undefined ? undefined : JSON.stringify(json) });
  return { status: res.status, body: (await res.json()) as any };
};

const at = (daysAgo: number, hour = 9) => new Date(`${addDays(today(), -daysAgo)}T${String(hour).padStart(2, '0')}:00:00`).getTime();
const run = (daysAgo: number, x: Partial<ParsedActivity> = {}): ParsedActivity => ({ source: 'intervals', sourceId: `w${daysAgo}`, origin: 'HUAWEI', sport: 'run', startMs: at(daysAgo), durationS: 2400, distanceM: 6720, streams: effort([[40, 145, 2.8]]), ...x });
const PROFILE = { sex: 'm', birthYear: 1995, weightKg: '', hrMax: '', hrRest: '', equipment: 'gym', aiEnabled: false, goal: { type: 'fitness', mainSport: 'run', otherSports: ['ride'], days: [0, 1, 2, 3, 4, 5, 6], longDay: 6, strengthPerWeek: 2, maxHours: 7, level: 'intermediate' } };

test('zegarek i opaska dają jedną pozycję: dystans z zegarka, tętno z opaski', () => {
  const strap = effort([[40, 152, 0]]);
  ingest(db, [run(1)]);
  ingest(db, [{ source: 'polar', sourceId: 'p1', origin: 'POLAR', sport: 'other', startMs: at(1) + 20_000, durationS: 2380, streams: { t: strap.t, hr: strap.hr } }]);
  const list = listActivities(db);
  assert.equal(list.length, 1);
  assert.equal(list[0].source, 'intervals');
  assert.equal(list[0].distanceM, 6720);
  assert.ok(Math.abs(list[0].avgHr! - 152) < 1, String(list[0].avgHr));
  assert.ok(mergedStreams(db, list[0].id)!.strapVsWatch!.meanAbsDiff > 5);
});

test('kolejność importu nie zmienia wyniku scalania', () => {
  const strap = effort([[40, 152, 0]]);
  ingest(db, [{ source: 'polar', sourceId: 'p1', sport: 'run', startMs: at(1) + 20_000, durationS: 2380, streams: { t: strap.t, hr: strap.hr } }]);
  ingest(db, [run(1)]);
  assert.equal(listActivities(db).length, 1);
  assert.equal(listActivities(db)[0].source, 'intervals');
});

test('dwa różne biegi tego samego dnia zostają osobno', () => {
  ingest(db, [run(1), run(1, { sourceId: 'x', startMs: at(1, 18) })]);
  assert.equal(listActivities(db).length, 2);
});

test('przesunięcie zegarów urządzeń jest wykrywane', () => {
  const wave = Array.from({ length: 1800 }, (_, i) => 140 + 20 * Math.sin(i / 90));
  assert.equal(alignLag(wave.slice(0, 1700), [...new Array(12).fill(null), ...wave], 0).lagS, 12);
});

test('ponowna synchronizacja nie dubluje i nie kasuje notatek, a usunięty trening nie wraca', async () => {
  ingest(db, [run(1)]);
  const id = listActivities(db)[0].id;
  await call('PATCH', `/activities/${id}`, { rpe: 6, notes: 'ciężkie nogi' });
  assert.deepEqual(ingest(db, [run(1)]), { added: 0, updated: 1, merged: 0 });
  assert.equal(getActivity(db, id)!.notes, 'ciężkie nogi');
  assert.equal(getActivity(db, id)!.rpe, 6);
  await call('DELETE', `/activities/${id}`);
  ingest(db, [run(1)]);
  assert.equal(listActivities(db).length, 0);
});

test('próg: wykryty → zatwierdzony → strefy i obciążenia przeliczone', async () => {
  ingest(db, [run(3, { sourceId: 'prog', durationS: 3000, streams: effort([[10, 135, 2.6], [32, 176, 3.6], [8, 130, 2.4]]) })]);
  const { body } = await call('GET', '/zones?sport=run');
  assert.equal(body.physio.lthrEstimated, true);
  const o = body.observations.find((x: any) => x.kind === 'LTHR');
  assert.equal(o.status, 'pending');
  const before = listActivities(db)[0].load;
  assert.equal((await call('POST', `/observations/${o.id}/accept`)).status, 200);
  assert.equal(getPhysio(db, 'run').lthr, o.value);
  assert.notEqual(listActivities(db)[0].load, before);
  await call('POST', '/observations', { sport: 'run', kind: 'LTHR', value: 171 });
  assert.equal(getPhysio(db, 'run').lthr, 171);
  const rows = (await call('GET', '/zones?sport=run')).body.observations;
  assert.equal(rows.filter((x: any) => x.status === 'accepted').length, 1);
});

test('LT1 z laboratorium przesuwa Z2, a próg z opaski ustępuje testowi', async () => {
  const before = getPhysio(db, 'run');
  await call('POST', '/observations', { sport: 'run', kind: 'LT1', value: 140 });
  let p = getPhysio(db, 'run');
  assert.equal(p.zones[1].hi, 139);
  assert.equal(p.lt1InZones, true);
  const strap = db.prepare(`INSERT INTO observations (sport, date, kind, value, method, status, reason) VALUES ('run', ?, ?, ?, 'DFA_ALPHA1', 'accepted', '')`);
  strap.run(today(), 'LT1', 120);
  strap.run(today(), 'LT2', 165);
  p = getPhysio(db, 'run');
  assert.equal(p.zones[1].hi, 139, 'LT1 z opaski nie rusza stref');
  assert.deepEqual([p.lthr, p.lthrMargin, p.lthrEstimated], [165, 12, true]);
  assert.notEqual(p.lthr, before.lthr);
  await call('POST', '/observations', { sport: 'run', kind: 'LTHR', value: 172 });
  p = getPhysio(db, 'run');
  assert.deepEqual([p.lthr, p.lthrMargin, p.lthrEstimated], [172, null, false]);
});

test('bieg dłuższy o ponad 10% daje ostrzeżenie, nawet gdy po nim był krótszy', async () => {
  const long = (days: number, km: number) => run(days, { sourceId: `r${days}`, distanceM: km * 1000, streams: undefined });
  ingest(db, [long(20, 10), long(15, 8), long(10, 9), long(4, 11.5), long(1, 5)]);
  const jump = async () => (await call('GET', '/overview')).body.insights.find((x: any) => x.title === 'Skok długości biegu');
  assert.match((await jump()).text, /15%/);
});

test('odrzucony próg nie wraca do kolejki po przeliczeniu', async () => {
  ingest(db, [run(3, { sourceId: 'prog', durationS: 3000, streams: effort([[10, 135, 2.6], [32, 176, 3.6], [8, 130, 2.4]]) })]);
  const id = (await call('GET', '/zones?sport=run')).body.observations[0].id;
  await call('POST', `/observations/${id}/reject`);
  await call('POST', '/zones/recompute');
  assert.equal((await call('GET', '/zones?sport=run')).body.observations[0].status, 'rejected');
});

test('profil układa plan na dwa tygodnie, a trening odhacza sesję', async () => {
  assert.equal((await call('PUT', '/profile', PROFILE)).status, 200);
  const { body: plan } = await call('GET', '/plan');
  const mine = plan.sessions.filter((s: any) => s.date === today());
  assert.ok(mine.length > 0);
  assert.ok((await call('GET', `/plan?week=${addDays(mondayOf(today()), 7)}`)).body.sessions.length > 5);
  const s = mine[0];
  ingest(db, [{ source: 'intervals', sourceId: 'dzis', sport: s.sport, startMs: at(0, 0) + 60_000, durationS: s.durationMin * 60 }]);
  const after = (await call('GET', '/plan')).body.sessions.find((x: any) => x.id === s.id);
  assert.equal(after.status, 'done');
  const count = plan.sessions.length;
  await call('POST', '/plan/generate', { week: today() });
  assert.equal((await call('GET', '/plan')).body.sessions.length, count, 'ponowne układanie nie dubluje sesji');
});

test('miniona sesja jest oznaczona jako nieodbyta', async () => {
  await call('PUT', '/profile', PROFILE);
  db.prepare(`INSERT INTO plan_sessions (date, sport, type, title, description, duration_min, target_load) VALUES (?, 'run', 'easy', 'x', 'x', 30, 20)`).run(addDays(today(), -10));
  maintainPlan(db);
  assert.equal((db.prepare('SELECT status FROM plan_sessions WHERE date = ?').get(addDays(today(), -10)) as any).status, 'missed');
});

test('serie siłowe tworzą trening i podpowiedź na następny raz', async () => {
  const sets = [1, 2, 3].map(() => ({ exercise: 'squat', weight: '80', reps: '8' }));
  const { body, status } = await call('POST', '/strength', { template: 'gym-A', durationMin: '50', rpe: 7, sets });
  assert.equal(status, 200);
  assert.equal((await call('GET', `/activities/${body.id}`)).body.sets.length, 3);
  assert.equal((await call('GET', '/strength')).body.templates[0].exercises.find((e: any) => e.id === 'squat').suggestion.weight, 85);
});

test('wszystkie widoki działają na pustej bazie i z danymi', async () => {
  const paths = ['/overview', '/activities', '/records', '/zones?sport=swim', '/fitness', '/profile', '/plan', '/strength', '/sources', '/chat'];
  for (const p of paths) assert.equal((await call('GET', p)).status, 200, p);
  ingest(db, Array.from({ length: 12 }, (_, i) => run(i * 3 + 1)));
  saveWellness(db, { date: today(), source: 'polar', hrv: 60 });
  for (const p of [...paths, `/activities/${listActivities(db)[0].id}`]) assert.equal((await call('GET', p)).status, 200, p);
});

test('obce strony i złe dane są odrzucane', async () => {
  assert.equal((await call('GET', '/profile', undefined, { host: 'zly.example' })).status, 403);
  assert.equal((await call('POST', '/sync', {}, { origin: 'https://zly.example' })).status, 403);
  assert.equal((await call('PUT', '/profile', { ...PROFILE, goal: { ...PROFILE.goal, days: [] } })).status, 400);
  assert.equal((await call('PUT', '/profile', { ...PROFILE, goal: { ...PROFILE.goal, type: 'race', raceDate: '2020-01-01', raceDistanceKm: 10 } })).status, 400);
  assert.equal((await call('POST', '/chat', { question: 'x' })).status, 400, 'bez zgody nic nie wychodzi do AI');
  assert.equal((await call('GET', '/nic')).status, 404);
});

test('sport poprawiony ręcznie przetrwa kolejną synchronizację', async () => {
  ingest(db, [run(1)]);
  const id = listActivities(db)[0].id;
  await call('PATCH', `/activities/${id}`, { sport: 'walk' });
  ingest(db, [run(1)]);
  assert.equal(getActivity(db, id)!.sport, 'walk');
});

test('nowe HRmax przelicza całą historię', () => {
  ingest(db, [run(5)]);
  const before = listActivities(db)[0].load;
  ingest(db, [run(2, { streams: effort([[20, 150, 3], [10, 203, 4]]), durationS: 1800 })]);
  assert.notEqual(listActivities(db).at(-1)!.load, before);
});

test('same spokojne biegi nie zaniżają HRmax', () => {
  ingest(db, [run(5), run(3)]);
  const p = getPhysio(db, 'run');
  assert.equal(p.hrMax, 190);
  assert.ok(listActivities(db)[0].load! < 50, String(listActivities(db)[0].load));
});

test('dwa tygodnie historii nie wystarczą, żeby ogłosić przemęczenie', async () => {
  ingest(db, Array.from({ length: 13 }, (_, i) => run(i + 1)));
  const { body } = await call('GET', '/overview');
  assert.equal(body.readiness.level, 'unknown');
  assert.ok(!body.insights.some((x: any) => x.title === 'Duże zmęczenie'));
});
