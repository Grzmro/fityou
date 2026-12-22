import { useState } from 'react';
import { SPORT_LABEL, type ActivityRow, type Checkin, type FitnessDay, type Insight, type PlanSession, type Readiness } from '../../../shared/types.ts';
import { LineChart } from '../charts.tsx';
import { act, addDays, api, avgRate, clock, day, DAYS, fmt, hours, km, Link, Loading, navigate, Notes, plural, Section, Seg, signed, Stat, useData, weekday } from '../lib.tsx';

export interface Advice {
  title: string;
  text: string;
  changed: boolean;
}
export interface WeekMeta {
  phase: string;
  targetLoad: number;
  why: string;
}
interface OverviewData {
  date: string;
  goalSet: boolean;
  readiness: Readiness;
  checkin: Checkin | null;
  today: PlanSession[];
  advice: Advice[];
  next: PlanSession | null;
  week: { sessions: PlanSession[]; meta: WeekMeta | null; load: number; seconds: number; count: number; activities: ActivityRow[] };
  fitness: FitnessDay[];
  insights: Insight[];
  recent: ActivityRow[];
}

export function Overview() {
  const { data, error } = useData<OverviewData>('/overview');
  if (!data) return <Loading error={error} />;
  const f = data.fitness.at(-1);
  const prev = data.fitness.at(-8);
  return (
    <>
      <div className="page-head"><div><h1>{DAYS_LONG[weekday(data.date)]}, {day(data.date)}</h1><p>{data.week.count ? `W tym tygodniu: ${data.week.count} ${plural(data.week.count, 'trening', 'treningi', 'treningów')}, ${hours(data.week.seconds)}.` : 'W tym tygodniu nie ma jeszcze treningów.'}</p></div></div>
      {(!data.goalSet || !data.recent.length) && <Start goalSet={data.goalSet} hasData={!!data.recent.length} />}

      <Section n={1} title="Dziś">
        <div className="grid two">
          <ReadinessView r={data.readiness} />
          <div>
            {data.today.length ? data.today.map((s) => <SessionView key={s.id} s={s} advice={data.advice.find((a) => a.title.startsWith(s.title))} />)
              : <div className="session"><h3>{data.goalSet ? 'Dziś wolne' : 'Nie masz jeszcze planu'}</h3><p className="muted">{data.next ? `Następny trening: ${data.next.title.toLowerCase()}, ${DAYS[weekday(data.next.date)].toLowerCase()} ${day(data.next.date)}.` : data.goalSet ? 'Odpoczynek to część treningu.' : 'Ustaw cel, a ułożę tydzień.'}</p></div>}
          </div>
        </div>
        <CheckinForm current={data.checkin} />
      </Section>

      {data.week.sessions.length > 0 && (
        <Section n={2} title="Tydzień" side={<Link to="/plan" className="small link">Cały plan</Link>}>
          <div className="stats" style={{ marginBottom: 20 }}>
            <Stat label="Obciążenie" value={fmt(data.week.load)} unit={data.week.meta ? `z ${data.week.meta.targetLoad}` : 'pkt'} />
            <Stat label="Czas" value={hours(data.week.seconds)} />
            <Stat label="Faza" value={<span style={{ textTransform: 'capitalize' }}>{data.week.meta?.phase ?? '—'}</span>} />
            <Stat label="Zrobione" value={data.week.sessions.filter((s) => s.status === 'done').length} unit={`z ${data.week.sessions.length}`} />
          </div>
          <WeekStrip sessions={data.week.sessions} activities={data.week.activities} monday={addDays(data.date, -weekday(data.date))} now={data.date} />
        </Section>
      )}

      {f && (
        <Section n={3} title="Forma" side={<Link to="/forma" className="small link">Szczegóły</Link>}>
          <div className="stats" style={{ marginBottom: 24 }}>
            <Stat label="Forma (CTL)" value={fmt(f.ctl)} note={prev ? `${signed(f.ctl - prev.ctl, 1)} w 7 dni` : undefined} />
            <Stat label="Zmęczenie (ATL)" value={fmt(f.atl)} note={prev ? `${signed(f.atl - prev.atl, 1)} w 7 dni` : undefined} />
            <Stat label="Świeżość (TSB)" value={signed(f.tsb)} note={freshness(f.tsb)} />
          </div>
          <LineChart title="Forma i zmęczenie, ostatnie 90 dni" labels={data.fitness.map((d) => day(d.date))} format={(v) => fmt(v)} floor={0}
            series={[{ name: 'Forma', color: 'var(--s1)', values: data.fitness.map((d) => d.ctl) }, { name: 'Zmęczenie', color: 'var(--s2)', values: data.fitness.map((d) => d.atl) }]} />
        </Section>
      )}
      {data.insights.length > 0 && <Section n={4} title="Uwagi trenera"><Notes items={data.insights} /></Section>}
      {data.recent.length > 0 && <Section n={5} title="Ostatnie treningi" side={<Link to="/dziennik" className="small link">Dziennik</Link>}><ActivityTable items={data.recent} /></Section>}
    </>
  );
}

