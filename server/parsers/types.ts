import type { Source, Sport, Streams } from '../../shared/types.ts';

export interface ParsedActivity {
  source: Source;
  sourceId: string;
  /** Skąd naprawdę pochodzi trening, np. HUAWEI przy imporcie przez intervals.icu. */
  origin?: string | null;
  sport: Sport;
  name?: string | null;
  startMs: number;
  tzOffsetMin?: number | null;
  durationS: number;
  movingS?: number | null;
  distanceM?: number | null;
  elevGainM?: number | null;
  avgHr?: number | null;
  maxHr?: number | null;
  calories?: number | null;
  avgPower?: number | null;
  device?: string | null;
  streams?: Streams | null;
}

/** Rozpoznaje dyscyplinę z nazw używanych przez FIT, TCX, GPX, Polar, Stravę i intervals.icu. */
export function sportFrom(raw: unknown): Sport {
  const s = String(raw ?? '').toLowerCase().replace(/[\s_-]+/g, '');
  if (/swim|pływ|plyw|aquatics|openwater/.test(s)) return 'swim';
  if (/run|bieg|jog|treadmill|athletics/.test(s)) return 'run';
  if (/rid(e|ing)|cycl|bik|rower|kolar|spinning/.test(s)) return 'ride';
  if (/walk|hik|spacer|marsz|wędr|trekking/.test(s)) return 'walk';
  if (/strength|weight|siłow|silow|crossfit|gym|core|functional|circuit|workout|hiit/.test(s)) return 'strength';
  if (/yoga|joga|stretch|mobil|pilates|flexib/.test(s)) return 'mobility';
  return 'other';
}
