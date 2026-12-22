import type { Sport, Streams } from '../shared/types.ts';
import { addDays, mondayOf, today, weekday } from './dates.ts';
import { kvGet, kvSet, transaction, type DB } from './db.ts';
import type { ParsedActivity } from './parsers/types.ts';
import { generateWeek } from './coach/service.ts';
import { analyzeAll, ingest, observeAll } from './pipeline.ts';
import { getProfile, saveWellness, setProfile } from './store.ts';

/** Powtarzalny generator, żeby dane przykładowe za każdym razem wyglądały tak samo. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const rand = rng(20261222);
const noise = (sd: number) => sd * (rand() + rand() + rand() - 1.5) * 1.6;

interface Block {
  min: number;
  hr: number;
  speed: number;
}

function simulate(blocks: Block[], hrOffset = 0): Streams {
  const s: Required<Pick<Streams, 't' | 'hr' | 'speed' | 'dist' | 'alt' | 'lat' | 'lng'>> = { t: [], hr: [], speed: [], dist: [], alt: [], lat: [], lng: [] };
  let hr = 95;
  let dist = 0;
  let t = 0;
  let wander = 0;
  const total = blocks.reduce((a, b) => a + b.min * 60, 0);
  for (const b of blocks) {
    for (let i = 0; i < b.min * 60; i += 2) {
      wander = wander * 0.98 + noise(0.25);
      const drift = (4 * t) / Math.max(total, 3600);
      hr += (b.hr + drift + wander - hr) * 0.035;
      const v = Math.max(0.6, b.speed * (1 + noise(0.02)));
      dist += v * 2;
      const angle = (2 * Math.PI * t) / total;
      s.t.push(t);
      s.hr!.push(Math.round(hr + hrOffset + noise(0.6)));
      s.speed!.push(v);
      s.dist!.push(dist);
      s.alt!.push(118 + 14 * Math.sin(angle * 3) + 6 * Math.sin(angle * 7));
      s.lat!.push(52.2297 + 0.012 * Math.sin(angle) + 0.003 * Math.sin(angle * 5));
      s.lng!.push(21.0122 + 0.02 * Math.cos(angle) + 0.004 * Math.cos(angle * 4));
      t += 2;
    }
  }
  return s;
}

/** Odstępy RR, w których α1 maleje wraz z tętnem, tak jak w prawdziwym teście narastającym. */
function simulateRr(blocks: Block[]): number[] {
  const out: number[] = [];
  let slow = 0;
  let prev = 0;
  for (const b of blocks) {
    let ms = 0;
    while (ms < b.min * 60_000) {
      const share = Math.min(1, Math.max(0, (178 - b.hr) / 65));
      slow = 0.9 * slow + noise(3) * share;
      const white = noise(2.2);
      const rr = 60_000 / b.hr + slow + white - 0.5 * prev * (1 - share);
      prev = white;
      out.push(Math.round(rr * 10) / 10);
      ms += rr;
    }
  }
  return out;
}

