import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestEfforts, paceAt, predictMarathon, predictSeconds, vdot } from '../server/analysis/efforts.ts';
import { fitnessSeries } from '../server/analysis/fitness.ts';
import { activityLoad, hrLoad, timeInZones, zonesFor } from '../server/analysis/hr.ts';
import { elevationGain, resample } from '../server/analysis/series.ts';
import { detectFromRr, detectLthr, dfaAlpha1 } from '../server/analysis/threshold.ts';
import { effort, near } from './helpers.ts';

const model = { hrRest: 50, hrMax: 190, lthr: 170, sex: 'm' as const };

test('strefy biegowe z LTHR 177 zgadzają się z podziałem Friela', () => {
  const z = zonesFor('run', 177, 197);
  assert.deepEqual(z.map((x) => [x.lo, x.hi]), [[0, 149], [150, 158], [159, 167], [168, 176], [177, 197]]);
});

test('godzina na progu daje 100 punktów, a spokojna wyraźnie mniej', () => {
  assert.ok(near(hrLoad(new Array(3600).fill(170), model), 100, 0.1));
  const easy = hrLoad(new Array(3600).fill(135), model);
  assert.ok(easy > 35 && easy < 60, `spokojna godzina: ${easy}`);
});

test('LT1 z laboratorium wyznacza górę Z2, a wartość bez sensu jest pomijana', () => {
  const z = zonesFor('run', 170, 190, 140);
  assert.equal(z[1].hi, 139);
  assert.equal(z[2].lo, 140);
  assert.equal(z[4].lo, 170);
  assert.ok(z.every((x, i) => x.hi > x.lo && (i === 0 || x.lo === z[i - 1].hi + 1)));
  assert.deepEqual(zonesFor('run', 170, 190, 169), zonesFor('run', 170, 190));
});

test('maraton: ten sam wynik na 10 km, a kilometraż zmienia prognozę', () => {
  const at = (km: number) => predictMarathon(10_000, 45 * 60, km) / 60;
  assert.ok(at(30) > at(60) && at(60) > at(90));
  // Ręcznie: Riegel k = 1,07 daje 3,3512 m/s; przy 40 km/tydz. wychodzi 3,1039 m/s.
  assert.ok(near(at(40), 42_195 / 3.1039 / 60, 1), String(at(40)));
});

test('czas w strefach pomija braki odczytu', () => {
  const z = zonesFor('run', 170, 190);
  assert.deepEqual(timeInZones([100, null, 150, 175, 175], z), [1, 1, 0, 0, 2]);
});

test('siła liczy się z RPE, a brak danych jest oznaczony jako szacunek', () => {
  const a = { sport: 'strength' as const, durationS: 3600, movingS: null, avgHr: 110, rpe: 7.5 };
  assert.deepEqual(activityLoad(a, null, model), { load: 100, method: 'rpe' });
  assert.equal(activityLoad({ ...a, sport: 'run', avgHr: null, rpe: null }, null, model).method, 'estimate');
});

test('luka w nagraniu to pauza, nie przeciągnięte tętno', () => {
  const g = resample({ t: [0, 5, 300], hr: [120, 125, 130] });
  assert.equal(g.hr![3], 120);
  assert.equal(g.hr![100], null);
  assert.equal(g.hr![300], 130);
});

test('stałe obciążenie zbiega: forma do 63% po 42 dniach, zmęczenie szybciej', () => {
  const loads = new Map(Array.from({ length: 60 }, (_, i) => [new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), 100]));
  const f = fitnessSeries(loads, '2026-01-01', '2026-02-11');
  assert.equal(f.length, 42);
  assert.ok(near(f.at(-1)!.ctl, 63.2, 0.2));
  assert.ok(f.at(-1)!.atl > 99);
  assert.ok(f.at(-1)!.tsb < -30);
});

test('najlepszy odcinek znajduje szybki kilometr w środku biegu', () => {
  const s = effort([[10, 140, 2.5], [5, 175, 4], [10, 140, 2.5]]);
  const best = bestEfforts('run', resample(s));
  assert.ok(near(best.find((e) => e.target === 1000)!.value, 250, 1.5));
  assert.equal(best.find((e) => e.target === 5000), undefined);
});

