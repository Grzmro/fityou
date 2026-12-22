import { Fragment, useEffect, useRef, useState } from 'react';
import type { Profile } from '../../../shared/types.ts';
import { act, api, Link, Loading, useData } from '../lib.tsx';

interface Msg { id: number; role: 'user' | 'assistant'; display: string }
const IDEAS = ['Jak wyglądam przed kolejnym mocnym treningiem?', 'Mam tylko 30 minut. Co dziś zrobić?', 'Co najbardziej mnie teraz hamuje?', 'Jak podejść do najbliższego startu?'];

export function Coach() {
  const { data, error } = useData<{ enabled: boolean; messages: Msg[] }>('/chat');
  const { data: profile } = useData<Profile>('/profile');
  const [text, setText] = useState('');
  const [live, setLive] = useState<{ question: string; answer: string } | null>(null);
  const [problem, setProblem] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (live || data?.messages.length) end.current?.scrollIntoView({ block: 'nearest' }); }, [live, data?.messages.length]);
  if (!data) return <Loading error={error} />;

  const ask = async (question: string) => {
    if (!question.trim() || live) return;
    setText('');
    setProblem('');
    setLive({ question, answer: '' });
    try {
      const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }) });
      if (!res.ok || !res.body) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Serwer nie odpowiada');
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop()!;
        for (const line of lines) {
          const m = JSON.parse(line) as { text?: string; error?: string };
          if (m.error) throw new Error(m.error);
          setLive((l) => l && { ...l, answer: l.answer + m.text });
        }
      }
      await act(async () => {});
    } catch (err) {
      setProblem((err as Error).message);
      setText(question);
    }
    setLive(null);
  };

  if (!data.enabled) return (
    <>
      <div className="page-head"><div><h1>Rozmowa z trenerem</h1><p>Plan, gotowość i uwagi działają bez niej. Rozmowa dodaje pytania własnymi słowami.</p></div></div>
      <div className="grid" style={{ maxWidth: 640, gap: 16 }}>
        <p>Odpowiada Claude od firmy Anthropic. Po włączeniu każde pytanie wysyła do niej podsumowanie Twoich danych: cel, strefy, treningi z 21 dni z notatkami, plan, HRV, tętno i sen. Bez tras GPS i bez danych logowania.</p>
        <p className="muted">Potrzebny jest dostęp do API Claude, płatny za użycie. Instrukcja jest w pliku README.</p>
        <div><button className="btn primary" disabled={!profile?.goalSet} onClick={() => act(() => api('/profile', { method: 'PUT', json: { ...profile, aiEnabled: true } }), 'Rozmowa włączona')}>Zgadzam się, włącz rozmowę</button></div>
        {profile && !profile.goalSet && <p className="small muted">Najpierw <Link to="/profil" className="link">ustaw cel</Link>.</p>}
      </div>
    </>
  );
  const empty = !data.messages.length && !live;
  return (
    <>
      <div className="page-head"><div><h1>Rozmowa z trenerem</h1><p>Widzę Twoje treningi, plan i regenerację. To wsparcie treningowe, nie porada medyczna.</p></div>
        <div className="row">{!empty && <button className="btn sm" onClick={() => confirm('Usunąć tę rozmowę?') && act(() => api('/chat', { method: 'DELETE' }))}>Nowa rozmowa</button>}<button className="btn sm quiet" onClick={() => act(() => api('/profile', { method: 'PUT', json: { ...profile, aiEnabled: false } }), 'Rozmowa wyłączona')}>Wyłącz</button></div></div>
      <div className="chat">
        {empty && <div className="row">{IDEAS.map((q) => <button key={q} className="btn" onClick={() => ask(q)}>{q}</button>)}</div>}
        {data.messages.map((m) => <div key={m.id} className={`msg ${m.role}`}><Rich text={m.display} /></div>)}
        {live && <><div className="msg user">{live.question}</div><div className="msg" aria-live="polite">{live.answer ? <Rich text={live.answer} /> : <span className="muted">Patrzę w Twoje dane…</span>}</div></>}
        {problem && <p className="bad" role="alert">{problem}</p>}
        <div ref={end} />
      </div>
      <form className="ask" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
        <label className="field"><span>Twoje pytanie</span><textarea value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(text); } }} /></label>
        <button className="btn primary" disabled={!!live}>Zapytaj</button>
      </form>
    </>
  );
}

const bold = (s: string) => s.split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : <Fragment key={i}>{x}</Fragment>));
function Rich({ text }: { text: string }) {
  return <>{text.trim().split(/\n{2,}/).map((block, i) => {
    const lines = block.split('\n');
    return lines.every((l) => /^\s*([-*•]|\d+\.)\s/.test(l)) ? <ul key={i}>{lines.map((l, k) => <li key={k}>{bold(l.replace(/^\s*([-*•]|\d+\.)\s/, ''))}</li>)}</ul> : <p key={i}>{lines.map((l, k) => <Fragment key={k}>{k > 0 && <br />}{bold(l)}</Fragment>)}</p>;
  })}</>;
}
