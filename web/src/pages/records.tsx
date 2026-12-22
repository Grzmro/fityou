import { SPORT_LABEL, type Sport } from '../../../shared/types.ts';
import { clock, day, distanceName, fmt, hours, km, Link, Loading, rate, Section, useData } from '../lib.tsx';

interface Eff { sport: Sport; kind: string; target: number; value: number; activityId: number; date: string }
interface Top { activityId: number; date: string; value: number }
interface RecordsData {
  efforts: { all: Eff; recent: Eff | null }[];
  longest: { sport: Sport; distance: Top | null; duration: Top | null; climb: Top | null }[];
  strength: { exercise: string; name: string; date: string; weight: number; reps: number; e1rm: number }[];
}

export function Records() {
  const { data, error } = useData<RecordsData>('/records');
  if (!data) return <Loading error={error} />;
  const sports = (['run', 'ride', 'swim'] as const).filter((s) => data.efforts.some((e) => e.all.sport === s));
  const show = (e: Eff) => (e.kind === 'power' ? `${fmt(e.value)} W` : clock(e.value));
  let n = 1;
  return (
    <>
      <div className="page-head"><div><h1>Rekordy</h1><p>Najlepsze odcinki wycięte z każdego treningu, nie tylko z zawodów.</p></div></div>
      {!sports.length && !data.strength.length && <div className="empty"><b>Jeszcze nic</b>Rekordy pojawią się po imporcie treningów z dystansem.</div>}
      {sports.map((s) => (
        <Section key={s} n={n++} title={SPORT_LABEL[s]}><div className="table"><table>
          <thead><tr><th>Odcinek</th><th className="r">Rekord</th><th className="r">{s === 'ride' ? 'Prędkość' : 'Tempo'}</th><th>Data</th><th className="r">Ostatnie 90 dni</th></tr></thead>
          <tbody>{data.efforts.filter((e) => e.all.sport === s).map(({ all, recent }) => (
            <tr key={`${all.kind}${all.target}`}><td>{all.kind === 'power' ? `Moc ${clock(all.target)}` : distanceName(all.target)}</td><td className="r"><b>{show(all)}</b></td><td className="r">{all.kind === 'power' ? '—' : rate(s, all.target / all.value)}</td><td><Link className="link" to={`/dziennik/${all.activityId}`}>{day(all.date, true)}</Link></td><td className="r">{!recent ? '—' : recent.activityId === all.activityId ? <span className="tag solid">rekord</span> : show(recent)}</td></tr>
          ))}</tbody></table></div></Section>
      ))}
      {data.longest.some((l) => l.distance || l.duration) && <Section n={n++} title="Najdłuższe"><div className="table"><table><thead><tr><th>Sport</th><th className="r">Dystans</th><th className="r">Czas</th><th className="r">Przewyższenie</th></tr></thead>
        <tbody>{data.longest.filter((l) => l.duration).map((l) => <tr key={l.sport}><td>{SPORT_LABEL[l.sport]}</td>{([[l.distance, km], [l.duration, hours], [l.climb, (v: number) => `${fmt(v)} m`]] as const).map(([t, f], i) => <td className="r" key={i}>{t ? <Link className="link" to={`/dziennik/${t.activityId}`}>{f(t.value)}</Link> : '—'}</td>)}</tr>)}</tbody></table></div></Section>}
      {data.strength.length > 0 && <Section n={n++} title="Siła"><div className="table"><table><thead><tr><th>Ćwiczenie</th><th className="r">Najlepsza seria</th><th className="r">Szacowany maks.</th><th>Data</th></tr></thead>
        <tbody>{data.strength.map((s) => <tr key={s.exercise}><td>{s.name}</td><td className="r">{fmt(s.weight, s.weight % 1 ? 1 : 0)} kg × {s.reps}</td><td className="r"><b>{fmt(s.e1rm)} kg</b></td><td>{day(s.date, true)}</td></tr>)}</tbody></table></div></Section>}
    </>
  );
}
