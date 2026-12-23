import { EVIDENCE, RULES_OF_THUMB, type Paper } from '../../../shared/evidence.ts';
import { Section } from '../lib.tsx';

const Papers = ({ items }: { items: Paper[] }) => (
  <ul className="papers">{items.map((p) => <li key={p.url}><a className="link" href={p.url} target="_blank" rel="noreferrer">{p.label}</a> <span className="muted">{p.title}</span></li>)}</ul>
);

export function Research() {
  return (
    <>
      <div className="page-head"><div><h1>Badania</h1><p>Skąd biorą się reguły planu, stref i gotowości. Przy każdej piszę, co z niej wynika dla Ciebie i czego badania nie rozstrzygają.</p></div></div>
      <Section n={1} title="Reguły oparte na badaniach">
        {EVIDENCE.map((e) => (
          <article className="source" key={e.id} id={e.id}>
            <div><h3>{e.topic}</h3><p style={{ marginTop: 8 }}><span className={`tag ${e.certainty === 'mocne' ? 'solid' : ''}`}>dowody {e.certainty}</span></p></div>
            <div className="study">
              <p>{e.rule}</p>
              <p className="muted">{e.finding}</p>
              <p className="muted"><b>Ograniczenia:</b> {e.limits}</p>
              <Papers items={e.papers} />
            </div>
          </article>
        ))}
      </Section>
      <Section n={2} title="Reguły z praktyki trenerskiej">
        {RULES_OF_THUMB.map((r) => <article className="source" key={r.title}><h3>{r.title}</h3><div className="study"><p className="muted">{r.text}</p>{r.papers.length > 0 && <Papers items={r.papers} />}</div></article>)}
      </Section>
      <p className="small muted" style={{ marginTop: 32, maxWidth: '68ch' }}>Ocena siły dowodów jest uproszczona i moja własna: uwzględnia rodzaj badań, ich liczbę i zgodność. Wyniki opisują grupy, a Ty możesz reagować inaczej.</p>
    </>
  );
}
