import type { Goal } from '../../shared/types.ts';

export interface Exercise {
  id: string;
  name: string;
  /** 'time' = sekundy zamiast powtórzeń */
  kind: 'weight' | 'body' | 'time';
  sets: number;
  reps: [number, number];
  step: number;
  cue: string;
  /** Skoki: liczy się jakość odbicia, więc nie ma progresji. */
  jump?: boolean;
}

const EX = (id: string, name: string, kind: Exercise['kind'], sets: number, reps: [number, number], step: number, cue: string): Exercise => ({ id, name, kind, sets, reps, step, cue });

export const EXERCISES: Record<string, Exercise> = Object.fromEntries(
  [
    EX('squat', 'Przysiad ze sztangą', 'weight', 3, [5, 8], 5, 'Kolana w linii stóp, ciężar na środku stopy.'),
    EX('bench', 'Wyciskanie leżąc', 'weight', 3, [5, 8], 2.5, 'Łopatki ściągnięte, sztanga do dolnej części klatki.'),
    EX('row', 'Wiosłowanie sztangą', 'weight', 3, [6, 10], 2.5, 'Plecy proste, ciągnij łokciami do bioder.'),
    EX('rdl', 'Martwy ciąg rumuński', 'weight', 3, [6, 10], 5, 'Biodra w tył, lekko ugięte kolana.'),
    EX('deadlift', 'Martwy ciąg', 'weight', 3, [3, 6], 5, 'Napnij brzuch przed oderwaniem sztangi.'),
    EX('ohp', 'Wyciskanie nad głowę', 'weight', 3, [5, 8], 2.5, 'Żebra w dół, bez odchylania pleców.'),
    EX('pullup', 'Podciąganie lub ściąganie drążka', 'weight', 3, [5, 10], 2.5, 'Zacznij ruch od łopatek.'),
    EX('split', 'Przysiad bułgarski', 'weight', 3, [6, 10], 2, 'Pionowy tułów, kontroluj opuszczanie.'),
    EX('hipthrust', 'Hip thrust', 'weight', 3, [8, 12], 5, 'Pauza na górze, broda przy klatce.'),
    EX('calf', 'Wspięcia na palce', 'weight', 3, [10, 15], 5, 'Pełny zakres, wolno w dół.'),
    EX('plank', 'Deska', 'time', 3, [30, 60], 0, 'Napięte pośladki, bez zapadania bioder.'),
    EX('sideplank', 'Deska bokiem', 'time', 2, [20, 45], 0, 'Biodra wysoko, ciało w linii.'),
    EX('goblet', 'Przysiad z hantlem', 'weight', 3, [8, 12], 2, 'Hantel przy klatce, łokcie między kolanami.'),
    EX('pushup', 'Pompki', 'body', 3, [8, 20], 0, 'Ciało w jednej linii, łokcie około 45°.'),
    EX('dbrow', 'Wiosłowanie hantlem', 'weight', 3, [8, 12], 2, 'Bez skręcania tułowia.'),
    EX('dbrdl', 'Martwy ciąg rumuński z hantlami', 'weight', 3, [8, 12], 2, 'Hantle blisko nóg, biodra w tył.'),
    EX('dbpress', 'Wyciskanie hantli nad głowę', 'weight', 3, [8, 12], 2, 'Stój stabilnie, brzuch napięty.'),
    EX('lunge', 'Wykroki', 'weight', 3, [8, 12], 2, 'Długi krok, kolano nad stopą.'),
    EX('bridge', 'Most biodrowy jednonóż', 'body', 3, [8, 15], 0, 'Biodra poziomo przez cały ruch.'),
    { ...EX('pogo', 'Podskoki na sztywnych kostkach', 'body', 3, [6, 10], 0, 'Na początku, po rozgrzewce. Krótki kontakt z podłożem. Pomiń przy bólu łydki, ścięgna lub kolana.'), jump: true },
  ].map((e) => [e.id, e]),
);

export const TEMPLATES: Record<string, { name: string; exercises: string[] }> = {
  'gym-A': { name: 'Siła A · przysiad i wyciskanie', exercises: ['squat', 'bench', 'row', 'rdl', 'calf', 'plank'] },
  'gym-B': { name: 'Siła B · martwy ciąg i drążek', exercises: ['deadlift', 'ohp', 'pullup', 'split', 'hipthrust', 'sideplank'] },
  'home-A': { name: 'Siła A · dom', exercises: ['goblet', 'pushup', 'dbrow', 'dbrdl', 'calf', 'plank'] },
  'home-B': { name: 'Siła B · dom', exercises: ['lunge', 'dbpress', 'dbrow', 'bridge', 'pushup', 'sideplank'] },
};

