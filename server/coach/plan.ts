import type { Goal, Physio, PlanSession, SessionType, Sport, ZoneSport } from '../../shared/types.ts';
import type { Paces } from '../analysis/efforts.ts';
import { addDays, daysBetween, weekIndex } from '../dates.ts';
import { TEMPLATES } from './strength.ts';

export type Draft = Omit<PlanSession, 'id' | 'status' | 'activityId'>;
export type Phase = 'baza' | 'budowa' | 'szczyt' | 'taper' | 'regeneracja';

export interface PlanContext {
  monday: string;
  goal: Goal;
  equipment: 'gym' | 'home';
  /** Średnie tygodniowe obciążenie z ostatnich 28 dni. */
  recentLoad: number;
  /** Najdłuższy trening z 30 dni, w minutach. */
  longest: Partial<Record<Sport, number>>;
  physio: Record<ZoneSport, Physio>;
  paces: Paces | null;
}

export interface WeekPlan {
  phase: Phase;
  targetLoad: number;
  why: string;
  sessions: Draft[];
}

/** Obciążenie na godzinę dla typowego przebiegu sesji (100 = godzina na progu). */
const RATE: Record<SessionType, number> = { easy: 50, long: 52, strides: 52, tempo: 70, threshold: 76, vo2: 78, race: 95, strength: 40, mobility: 5, rest: 0 };
const SHARE: Partial<Record<SessionType, number>> = { long: 1.6, tempo: 1.15, threshold: 1.15, vo2: 1.1, strides: 0.9, easy: 0.8 };
const START_LOAD = { beginner: 110, intermediate: 210, advanced: 360 };
const CYCLE = [1.03, 1.08, 1.12, 0.7];

const LIMITS: Record<ZoneSport, Record<'easy' | 'quality' | 'long', [number, number]>> = {
  run: { easy: [20, 70], quality: [35, 75], long: [35, 150] },
  ride: { easy: [30, 120], quality: [45, 100], long: [60, 240] },
  swim: { easy: [25, 60], quality: [30, 60], long: [35, 80] },
};

export function phaseFor(goal: Goal, monday: string): Phase {
  const recovery = weekIndex(monday) % 4 === 3;
  if (goal.type === 'race' && goal.raceDate && goal.raceDate >= monday) {
    const weeks = Math.floor(daysBetween(monday, goal.raceDate) / 7);
    if (weeks <= ((goal.raceDistanceKm ?? 10) >= 21 ? 1 : 0)) return 'taper';
    if (recovery) return 'regeneracja';
    return weeks <= 5 ? 'szczyt' : weeks <= 12 ? 'budowa' : 'baza';
  }
  if (recovery) return 'regeneracja';
  return Math.floor(weekIndex(monday) / 4) % 2 ? 'budowa' : 'baza';
}

export function planWeek(ctx: PlanContext): WeekPlan {
  const { goal, monday } = ctx;
  const phase = phaseFor(goal, monday);
  const raceDay = goal.type === 'race' && goal.raceDate && daysBetween(monday, goal.raceDate) >= 0 && daysBetween(monday, goal.raceDate) < 7 ? daysBetween(monday, goal.raceDate) : null;

  const floor = START_LOAD[goal.level] * 0.7;
  const base = Math.max(ctx.recentLoad, floor);
  const factor = phase === 'taper' ? (raceDay != null ? 0.45 : 0.7) : CYCLE[weekIndex(monday) % 4];
  const targetLoad = Math.round(Math.min(base * factor, goal.maxHours * 55));

  const roles = assignDays(goal, phase, raceDay);
  const strengthLoad = roles.filter((r) => r.strength).length * RATE.strength * 0.75;
  const endurance = roles.filter((r) => r.type && r.type !== 'race');
  const enduranceLoad = Math.max(targetLoad - strengthLoad, 0.5 * targetLoad);
  const shares = endurance.reduce((a, r) => a + SHARE[r.type!]!, 0);

  const sessions: Draft[] = [];
  let letter = weekIndex(monday) % 2;
  for (const r of roles) {
    const date = addDays(monday, r.day);
    if (r.type === 'race') sessions.push(raceSession(date, goal));
    else if (r.type) {
      const minutes = clampMinutes(ctx, r.type, r.sport, ((enduranceLoad * SHARE[r.type]!) / shares / RATE[r.type]) * 60);
      sessions.push(enduranceSession(ctx, date, r.type, r.sport, minutes));
    }
    if (r.strength) {
      const template = `${ctx.equipment}-${letter++ % 2 ? 'B' : 'A'}`;
      sessions.push({
        date, sport: 'strength', type: 'strength', template,
        title: TEMPLATES[template].name,
        description: r.type ? 'Po treningu wytrzymałościowym albo z przerwą minimum 6 godzin. Zostaw 2 powtórzenia zapasu.' : 'Pełny trening całego ciała. Zostaw 1–2 powtórzenia zapasu w każdej serii.',
        durationMin: 45, targetLoad: Math.round(RATE.strength * 0.75),
      });
    }
    if (r.mobility) sessions.push({ date, sport: 'mobility', type: 'mobility', title: 'Mobilność', description: 'Biodra, kostki, odcinek piersiowy. Po 2 serie na każdą partię, bez bólu.', durationMin: 15, targetLoad: 1, template: null });
  }
  return { phase, targetLoad, why: explain(phase, targetLoad, ctx, raceDay), sessions };
}