export function seedDemo(db: DB): void {
  if (kvGet(db, 'demo.seed') === today()) return;
  for (const t of ['strength_sets', 'plan_sessions', 'observations', 'efforts', 'streams', 'wellness', 'checkins', 'chat', 'kv']) db.exec(`DELETE FROM ${t}`);
  db.exec('UPDATE activities SET merged_into = NULL, hr_from = NULL; DELETE FROM activities;');

  const p = getProfile(db);
  setProfile(db, { ...p, sex: 'm', birthYear: 1996, hrMax: 193, hrRest: 50, goalSet: true, goal: { ...p.goal, type: 'race', raceDistanceKm: 10, raceDate: addDays(today(), 54), days: [0, 1, 3, 5, 6], otherSports: ['ride', 'swim', 'mobility'] } });

  const now = today();
  const start = addDays(mondayOf(now), -26 * 7);
  const list: ParsedActivity[] = [];
  const add = (date: string, hour: number, sport: Sport, blocks: Block[], origin = 'HUAWEI') => {
    const startMs = new Date(`${date}T${String(hour).padStart(2, '0')}:12:00`).getTime();
    const streams = simulate(blocks);
    if (sport === 'swim') for (const k of ['alt', 'lat', 'lng'] as const) delete streams[k];
    list.push({ source: 'demo', sourceId: `${origin}-${startMs}`, origin, sport, startMs, durationS: streams.t.at(-1)! + 2, distanceM: streams.dist!.at(-1)!, device: 'Huawei Watch', streams });
    return startMs;
  };

  for (let date = start; date < now; date = addDays(date, 1)) {
    const week = Math.floor((Date.parse(date) - Date.parse(start)) / (7 * 86_400_000));
    const easyWeek = week % 4 === 3;
    const k = (0.75 + week * 0.018) * (easyWeek ? 0.7 : 1);
    const fit = 1 + week * 0.0045;
    if (rand() < 0.09) continue;
    switch (weekday(date)) {
      case 0:
        list.push({ source: 'demo', sourceId: `S-${date}`, sport: 'strength', name: 'Siła A · przysiad i wyciskanie', startMs: new Date(`${date}T18:00:00`).getTime(), durationS: 2700, avgHr: 112 });
        break;
      case 1: {
        if (easyWeek) {
          add(date, 7, 'run', [{ min: 40 * k + 10, hr: 143, speed: 2.75 * fit }]);
          break;
        }
        const reps = Array.from({ length: 4 }, () => [{ min: 6, hr: 176, speed: 3.6 * fit }, { min: 2, hr: 140, speed: 2.2 }]).flat();
        add(date, 18, 'run', [{ min: 14, hr: 142, speed: 2.7 * fit }, ...reps, { min: 9, hr: 138, speed: 2.5 }]);
        break;
      }
      case 3:
        if (week % 2) add(date, 17, 'ride', [{ min: 10, hr: 122, speed: 6.8 }, { min: 55 * k + 10, hr: 138, speed: 8.1 * fit }]);
        else add(date, 7, 'run', [{ min: 45 * k + 8, hr: 146, speed: 2.8 * fit }]);
        break;
      case 5:
        if (week % 3 === 1) add(date, 9, 'swim', [{ min: 38, hr: 134, speed: 0.72 * fit }]);
        else if (week === 9 || week === 23) add(date, 9, 'run', [{ min: 13, hr: 140, speed: 2.6 }, { min: 33, hr: week === 9 ? 173 : 176, speed: 3.62 * fit }, { min: 9, hr: 140, speed: 2.4 }]);
        else add(date, 9, 'run', [{ min: 35 * k + 8, hr: 142, speed: 2.75 * fit }]);
        break;
      case 6:
        add(date, 9, 'run', [{ min: 72 * k + 18, hr: 148, speed: 2.8 * fit }]);
        break;
    }
  }
  ingest(db, list);

  // Jeden wspólny trening zegarka i opaski, żeby było widać scalanie i analizę RR.
  const day = addDays(mondayOf(now), -4);
  const ramp: Block[] = [120, 132, 142, 150, 158, 165, 171, 177].map((hr, i) => ({ min: 6, hr, speed: 2.2 + i * 0.22 }));
  const strap = simulate(ramp);
  const startMs = new Date(`${day}T17:30:00`).getTime();
  ingest(db, [
    { source: 'demo', sourceId: `W-${startMs}`, origin: 'HUAWEI', sport: 'run', name: 'Test narastający', startMs, durationS: 2880, distanceM: strap.dist!.at(-1)!, device: 'Huawei Watch', streams: { ...strap, hr: strap.hr!.map((x, i) => (x == null ? null : Math.round(x + 3 + 4 * Math.sin(i / 60)))) } },
    { source: 'polar', sourceId: `P-${startMs}`, origin: 'POLAR', sport: 'other', startMs: startMs + 9000, durationS: 2870, device: 'Polar H10', streams: { t: strap.t, hr: strap.hr, rr: simulateRr(ramp) } },
  ]);

  const first = db.prepare(`SELECT id, value FROM observations WHERE sport = 'run' AND kind = 'LTHR' AND status = 'pending' ORDER BY date LIMIT 1`).get() as { id: number } | undefined;
  if (first) db.prepare(`UPDATE observations SET status = 'accepted', reason = 'Potwierdzone przez Ciebie' WHERE id = ?`).run(first.id);
  db.prepare(`UPDATE activities SET rpe = 7 WHERE sport = 'strength'`).run();
  analyzeAll(db);
  observeAll(db);

  transaction(db, () => {
    for (let i = 70; i >= 0; i--) {
      const date = addDays(now, -i);
      const dip = i <= 1 ? -6 : 0;
      saveWellness(db, { date, source: 'polar', hrv: 58 + 5 * Math.sin(i / 9) + noise(5) + dip });
      saveWellness(db, { date, source: 'intervals', rhr: Math.round(50 + noise(2) - dip / 3), sleepS: (7.3 + noise(0.8)) * 3600 });
    }
    const sets = db.prepare('INSERT INTO strength_sets (date, exercise, set_no, weight, reps, rpe, activity_id) VALUES (?, ?, ?, ?, ?, 8, ?)');
    const lifts: [string, number, number][] = [['squat', 70, 1.6], ['bench', 57.5, 0.9], ['row', 50, 1], ['rdl', 70, 1.8]];
    const gym = db.prepare(`SELECT id, substr(start_local, 1, 10) AS date FROM activities WHERE sport = 'strength' ORDER BY start_ms`).all() as { id: number; date: string }[];
    gym.forEach(({ id, date }, w) => {
      for (const [ex, from, inc] of lifts) for (let n = 1; n <= 3; n++) sets.run(date, ex, n, Math.round((from + inc * w) / 2.5) * 2.5, 8 - (n === 3 && w % 3 ? 1 : 0), id);
    });
  });
  const monday = mondayOf(now);
  for (const m of [monday, addDays(monday, 7)]) generateWeek(db, m);
  for (const a of db.prepare('SELECT id, sport, substr(start_local, 1, 10) AS date FROM activities WHERE start_local >= ?').all(monday) as { id: number; sport: string; date: string }[]) {
    db.prepare(`UPDATE plan_sessions SET status = 'done', activity_id = ? WHERE date = ? AND sport = ?`).run(a.id, a.date, a.sport);
  }
  kvSet(db, 'demo.seed', now);
}
