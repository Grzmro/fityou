import { useCallback, useEffect, useState, useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode } from 'react';
import type { ActivityRow } from '../../shared/types.ts';

export async function api<T>(path: string, init?: { method?: string; json?: unknown; body?: BodyInit; headers?: Record<string, string> }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init?.method ?? 'GET',
      headers: { ...(init?.json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
      body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    });
  } catch {
    throw new Error('Serwer aplikacji nie odpowiada. Sprawdź, czy okno z „npm start” nadal działa.');
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error ?? `Błąd ${res.status}`);
  return data as T;
}

const DATA_EVENT = 'fityou:data';
/** Odświeża wszystkie widoczne dane po zmianie albo synchronizacji. */
export const refreshAll = () => window.dispatchEvent(new Event(DATA_EVENT));

export function useData<T>(path: string): { data: T | null; error: string | null; reload: () => void } {
  const [state, setState] = useState<{ path: string; data: T | null; error: string | null }>({ path, data: null, error: null });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let live = true;
    api<T>(path).then((data) => live && setState({ path, data, error: null }), (err: Error) => live && setState((s) => ({ path, data: s.path === path ? s.data : null, error: err.message })));
    return () => void (live = false);
  }, [path, tick]);
  useEffect(() => {
    window.addEventListener(DATA_EVENT, reload);
    return () => window.removeEventListener(DATA_EVENT, reload);
  }, [reload]);
  return state.path === path ? { ...state, reload } : { data: null, error: null, reload };
}

let toastText: string | null = null;
let toastTimer = 0;
const toastSubs = new Set<() => void>();
export function toast(text: string) {
  toastText = text;
  toastSubs.forEach((f) => f());
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastText = null;
    toastSubs.forEach((f) => f());
  }, 6000);
}
export const useToast = () => useSyncExternalStore((f) => (toastSubs.add(f), () => void toastSubs.delete(f)), () => toastText);

/** Wykonuje akcję, pokazuje błąd i odświeża dane. */
export async function act(fn: () => Promise<unknown>, done?: string): Promise<boolean> {
  try {
    await fn();
    if (done) toast(done);
    refreshAll();
    return true;
  } catch (err) {
    toast((err as Error).message);
    return false;
  }
}

export function navigate(to: string) {
  history.pushState(null, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}
const subscribeUrl = (f: () => void) => (window.addEventListener('popstate', f), () => window.removeEventListener('popstate', f));
export const usePath = () => useSyncExternalStore(subscribeUrl, () => location.pathname);

export function Link({ to, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a href={to} {...rest} onClick={(e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
      e.preventDefault();
      navigate(to);
    }} />
  );
}

export function Section({ n, title, side, children }: { n: number; title: string; side?: ReactNode; children: ReactNode }) {
  return (
    <section className="sec">
      <header><h2><span>{String(n).padStart(2, '0')} //</span> {title}</h2>{side}</header>
      {children}
    </section>
  );
}

export function Stat({ label, value, unit, note }: { label: string; value: ReactNode; unit?: string; note?: ReactNode }) {
  return <div className="stat"><span className="label">{label}</span><b>{value}{unit && <small>{unit}</small>}</b>{note && <span className="small">{note}</span>}</div>;
}

export function Loading({ error }: { error: string | null }) {
  return <p className={error ? 'bad' : 'muted'} role={error ? 'alert' : 'status'}>{error ?? 'Wczytuję…'}</p>;
}

export function Seg<T extends string | number>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T | readonly T[]; onChange: (v: T) => void }) {
  const on = (v: T) => (Array.isArray(value) ? value.includes(v) : value === v);
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, text]) => <button key={v} type="button" aria-pressed={on(v)} onClick={() => onChange(v)}>{text}</button>)}</div>;
}

export function Notes({ items }: { items: { tone: 'good' | 'info' | 'warn'; title: string; text: string }[] }) {
  const icon = { good: '✓', info: 'i', warn: '!' };
  return <ul className="notes">{items.map((x) => <li key={x.title}><span className={x.tone === 'info' ? 'muted' : x.tone} aria-hidden><b>{icon[x.tone]}</b></span><div><b>{x.title}</b><p>{x.text}</p></div></li>)}</ul>;
}

export function plural(n: number, one: string, few: string, many: string) {
  if (n === 1) return one;
  const d = n % 10;
  const h = n % 100;
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
}
const MONTHS = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
export const DAYS = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'];
export const fmt = (x: number | null | undefined, d = 0) => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(d).replace('.', ',').replace(/^-/, '−'));
export const signed = (x: number, d = 0) => `${x > 0 ? '+' : ''}${fmt(x, d)}`;
export const day = (iso: string, year = false) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}${year ? ` ${iso.slice(0, 4)}` : ''}`;
export const weekday = (iso: string) => (new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay() + 6) % 7;
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export function clock(s: number | null | undefined): string {
  if (s == null || !Number.isFinite(s)) return '—';
  const r = Math.round(s);
  const p = (n: number) => String(n).padStart(2, '0');
  return r >= 3600 ? `${Math.floor(r / 3600)}:${p(Math.floor((r % 3600) / 60))}:${p(r % 60)}` : `${Math.floor(r / 60)}:${p(r % 60)}`;
}
export function hours(s: number): string {
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
export const km = (m: number | null | undefined) => (m ? `${fmt(m / 1000, m >= 100_000 ? 0 : 2)} km` : '—');
export const distanceName = (m: number) => (m === 1609.34 ? 'Mila' : m === 21_097.5 ? 'Półmaraton' : m === 42_195 ? 'Maraton' : m < 1000 ? `${m} m` : `${String(m / 1000).replace('.', ',')} km`);

/** Tempo albo prędkość w jednostce typowej dla dyscypliny. */
export function rate(sport: string, mps: number | null | undefined): string {
  if (!mps || mps < 0.2) return '—';
  if (sport === 'ride') return `${fmt(mps * 3.6, 1)} km/h`;
  if (sport === 'swim') return `${clock(100 / mps)}/100 m`;
  return `${clock(1000 / mps)}/km`;
}
export const avgRate = (a: ActivityRow) => (a.distanceM ? rate(a.sport, a.distanceM / (a.movingS ?? a.durationS)) : '—');
export const hasRate = (sport: string) => ['run', 'ride', 'swim', 'walk'].includes(sport);