const DAYS_LONG = ['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota', 'Niedziela'];
export const freshness = (tsb: number) => (tsb > 15 ? 'bardzo świeży, forma może spadać' : tsb > 5 ? 'świeżość startowa' : tsb > -10 ? 'równowaga' : tsb > -25 ? 'produktywne zmęczenie' : 'przeciążenie');

function Start({ goalSet, hasData }: { goalSet: boolean; hasData: boolean }) {
  return (
    <section className="sec" style={{ marginBottom: 56 }}>
      <header><h2>Zacznij tutaj</h2></header>
      <ol className="steps">
        {!goalSet && <li><div><b>Ustaw cel i dni treningowe</b><p className="muted">Na tej podstawie ułożę plan tygodnia.</p><Link to="/profil" className="btn primary sm" style={{ marginTop: 8 }}>Ustaw cel</Link></div></li>}
        {!hasData && <li><div><b>Podłącz Huawei i Polar albo wgraj archiwum</b><p className="muted">Zegarek synchronizuje się przez intervals.icu, opaska przez Polar Flow, a historię ze Stravy wgrasz jednym plikiem.</p><Link to="/zrodla" className="btn sm" style={{ marginTop: 8 }}>Otwórz źródła</Link></div></li>}
      </ol>
    </section>
  );
}

export function ReadinessView({ r }: { r: Readiness }) {
  const tone = { green: 'good', amber: 'warn', red: 'bad', unknown: 'muted' }[r.level];
  const word = { green: 'Gotowość wysoka', amber: 'Gotowość średnia', red: 'Gotowość niska', unknown: 'Gotowość nieznana' }[r.level];
  return (
    <div>
      <div className="ready">{r.score != null && <div className="score">{r.score}</div>}<div><span className={`label ${tone}`}>{word}</span><h3>{r.headline}</h3></div></div>
      {r.parts.length > 0 && <div className="parts">{r.parts.map((p) => <div className="part" key={p.key}><span>{p.label}</span><div className="bar"><i style={{ width: `${p.score}%` }} /></div><span className="muted">{p.detail}</span></div>)}</div>}
    </div>
  );
}

const setStatus = (s: PlanSession, status: string) => act(() => api(`/plan/${s.id}`, { method: 'PATCH', json: { status } }));

export function SessionView({ s, advice, movable }: { s: PlanSession; advice?: Advice; movable?: string }) {
  return (
    <div className="session">
      <span className="label">{SPORT_LABEL[s.sport]} · {s.durationMin} min · {s.targetLoad} pkt{s.status === 'done' ? ' · zrobione' : s.status === 'missed' ? ' · nie odbył się' : s.status === 'skipped' ? ' · odpuszczone' : ''}</span>
      <h3>{s.title}</h3>
      <p>{s.description}</p>
      {advice?.changed && <div className="advice"><b>{advice.title.includes('→') ? advice.title.split('→')[1].trim().replace(/^./, (c) => c.toUpperCase()) : 'Dziś lżej'}.</b> {advice.text}</div>}
      <div className="row" style={{ marginTop: 12 }}>
        {s.type === 'strength' && s.status === 'planned' && <Link to="/sila" className="btn sm primary">Zapisz serie</Link>}
        {s.activityId ? <Link to={`/dziennik/${s.activityId}`} className="btn sm">Zobacz trening</Link>
          : s.status === 'planned' ? <><button className="btn sm" onClick={() => setStatus(s, 'done')}>Zrobione</button><button className="btn sm quiet" onClick={() => setStatus(s, 'skipped')}>Odpuszczam</button></>
          : s.status !== 'missed' && <button className="btn sm quiet" onClick={() => setStatus(s, 'planned')}>Cofnij</button>}
        {movable && s.status === 'planned' && !s.activityId && <label className="move small muted">Przenieś na <input type="date" min={movable} value={s.date} onChange={(e) => e.target.value && act(() => api(`/plan/${s.id}`, { method: 'PATCH', json: { date: e.target.value } }), 'Sesja przeniesiona')} /></label>}
      </div>
    </div>
  );
}

