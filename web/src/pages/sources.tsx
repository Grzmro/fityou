import { useRef, useState } from 'react';
import { act, api, day, Loading, plural, refreshAll, Section, useData } from '../lib.tsx';

interface Count { n: number; last: string | null }
export interface SourcesData {
  demo: boolean;
  redirectUri: string;
  intervals: Count & { configured: boolean };
  polar: Count & { configured: boolean; connected: boolean };
  strava: Count;
  files: Count;
  lastSync: number | null;
}
const state = (c: Count) => (c.n ? `${c.n} ${plural(c.n, 'trening', 'treningi', 'treningów')}, ostatni ${day(c.last!, true)}` : 'Jeszcze bez treningów');
const ERRORS: Record<string, string> = { 'polar-konfiguracja': 'Najpierw wpisz POLAR_CLIENT_ID i POLAR_CLIENT_SECRET do pliku .env i uruchom aplikację ponownie.', 'polar-odmowa': 'Polar nie wydał zgody. Spróbuj połączyć jeszcze raz.' };
const Ext = ({ href, children }: { href: string; children: string }) => <a className="link" href={href} target="_blank" rel="noreferrer">{children}</a>;

export function Sources() {
  const { data, error } = useData<SourcesData>('/sources');
  const query = new URLSearchParams(location.search);
  const problem = query.get('blad');
  if (!data) return <Loading error={error} />;
  return (
    <>
      <div className="page-head"><div><h1>Źródła danych</h1><p>Wszystko zostaje na tym komputerze, w folderze <code>data</code>. {data.lastSync ? `Ostatnia synchronizacja: ${new Date(data.lastSync).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' })}.` : ''}</p></div></div>
      {problem && <p className="bad" role="alert" style={{ marginBottom: 24 }}>{ERRORS[problem] ?? problem}</p>}
      {query.get('polar') === 'ok' && <p className="good" role="status" style={{ marginBottom: 24 }}>Polar połączony. Kliknij „Synchronizuj” na górze.</p>}
      <Section n={1} title="Automatycznie">
        <div className="source">
          <div><h3>Zegarek Huawei</h3><span className="small"><i className={`dot ${data.intervals.configured ? 'on' : ''}`} />{data.intervals.configured ? 'Klucz ustawiony' : 'Niepołączony'}</span><p className="small muted">{state(data.intervals)}</p></div>
          <div><p>Huawei nie daje prywatnym osobom prostego dostępu do danych, za to oficjalnie łączy się z darmowym serwisem intervals.icu. Stamtąd pobieram treningi, sen i tętno spoczynkowe.</p>
            <ol>
              <li>Załóż konto na <Ext href="https://intervals.icu">intervals.icu</Ext>. W <b>Settings → Connections</b> połącz HUAWEI Health i zaznacz pobranie ostatniego roku.</li>
              <li>W telefonie, w aplikacji Huawei Health: <b>Ja → usługi innych firm</b>, sprawdź, czy Health Service Kit jest połączony.</li>
              <li>W intervals.icu skopiuj klucz z <b>Settings → Developer Settings</b> i wpisz go do pliku <code>.env</code> jako <code>INTERVALS_API_KEY</code>.</li>
              <li>Uruchom aplikację ponownie i kliknij „Synchronizuj”.</li>
            </ol></div>
        </div>
        <div className="source">
          <div><h3>Opaska Polar</h3><span className="small"><i className={`dot ${data.polar.connected ? 'on' : ''}`} />{data.polar.connected ? 'Połączona' : data.polar.configured ? 'Gotowa do połączenia' : 'Niepołączona'}</span><p className="small muted">{state(data.polar)}</p>
            <div className="row" style={{ marginTop: 12 }}>{data.polar.connected ? <button className="btn sm" onClick={() => confirm('Odłączyć konto Polar? Pobrane treningi zostaną.') && act(() => api('/polar', { method: 'DELETE' }), 'Polar odłączony')}>Odłącz</button> : data.polar.configured && <a className="btn sm primary" href="/api/polar/connect">Połącz z Polar</a>}</div></div>
          <div><p>Tętno z opaski zastępuje pomiar z nadgarstka w tym samym treningu. Pobieram też nocną HRV i sen, a z odstępów RR wyliczam progi.</p>
            <ol>
              <li>Na <Ext href="https://admin.polaraccesslink.com">admin.polaraccesslink.com</Ext> utwórz klienta. Adres przekierowania: <code>{data.redirectUri}</code></li>
              <li>Wpisz <code>POLAR_CLIENT_ID</code> i <code>POLAR_CLIENT_SECRET</code> do pliku <code>.env</code>, potem uruchom aplikację ponownie.</li>
              <li>Kliknij „Połącz z Polar”. Nagrywaj treningi w Polar Flow albo Polar Beat, żeby trafiały na konto.</li>
            </ol>
            <p className="small muted" style={{ marginTop: 10 }}>Polar oddaje tylko treningi wgrane po połączeniu, z ostatnich 30 dni. Starsze wgraj poniżej z eksportu konta. Źródło danych: Polar Ecosystem.</p></div>
        </div>
      </Section>
      <Section n={2} title="Import z pliku"><Upload /></Section>
      <Section n={3} title="Skąd wziąć historię">
        <div className="source"><div><h3>Strava</h3><p className="small muted">{state(data.strava)}</p></div><div><p>Na stronie Strava: <b>Ustawienia → Moje konto → Pobierz lub usuń konto → Poproś o archiwum</b>. Wgraj cały ZIP, bez rozpakowywania.</p><p className="small muted" style={{ marginTop: 8 }}>Nie łączę się z API Stravy celowo. Jej regulamin zabrania używania danych z API w analizach i AI oraz trzymania ich dłużej niż 7 dni. Archiwum to Twój własny eksport.</p></div></div>
        <div className="source"><div><h3>Huawei Health</h3><p className="small muted">{state(data.files)} z plików</p></div><div><p>W aplikacji: <b>Ja → nazwa konta → Centrum prywatności → Poproś o dane → Zdrowie</b>. Huawei przyśle zaszyfrowany ZIP. Wgraj go i podaj hasło ustawione przy zamówieniu.</p></div></div>
        <div className="source"><div><h3>Polar Flow</h3></div><div><p>Na <Ext href="https://account.polar.com">account.polar.com</Ext> zamów pobranie swoich danych i wgraj otrzymany ZIP.</p></div></div>
      </Section>
    </>
  );
}

