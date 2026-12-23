import Anthropic from '@anthropic-ai/sdk';
import { SPORT_LABEL } from '../../shared/types.ts';
import { addDays, today } from '../dates.ts';
import type { DB } from '../db.ts';
import { getPhysio, getProfile, listActivities, listWellness } from '../store.ts';
import { fitness, listPlan, readiness, runLevel } from './service.ts';

const MODEL = 'claude-opus-5-6';

const SYSTEM = `Jesteś osobistym trenerem sportów wytrzymałościowych i siłowych w aplikacji fityou. Rozmawiasz po polsku, na „ty”, rzeczowo i życzliwie.

Każda wiadomość zaczyna się blokiem <dane> z aktualnym stanem zawodnika. To Twoje jedyne źródło faktów o nim. Gdy czegoś tam nie ma, powiedz to wprost i zapytaj, zamiast zgadywać. Wartości oznaczone „szacunek” traktuj ostrożnie.

Odpowiadaj krótko: najpierw rekomendacja, potem liczby, które za nią stoją. Zwykle wystarczy do 150 słów. Trening opisuj czasem trwania, strefami i bpm z danych. Nie używaj tabel ani nagłówków.

Aplikacja sama układa plan. Jeśli proponujesz zmianę, powiedz dokładnie, co zmienić w planie, bo sam go nie edytujesz.

Zasady oparte na badaniach, z których korzysta plan: pojedynczy bieg najwyżej o 10% dłuższy niż najdłuższy z 30 dni; około 80% czasu spokojnie; przed startem mniejsza objętość przy tej samej intensywności; samopoczucie waży więcej niż HRV i TSB. TSB i tempo wzrostu CTL to wskaźniki pomocnicze, nie granice kontuzji. Nie wymyślaj nazwisk ani wyników badań; źródła są w zakładce Badania.

Przy bólu, zawrotach głowy, bólu w klatce, omdleniu albo objawach choroby zaleć przerwanie treningu i konsultację z lekarzem. Nie stawiaj diagnoz i nie układaj diet leczniczych.`;

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  display: string;
}

export const chatHistory = (db: DB) => db.prepare('SELECT id, role, display FROM chat ORDER BY id').all() as unknown as ChatMessage[];
export const clearChat = (db: DB) => db.exec('DELETE FROM chat');

/** Dane idą w treści wiadomości, a nie w prompcie systemowym, żeby wcześniejsza rozmowa pozostała niezmieniona. */
export async function* askCoach(db: DB, question: string): AsyncGenerator<string> {
  const content = `<dane>\n${athleteContext(db)}\n</dane>\n\n${question}`;
  const history = db.prepare('SELECT role, content FROM chat ORDER BY id').all() as unknown as { role: 'user' | 'assistant'; content: string }[];
  const client = new Anthropic();
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 16_000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium' },
    cache_control: { type: 'ephemeral' },
    system: SYSTEM,
    messages: [...history, { role: 'user', content }],
  });
  let answer = '';
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      answer += event.delta.text;
      yield event.delta.text;
    }
  }
  const final = await stream.finalMessage();
  if (final.stop_reason === 'refusal' || !answer.trim()) throw new Error('Model nie odpowiedział na to pytanie. Spróbuj zapytać inaczej.');
  const add = db.prepare('INSERT INTO chat (role, display, content, created_ms) VALUES (?, ?, ?, ?)');
  add.run('user', question, content, Date.now());
  add.run('assistant', answer, answer, Date.now());
}

export function chatErrorMessage(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError || (err as Error)?.constructor?.name === 'CredentialsError') return 'Brak dostępu do Claude. Zaloguj się poleceniem „ant auth login” albo wpisz ANTHROPIC_API_KEY do pliku .env, potem uruchom aplikację ponownie. Kroki są w pliku README.';
  if (err instanceof Anthropic.RateLimitError) return 'Za dużo zapytań naraz. Spróbuj za chwilę.';
  if (err instanceof Anthropic.APIConnectionError) return 'Brak połączenia z Claude. Sprawdź internet.';
  if (err instanceof Anthropic.APIError) return `Claude zwrócił błąd ${err.status ?? ''}: ${err.message}`;
  return (err as Error)?.message ?? 'Nieznany błąd';
}

const n = (x: number | null | undefined, d = 0) => (x == null ? '—' : x.toFixed(d));
const pace = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}/km`;

export function athleteContext(db: DB): string {
  const now = today();
  const p = getProfile(db);
  const g = p.goal;
  const f = fitness(db).at(-1);
  const r = readiness(db, now);
  const level = runLevel(db);
  const lines = [
    `Dziś: ${now}`,
    `Cel: ${g.type}${g.raceDate ? `, start ${g.raceDistanceKm} km dnia ${g.raceDate}` : ''}; główny sport: ${SPORT_LABEL[g.mainSport]}; poziom: ${g.level}; dni treningowe (0=pn): ${g.days.join(',')}; limit ${g.maxHours} h/tydz.; siła ${g.strengthPerWeek}×/tydz.`,
    p.birthYear ? `Wiek: ok. ${new Date().getFullYear() - p.birthYear}` : 'Wiek: nieznany',
    ...(['run', 'ride', 'swim'] as const).map((s) => {
      const x = getPhysio(db, s);
      return `${SPORT_LABEL[s]}: LTHR ${x.lthr}${x.lthrEstimated ? ' (szacunek)' : x.lthrMargin ? ` (±${x.lthrMargin})` : ''}, HRmax ${x.hrMax} (${x.hrMaxSource}), strefy ${x.zones.map((z) => `Z${z.n} ${z.lo}-${z.hi}`).join(', ')}`;
    }),
    f ? `Forma CTL ${n(f.ctl)}, zmęczenie ATL ${n(f.atl)}, świeżość TSB ${n(f.tsb)}` : 'Forma: brak treningów',
    `Gotowość dziś: ${r.score ?? '—'}/100, ${r.headline} ${r.parts.map((x) => `${x.label}: ${x.detail}`).join('; ')}`,
    level ? `VDOT ${n(level.vdot, 1)} z ${n(level.from.distance)} m (${level.from.date}); prognozy: ${level.predictions.map((x) => `${x.km} km ${n(x.seconds / 60)} min`).join(', ')}` : 'VDOT: brak danych',
    '', 'Treningi z 21 dni (data, sport, minuty, km, śr. tętno, obciążenie, RPE):',
    ...listActivities(db, { from: addDays(now, -21) }).map((a) => `${a.startLocal.slice(0, 10)} ${SPORT_LABEL[a.sport]} ${n(a.durationS / 60)} min${a.distanceM ? ` ${n(a.distanceM / 1000, 1)} km` : ''}${a.sport === 'run' && a.distanceM ? ` ${pace((a.movingS ?? a.durationS) / (a.distanceM / 1000))}` : ''} HR ${n(a.avgHr)} load ${n(a.load)} RPE ${a.rpe ?? '—'}${a.notes ? ` „${a.notes.slice(0, 120)}”` : ''}`),
    '', 'Plan (14 dni):',
    ...listPlan(db, addDays(now, -3), addDays(now, 11)).map((s) => `${s.date} ${s.title} ${s.durationMin} min [${s.status}]`),
    '', 'Regeneracja z 10 dni (data, źródło, HRV, tętno spocz., sen h):',
    ...listWellness(db, addDays(now, -10)).map((w) => `${w.date} ${w.source} ${n(w.hrv)} ${n(w.rhr)} ${n(w.sleepS == null ? null : w.sleepS / 3600, 1)}`),
  ];
  return lines.join('\n');
}