interface Role {
  day: number;
  type: SessionType | null;
  sport: Sport;
  strength: boolean;
  mobility: boolean;
}

function qualityTypes(goal: Goal, phase: Phase, enduranceDays: number): SessionType[] {
  const max = enduranceDays >= 4 ? 2 : enduranceDays >= 2 ? 1 : 0;
  if (goal.level === 'beginner') return max ? [phase === 'budowa' || phase === 'szczyt' ? 'tempo' : 'strides'] : [];
  const short = (goal.raceDistanceKm ?? 10) <= 10;
  const byPhase: Record<Phase, SessionType[]> = {
    baza: ['tempo'],
    budowa: ['threshold', 'vo2'],
    szczyt: short ? ['vo2', 'threshold'] : ['threshold', 'tempo'],
    taper: ['strides'],
    regeneracja: ['strides'],
  };
  const list = goal.type === 'weight' || goal.type === 'strength' ? byPhase[phase].slice(0, 1) : byPhase[phase];
  return list.slice(0, max);
}

/** Rozkłada role po dniach tak, żeby mocne sesje dzielił co najmniej jeden lżejszy dzień. */
export function assignDays(goal: Goal, phase: Phase, raceDay: number | null): Role[] {
  let days = [...new Set(goal.days)].filter((d) => d >= 0 && d < 7).sort((a, b) => a - b);
  if (raceDay != null) days = days.filter((d) => d < raceDay - 1);
  const strengthWanted = raceDay != null ? 0 : Math.min(goal.strengthPerWeek, days.length, 4);
  const separate = goal.type === 'strength' ? Math.min(strengthWanted, Math.max(1, days.length - 1)) : Math.max(0, Math.min(strengthWanted, days.length - 4));
  const enduranceDays = days.length - separate;
  const hasLong = raceDay == null && enduranceDays >= 2;
  const quality = qualityTypes(goal, phase, enduranceDays);
  const longDay = days.includes(goal.longDay) ? goal.longDay : days[days.length - 1];

  type Slot = SessionType | 'S';
  const pool: Slot[] = [...quality, ...Array<Slot>(separate).fill('S')];
  const free = hasLong ? days.filter((d) => d !== longDay) : days;
  while (pool.length < free.length) pool.push('easy');
  const weight = (s: Slot) => (s === 'S' ? 0.6 : s === 'easy' || s === 'strides' ? 0 : 1);

  let best: Slot[] = pool.slice(0, free.length);
  let bestCost = Infinity;
  const seen = new Set<string>();
  const visit = (chosen: Slot[], rest: Slot[]) => {
    if (chosen.length === free.length) {
      const key = chosen.join();
      if (seen.has(key)) return;
      seen.add(key);
      const hard = free.map((d, i) => ({ d, w: weight(chosen[i]) }));
      if (hasLong) hard.push({ d: longDay, w: 1.2 });
      let cost = 0;
      for (let i = 0; i < hard.length; i++) {
        for (let j = i + 1; j < hard.length; j++) {
          const gap = Math.abs(hard[i].d - hard[j].d);
          const near = Math.min(gap, 7 - gap);
          cost += hard[i].w * hard[j].w * (near === 1 ? 10 : near === 2 ? 2 : 0);
        }
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = chosen;
      }
      return;
    }
    const tried = new Set<Slot>();
    rest.forEach((s, i) => {
      if (tried.has(s)) return;
      tried.add(s);
      visit([...chosen, s], rest.filter((_, k) => k !== i));
    });
  };
  visit([], pool.slice(0, free.length));

  const cross = goal.otherSports.filter((s): s is Sport => s !== goal.mainSport && ['run', 'ride', 'swim', 'walk'].includes(s));
  const roles: Role[] = days.map((day) => {
    const slot: Slot = hasLong && day === longDay ? 'long' : best[free.indexOf(day)];
    return { day, type: slot === 'S' ? null : slot, sport: goal.mainSport, strength: slot === 'S', mobility: false };
  });

  const easy = roles.filter((r) => r.type === 'easy');
  easy.forEach((r, i) => {
    if (cross.length && (i % 2 === 1 || (easy.length === 1 && enduranceDays >= 4))) r.sport = cross[Math.floor(i / 2) % cross.length];
  });

  // Pozostałe sesje siłowe dołącza do dni, po których nie czeka mocny trening.
  let left = strengthWanted - separate;
  const isHard = (d: number) => roles.some((r) => r.day === d % 7 && r.type != null && weight(r.type) > 0);
  const cost = (r: Role) => (isHard(r.day + 1) ? 3 : 0) + (r.type === 'long' ? 4 : 0) + (r.type && weight(r.type) > 0 ? 1 : 0);
  while (left-- > 0) {
    const taken = roles.filter((r) => r.strength).map((r) => r.day);
    const gapCost = (r: Role) => (taken.some((d) => Math.min(Math.abs(d - r.day), 7 - Math.abs(d - r.day)) < 2) ? 5 : 0);
    const next = roles.filter((r) => !r.strength).sort((a, b) => cost(a) + gapCost(a) - cost(b) - gapCost(b))[0];
    if (next) next.strength = true;
  }
  if (goal.otherSports.includes('mobility')) {
    roles.filter((r) => !r.strength && r.type !== 'long').slice(0, 2).forEach((r) => (r.mobility = true));
  }
  if (raceDay != null) {
    if (raceDay > 0) roles.push({ day: raceDay - 1, type: 'strides', sport: goal.mainSport, strength: false, mobility: false });
    roles.push({ day: raceDay, type: 'race', sport: goal.mainSport, strength: false, mobility: false });
  }
  return roles;
}

