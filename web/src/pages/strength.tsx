import { useState } from 'react';
import { LineChart } from '../charts.tsx';
import { act, api, day, fmt, Loading, navigate, Section, Seg, useData } from '../lib.tsx';

interface Ex {
  id: string; name: string; kind: 'weight' | 'body' | 'time'; sets: number; reps: [number, number]; cue: string;
  suggestion: { weight: number | null; reps: string; reason: string };
  last: { date: string; sets: { weight: number; reps: number }[] } | null;
}
interface StrengthData {
  templates: { id: string; name: string; exercises: Ex[] }[];
  suggested: string;
  history: { exercise: string; name: string; kind: string; points: { date: string; e1rm: number; reps: number }[] }[];
}
const kg = (x: number) => fmt(x, x % 1 ? 1 : 0);

export function Strength() {
  const { data, error } = useData<StrengthData>('/strength');
  const [chosen, setChosen] = useState('');
  const [chart, setChart] = useState('');
  if (!data) return <Loading error={error} />;
  const t = data.templates.find((x) => x.id === (chosen || data.suggested)) ?? data.templates[0];
  const h = data.history.find((x) => x.exercise === chart) ?? data.history[0];
  return (
    <>
      <div className="page-head"><div><h1>Siła</h1><p>Podpowiadam ciężar na podstawie ostatniego treningu: najpierw dobijasz powtórzenia, potem dokładasz kilogramy.</p></div></div>
      <Section n={1} title="Dzisiejszy trening" side={<Seg label="Szablon" options={data.templates.map((x) => [x.id, x.id.endsWith('A') ? 'Trening A' : 'Trening B'] as const)} value={t.id} onChange={setChosen} />}><Log key={t.id} t={t} /></Section>
      {h && <Section n={2} title="Postęp"><div style={{ marginBottom: 20 }}><Seg label="Ćwiczenie" options={data.history.map((x) => [x.exercise, x.name] as const)} value={h.exercise} onChange={setChart} /></div>
        {h.points.length > 1 ? <LineChart title={h.kind === 'weight' ? `${h.name}: szacowany maks. (kg)` : h.name} labels={h.points.map((p) => day(p.date))} format={(v) => fmt(v)} series={[{ name: h.name, color: 'var(--s1)', values: h.points.map((p) => (h.kind === 'weight' ? p.e1rm : p.reps)) }]} /> : <p className="muted">Wykres pojawi się po drugim treningu.</p>}</Section>}
    </>
  );
}

function Log({ t }: { t: StrengthData['templates'][number] }) {
  const [sets, setSets] = useState(() => Object.fromEntries(t.exercises.map((e) => [e.id, Array.from({ length: e.sets }, () => ({ weight: e.suggestion.weight ? String(e.suggestion.weight) : '', reps: '' }))])));
  const [min, setMin] = useState('50');
  const [rpe, setRpe] = useState(7);
  const set = (id: string, i: number, k: 'weight' | 'reps', v: string) => setSets((s) => ({ ...s, [id]: s[id].map((x, j) => (j === i ? { ...x, [k]: v } : x)) }));
  const save = async () => {
    const list = t.exercises.flatMap((e) => sets[e.id].filter((s) => s.reps !== '').map((s) => ({ exercise: e.id, weight: s.weight || 0, reps: s.reps })));
    let id = 0;
    if (await act(async () => { id = (await api<{ id: number }>('/strength', { method: 'POST', json: { template: t.id, durationMin: min, rpe, sets: list } })).id; }, 'Trening zapisany')) navigate(`/dziennik/${id}`);
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="table"><table className="log">
        <thead><tr><th>Ćwiczenie</th><th>Cel na dziś</th>{[1, 2, 3].map((n) => <th key={n}>Seria {n}</th>)}</tr></thead>
        <tbody>{t.exercises.map((e) => (
          <tr key={e.id}>
            <td style={{ minWidth: 190 }}><b>{e.name}</b><div className="small muted">{e.cue}</div></td>
            <td style={{ minWidth: 210 }}><b>{e.suggestion.weight ? `${kg(e.suggestion.weight)} kg × ` : ''}{e.suggestion.reps}</b><div className="small muted">{e.suggestion.reason}{e.last && ` Ostatnio (${day(e.last.date)}): ${e.last.sets.map((s) => (e.kind === 'weight' ? `${kg(s.weight)}×${s.reps}` : s.reps)).join(', ')}.`}</div></td>
            {[0, 1, 2].map((i) => <td key={i}>{sets[e.id][i] && <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              {e.kind === 'weight' && <input className="cell-input" type="number" step="any" min={0} placeholder="kg" aria-label={`${e.name}, seria ${i + 1}, ciężar w kg`} value={sets[e.id][i].weight} onChange={(x) => set(e.id, i, 'weight', x.target.value)} />}
              <input className="cell-input" type="number" min={1} placeholder={e.kind === 'time' ? 's' : 'powt.'} aria-label={`${e.name}, seria ${i + 1}, ${e.kind === 'time' ? 'sekundy' : 'powtórzenia'}`} value={sets[e.id][i].reps} onChange={(x) => set(e.id, i, 'reps', x.target.value)} />
            </div>}</td>)}
          </tr>
        ))}</tbody>
      </table></div>
      <div className="row" style={{ marginTop: 24, alignItems: 'end', gap: 24 }}>
        <label className="field" style={{ width: 120 }}><span>Czas (min)</span><input type="number" min={5} max={300} required value={min} onChange={(e) => setMin(e.target.value)} /></label>
        <fieldset><legend>Jak ciężko było? (RPE)</legend><Seg label="RPE" options={[4, 5, 6, 7, 8, 9, 10].map((n) => [n, String(n)] as const)} value={rpe} onChange={setRpe} /></fieldset>
        <button className="btn primary">Zapisz trening</button>
      </div>
    </form>
  );
}
