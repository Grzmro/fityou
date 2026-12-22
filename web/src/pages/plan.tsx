import { useState } from 'react';
import { type ActivityRow, type Goal, type PlanSession, type Readiness } from '../../../shared/types.ts';
import { act, addDays, api, day, DAYS, fmt, Link, Loading, Section, useData, weekday } from '../lib.tsx';
import { SessionView, WeekStrip, type Advice, type WeekMeta } from './overview.tsx';

interface PlanData {
  monday: string;
  today: string;
  sessions: PlanSession[];
  meta: WeekMeta | null;
  goalSet: boolean;
  goal: Goal;
  activities: ActivityRow[];
  readiness: Readiness;
  advice: Advice[];
}
const GOAL = { race: 'Start w zawodach', fitness: 'Ogólna forma', weight: 'Redukcja wagi', strength: 'Siła' };

export function Plan() {
  const [week, setWeek] = useState('');
  const { data, error } = useData<PlanData>(`/plan${week ? `?week=${week}` : ''}`);
  if (!data) return <Loading error={error} />;
  if (!data.goalSet) return <div className="empty"><b>Najpierw ustaw cel</b><p>Podaj sport, dni treningowe i ewentualny start. Resztę ułożę sam.</p><Link to="/profil" className="btn primary" style={{ marginTop: 14 }}>Ustaw cel</Link></div>;
  const past = addDays(data.monday, 6) < data.today;
  const target = data.meta?.targetLoad ?? data.sessions.reduce((a, s) => a + s.targetLoad, 0);
  const days = [...new Set(data.sessions.map((s) => s.date))];
  const done = data.activities.reduce((a, x) => a + (x.load ?? 0), 0);
  const g = data.goal;
  return (
    <>
      <div className="page-head">
        <div><h1>Tydzień {day(data.monday)} – {day(addDays(data.monday, 6))}</h1><p>{data.meta?.why ?? (past ? 'Tego tygodnia nie planowałem.' : 'Ten tydzień nie jest jeszcze ułożony.')}</p></div>
        <div className="row">
          <button className="btn sm" onClick={() => setWeek(addDays(data.monday, -7))} aria-label="Poprzedni tydzień">←</button>
          <button className="btn sm" onClick={() => setWeek('')}>Bieżący</button>
          <button className="btn sm" onClick={() => setWeek(addDays(data.monday, 7))} aria-label="Następny tydzień">→</button>
          {!past && <button className="btn sm" onClick={() => act(() => api('/plan/generate', { method: 'POST', json: { week: data.monday } }), 'Tydzień ułożony od nowa')}>Ułóż od nowa</button>}
        </div>
      </div>
      <Section n={1} title="Układ tygodnia" side={<span className="small muted">Zrobione {fmt(done)} z {fmt(target)} pkt</span>}>
        <WeekStrip sessions={data.sessions} activities={data.activities} monday={data.monday} now={data.today} />
      </Section>
      {data.sessions.length > 0 && (
        <Section n={2} title="Sesje">
          {days.map((date) => (
            <div key={date} className="source">
              <h3>{DAYS[weekday(date)]}, {day(date)}{date === data.today && <span className="small muted"> · dziś</span>}</h3>
              <div>{data.sessions.filter((s) => s.date === date).map((s) => <SessionView key={s.id} s={s} movable={data.today} advice={date === data.today ? data.advice.find((a) => a.title.startsWith(s.title)) : undefined} />)}</div>
            </div>
          ))}
        </Section>
      )}
      <Section n={3} title="Cel" side={<Link to="/profil" className="small link">Zmień</Link>}>
        <p>{GOAL[g.type]}{g.raceDate && `: ${fmt(g.raceDistanceKm, g.raceDistanceKm! % 1 ? 1 : 0)} km, ${day(g.raceDate, true)}`}. {g.days.length} dni w tygodniu, do {g.maxHours} h, siła {g.strengthPerWeek}×.</p>
        <p className="muted" style={{ marginTop: 6 }}>Plan układa się na nowo co tydzień na podstawie wykonanych treningów. Opuszczonych sesji się nie nadrabia.</p>
      </Section>
    </>
  );
}