function Upload() {
  const input = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState('');
  const [log, setLog] = useState<{ ok: boolean; text: string }[]>([]);
  const run = async () => {
    const files = [...(input.current?.files ?? [])];
    const out: { ok: boolean; text: string }[] = [];
    for (const f of files) {
      setBusy(f.name);
      try {
        const r = await api<{ added: number; updated: number; merged: number; failed: { file: string; error: string }[] }>('/import', { method: 'POST', body: f, headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name), ...(password ? { 'X-Zip-Password': encodeURIComponent(password) } : {}) } });
        out.push({ ok: true, text: `${f.name}: ${r.added} nowych, ${r.updated} zaktualizowanych${r.merged ? `, ${r.merged} scalonych z innym nagraniem` : ''}` });
        if (r.failed.length) out.push({ ok: false, text: `Nie wczytałem ${r.failed.length} plików, np. ${r.failed[0].file}: ${r.failed[0].error}` });
      } catch (err) {
        out.push({ ok: false, text: (err as Error).message });
      }
      setLog([...out]);
    }
    setBusy('');
    refreshAll();
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(); }}>
      <div className="form" style={{ alignItems: 'end', marginBottom: 16 }}>
        <label className="field"><span>FIT, TCX, GPX, JSON lub ZIP</span><input ref={input} type="file" multiple required accept=".fit,.tcx,.gpx,.gz,.json,.zip" /></label>
        <label className="field"><span>Hasło do ZIP-a (tylko Huawei)</span><input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <div><button className="btn primary" disabled={!!busy}>{busy ? 'Wczytuję…' : 'Wgraj'}</button></div>
      </div>
      {busy && <p className="muted small" role="status">{busy}: analizuję. Duże archiwum może potrwać kilka minut.</p>}
      <ul role="status">{log.map((l, i) => <li key={i} className={l.ok ? 'good' : 'bad'}>{l.text}</li>)}</ul>
    </form>
  );
}
