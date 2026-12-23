import { useState } from 'react';
import type { Observation, Physio, Zone, ZoneSport } from '../../../shared/types.ts';
import { act, api, clock, day, fmt, Link, Loading, Section, Seg, Stat, useData } from '../lib.tsx';

const SPORTS = [['run', 'Bieganie'], ['ride', 'Rower / trenażer'], ['swim', 'Pływanie']] as const;
const METHOD: Record<string, string> = { PROG_30_MIN: 'Równe 30 min', DFA_ALPHA1: 'HRV z opaski (α1)', 'WPIS_RĘCZNY': 'Wpis ręczny' };
const STATUS = { pending: 'Do decyzji', accepted: 'Obowiązuje', rejected: 'Odrzucone', superseded: 'Zastąpione' };

export function ZoneBars({ zones, seconds }: { zones: Zone[]; seconds?: number[] }) {
  const total = seconds?.reduce((a, b) => a + b, 0) || 1;
  const longest = Math.max(...(seconds ?? [0]), 1);
  // Skala tętna zaczyna się poniżej truchtu, żeby wąskie strefy 2–5 były czytelne.
  const lo = Math.round(zones[1].lo * 0.7);
  const at = (bpm: number) => `${(Math.max(0, bpm - lo) / (zones[4].hi - lo)) * 100}%`;
  return (
    <div className="zones">
      {zones.map((z, i) => (
        <div className="zone" key={z.n}>
          <span>Z{z.n} <span className="muted">{z.name}</span></span>
          {seconds ? <div className="track"><i style={{ width: `${(seconds[i] / longest) * 100}%`, background: `var(--z${z.n})` }} /></div>
            : <div className="track span"><i style={{ marginLeft: at(z.lo), width: `calc(${at(z.hi)} - ${at(z.lo)})`, background: `var(--z${z.n})` }} /></div>}
          <span>{seconds ? <>{clock(seconds[i])} <span className="muted">{fmt((seconds[i] / total) * 100)}%</span></> : z.n === 1 ? `do ${z.hi} bpm` : `${z.lo}–${z.hi} bpm`}</span>
        </div>
      ))}
    </div>
  );
}