test('skok GPS nie tworzy rekordu', () => {
  const s = effort([[20, 150, 3]]);
  s.dist = s.dist!.map((d, i) => (i > 600 ? d! + 5000 : d));
  const km = bestEfforts('run', resample(s)).find((e) => e.target === 1000)!;
  assert.ok(km.value > 111, `kilometr w ${km.value} s`);
});

test('VDOT zgadza się z tablicami Danielsa', () => {
  assert.ok(near(vdot(5000, 19 * 60 + 57), 50, 0.2));
  assert.ok(near(predictSeconds(50, 10_000), 41 * 60 + 21, 8));
  assert.ok(near(paceAt(50, 0.88), 255, 6));
});

test('równe 30 minut na progu trafia do zatwierdzenia', () => {
  const f = detectLthr('run', resample(effort([[12, 135, 2.6], [32, 174, 3.6], [8, 130, 2.4]])), 195, 172);
  assert.equal(f?.status, 'pending');
  assert.ok(near(f!.value!, 174, 1));
});

test('interwały są odrzucone z powodem, a spokojny bieg nie zaśmieca kolejki', () => {
  const reps = Array.from({ length: 6 }, (): [number, number, number][] => [[4, 180, 3.8], [2, 150, 2]]).flat();
  const f = detectLthr('run', resample(effort([[10, 135, 2.6], ...reps])), 195, 172);
  assert.equal(f?.status, 'rejected');
  assert.match(f!.reason, /interwał/);
  assert.equal(detectLthr('run', resample(effort([[60, 140, 2.7]])), 195, 172), null);
});

test('DFA α1: biały szum około 0,5, błądzenie losowe około 1,5', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const white = Array.from({ length: 4000 }, () => 500 + 20 * rnd());
  assert.ok(near(dfaAlpha1(white)!, 0.5, 0.12), String(dfaAlpha1(white)));
  let x = 500;
  const walk = Array.from({ length: 4000 }, () => (x += 4 * rnd()));
  assert.ok(near(dfaAlpha1(walk)!, 1.5, 0.15), String(dfaAlpha1(walk)));
});

/** Odstępy RR, w których α1 maleje z tętnem; `shift` udaje zmęczenie: ten sam spadek przy niższym tętnie. */
function rrFor(blocks: [min: number, hr: number, shift?: number][]): number[] {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const out: number[] = [];
  let slow = 0;
  let prev = 0;
  let from = blocks[0][1];
  for (const [min, to, shift = 0] of blocks) {
    for (let ms = 0; ms < min * 60_000; ms += out[out.length - 1]) {
      const hr = from + ((to - from) * ms) / (min * 60_000);
      const share = Math.min(1, Math.max(0, (178 - shift - hr) / 65));
      slow = 0.9 * slow + 8 * rnd() * share;
      const white = 5 * rnd();
      out.push(60_000 / hr + slow + white - 0.5 * prev * (1 - share));
      prev = white;
    }
    from = to;
  }
  return out;
}

test('progi z opaski: tylko pierwsze narastanie, bez interwałów', () => {
  const ramp: [number, number][] = [120, 132, 142, 150, 158, 165, 171, 177].map((hr) => [5, hr]);
  const fresh = detectFromRr(rrFor(ramp));
  assert.ok(fresh.some((f) => f.kind === 'LT1'), JSON.stringify(fresh));
  assert.match(fresh[0].reason, /12 bpm/);
  const tired = detectFromRr(rrFor([...ramp, [5, 110, 12], ...ramp.slice(1, 7).map(([m, hr]): [number, number, number] => [m, hr, 12])]));
  assert.deepEqual(tired.map((f) => f.value), fresh.map((f) => f.value));
  const intervals = Array.from({ length: 8 }, (): [number, number][] => [[3, 172], [3, 135]]).flat();
  assert.deepEqual(detectFromRr(rrFor([[10, 130], ...intervals])), []);
});

test('za krótki zapis RR nie daje progów', () => assert.deepEqual(detectFromRr(new Array(200).fill(600)), []));

test('szum wysokości nie dodaje przewyższenia', () => {
  assert.equal(elevationGain(Array.from({ length: 500 }, (_, i) => 100 + (i % 2))), 0);
  assert.ok(near(elevationGain(Array.from({ length: 200 }, (_, i) => i))!, 195, 6));
});
