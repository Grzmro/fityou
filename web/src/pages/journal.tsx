import { useState } from 'react';
import { SOURCE_LABEL, SPORT_LABEL, type ActivityAnalysis, type ActivityRow, type Insight, type PlanSession, type Source, type Sport, type Zone } from '../../../shared/types.ts';
import { LineChart, RouteSketch } from '../charts.tsx';
import { act, api, avgRate, clock, day, distanceName, fmt, hasRate, Loading, navigate, Notes, rate, Section, Seg, Stat, useData } from '../lib.tsx';
import { ActivityTable } from './overview.tsx';
import { ZoneBars } from './zones.tsx';

const FILTERS = [['', 'Wszystkie'], ...Object.entries(SPORT_LABEL)] as [string, string][];
const PAGE = 40;

export function Journal() {
  const [sport, setSport] = useState('');
  const [offset, setOffset] = useState(0);
  const [adding, setAdding] = useState(false);
  const { data, error } = useData<{ items: ActivityRow[]; more: boolean }>(`/activities?limit=${PAGE}&offset=${offset}${sport ? `&sport=${sport}` : ''}`);
  return (
    <>
      <div className="page-head"><div><h1>Dziennik</h1><p>Wszystkie treningi. To samo wyjście nagrane zegarkiem i opaską widzisz jako jedną pozycję.</p></div><button className="btn" onClick={() => setAdding(!adding)}>{adding ? 'Zamknij' : 'Dodaj ręcznie'}</button></div>
      {adding && <Manual onDone={() => setAdding(false)} />}
      <div style={{ marginBottom: 24 }}><Seg label="Sport" options={FILTERS} value={sport} onChange={(v) => { setSport(v); setOffset(0); }} /></div>
      {!data ? <Loading error={error} /> : data.items.length ? <ActivityTable items={data.items} /> : <div className="empty"><b>Pusto</b>Podłącz źródło danych albo dodaj trening ręcznie.</div>}
      {data && (offset > 0 || data.more) && <div className="row" style={{ marginTop: 20 }}><button className="btn sm" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Nowsze</button><button className="btn sm" disabled={!data.more} onClick={() => setOffset(offset + PAGE)}>Starsze</button></div>}
    </>
  );
}