function clampMinutes(ctx: PlanContext, type: SessionType, sport: Sport, minutes: number): number {
  const kind = type === 'long' ? 'long' : type === 'easy' || type === 'strides' ? 'easy' : 'quality';
  const [lo, hi] = LIMITS[(['run', 'ride', 'swim'].includes(sport) ? sport : 'run') as ZoneSport][kind];
  let top = hi;
  // Skok pojedynczego treningu ponad 10% względem ostatnich 30 dni podnosi ryzyko kontuzji.
  const longest = ctx.longest[sport];
  if (type === 'long') top = Math.min(hi, longest && longest >= 30 ? longest * 1.1 : lo + 15);
  if (ctx.goal.level === 'beginner' && kind === 'easy') top = Math.min(top, 45);
  return Math.round(Math.min(Math.max(minutes, lo), Math.max(lo, top)) / 5) * 5;
}

const pace = (s: number) => {
  const r = Math.round(s);
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
};

function reps(minutes: number, rep: number, rest: number, maxWork: number): number {
  return Math.max(2, Math.min(Math.floor((minutes - 25 + rest) / (rep + rest)), Math.floor(maxWork / rep)));
}

function enduranceSession(ctx: PlanContext, date: string, type: SessionType, sport: Sport, minutes: number): Draft {
  const zs = (['ride', 'swim'].includes(sport) ? sport : 'run') as ZoneSport;
  const p = ctx.physio[zs];
  const z = (n: number) => (n === 1 ? `Z1 (do ${p.zones[0].hi} bpm)` : `Z${n} (${p.zones[n - 1].lo}–${p.zones[n - 1].hi} bpm)`);
  const runPaces = sport === 'run' ? ctx.paces : null;
  const at = (s?: number) => (s ? `, tempo ok. ${pace(s - 4)}–${pace(s + 4)}/km` : '');
  const easyCap = p.lt1 ? `poniżej ${p.lt1} bpm (Twój LT1)` : `w Z1–Z2, do ${p.zones[1].hi} bpm`;
  const easyPace = runPaces ? `, zwykle ${pace(runPaces.easy[0])}–${pace(runPaces.easy[1])}/km` : '';
  const noun = { run: 'Bieg', ride: 'Rower', swim: 'Pływanie', walk: 'Marsz' }[sport as 'run' | 'ride' | 'swim' | 'walk'] ?? 'Trening';
  const warm = 'Rozgrzewka 15 min spokojnie';
  const cool = 'schłodzenie 10 min';
  let title = '';
  let description = '';
  switch (type) {
    case 'long':
      title = `${noun} długi`;
      description = `Całość ${easyCap}${easyPace}. Masz móc rozmawiać pełnymi zdaniami.${minutes >= 75 ? ' Zabierz picie i 30–60 g węglowodanów na godzinę.' : ''}`;
      break;
    case 'tempo': {
      const block = Math.round(Math.min(40, Math.max(15, minutes - 25)) / 5) * 5;
      title = `${noun}: tempo`;
      description = `${warm}, ${block} min ciągiem w ${z(3)}${at(runPaces?.marathon)}, ${cool}. Wysiłek kontrolowany, nie wyścig.`;
      break;
    }
    case 'threshold': {
      const n = reps(minutes, 8, 2, 32);
      title = `${noun}: próg ${n} × 8 min`;
      description = `${warm}, ${n} × 8 min w ${z(4)}${at(runPaces?.threshold)}, przerwy 2 min bardzo spokojnie, ${cool}. Ostatnie powtórzenie tak samo równe jak pierwsze.`;
      break;
    }
    case 'vo2': {
      const n = Math.max(3, reps(minutes, 3, 2, 18));
      title = `${noun}: VO₂max ${n} × 3 min`;
      description = `${warm}, ${n} × 3 min mocno, docelowo ${z(5)}${at(runPaces?.interval)}, przerwy 2 min spokojnie, ${cool}. Tętno dogania wysiłek dopiero pod koniec powtórzenia, więc na początku pilnuj tempa.`;
      break;
    }
    case 'strides':
      title = `${noun} z przebieżkami`;
      description = `Spokojnie ${easyCap}, pod koniec 6 × 20 s szybko i luźno, z pełnym odpoczynkiem między nimi.`;
      break;
    default:
      title = `${noun} spokojny`.replace('Pływanie spokojny', 'Pływanie spokojne');
      description = sport === 'walk' ? 'Szybki marsz, swobodny oddech.' : `Całość ${easyCap}${easyPace}. Jeśli tętno ucieka, zwolnij.`;
  }
  if (type === 'long' && sport === 'swim') title = 'Pływanie długie';
  return { date, sport, type, title, description, durationMin: minutes, targetLoad: Math.round((RATE[type] * minutes) / 60), template: null };
}