/** Zakresy odpowiadające około 80% maksimum przy 2 powtórzeniach zapasu. */
const HEAVY: Record<string, [number, number]> = { squat: [4, 6], deadlift: [3, 5], split: [5, 8], calf: [6, 10] };

/**
 * Ćwiczenia szablonu pod cel. Biegaczom ekonomię poprawia ciężka siła i skoki,
 * a lżejsze serie na wiele powtórzeń już nie; początkujący najpierw uczą się ruchu.
 */
export function exercisesFor(template: string, goal: Goal): Exercise[] {
  const list = TEMPLATES[template].exercises.map((e) => EXERCISES[e]);
  const runner = goal.mainSport === 'run' && (goal.type === 'race' || goal.type === 'fitness') && goal.level !== 'beginner';
  if (!runner) return list;
  return [EXERCISES.pogo, ...list.map((e) => (template.startsWith('gym') && HEAVY[e.id] ? { ...e, reps: HEAVY[e.id] } : e))];
}

export interface LoggedSet {
  date: string;
  exercise: string;
  weight: number;
  reps: number;
  rpe: number | null;
}

/** Szacowany ciężar maksymalny (Epley). */
export const e1rm = (weight: number, reps: number) => (reps <= 1 ? weight : weight * (1 + reps / 30));

export interface Suggestion {
  weight: number | null;
  reps: string;
  reason: string;
}

/** Podwójna progresja: najpierw dobijasz do górnej granicy powtórzeń, dopiero potem rośnie ciężar. */
export function suggestNext(ex: Exercise, history: LoggedSet[]): Suggestion {
  const [lo, hi] = ex.reps;
  const unit = ex.kind === 'time' ? ' s' : '';
  const range = `${lo}–${hi}${unit}`;
  if (ex.jump) return { weight: 0, reps: range, reason: 'Liczy się sprężystość. Nie dokładaj powtórzeń ani ciężaru.' };
  if (!history.length) {
    return { weight: null, reps: range, reason: ex.kind === 'weight' ? 'Pierwszy raz: dobierz ciężar, przy którym zostają 2–3 powtórzenia zapasu.' : 'Pierwszy raz: skończ z lekkim zapasem.' };
  }
  const dates = [...new Set(history.map((s) => s.date))].sort();
  const lastDate = dates[dates.length - 1];
  const last = history.filter((s) => s.date === lastDate);
  const top = Math.max(...last.map((s) => s.weight));
  const work = last.filter((s) => s.weight === top);
  const minReps = Math.min(...work.map((s) => s.reps));
  const maxRpe = Math.max(...work.map((s) => s.rpe ?? 8));
  const heavy = maxRpe >= 9.5;

  if (ex.kind !== 'weight') {
    if (minReps >= hi) return { weight: 0, reps: `${hi}+${unit}`, reason: 'Górna granica zaliczona. Dodaj obciążenie albo trudniejszy wariant.' };
    return { weight: 0, reps: `${Math.min(hi, minReps + (ex.kind === 'time' ? 5 : 1))}${unit}`, reason: `Ostatnio najsłabsza seria: ${minReps}${unit}.` };
  }
  if (minReps >= hi && !heavy && work.length >= Math.min(2, ex.sets)) return { weight: top + ex.step, reps: range, reason: `Wszystkie serie po ${hi}+ przy ${fmt(top)} kg, więc dokładasz ${fmt(ex.step)} kg.` };
  if (minReps < lo) {
    const down = Math.max(0, Math.round((top * 0.93) / 1.25) * 1.25);
    return { weight: down, reps: range, reason: `Ostatnio tylko ${minReps} powt. Zejdź do ${fmt(down)} kg i odbuduj zakres.` };
  }
  return { weight: top, reps: minReps + 1 >= hi ? String(hi) : `${minReps + 1}–${hi}`, reason: heavy ? 'Ostatnio było na granicy. Zostań przy tym ciężarze.' : `Ten sam ciężar, dołóż powtórzenie (ostatnio min. ${minReps}).` };
}

const fmt = (x: number) => String(Math.round(x * 100) / 100).replace('.', ',');