function Manual({ onDone }: { onDone: () => void }) {
  const local = new Date(Date.now() - 3_600_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const [v, setV] = useState({ sport: 'run', start: local, durationMin: '45', distanceKm: '', avgHr: '', rpe: '5' });
  const field = (k: keyof typeof v, name: string, props: object) => <label className="field"><span>{name}</span><input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} {...props} /></label>;
  return (
    <form style={{ marginBottom: 40 }} onSubmit={async (e) => {
      e.preventDefault();
      if (await act(() => api('/activities', { method: 'POST', json: { ...v, start: new Date(v.start).toISOString() } }), 'Trening dodany')) onDone();
    }}>
      <div className="form" style={{ marginBottom: 20 }}>
        <label className="field"><span>Sport</span><select value={v.sport} onChange={(e) => setV({ ...v, sport: e.target.value })}>{Object.entries(SPORT_LABEL).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        {field('start', 'Początek', { type: 'datetime-local', required: true })}
        {field('durationMin', 'Czas (min)', { type: 'number', min: 1, required: true })}
        {field('distanceKm', 'Dystans (km)', { type: 'number', step: 'any', min: 0 })}
        {field('avgHr', 'Średnie tętno', { type: 'number', min: 40, max: 230 })}
        {field('rpe', 'Odczuwalny wysiłek RPE (1–10)', { type: 'number', min: 1, max: 10 })}
      </div>
      <button className="btn primary">Dodaj trening</button>
    </form>
  );
}

interface Detail {
  activity: ActivityRow;
  analysis: ActivityAnalysis | null;
  zones: Zone[];
  session: PlanSession | null;
  review: Insight[];
  series: { step: number; hr: (number | null)[] | null; speed: (number | null)[] | null; alt: (number | null)[] | null; watts: (number | null)[] | null } | null;
  splits: { km: number; meters: number; seconds: number; hr: number | null }[];
  route: [number, number][];
  sources: { id: number; source: Source; origin: string | null; device: string | null }[];
  efforts: { kind: string; target: number; value: number }[];
  sets: { name: string; kind: 'weight' | 'body' | 'time'; setNo: number; weight: number; reps: number }[];
}

export function Activity({ id }: { id: number }) {
  const { data, error } = useData<Detail>(`/activities/${id}`);
  if (!data) return <Loading error={error} />;
  const { activity: a, analysis: x, series: s } = data;
  const labels = s ? (s.hr ?? s.speed ?? s.alt ?? []).map((_, i) => clock(i * s.step)) : [];
  // Tempo z postoju dąży do nieskończoności, więc chwile bez ruchu wypadają z wykresu.
  const ratio = (v: number | null) => (v == null || v < 0.5 ? null : a.sport === 'ride' ? v * 3.6 : a.sport === 'swim' ? 100 / v : Math.min(900, 1000 / v));
  let n = 1;
  return (
    <>
      <div className="page-head"><div><span className="label">{SPORT_LABEL[a.sport]} · {day(a.startLocal, true)}, {a.startLocal.slice(11, 16)}</span><h1>{a.name}</h1>{data.session && <p>Z planu: {data.session.title}, {data.session.durationMin} min.</p>}</div>
        <button className="btn sm quiet" onClick={() => confirm('Usunąć ten trening z aplikacji? Kolejna synchronizacja go nie przywróci.') && act(() => api(`/activities/${id}`, { method: 'DELETE' }), 'Trening usunięty').then((ok) => ok && navigate('/dziennik'))}>Usuń</button></div>
      <Section n={n++} title="Podsumowanie">
        <div className="stats">
          <Stat label="Czas" value={clock(a.movingS ?? a.durationS)} />
          {a.distanceM && <Stat label="Dystans" value={fmt(a.distanceM / 1000, 2)} unit="km" />}
          {a.distanceM && hasRate(a.sport) && <Stat label={a.sport === 'ride' ? 'Prędkość' : 'Tempo'} value={avgRate(a)} />}
          {a.avgHr != null && <Stat label="Średnie tętno" value={fmt(a.avgHr)} unit="bpm" note={a.maxHr ? `maks. ${fmt(a.maxHr)}` : undefined} />}
          <Stat label="Obciążenie" value={fmt(a.load)} unit="pkt" note={{ hr: 'z tętna', rpe: 'z RPE', estimate: 'szacunek' }[a.loadMethod ?? 'estimate']} />
          {a.elevGainM != null && a.elevGainM > 5 && <Stat label="Przewyższenie" value={fmt(a.elevGainM)} unit="m" />}
          {x?.efficiency && a.sport === 'run' && <Stat label="Ekonomia" value={fmt(x.efficiency, 2)} unit="m/uderzenie" />}
        </div>
      </Section>
      {data.review.length > 0 && <Section n={n++} title="Ocena trenera"><Notes items={data.review} /></Section>}
      {(x?.zoneSeconds || data.route.length > 10) && <Section n={n++} title="Strefy tętna"><div className="grid wide-left">{x?.zoneSeconds ? <ZoneBars zones={data.zones} seconds={x.zoneSeconds} /> : <span />}<RouteSketch points={data.route} /></div></Section>}
      {s && labels.length > 1 && (
        <Section n={n++} title="Przebieg">
          <div className="grid">
            {s.hr && <LineChart title="Tętno (bpm)" labels={labels} format={(v) => fmt(v)} height={200} series={[{ name: 'Tętno', color: 'var(--s1)', values: s.hr }]} />}
            {s.speed && hasRate(a.sport) && <LineChart title={a.sport === 'ride' ? 'Prędkość (km/h)' : a.sport === 'swim' ? 'Tempo (min/100 m)' : 'Tempo (min/km)'} labels={labels} invert={a.sport !== 'ride'} clock={a.sport !== 'ride'} format={(v) => (a.sport === 'ride' ? fmt(v, 1) : clock(v))} height={180} series={[{ name: 'Tempo', color: 'var(--s2)', values: s.speed.map(ratio) }]} />}
            {s.watts && <LineChart title="Moc (W)" labels={labels} format={(v) => fmt(v)} height={180} series={[{ name: 'Moc', color: 'var(--s2)', values: s.watts }]} />}
            {s.alt && <LineChart title="Wysokość (m)" labels={labels} format={(v) => fmt(v)} height={130} area series={[{ name: 'Wysokość', color: 'var(--ink-2)', values: s.alt }]} />}
          </div>
        </Section>
      )}
      {(data.splits.length > 0 || data.efforts.length > 0) && (
        <Section n={n++} title="Odcinki"><div className="grid two">
          {data.splits.length > 0 && <div className="table"><table><thead><tr><th>Km</th><th className="r">Tempo</th><th className="r">Tętno</th></tr></thead><tbody>{data.splits.map((x) => <tr key={x.km}><td>{x.meters >= 950 ? x.km : `${fmt(x.meters)} m`}</td><td className="r">{rate('run', x.meters / x.seconds)}</td><td className="r">{fmt(x.hr)}</td></tr>)}</tbody></table></div>}
          {data.efforts.length > 0 && <div className="table"><table><thead><tr><th>Najlepszy odcinek</th><th className="r">Wynik</th></tr></thead><tbody>{data.efforts.map((e) => <tr key={`${e.kind}${e.target}`}><td>{e.kind === 'power' ? clock(e.target) : distanceName(e.target)}</td><td className="r">{e.kind === 'power' ? `${fmt(e.value)} W` : clock(e.value)}</td></tr>)}</tbody></table></div>}
        </div></Section>
      )}
      {data.sets.length > 0 && <Section n={n++} title="Serie"><div className="table"><table><thead><tr><th>Ćwiczenie</th><th className="r">Ciężar</th><th className="r">Powtórzenia</th></tr></thead><tbody>{data.sets.map((t, i) => <tr key={i}><td>{t.name}</td><td className="r">{t.weight ? `${fmt(t.weight, t.weight % 1 ? 1 : 0)} kg` : '—'}</td><td className="r">{t.reps}{t.kind === 'time' && ' s'}</td></tr>)}</tbody></table></div></Section>}
      <Section n={n++} title="Twoje notatki"><Edit a={a} /></Section>
      <p className="small muted" style={{ marginTop: 40 }}>Źródło: {data.sources.map((s) => `${s.origin ? originName(s.origin) : SOURCE_LABEL[s.source]}${s.device && s.device !== 'Huawei' && s.device !== 'Polar' ? ` (${s.device})` : ''}`).join(' + ')}{a.hrFrom && '. Tętno pochodzi z opaski, trasa i dystans z zegarka'}.</p>
    </>
  );
}
const originName = (o: string) => ({ HUAWEI: 'Huawei', POLAR: 'Polar' })[o.toUpperCase()] ?? o;

function Edit({ a }: { a: ActivityRow }) {
  const [rpe, setRpe] = useState(a.rpe);
  const [notes, setNotes] = useState(a.notes ?? '');
  const [sport, setSport] = useState<Sport>(a.sport);
  return (
    <form className="grid" style={{ gap: 20 }} onSubmit={(e) => { e.preventDefault(); void act(() => api(`/activities/${a.id}`, { method: 'PATCH', json: { rpe, notes, sport } }), 'Zapisane'); }}>
      <fieldset><legend>Jak ciężko było? (RPE: 1 bardzo lekko, 10 maksimum)</legend><Seg label="RPE" options={Array.from({ length: 10 }, (_, i) => [i + 1, String(i + 1)] as const)} value={rpe ?? 0} onChange={setRpe} /></fieldset>
      <label className="field"><span>Notatka</span><textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></label>
      <label className="field" style={{ maxWidth: 220 }}><span>Sport</span><select value={sport} onChange={(e) => setSport(e.target.value as Sport)}>{Object.entries(SPORT_LABEL).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
      <div><button className="btn">Zapisz</button></div>
    </form>
  );
}
