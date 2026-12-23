import type { ZoneSport } from '../../shared/types.ts';
import { mean, smooth, stdev, type Grid } from './series.ts';

export interface ThresholdFinding {
  kind: 'LTHR' | 'LT1' | 'LT2';
  value: number | null;
  method: 'PROG_30_MIN' | 'DFA_ALPHA1';
  quality: number;
  status: 'pending' | 'rejected';
  reason: string;
}

const pl = (x: number, digits: number) => x.toFixed(digits).replace('.', ',');

const WINDOW = 1800;
const TAIL = 1200;
const MAX_HR_SD = 5.5;
const MAX_PACE_CV: Record<ZoneSport, number> = { run: 0.1, ride: 0.25, swim: 0.15 };

/**
 * Szuka najmocniejszych 30 minut ciągłego wysiłku i bierze średnie tętno z ostatnich 20.
 * Zwraca null, gdy trening w ogóle nie był blisko progu, żeby nie zaśmiecać kolejki.
 */
export function detectLthr(sport: ZoneSport, g: Grid, hrMax: number, currentLthr: number, confirmed = false): ThresholdFinding | null {
  if (!g.hr || g.n < WINDOW) return null;
  const hr = smooth(g.hr, 15);
  const sum = [0];
  const cnt = [0];
  for (const x of hr) {
    sum.push(sum[sum.length - 1] + (x ?? 0));
    cnt.push(cnt[cnt.length - 1] + (x == null ? 0 : 1));
  }
  let start = -1;
  let best = 0;
  for (let i = 0; i + WINDOW <= g.n; i += 5) {
    const c = cnt[i + WINDOW] - cnt[i];
    if (c < 0.9 * WINDOW) continue;
    const avg = (sum[i + WINDOW] - sum[i]) / c;
    if (avg > best) {
      best = avg;
      start = i;
    }
  }
  if (start < 0) return null;
  const from = start + WINDOW - TAIL;
  const to = start + WINDOW;
  const value = Math.round(mean(hr, from, to)!);
  // Szacowany próg bywa zawyżony, więc wtedy pokazuje też niższe wysiłki; potwierdzony wystarcza jako granica.
  if (value < (confirmed ? currentLthr - 10 : Math.min(0.82 * hrMax, currentLthr - 6))) return null;

  const tail = hr.slice(from, to).filter((x): x is number => x != null);
  const sd = stdev(tail);
  const reject = (reason: string): ThresholdFinding => ({ kind: 'LTHR', value, method: 'PROG_30_MIN', quality: 100, status: 'rejected', reason });

  if (oscillations(tail) >= 4) return { ...reject('Tętno faluje jak przy interwałach'), value: null };
  if (sd > MAX_HR_SD) return reject(`Niestabilne tętno (SD ${pl(sd, 1)} > ${pl(MAX_HR_SD, 1)} bpm)`);

  let cv = 0;
  if (g.speed) {
    const speed = smooth(g.speed, 30).slice(from, to).map((x) => x ?? 0);
    const stops = countStops(g.speed.slice(from, to).map((x) => x ?? 0));
    if (stops > 2) return { ...reject(`Za dużo przerw (${stops})`), value: null };
    const m = speed.reduce((a, b) => a + b, 0) / speed.length;
    cv = m > 0 ? stdev(speed) / m : 0;
    if (cv > MAX_PACE_CV[sport]) return reject(`Nierówne tempo (CV ${(cv * 100).toFixed(0)}%)`);
  }
  if (value < currentLthr - 4) return reject(`Wysiłek poniżej obecnego progu (${value} < ${currentLthr} bpm)`);

  const quality = Math.round(Math.max(50, 100 - 6 * sd - 100 * cv));
  return { kind: 'LTHR', value, method: 'PROG_30_MIN', quality, status: 'pending', reason: 'Równe 30 minut blisko progu. Potwierdź, jeśli to był mocny, ciągły wysiłek.' };
}

function oscillations(hr: number[]): number {
  const trend = smooth(hr, 600);
  let state = 0;
  let turns = 0;
  hr.forEach((x, i) => {
    const d = x - (trend[i] ?? x);
    const next = d > 4 ? 1 : d < -4 ? -1 : state;
    if (next !== state && state !== 0) turns++;
    state = next;
  });
  return turns;
}

function countStops(speed: number[]): number {
  let stops = 0;
  let still = 0;
  for (const v of speed) {
    if (v < 0.4) {
      if (++still === 10) stops++;
    } else still = 0;
  }
  return stops;
}

const DFA_WINDOW_MS = 120_000;
const DFA_STEP_MS = 20_000;
const MAX_ARTIFACTS = 0.03;
/** Granice zgodności z laboratorium u pojedynczej osoby, w bpm. */
export const DFA_MARGIN = 12;
/** Błąd standardowy tętna progowego z testu 30 minut u biegaczy, w bpm. */
export const TEST_MARGIN = 8;

