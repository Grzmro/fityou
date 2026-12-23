import { useState } from 'react';
import type { FitnessDay } from '../../../shared/types.ts';
import { hrvBand } from '../../../shared/hrv.ts';
import { BarChart, LineChart } from '../charts.tsx';
import { addDays, day, distanceName, clock, fmt, Link, Loading, Section, Seg, signed, Stat, useData, weekday } from '../lib.tsx';
import { freshness } from './overview.tsx';

interface FormData {
  days: FitnessDay[];
  wellness: { date: string; source: string; hrv: number | null; rhr: number | null; sleepS: number | null }[];
  zones: { date: string; zones: number[] }[];
  level: { vdot: number; from: { distance: number; seconds: number; date: string }; predictions: { km: number; seconds: number }[]; weeklyKm: number } | null;
}
const monday = (d: string) => addDays(d, -weekday(d));

export function Form() {
  const [range, setRange] = useState(180);
  const { data, error } = useData<FormData>(`/fitness?days=${range}`);
  const f = data?.days.at(-1);
  const weeks = data ? [...new Set(data.days.map((d) => monday(d.date)))] : [];
  const nights = data ? [...new Set(data.wellness.map((w) => w.date))] : [];
  const pick = (key: 'hrv' | 'rhr') => nights.map((d) => data!.wellness.find((w) => w.date === d && w[key] != null)?.[key] ?? null);
  const hrv = data ? pick('hrv') : [];
  const rhr = data ? pick('rhr') : [];
  const recent = nights.map((d, i) => ({ d, v: hrv[i] })).filter((x): x is { d: string; v: number } => x.v != null);
  const until = recent.length ? addDays(recent.at(-1)!.d, -6) : '';
  const band = hrvBand(recent.filter((x) => x.d < until && x.d >= addDays(until, -28)).map((x) => x.v));
  const smooth = (v: (number | null)[]) => v.map((_, i) => { const w = v.slice(Math.max(0, i - 6), i + 1).filter((x): x is number => x != null); return w.length >= 3 ? w.reduce((a, b) => a + b, 0) / w.length : null; });
  return (
    <>
      <div className="page-head"><div><h1>Forma</h1><p>Forma rośnie powoli z regularnego obciążenia, zmęczenie szybko. Różnica między nimi podpowiada, czy dziś jesteś świeży. To rachunek z treningów, nie pomiar organizmu.</p></div>
        <Seg label="Zakres" options={[[90, '90 dni'], [180, '6 miesięcy'], [365, 'Rok']] as const} value={range} onChange={setRange} /></div>
      {!data ? <Loading error={error} /> : !f ? <div className="empty"><b>Brak treningów</b>Forma pojawi się po pierwszej synchronizacji.</div> : (
        <>
          <Section n={1} title="Forma, zmęczenie, świeżość">
            <div className="stats" style={{ marginBottom: 28 }}><Stat label="Forma (CTL)" value={fmt(f.ctl)} /><Stat label="Zmęczenie (ATL)" value={fmt(f.atl)} /><Stat label="Świeżość (TSB)" value={signed(f.tsb)} note={freshness(f.tsb)} /></div>
            <div className="grid">
              <LineChart title="Forma i zmęczenie" labels={data.days.map((d) => day(d.date))} format={(v) => fmt(v)} floor={0} height={240} series={[{ name: 'Forma', color: 'var(--s1)', values: data.days.map((d) => d.ctl) }, { name: 'Zmęczenie', color: 'var(--s2)', values: data.days.map((d) => d.atl) }]} />
              <LineChart title="Świeżość" labels={data.days.map((d) => day(d.date))} format={(v) => signed(v)} height={150} refs={[{ value: 0, label: 'Równowaga 0' }]} series={[{ name: 'Świeżość', color: 'var(--ink-2)', values: data.days.map((d) => d.tsb) }]} />
            </div>
          </Section>
          <Section n={2} title="Obciążenie i intensywność"><div className="grid">
            <BarChart title="Obciążenie tygodniowe (pkt)" labels={weeks.map((w) => day(w))} format={(v) => fmt(v)} series={[{ name: 'Obciążenie', color: 'var(--s1)', values: weeks.map((w) => data.days.filter((d) => monday(d.date) === w).reduce((a, d) => a + d.load, 0)) }]} />
            <BarChart title="Czas w strefach (godziny na tydzień)" labels={weeks.map((w) => day(w))} format={(v) => fmt(v, 1)} series={[1, 2, 3, 4, 5].map((z) => ({ name: `Z${z}`, color: `var(--z${z})`, values: weeks.map((w) => data.zones.filter((x) => monday(x.date) === w).reduce((a, x) => a + x.zones[z - 1], 0) / 3600) }))} />
          </div></Section>
          {(hrv.some((x) => x != null) || rhr.some((x) => x != null)) && <Section n={3} title="Regeneracja"><div className="grid two">
            {hrv.some((x) => x != null) && <LineChart title={`HRV, średnia z 7 dni (ms)${band ? `. Przerywana linia: dzisiejszy dół normy, ${fmt(band.lo)}` : ''}`} labels={nights.map((d) => day(d))} format={(v) => fmt(v)} height={170} xTicks={4} refs={band ? [{ value: band.lo, label: '' }] : []} series={[{ name: 'HRV', color: 'var(--s1)', values: smooth(hrv) }]} />}
            {rhr.some((x) => x != null) && <LineChart title="Tętno spoczynkowe, średnia z 7 dni (bpm)" labels={nights.map((d) => day(d))} format={(v) => fmt(v)} height={170} xTicks={4} series={[{ name: 'Tętno', color: 'var(--s2)', values: smooth(rhr) }]} />}
          </div></Section>}
          {data.level && <Section n={4} title="Prognozy biegowe"><div className="stats">{data.level.predictions.map((p) => <Stat key={p.km} label={distanceName(p.km * 1000)} value={clock(p.seconds)} />)}</div><p className="muted small" style={{ marginTop: 16 }}>Z najlepszego odcinka {distanceName(data.level.from.distance)} w {clock(data.level.from.seconds)} ({day(data.level.from.date)}), VDOT {fmt(data.level.vdot, 1)}. Maraton uwzględnia Twój kilometraż, średnio {fmt(data.level.weeklyKm)} km biegu tygodniowo, a typowy błąd tej prognozy to około 15 minut. <Link to="/badania" className="link">Skąd to wiem</Link></p></Section>}
        </>
      )}
    </>
  );
}
