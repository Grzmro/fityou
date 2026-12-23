import type { ActivityAnalysis, ActivityRow, Insight, PlanSession } from '../../shared/types.ts';

const EASY = new Set(['easy', 'long', 'strides']);
const pct = (x: number) => `${Math.round(x)}%`;

/** Komentarz trenera do pojedynczego treningu. */
export function reviewActivity(a: ActivityRow, x: ActivityAnalysis | null, session: PlanSession | null): Insight[] {
  const out: Insight[] = [];
  const z = x?.zoneSeconds;
  const total = z?.reduce((p, c) => p + c, 0) ?? 0;
  if (z && total > 600) {
    const easy = ((z[0] + z[1]) / total) * 100;
    if (session && EASY.has(session.type)) {
      if (easy < 75) out.push({ tone: 'warn', title: 'Za mocno jak na spokojny trening', text: `Tylko ${pct(easy)} czasu w Z1–Z2. Następnym razem zwolnij, nawet jeśli oznacza to marsz pod górę.` });
      else out.push({ tone: 'good', title: 'Spokojnie, tak jak trzeba', text: `${pct(easy)} czasu w Z1–Z2. Taki trening buduje bazę bez kosztu dla akcentów.` });
    } else if (session && ['threshold', 'vo2', 'tempo'].includes(session.type)) {
      const hard = ((session.type === 'tempo' ? z[2] + z[3] : z[3] + z[4]) / 60);
      out.push(hard >= 10 ? { tone: 'good', title: 'Akcent zaliczony', text: `${Math.round(hard)} min w docelowych strefach.` } : { tone: 'info', title: 'Akcent wyszedł lżej', text: `Tylko ${Math.round(hard)} min w docelowych strefach. Jeśli był zapas sił, następnym razem zacznij odważniej.` });
    } else if (!session) out.push({ tone: 'info', title: 'Rozkład wysiłku', text: `${pct(easy)} czasu spokojnie (Z1–Z2), ${pct(((z[3] + z[4]) / total) * 100)} mocno (Z4–Z5).` });
  }
  if (x?.decoupling != null && z && total > 2400 && (z[0] + z[1] + z[2]) / total > 0.8) {
    const d = x.decoupling;
    const v = Math.abs(d).toFixed(1).replace('.', ',');
    if (d < 5) out.push({ tone: 'good', title: 'Stabilna wydolność tlenowa', text: `Relacja tempa do tętna zmieniła się tylko o ${v}% między połowami. Trenerzy przyjmują poniżej 5% za dobrą bazę na ten dystans.` });
    else out.push({ tone: 'info', title: 'Tętno dryfuje', text: `W drugiej połowie to samo tempo kosztowało o ${v}% więcej. Pomoże więcej spokojnej objętości, chłodniejsza pora i picie po drodze.` });
  }
  if (x?.strapVsWatch) {
    const d = x.strapVsWatch.meanAbsDiff;
    out.push({ tone: d > 5 ? 'warn' : 'info', title: 'Zegarek kontra opaska', text: `Średnia różnica ${d.toFixed(1).replace('.', ',')} bpm.${d > 5 ? ' Do akcentów zakładaj opaskę, bo czujnik z nadgarstka mocno się myli.' : ' Czujnik zegarka radzi sobie dobrze.'} W analizie używam opaski.` });
  }
  if (a.loadMethod === 'estimate') out.push({ tone: 'info', title: 'Obciążenie zgadnięte', text: 'Trening nie ma tętna ani oceny RPE. Wpisz RPE, a policzę go dokładniej.' });
  return out;
}
