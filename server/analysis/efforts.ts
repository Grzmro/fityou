import type { Sport } from '../../shared/types.ts';
import type { Grid } from './series.ts';

export interface Effort {
  kind: 'distance' | 'power';
  /** metry albo sekundy */
  target: number;
  /** sekundy albo waty */
  value: number;
  startS: number;
}

export const RUN_DISTANCES = [400, 1000, 1609.34, 3000, 5000, 10_000, 15_000, 21_097.5, 42_195];
const SWIM_DISTANCES = [100, 400, 1000, 1500, 3000];
const RIDE_DISTANCES = [10_000, 20_000, 40_000, 90_000, 100_000];
const POWER_SECONDS = [5, 60, 300, 1200, 3600];

/** Średnia prędkość powyżej tej granicy to błąd GPS, a nie rekord. */
const MAX_SPEED: Partial<Record<Sport, number>> = { run: 9, swim: 2.3, ride: 20 };

export function bestEfforts(sport: Sport, g: Grid): Effort[] {
  const out: Effort[] = [];
  const targets = sport === 'run' ? RUN_DISTANCES : sport === 'swim' ? SWIM_DISTANCES : sport === 'ride' ? RIDE_DISTANCES : [];
  const maxSpeed = MAX_SPEED[sport] ?? Infinity;
  if (g.dist && targets.length) {
    const d: number[] = [];
    let last = 0;
    for (let i = 0; i < g.n; i++) {
      const x = g.dist[i];
      if (x != null && x > last) last = x;
      d.push(last);
    }
    for (const target of targets) {
      if (d[d.length - 1] - d[0] < target) continue;
      let best = Infinity;
      let at = 0;
      let a = 0;
      for (let b = 1; b < d.length; b++) {
        while (d[b] - d[a + 1] >= target) a++;
        const covered = d[b] - d[a];
        if (covered < target) continue;
        // Siatka ma krok 1 s, więc czas skaluje się do dokładnego dystansu.
        const time = ((b - a) * target) / covered;
        if (time < best && target / time <= maxSpeed) {
          best = time;
          at = a;
        }
      }
      if (best < Infinity) out.push({ kind: 'distance', target, value: best, startS: at });
    }
  }
  if (g.watts && sport === 'ride') {
    const prefix = [0];
    for (const w of g.watts) prefix.push(prefix[prefix.length - 1] + (w ?? 0));
    for (const secs of POWER_SECONDS) {
      if (g.n < secs) continue;
      let best = 0;
      let at = 0;
      for (let i = secs; i < prefix.length; i++) {
        const avg = (prefix[i] - prefix[i - secs]) / secs;
        if (avg > best) {
          best = avg;
          at = i - secs;
        }
      }
      if (best > 0) out.push({ kind: 'power', target: secs, value: best, startS: at });
    }
  }
  return out;
}

const vo2AtSpeed = (mPerMin: number) => -4.6 + 0.182258 * mPerMin + 0.000104 * mPerMin ** 2;
const sustainable = (min: number) => 0.8 + 0.1894393 * Math.exp(-0.012778 * min) + 0.2989558 * Math.exp(-0.1932605 * min);

/** VDOT Danielsa z wyniku na dystansie. */
export function vdot(meters: number, seconds: number): number {
  const min = seconds / 60;
  return vo2AtSpeed(meters / min) / sustainable(min);
}

export function predictSeconds(v: number, meters: number): number {
  let lo = meters / 10;
  let hi = meters / 0.8;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (vdot(meters, mid) > v) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Maraton z krótszego wyniku i kilometrażu: Vickers i Vertosick 2016 (2303 biegaczy amatorów).
 * Sam przelicznik z krótszych biegów jest dla wielu osób zbyt optymistyczny, bo nie widzi objętości.
 */
export function predictMarathon(meters: number, seconds: number, kmPerWeek: number): number {
  const riegel = 42_195 / (seconds * (42_195 / meters) ** 1.07);
  return 42_195 / (0.16018617 + 0.83076202 * riegel + 0.06423826 * (kmPerWeek / 16.09344));
}

/** Tempo w s/km przy danym ułamku VDOT. */
export function paceAt(v: number, fraction: number): number {
  const target = v * fraction + 4.6;
  const speed = (-0.182258 + Math.sqrt(0.182258 ** 2 + 4 * 0.000104 * target)) / (2 * 0.000104);
  return 60_000 / speed;
}

export interface Paces {
  easy: [number, number];
  marathon: number;
  threshold: number;
  interval: number;
}

export function trainingPaces(v: number): Paces {
  return { easy: [paceAt(v, 0.7), paceAt(v, 0.6)], marathon: paceAt(v, 0.82), threshold: paceAt(v, 0.88), interval: paceAt(v, 0.98) };
}
