import type { FitnessDay } from '../../shared/types.ts';
import { addDays, daysBetween } from '../dates.ts';

const CTL_DECAY = 1 - Math.exp(-1 / 42);
const ATL_DECAY = 1 - Math.exp(-1 / 7);

/**
 * Forma (CTL, 42 dni), zmęczenie (ATL, 7 dni) i świeżość (TSB).
 * TSB dnia liczy się ze stanu z poprzedniego wieczoru, czyli mówi, z czym zaczynasz dzień.
 */
export function fitnessSeries(loads: Map<string, number>, from: string, to: string): FitnessDay[] {
  const out: FitnessDay[] = [];
  let ctl = 0;
  let atl = 0;
  const days = daysBetween(from, to);
  for (let i = 0; i <= days; i++) {
    const date = addDays(from, i);
    const load = loads.get(date) ?? 0;
    const tsb = ctl - atl;
    ctl += (load - ctl) * CTL_DECAY;
    atl += (load - atl) * ATL_DECAY;
    out.push({ date, load, ctl, atl, tsb });
  }
  return out;
}