function raceSession(date: string, goal: Goal): Draft {
  const km = goal.raceDistanceKm ?? 10;
  const minutes = Math.round(km * (goal.mainSport === 'ride' ? 2 : goal.mainSport === 'swim' ? 22 : 5.5));
  return { date, sport: goal.mainSport, type: 'race', title: `Start: ${String(km).replace('.', ',')} km`, description: 'Zacznij odrobinę wolniej niż tempo docelowe i przyspieszaj w drugiej połowie. Nic nowego w butach, jedzeniu ani stroju.', durationMin: minutes, targetLoad: Math.round((RATE.race * minutes) / 60), template: null };
}

function explain(phase: Phase, target: number, ctx: PlanContext, raceDay: number | null): string {
  const recent = Math.round(ctx.recentLoad);
  const compare = recent > 0 ? ` Ostatnie 4 tygodnie to średnio ${recent}.` : ' Nie mam jeszcze historii treningów, więc startuję ostrożnie.';
  const text: Record<Phase, string> = {
    baza: 'Budujemy bazę: dużo spokojnej objętości i jeden umiarkowany akcent.',
    budowa: 'Faza budowy: akcenty na progu i VO₂max, reszta spokojnie.',
    szczyt: 'Szczyt przygotowań: akcenty zbliżone do wysiłku startowego.',
    taper: raceDay != null ? 'Tydzień startowy: mało objętości, cała świeżość na zawody.' : 'Taper: schodzimy z objętości, zostawiamy odrobinę szybkości.',
    regeneracja: 'Tydzień lżejszy. Tu organizm przyswaja to, co zrobiły trzy poprzednie.',
  };
  return `${text[phase]} Cel tygodnia: ${target} pkt obciążenia.${compare}`;
}
