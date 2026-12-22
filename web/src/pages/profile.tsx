import { useState } from 'react';
import type { Profile, Sport } from '../../../shared/types.ts';
import { act, api, DAYS, Loading, navigate, Section, Seg, useData } from '../lib.tsx';

export function ProfilePage() {
  const { data, error } = useData<Profile>('/profile');
  return data ? <Editor initial={data} /> : <Loading error={error} />;
}

const DAY_OPTIONS = DAYS.map((d, i) => [i, d] as const);
const OTHER: [Sport, string][] = [['run', 'Bieg'], ['ride', 'Rower'], ['swim', 'Pływanie'], ['walk', 'Marsz'], ['mobility', 'Mobilność']];
type Text = Record<'birthYear' | 'weightKg' | 'hrMax' | 'hrRest' | 'maxHours' | 'raceDistanceKm', string>;

function Editor({ initial }: { initial: Profile }) {
  const [p, setP] = useState(initial);
  const [t, setT] = useState<Text>({ birthYear: String(initial.birthYear ?? ''), weightKg: String(initial.weightKg ?? ''), hrMax: String(initial.hrMax ?? ''), hrRest: String(initial.hrRest ?? ''), maxHours: String(initial.goal.maxHours), raceDistanceKm: String(initial.goal.raceDistanceKm ?? 10) });
  const g = p.goal;
  const goal = (x: Partial<Profile['goal']>) => setP({ ...p, goal: { ...g, ...x } });
  const flip = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const input = (k: keyof Text, name: string, props: object = {}) => <label className="field"><span>{name}</span><input type="number" step="any" value={t[k]} onChange={(e) => setT({ ...t, [k]: e.target.value })} {...props} /></label>;
  const save = async () => {
    const json = { ...p, birthYear: t.birthYear, weightKg: t.weightKg, hrMax: t.hrMax, hrRest: t.hrRest, goal: { ...g, maxHours: t.maxHours, raceDistanceKm: t.raceDistanceKm } };
    if (await act(() => api('/profile', { method: 'PUT', json }), 'Zapisane. Plan ułożony pod Twój cel.')) navigate('/plan');
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="page-head"><div><h1>Cel i profil</h1><p>Z tego układam plan. Zmiana celu od razu przelicza bieżący i następny tydzień.</p></div><button className="btn primary">Zapisz</button></div>
      <Section n={1} title="Cel"><div className="grid" style={{ gap: 24 }}>
        <fieldset><legend>Po co trenujesz?</legend><Seg label="Cel" options={[['race', 'Start w zawodach'], ['fitness', 'Ogólna forma'], ['weight', 'Redukcja wagi'], ['strength', 'Siła']] as const} value={g.type} onChange={(type) => goal({ type })} /></fieldset>
        {g.type === 'race' && <div className="form">{input('raceDistanceKm', 'Dystans (km)', { min: 0.4, required: true })}<label className="field"><span>Data startu</span><input type="date" required value={g.raceDate ?? ''} onChange={(e) => goal({ raceDate: e.target.value })} /></label></div>}
        <fieldset><legend>Główny sport</legend><Seg label="Główny sport" options={[['run', 'Bieg'], ['ride', 'Rower'], ['swim', 'Pływanie']] as const} value={g.mainSport} onChange={(mainSport) => goal({ mainSport, otherSports: g.otherSports.filter((s) => s !== mainSport) })} /></fieldset>
        <fieldset><legend>Dodatki, które wplatam w lżejsze dni</legend><Seg label="Dodatkowe sporty" options={OTHER.filter(([s]) => s !== g.mainSport)} value={g.otherSports} onChange={(s) => goal({ otherSports: flip(g.otherSports, s) })} /></fieldset>
        <fieldset><legend>Doświadczenie</legend><Seg label="Doświadczenie" options={[['beginner', 'Zaczynam'], ['intermediate', 'Trenuję regularnie'], ['advanced', 'Trenuję dużo']] as const} value={g.level} onChange={(level) => goal({ level })} /></fieldset>
      </div></Section>
      <Section n={2} title="Tydzień"><div className="grid" style={{ gap: 24 }}>
        <fieldset><legend>Dni treningowe</legend><Seg label="Dni treningowe" options={DAY_OPTIONS} value={g.days} onChange={(d) => goal({ days: flip(g.days, d) })} /></fieldset>
        {g.days.length > 0 && <fieldset><legend>Dzień na długi trening</legend><Seg label="Długi trening" options={DAY_OPTIONS.filter(([d]) => g.days.includes(d))} value={g.longDay} onChange={(longDay) => goal({ longDay })} /></fieldset>}
        <fieldset><legend>Treningi siłowe w tygodniu</legend><Seg label="Siła" options={[0, 1, 2, 3, 4].map((n) => [n, String(n)] as const)} value={g.strengthPerWeek} onChange={(strengthPerWeek) => goal({ strengthPerWeek })} /></fieldset>
        <fieldset><legend>Gdzie ćwiczysz siłę?</legend><Seg label="Sprzęt" options={[['gym', 'Siłownia'], ['home', 'Dom i hantle']] as const} value={p.equipment} onChange={(equipment) => setP({ ...p, equipment })} /></fieldset>
        <div className="form">{input('maxHours', 'Najwięcej godzin w tygodniu', { min: 1, max: 30, required: true })}</div>
      </div></Section>
      <Section n={3} title="Fizjologia"><div className="form">
        <fieldset><legend>Płeć</legend><Seg label="Płeć" options={[['m', 'Mężczyzna'], ['f', 'Kobieta']] as const} value={p.sex ?? ('' as 'm')} onChange={(sex) => setP({ ...p, sex })} /></fieldset>
        {input('birthYear', 'Rok urodzenia')}{input('weightKg', 'Waga (kg)')}{input('hrMax', 'HRmax, jeśli znasz')}{input('hrRest', 'Tętno spoczynkowe, jeśli znasz')}
      </div><p className="small muted" style={{ marginTop: 14 }}>Puste pola szacuję z wieku i treningów. Płeć zmienia tylko przelicznik tętna na obciążenie.</p></Section>
      <div className="row" style={{ marginTop: 40 }}><button className="btn primary">Zapisz i ułóż plan</button></div>
    </form>
  );
}
