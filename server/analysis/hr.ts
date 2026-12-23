import type { ActivityRow, Num, Sport, Zone, ZoneSport } from '../../shared/types.ts';

/** Dolne granice stref Z2–Z5 jako ułamek LTHR (podział Friela). */
const ZONE_FLOORS: Record<ZoneSport, [number, number, number, number]> = {
  run: [0.85, 0.9, 0.95, 1],
  ride: [0.81, 0.9, 0.94, 1],
  swim: [0.85, 0.9, 0.95, 1],
};
const ZONE_NAMES = ['Regeneracja', 'Tlenowa', 'Tempo', 'Próg', 'VO₂max'];

/** Czy LT1 leży na tyle poniżej progu, żeby dało się na nim oprzeć strefy. */
export const usableLt1 = (lt1: number | null, lthr: number): lt1 is number => lt1 != null && lt1 >= 0.65 * lthr && lt1 <= 0.97 * lthr;

/**
 * Strefy od progu. LT1 z laboratorium zastępuje stały procent na granicy Z2/Z3,
 * bo pierwszy próg wypada u różnych osób w bardzo różnym miejscu.
 */
export function zonesFor(sport: ZoneSport, lthr: number, hrMax: number, lt1: number | null = null): Zone[] {
  const [f2, f3, f4, f5] = ZONE_FLOORS[sport];
  const edges = usableLt1(lt1, lthr) ? [(lt1 * f2) / f3, lt1, lt1 + ((f4 - f3) / (f5 - f3)) * (lthr - lt1), lthr] : [f2, f3, f4, f5].map((p) => p * lthr);
  const floors = [0, ...edges.map(Math.floor)];
  return floors.map((lo, i) => ({
    n: i + 1,
    name: ZONE_NAMES[i],
    lo,
    hi: i < 4 ? floors[i + 1] - 1 : Math.max(hrMax, lo),
  }));
}

export const zoneSportOf = (sport: Sport): ZoneSport => (sport === 'ride' ? 'ride' : sport === 'swim' ? 'swim' : 'run');

export function timeInZones(hr: Num[], zones: Zone[]): number[] {
  const out = zones.map(() => 0);
  for (const x of hr) {
    if (x == null) continue;
    let z = zones.length - 1;
    while (z > 0 && x < zones[z].lo) z--;
    out[z]++;
  }
  return out;
}

export interface HrModel {
  hrRest: number;
  hrMax: number;
  lthr: number;
  sex: 'm' | 'f' | null;
}

/** TRIMP Banistera na minutę przy danym tętnie. */
function trimpRate(hr: number, m: HrModel): number {
  const reserve = Math.min(1.05, Math.max(0, (hr - m.hrRest) / Math.max(1, m.hrMax - m.hrRest)));
  return m.sex === 'f' ? reserve * 0.86 * Math.exp(1.67 * reserve) : reserve * 0.64 * Math.exp(1.92 * reserve);
}

/** Obciążenie z tętna. 100 = godzina dokładnie na progu. */
export function hrLoad(hr: Num[], m: HrModel): number {
  let trimp = 0;
  for (const x of hr) if (x != null) trimp += trimpRate(x, m) / 60;
  return (100 * trimp) / (60 * trimpRate(m.lthr, m));
}

export function hrLoadFromAverage(avgHr: number, seconds: number, m: HrModel): number {
  return (100 * trimpRate(avgHr, m) * (seconds / 60)) / (60 * trimpRate(m.lthr, m));
}

const DEFAULT_RPE: Record<Sport, number> = { run: 5, ride: 4.5, swim: 5, walk: 2.5, strength: 5, mobility: 1.5, other: 4 };

export function rpeLoad(rpe: number, seconds: number): number {
  return (seconds / 3600) * 100 * (rpe / 7.5) ** 2;
}

/** Siła zaniża tętno względem wysiłku, więc odczucie ma tam pierwszeństwo. */
export function activityLoad(
  a: Pick<ActivityRow, 'sport' | 'durationS' | 'movingS' | 'avgHr' | 'rpe'>,
  hr: Num[] | null,
  m: HrModel,
): { load: number; method: 'hr' | 'rpe' | 'estimate' } {
  const seconds = a.movingS ?? a.durationS;
  if (a.sport === 'strength' && a.rpe != null) return { load: rpeLoad(a.rpe, seconds), method: 'rpe' };
  const covered = hr ? hr.reduce<number>((n, x) => n + (x != null ? 1 : 0), 0) : 0;
  if (hr && covered >= 0.6 * seconds) return { load: hrLoad(hr, m), method: 'hr' };
  if (a.avgHr) return { load: hrLoadFromAverage(a.avgHr, seconds, m), method: 'hr' };
  if (a.rpe != null) return { load: rpeLoad(a.rpe, seconds), method: 'rpe' };
  return { load: rpeLoad(DEFAULT_RPE[a.sport], seconds), method: 'estimate' };
}
