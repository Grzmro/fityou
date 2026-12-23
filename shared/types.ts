export type Sport = 'run' | 'ride' | 'swim' | 'walk' | 'strength' | 'mobility' | 'other';
export type ZoneSport = 'run' | 'ride' | 'swim';
export type Source = 'intervals' | 'huawei' | 'polar' | 'strava' | 'file' | 'manual' | 'demo';
export type Num = number | null;

export const SPORT_LABEL: Record<Sport, string> = {
  run: 'Bieg',
  ride: 'Rower',
  swim: 'Pływanie',
  walk: 'Marsz',
  strength: 'Siła',
  mobility: 'Mobilność',
  other: 'Inne',
};

export const SOURCE_LABEL: Record<Source, string> = {
  intervals: 'intervals.icu',
  huawei: 'Huawei',
  polar: 'Polar',
  strava: 'Strava',
  file: 'Plik',
  manual: 'Ręcznie',
  demo: 'Przykład',
};

/** Czas w sekundach od startu; kanały mają tę samą długość co `t`. */
export interface Streams {
  t: number[];
  hr?: Num[];
  /** m/s */
  speed?: Num[];
  /** metry, narastająco */
  dist?: Num[];
  alt?: Num[];
  cad?: Num[];
  watts?: Num[];
  lat?: Num[];
  lng?: Num[];
  /** Odstępy między uderzeniami serca w ms (tylko opaska). */
  rr?: number[];
}

export interface Zone {
  n: number;
  name: string;
  lo: number;
  hi: number;
}

export interface Goal {
  type: 'race' | 'fitness' | 'weight' | 'strength';
  mainSport: ZoneSport;
  otherSports: Sport[];
  raceDistanceKm: number | null;
  raceDate: string | null;
  /** 0 = poniedziałek … 6 = niedziela */
  days: number[];
  longDay: number;
  strengthPerWeek: number;
  maxHours: number;
  level: 'beginner' | 'intermediate' | 'advanced';
}

export interface Profile {
  sex: 'm' | 'f' | null;
  birthYear: number | null;
  weightKg: number | null;
  hrMax: number | null;
  hrRest: number | null;
  equipment: 'gym' | 'home';
  aiEnabled: boolean;
  goalSet: boolean;
  goal: Goal;
}

export interface Physio {
  sport: ZoneSport;
  lthr: number;
  lthrEstimated: boolean;
  lthrSource: string;
  lthrDate: string | null;
  /** Typowy błąd metody w bpm; null dla laboratorium i dla szacunku bez pomiaru. */
  lthrMargin: number | null;
  /** LT1 z laboratorium wyznacza górę Z2; z opaski jest tylko orientacją. */
  lt1InZones: boolean;
  lt1: number | null;
  lt2: number | null;
  hrMax: number;
  hrMaxSource: string;
  hrRest: number;
  hrRestSource: string;
  version: number;
  zones: Zone[];
}

export interface ActivityRow {
  id: number;
  source: Source;
  origin: string | null;
  sport: Sport;
  name: string;
  startMs: number;
  startLocal: string;
  durationS: number;
  movingS: number | null;
  distanceM: number | null;
  elevGainM: number | null;
  avgHr: number | null;
  maxHr: number | null;
  calories: number | null;
  avgPower: number | null;
  rpe: number | null;
  notes: string | null;
  load: number | null;
  loadMethod: 'hr' | 'rpe' | 'estimate' | null;
  hrFrom: number | null;
  device: string | null;
}

export interface ActivityAnalysis {
  zoneSeconds: number[] | null;
  /** Spadek wydajności tempo/tętno w drugiej połowie, w procentach. */
  decoupling: number | null;
  /** Metry na minutę na jedno uderzenie serca. */
  efficiency: number | null;
  hrPeak: number | null;
  strapVsWatch: { meanAbsDiff: number; lagS: number } | null;
}

export type ObservationStatus = 'pending' | 'accepted' | 'rejected' | 'superseded';
export interface Observation {
  id: number;
  sport: ZoneSport;
  date: string;
  kind: 'LTHR' | 'LT1' | 'LT2';
  value: number | null;
  method: string;
  quality: number | null;
  status: ObservationStatus;
  reason: string;
  activityId: number | null;
}

export type SessionType = 'easy' | 'long' | 'tempo' | 'threshold' | 'vo2' | 'race' | 'strides' | 'strength' | 'mobility' | 'rest';
export interface PlanSession {
  id: number;
  date: string;
  sport: Sport;
  type: SessionType;
  title: string;
  description: string;
  durationMin: number;
  targetLoad: number;
  status: 'planned' | 'done' | 'missed' | 'skipped';
  activityId: number | null;
  template: string | null;
}

export interface ReadinessPart {
  key: string;
  label: string;
  score: number;
  detail: string;
}
export interface Readiness {
  score: number | null;
  level: 'green' | 'amber' | 'red' | 'unknown';
  headline: string;
  parts: ReadinessPart[];
}

export interface Checkin {
  date: string;
  sleep: number;
  energy: number;
  soreness: number;
  stress: number;
  pain: boolean;
  note: string | null;
}

export interface FitnessDay {
  date: string;
  load: number;
  ctl: number;
  atl: number;
  tsb: number;
}

export interface Insight {
  tone: 'good' | 'info' | 'warn';
  title: string;
  text: string;
}
