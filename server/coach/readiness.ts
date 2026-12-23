import type { Checkin, PlanSession, Readiness, ReadinessPart } from '../../shared/types.ts';
import { hrvBand } from '../../shared/hrv.ts';
import { addDays } from '../dates.ts';
import type { WellnessRow } from '../store.ts';

const clamp = (x: number) => Math.round(Math.min(100, Math.max(0, x)));
const pl = (x: number, digits = 0) => x.toFixed(digits).replace('.', ',');

interface Input {
  date: string;
  wellness: WellnessRow[];
  checkin: Checkin | null;
  /** null, gdy historia jest za krótka: forma startuje od zera i zmęczenie wygląda na większe, niż jest. */
  tsb: number | null;
}

/** Seria jednego źródła, bo nocne tętno Polara i spoczynkowe Huawei to różne pomiary. */
function series(rows: WellnessRow[], key: 'hrv' | 'rhr', date: string): { latest: number; week: number[]; base: number[] } | null {
  const sources = [...new Set(rows.map((r) => r.source))].map((s) => rows.filter((r) => r.source === s && r[key] != null && r.date <= date));
  const fresh = sources.filter((s) => s.length && s[s.length - 1].date >= addDays(date, -1)).sort((a, b) => b.length - a.length)[0];
  if (!fresh) return null;
  const weekFrom = addDays(date, -6);
  const base = fresh.filter((r) => r.date < weekFrom && r.date >= addDays(weekFrom, -28)).map((r) => r[key]!);
  if (base.length < 10) return null;
  return { latest: fresh[fresh.length - 1][key]!, week: fresh.filter((r) => r.date >= weekFrom).map((r) => r[key]!), base };
}
const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

export function computeReadiness({ date, wellness, checkin, tsb }: Input): Readiness {
  const parts: (ReadinessPart & { weight: number })[] = [];
  let hrvZ = 0;
  let rhrDiff = 0;
  let feeling: number | null = null;

  const hrv = series(wellness, 'hrv', date);
  const band = hrv && hrvBand(hrv.base);
  // Pojedyncza noc bywa przypadkowa, dlatego z normą porównuje się średnią z 7 dni.
  if (hrv && band && hrv.week.length >= 3) {
    const week = avg(hrv.week.map(Math.log));
    hrvZ = (week - band.mean) / band.sd;
    const score = hrvZ >= -0.5 ? 80 + 10 * Math.min(1, hrvZ) : Math.max(45, 64 - 20 * (-0.5 - hrvZ));
    parts.push({ key: 'hrv', label: 'HRV', weight: 0.25, score: clamp(score), detail: `średnia z 7 dni ${pl(Math.exp(week))} ms, norma ${pl(band.lo)}–${pl(band.hi)} ms` });
  }
  const rhr = series(wellness, 'rhr', date);
  if (rhr) {
    rhrDiff = rhr.latest - avg(rhr.base);
    parts.push({ key: 'rhr', label: 'Tętno spoczynkowe', weight: 0.1, score: clamp(80 - 6 * rhrDiff), detail: `${pl(rhr.latest)} bpm (${rhrDiff >= 0 ? '+' : '−'}${pl(Math.abs(rhrDiff), 1)} do normy)` });
  }
  const slept = wellness.filter((w) => w.sleepS && w.date <= date && w.date >= addDays(date, -1)).at(-1);
  if (slept) {
    const h = slept.sleepS! / 3600;
    parts.push({ key: 'sleep', label: 'Sen', weight: 0.2, score: clamp(95 - Math.max(0, 8 - h) * 20), detail: `${Math.floor(Math.round(h * 60) / 60)} h ${Math.round(h * 60) % 60} min${h <= 6 ? ' · krótko, odłóż testy i rekordy' : ''}` });
  }
  if (checkin) {
    const m = (checkin.sleep + checkin.energy + (6 - checkin.soreness) + (6 - checkin.stress)) / 4;
    feeling = ((m - 1) / 4) * 100;
    parts.push({ key: 'checkin', label: 'Samopoczucie', weight: 0.4, score: clamp(feeling), detail: checkin.pain ? 'zgłoszony ból' : `średnio ${pl(m, 1)} na 5` });
  }
  if (tsb != null) {
    parts.push({ key: 'tsb', label: 'Świeżość', weight: 0.05, score: clamp(80 + 1.75 * Math.min(10, tsb)), detail: `TSB ${tsb >= 0 ? '+' : '−'}${pl(Math.abs(tsb))}` });
  }

  if (checkin?.pain) return { score: null, level: 'red', headline: 'Zgłaszasz ból. Dziś bez treningu.', parts };
  if (!parts.length) return { score: null, level: 'unknown', headline: 'Wypełnij poranną ankietę, żebym ocenił gotowość.', parts };
  const weight = parts.reduce((a, p) => a + p.weight, 0);
  let score = clamp(parts.reduce((a, p) => a + p.weight * p.score, 0) / weight);
  // Dwa niezależne sygnały niedoregenerowania ważą więcej niż dobre samopoczucie.
  if (hrvZ <= -1 && rhrDiff >= 4) score = Math.min(score, 44);
  // HRV poniżej normy zdejmuje akcent, chyba że sam czujesz się wyraźnie dobrze.
  if (hrvZ < -0.5 && (feeling == null || feeling < 70)) score = Math.min(score, 64);
  const level = score >= 65 ? 'green' : score >= 45 ? 'amber' : 'red';
  const headline = { green: 'Organizm gotowy na zaplanowany wysiłek.', amber: 'Trenuj, ale zdejmij intensywność.', red: 'Postaw dziś na regenerację.' }[level];
  return { score, level, headline, parts };
}

const HARD = new Set(['tempo', 'threshold', 'vo2']);

export interface Advice {
  title: string;
  text: string;
  changed: boolean;
}

/** Co zrobić z dzisiejszą sesją przy danej gotowości. */
export function adviseToday(sessions: PlanSession[], r: Readiness): Advice[] {
  return sessions.filter((s) => s.status === 'planned').map((s) => {
    if (r.level === 'red') {
      if (r.score == null) return { title: `${s.title} → wolne`, text: 'Odpuść do ustąpienia bólu. Jeśli trwa dłużej niż kilka dni albo narasta, skonsultuj go z lekarzem lub fizjoterapeutą.', changed: true };
      return { title: `${s.title} → spacer albo wolne`, text: 'Najwyżej 20–30 min w Z1. Plan się od tego nie zawali, a mocny trening dziś dałby głównie zmęczenie.', changed: true };
    }
    if (r.level === 'amber' && HARD.has(s.type)) return { title: `${s.title} → spokojnie w Z2`, text: `Zrób ${Math.round((s.durationMin * 0.8) / 5) * 5} min spokojnie zamiast akcentu. Akcent wróci w kolejnym tygodniu, nie nadrabiaj go jutro.`, changed: true };
    if (r.level === 'amber' && s.type === 'long') return { title: s.title, text: `Skróć do ${Math.round((s.durationMin * 0.75) / 5) * 5} min i zostań w Z2.`, changed: true };
    if (r.level === 'amber' && s.type === 'strength') return { title: s.title, text: 'Zrób o jedną serię mniej w każdym ćwiczeniu i zostaw 3 powtórzenia zapasu.', changed: true };
    return { title: s.title, text: 'Zgodnie z planem.', changed: false };
  });
}
