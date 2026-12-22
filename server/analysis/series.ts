import type { Num, Streams } from '../../shared/types.ts';

/** Kanały sprowadzone do równej siatki 1 s, indeks = sekunda od startu. */
export interface Grid {
  n: number;
  hr: Num[] | null;
  speed: Num[] | null;
  dist: Num[] | null;
  watts: Num[] | null;
}

const MAX_SECONDS = 48 * 3600;
/** Dłuższa przerwa między próbkami to pauza, nie brak odczytu. */
const MAX_HOLD_S = 15;

function hold(t: number[], v: Num[], n: number): Num[] {
  const out: Num[] = new Array(n).fill(null);
  for (let k = 0; k < t.length; k++) {
    const from = Math.round(t[k]);
    const next = k + 1 < t.length ? Math.round(t[k + 1]) : from + 1;
    const to = next - from > MAX_HOLD_S ? from + 1 : next;
    for (let i = Math.max(0, from); i < to && i < n; i++) out[i] = v[k];
  }
  return out;
}

function interpolate(t: number[], v: Num[], n: number): Num[] {
  const out: Num[] = new Array(n).fill(null);
  let prev = -1;
  for (let k = 0; k < t.length; k++) {
    const y = v[k];
    if (y == null) continue;
    const i = Math.round(t[k]);
    if (i < 0 || i >= n) continue;
    if (prev >= 0 && i > prev) {
      const y0 = out[prev]!;
      for (let j = prev + 1; j <= i; j++) out[j] = y0 + ((y - y0) * (j - prev)) / (i - prev);
    } else if (prev < 0) out[i] = y;
    prev = i;
  }
  return out;
}

export function resample(s: Streams): Grid {
  const last = s.t.length ? s.t[s.t.length - 1] : 0;
  const n = Math.min(MAX_SECONDS, Math.max(0, Math.round(last) + 1));
  const has = (v?: Num[]) => v?.some((x) => x != null);
  const dist = has(s.dist) ? interpolate(s.t, s.dist!, n) : null;
  let speed = has(s.speed) ? hold(s.t, s.speed!, n) : null;
  if (!speed && dist) {
    speed = dist.map((d, i) => {
      const a = dist[Math.max(0, i - 5)];
      const span = Math.min(5, i);
      return d == null || a == null || span === 0 ? null : (d - a) / span;
    });
  }
  return {
    n,
    hr: has(s.hr) ? hold(s.t, s.hr!, n).map((x) => (x != null && x >= 30 && x <= 230 ? x : null)) : null,
    speed,
    dist,
    watts: has(s.watts) ? hold(s.t, s.watts!, n) : null,
  };
}

export function mean(v: Num[], from = 0, to = v.length): number | null {
  let sum = 0;
  let count = 0;
  for (let i = from; i < to; i++) {
    const x = v[i];
    if (x != null) {
      sum += x;
      count++;
    }
  }
  return count ? sum / count : null;
}

export function stdev(v: number[]): number {
  if (v.length < 2) return 0;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
}

export function median(v: number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Średnia krocząca wyśrodkowana, pomija braki. */
export function smooth(v: Num[], window: number): Num[] {
  const half = Math.floor(window / 2);
  const out: Num[] = new Array(v.length).fill(null);
  let sum = 0;
  let count = 0;
  const add = (i: number, sign: 1 | -1) => {
    if (i < 0 || i >= v.length) return;
    const x = v[i];
    if (x != null) {
      sum += sign * x;
      count += sign;
    }
  };
  for (let i = 0; i < half; i++) add(i, 1);
  for (let i = 0; i < v.length; i++) {
    add(i + half, 1);
    add(i - half - 1, -1);
    out[i] = count > 0 ? sum / count : null;
  }
  return out;
}

const RAD = Math.PI / 180;
export function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const a =
    Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lng2 - lng1) * RAD) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Suma podbiegów z progiem 3 m, żeby szum wysokości nie dodawał metrów. */
export function elevationGain(alt: Num[]): number | null {
  let ref: number | null = null;
  let gain = 0;
  for (const a of smooth(alt, 9)) {
    if (a == null) continue;
    if (ref == null || a < ref) ref = a;
    else if (a - ref >= 3) {
      gain += a - ref;
      ref = a;
    }
  }
  return ref == null ? null : gain;
}