export function Zones() {
  const [sport, setSport] = useState<ZoneSport>('run');
  const { data, error } = useData<{ physio: Physio; observations: Observation[]; paces: { easy: [number, number]; marathon: number; threshold: number; interval: number } | null }>(`/zones?sport=${sport}`);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const p = data?.physio;
  const rejected = data?.observations.filter((o) => o.status === 'rejected').length ?? 0;
  const decide = (o: Observation, action: string, text: string) => act(() => api(`/observations/${o.id}/${action}`, { method: 'POST' }), text);
  return (
    <>
      <div className="page-head"><div><h1>Strefy tętna</h1><p>Osobny profil dla biegu, roweru i pływania. Progi wykrywam w Twoich treningach, a Ty decydujesz, które obowiązują.</p></div>
        <button className="btn" disabled={busy} onClick={async () => { setBusy(true); await act(() => api('/zones/recompute', { method: 'POST' }), 'Historia przeliczona'); setBusy(false); }}>{busy ? 'Przeliczam…' : 'Przelicz z historii'}</button></div>
      <div style={{ marginBottom: 40 }}><Seg label="Dyscyplina" options={SPORTS} value={sport} onChange={setSport} /></div>
      {!data || !p ? <Loading error={error} /> : (
        <>
          <Section n={1} title="Profil i 5 stref" side={<span className="small muted">{p.version ? `Wersja ${p.version}${p.lthrDate ? ` · pomiar ${day(p.lthrDate, true)}` : ''}` : 'Jeszcze bez pomiaru'}</span>}>
            <div className="stats" style={{ marginBottom: 32 }}>
              <Stat label="Próg (LTHR)" value={p.lthr} unit="bpm" note={`${METHOD[p.lthrSource] ?? p.lthrSource}${p.lthrMargin ? `, ±${p.lthrMargin} bpm` : ''}`} />
              <Stat label="LT1 (tlenowy)" value={p.lt1 ?? '—'} unit={p.lt1 ? 'bpm' : undefined} note={!p.lt1 ? 'brak pomiaru' : p.lt1InZones ? 'wyznacza górę Z2' : 'orientacyjnie, stref nie zmienia'} />
              <Stat label="LT2 (beztlenowy)" value={p.lt2 ?? '—'} unit={p.lt2 ? 'bpm' : undefined} note={p.lt2 ? undefined : 'brak pomiaru'} />
              <Stat label="HRmax" value={p.hrMax} unit="bpm" note={p.hrMaxSource} />
              <Stat label="Spoczynkowe" value={p.hrRest} unit="bpm" note={p.hrRestSource} />
            </div>
            <div className="grid wide-left">
              <ZoneBars zones={p.zones} />
              <div>
                {data.paces ? <><p className="chart-title">Tempa treningowe</p><table><tbody>
                  <tr><td>Spokojne</td><td className="r">{clock(data.paces.easy[0])}–{clock(data.paces.easy[1])}/km</td></tr>
                  <tr><td>Tempo (Z3)</td><td className="r">{clock(data.paces.marathon)}/km</td></tr>
                  <tr><td>Progowe</td><td className="r">{clock(data.paces.threshold)}/km</td></tr>
                  <tr><td>Interwałowe</td><td className="r">{clock(data.paces.interval)}/km</td></tr>
                </tbody></table></> : <p className="muted">{p.lt1 && p.lt2 ? `Model 3-strefowy: spokojnie do ${p.lt1}, umiarkowanie do ${p.lt2}, mocno powyżej.` : 'LT1 i LT2 policzę z odstępów RR opaski Polar. Zrób trening narastający od truchtu do mocnego tempa.'}</p>}
              </div>
            </div>
            {p.lthrEstimated && <p className="small muted" style={{ marginTop: 20, maxWidth: '72ch' }}>To szacunek, więc granice stref mogą być przesunięte o kilkanaście uderzeń. Zrób test 30 minut: u biegaczy mylił się o około 8 bpm. <Link to="/badania" className="link">Skąd to wiem</Link></p>}
            {!p.lthrEstimated && sport === 'ride' && p.lthrMargin && <p className="small muted" style={{ marginTop: 20, maxWidth: '72ch' }}>Na rowerze test 30 minut zawyżał próg średnio o 6–7 bpm. Akcenty zaczynaj od dołu strefy. <Link to="/badania" className="link">Skąd to wiem</Link></p>}
            <Manual sport={sport} />
          </Section>
          <Section n={2} title="Pomiary i kolejka zatwierdzeń" side={rejected > 0 && <button className="btn sm quiet" onClick={() => setAll(!all)}>{all ? 'Ukryj odrzucone' : `Pokaż odrzucone (${rejected})`}</button>}>
            {data.observations.length > (all ? 0 : rejected) ? (
              <div className="table"><table>
                <thead><tr><th>Data</th><th>Próg</th><th className="r">Tętno</th><th>Metoda</th><th className="r">Jakość</th><th>Status</th><th>Uzasadnienie</th><th /></tr></thead>
                <tbody>{data.observations.filter((o) => all || o.status !== 'rejected').map((o) => (
                  <tr key={o.id}>
                    <td className="num" style={{ whiteSpace: 'nowrap' }}>{day(o.date, true)}</td><td>{o.kind}</td><td className="r">{o.value ?? '—'}</td>
                    <td>{o.activityId ? <Link to={`/dziennik/${o.activityId}`} className="link">{METHOD[o.method] ?? o.method}</Link> : METHOD[o.method] ?? o.method}</td>
                    <td className="r">{o.status === 'rejected' || o.quality == null ? '—' : `${fmt(o.quality)}/100`}</td>
                    <td><span className={`tag ${o.status === 'accepted' ? 'solid' : o.status === 'pending' ? 'hot' : ''}`}>{STATUS[o.status]}</span></td>
                    <td className="muted small">{o.reason}</td>
                    <td><div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>{o.value != null && o.status !== 'accepted' && <button className="btn sm" onClick={() => decide(o, 'accept', 'Zatwierdzone. Strefy i obciążenia przeliczone.')}>Zatwierdź</button>}{o.status === 'pending' && <button className="btn sm quiet" onClick={() => decide(o, 'reject', 'Odrzucone')}>Odrzuć</button>}</div></td>
                  </tr>
                ))}</tbody>
              </table></div>
            ) : <div className="empty"><b>Brak pomiarów</b>Zrób test: 30 minut równo i mocno, solo. Średnia z ostatnich 20 minut to Twój próg. Wykryję go po synchronizacji.</div>}
          </Section>
        </>
      )}
    </>
  );
}

function Manual({ sport }: { sport: ZoneSport }) {
  const [kind, setKind] = useState('LTHR');
  const [value, setValue] = useState('');
  return (
    <form className="row" style={{ marginTop: 32, alignItems: 'end' }} onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/observations', { method: 'POST', json: { sport, kind, value } }), 'Próg zapisany, strefy przeliczone')) setValue(''); }}>
      <label className="field"><span>Mam wynik z laboratorium</span><select value={kind} onChange={(e) => setKind(e.target.value)}><option value="LTHR">LTHR</option><option value="LT1">LT1</option><option value="LT2">LT2</option></select></label>
      <label className="field" style={{ width: 120 }}><span>Tętno (bpm)</span><input type="number" min={80} max={220} required value={value} onChange={(e) => setValue(e.target.value)} /></label>
      <button className="btn">Zapisz próg</button>
    </form>
  );
}
