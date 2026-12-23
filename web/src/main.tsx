import { StrictMode, useEffect, useRef, useState, type FC } from 'react';
import { createRoot } from 'react-dom/client';
import { act, api, Link, useData, usePath, useToast, toast } from './lib.tsx';
import { Activity, Journal } from './pages/journal.tsx';
import { Coach } from './pages/coach.tsx';
import { Form } from './pages/form.tsx';
import { Overview } from './pages/overview.tsx';
import { Plan } from './pages/plan.tsx';
import { ProfilePage } from './pages/profile.tsx';
import { Records } from './pages/records.tsx';
import { Research } from './pages/research.tsx';
import { Sources, type SourcesData } from './pages/sources.tsx';
import { Strength } from './pages/strength.tsx';
import { Zones } from './pages/zones.tsx';
import './style.css';

const NAV: [string, string, FC][] = [
  ['/', 'Przegląd', Overview],
  ['/plan', 'Plan', Plan],
  ['/dziennik', 'Dziennik', Journal],
  ['/sila', 'Siła', Strength],
  ['/rekordy', 'Rekordy', Records],
  ['/strefy', 'Strefy', Zones],
  ['/forma', 'Forma', Form],
  ['/trener', 'Trener', Coach],
  ['/badania', 'Badania', Research],
];

interface SyncResult {
  results: { name: string; added?: number; updated?: number; error?: string }[];
}

function App() {
  const path = usePath();
  const { data: src } = useData<SourcesData>('/sources');
  const [syncing, setSyncing] = useState(false);
  const message = useToast();
  const nav = useRef<HTMLElement>(null);
  // Na wąskim ekranie menu się przewija, więc bieżąca zakładka ma być widoczna.
  // Klamry są potrzebne: scrollIntoView zwraca Promise, a React wziąłby go za funkcję sprzątającą.
  useEffect(() => { nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [path]);
  const id = /^\/dziennik\/(\d+)$/.exec(path)?.[1];
  const Page = path === '/zrodla' ? Sources : path === '/profil' ? ProfilePage : NAV.find(([p]) => p === path)?.[2];
  const connected = src && (src.intervals.configured || src.polar.connected);

  const sync = async () => {
    setSyncing(true);
    await act(async () => {
      const { results } = await api<SyncResult>('/sync', { method: 'POST' });
      toast(results.map((r) => (r.error ? r.error : `${r.name}: ${r.added} nowych, ${r.updated} odświeżonych`)).join(' · '));
    });
    setSyncing(false);
  };
  const theme = () => {
    const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = dark ? 'light' : 'dark';
    localStorage.setItem('theme', dark ? 'light' : 'dark');
  };

  return (
    <>
      {src?.demo && <div className="demo">Oglądasz dane przykładowe. Swoje zobaczysz po uruchomieniu <b>npm start</b>.</div>}
      <div className="top">
        <div className="wrap">
          <Link to="/" className="brand">fityou.</Link>
          <nav className="nav" aria-label="Główne" ref={nav}>{NAV.map(([p, name]) => <Link key={p} to={p} aria-current={path === p || (id && p === '/dziennik') ? 'page' : undefined}>{name}</Link>)}</nav>
          <div className="tools">
            <button className="btn quiet sm" onClick={theme} aria-label="Przełącz jasny i ciemny motyw">◐</button>
            <Link to="/profil" className="btn quiet sm">Profil</Link>
            <Link to="/zrodla" className="btn quiet sm"><span><i className={`dot ${connected || src?.demo ? 'on' : ''}`} />Źródła</span></Link>
            {connected && !src.demo && <button className="btn sm" onClick={sync} disabled={syncing}>{syncing ? 'Pobieram…' : 'Synchronizuj'}</button>}
          </div>
        </div>
      </div>
      <main className="wrap">{id ? <Activity key={id} id={Number(id)} /> : Page ? <Page /> : <div className="empty"><b>Nie ma takiej strony</b><Link to="/" className="link">Wróć do przeglądu</Link></div>}</main>
      {message && <div className="toast" role="status">{message}</div>}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