/**
 * Progi z odstępów RR opaski: DFA α1 = 0,75 przypada blisko progu tlenowego (LT1),
 * a 0,5 blisko beztlenowego (LT2). Wymaga treningu, który przechodzi przez oba zakresy.
 * Liczy się tylko pierwsze narastanie: po zmęczeniu α1 spada przy niższym tętnie i zaniża próg o kilkanaście uderzeń.
 */
export function detectFromRr(rr: number[]): ThresholdFinding[] {
  const points = firstRise(dfaPoints(rr)).filter((p) => p.a1 >= 0.4 && p.a1 <= 1.1);
  if (points.length < 12) return [];
  const fit = regress(points.map((p) => p.hr), points.map((p) => p.a1));
  if (!fit || fit.slope >= 0 || fit.r2 < 0.5) return [];
  const hrs = points.map((p) => p.hr);
  const lo = Math.min(...hrs) - 3;
  const hi = Math.max(...hrs) + 3;
  const quality = Math.round(fit.r2 * 100);
  const out: ThresholdFinding[] = [];
  for (const [kind, level] of [['LT1', 0.75], ['LT2', 0.5]] as const) {
    const hr = Math.round((level - fit.intercept) / fit.slope);
    if (hr < lo || hr > hi) continue;
    out.push({ kind, value: hr, method: 'DFA_ALPHA1', quality, status: 'pending', reason: `Zmienność rytmu z opaski: α1 = ${pl(level, level === 0.5 ? 1 : 2)} przy ${hr} bpm (R² ${pl(fit.r2, 2)}). Od laboratorium może się różnić o ok. ${DFA_MARGIN} bpm.` });
  }
  return out;
}

/** Punkty do szczytu tętna, o ile wysiłek faktycznie narastał. Interwały i równe biegi odpadają. */
function firstRise(points: DfaPoint[]): DfaPoint[] {
  if (points.length < 12) return [];
  const peak = points.reduce((best, p, i) => (p.hr > points[best].hr ? i : best), 0);
  const rise = points.slice(0, peak + 1);
  const trend = regress(rise.map((p) => p.t), rise.map((p) => p.hr));
  return trend && trend.slope > 0 && trend.r2 >= 0.6 ? rise : [];
}

interface DfaPoint {
  t: number;
  hr: number;
  a1: number;
}

export function dfaPoints(rr: number[]): DfaPoint[] {
  const time = [0];
  for (const x of rr) time.push(time[time.length - 1] + x);
  const out: DfaPoint[] = [];
  let a = 0;
  let b = 0;
  for (let from = 0; from + DFA_WINDOW_MS <= time[time.length - 1]; from += DFA_STEP_MS) {
    while (time[a] < from) a++;
    while (b < rr.length && time[b + 1] <= from + DFA_WINDOW_MS) b++;
    const clean = cleanRr(rr.slice(a, b));
    if (!clean) continue;
    const a1 = dfaAlpha1(clean);
    if (a1 != null) out.push({ t: from / 1000, hr: 60_000 / (clean.reduce((x, y) => x + y, 0) / clean.length), a1 });
  }
  return out;
}

/** Odrzuca okno, gdy ponad 3% uderzeń wygląda na artefakty; pojedyncze zastępuje medianą sąsiadów. */
function cleanRr(rr: number[]): number[] | null {
  if (rr.length < 100) return null;
  let bad = 0;
  const out = rr.map((x, i) => {
    const near = rr.slice(Math.max(0, i - 5), i + 6).sort((p, q) => p - q);
    const m = near[near.length >> 1];
    if (x < 250 || x > 2000 || Math.abs(x - m) > 0.2 * m) {
      bad++;
      return m;
    }
    return x;
  });
  return bad / rr.length > MAX_ARTIFACTS ? null : out;
}

export function dfaAlpha1(rr: number[]): number | null {
  const avg = rr.reduce((a, b) => a + b, 0) / rr.length;
  const y: number[] = [];
  let acc = 0;
  for (const x of rr) y.push((acc += x - avg));
  const xs: number[] = [];
  const ys: number[] = [];
  for (let scale = 4; scale <= 16; scale++) {
    const boxes = Math.floor(y.length / scale);
    let sq = 0;
    for (let k = 0; k < boxes; k++) sq += residual(y, k * scale, scale);
    const f = Math.sqrt(sq / (boxes * scale));
    if (f > 0) {
      xs.push(Math.log(scale));
      ys.push(Math.log(f));
    }
  }
  return xs.length < 8 ? null : (regress(xs, ys)?.slope ?? null);
}

function residual(y: number[], from: number, n: number): number {
  const mx = (n - 1) / 2;
  let my = 0;
  for (let i = 0; i < n; i++) my += y[from + i];
  my /= n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (i - mx) * (y[from + i] - my);
    sxx += (i - mx) ** 2;
  }
  const slope = sxy / sxx;
  let sq = 0;
  for (let i = 0; i < n; i++) sq += (y[from + i] - my - slope * (i - mx)) ** 2;
  return sq;
}

export function regress(x: number[], y: number[]): { slope: number; intercept: number; r2: number } | null {
  const n = x.length;
  if (n < 2) return null;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return null;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: (sxy * sxy) / (sxx * syy) };
}