export function WeekStrip({ sessions, activities, monday, now }: { sessions: PlanSession[]; activities: ActivityRow[]; monday: string; now: string }) {
  const extra = activities.filter((a) => !sessions.some((s) => s.activityId === a.id));
  return (
    <div className="week">
      {DAYS.map((name, i) => {
        const date = addDays(monday, i);
        const list = sessions.filter((s) => s.date === date);
        const own = extra.filter((a) => a.startLocal.startsWith(date));
        return (
          <div key={name} className={`day ${date === now ? 'now' : ''}`}>
            <span className="label"><span>{name}</span><span>{day(date)}</span></span>
            {list.map((s) => <div key={s.id} className={`chip ${s.status}`}>{s.status === 'done' && '✓ '}{s.title}<span className="small">{s.durationMin} min</span></div>)}
            {own.map((a) => <Link key={`a${a.id}`} to={`/dziennik/${a.id}`} className="chip done">✓ {a.name}<span className="small">{hours(a.movingS ?? a.durationS)}, poza planem</span></Link>)}
            {!list.length && !own.length && <span className="small muted">Wolne</span>}
          </div>
        );
      })}
    </div>
  );
}

const SCALE = [1, 2, 3, 4, 5].map((n) => [n, String(n)] as const);
function CheckinForm({ current }: { current: Checkin | null }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ sleep: current?.sleep ?? 3, energy: current?.energy ?? 3, soreness: current?.soreness ?? 2, stress: current?.stress ?? 2, pain: current?.pain ?? false });
  if (!open) return <div className="row" style={{ marginTop: 24 }}><button className={`btn ${current ? '' : 'primary'}`} onClick={() => setOpen(true)}>{current ? 'Popraw poranną ankietę' : 'Wypełnij poranną ankietę'}</button>{!current && <span className="small muted">Pięć pytań. Bez niej oceniam tylko liczby.</span>}</div>;
  const q = [['sleep', 'Jakość snu', '1 fatalna, 5 świetna'], ['energy', 'Energia', '1 brak, 5 pełna'], ['soreness', 'Obolałość mięśni', '1 żadna, 5 duża'], ['stress', 'Stres', '1 żaden, 5 duży']] as const;
  return (
    <form style={{ marginTop: 28 }} onSubmit={async (e) => {
      e.preventDefault();
      if (await act(() => api('/checkin', { method: 'POST', json: v }), 'Zapisane. Gotowość przeliczona.')) setOpen(false);
    }}>
      <div className="form">{q.map(([k, name, hint]) => <fieldset key={k}><legend>{name} <span className="muted small">({hint})</span></legend><Seg label={name} options={SCALE} value={v[k]} onChange={(x) => setV({ ...v, [k]: x })} /></fieldset>)}</div>
      <label className="check" style={{ margin: '20px 0' }}><input type="checkbox" checked={v.pain} onChange={(e) => setV({ ...v, pain: e.target.checked })} /><span>Boli mnie coś innego niż zwykłe zakwasy</span></label>
      <div className="row"><button className="btn primary">Zapisz ankietę</button><button type="button" className="btn quiet" onClick={() => setOpen(false)}>Anuluj</button></div>
    </form>
  );
}

export function ActivityTable({ items }: { items: ActivityRow[] }) {
  return (
    <div className="table"><table>
      <thead><tr><th>Data</th><th>Trening</th><th>Sport</th><th className="r">Czas</th><th className="r">Dystans</th><th className="r">Tempo</th><th className="r">Tętno</th><th className="r">Obciążenie</th></tr></thead>
      <tbody>{items.map((a) => (
        <tr key={a.id} className="go" onClick={() => navigate(`/dziennik/${a.id}`)}>
          <td className="num" style={{ whiteSpace: 'nowrap' }}>{day(a.startLocal, true)}</td>
          <td><Link to={`/dziennik/${a.id}`} onClickCapture={(e) => e.stopPropagation()}>{a.name}</Link>{a.hrFrom && <> <span className="tag hot">opaska</span></>}</td>
          <td className="muted">{SPORT_LABEL[a.sport]}</td>
          <td className="r">{clock(a.movingS ?? a.durationS)}</td><td className="r">{km(a.distanceM)}</td><td className="r">{avgRate(a)}</td><td className="r">{fmt(a.avgHr)}</td>
          <td className="r" title={a.loadMethod === 'estimate' ? 'Szacunek: brak tętna i RPE' : undefined}>{a.loadMethod === 'estimate' ? '~' : ''}{fmt(a.load)}</td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}
