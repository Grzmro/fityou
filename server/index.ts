import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createApi } from './api.ts';
import { openDb } from './db.ts';
import { seedDemo } from './demo.ts';

const root = join(import.meta.dirname, '..');
const demo = process.argv.includes('--demo');
const port = Number(process.env.PORT) || 8080;
const db = openDb(join(root, 'data', demo ? 'demo.db' : 'fityou.db'));
if (demo) seedDemo(db);

const app = new Hono();
app.route('/api', createApi(db, { demo, redirectUri: `http://localhost:${port}/api/polar/callback` }));
app.use('*', serveStatic({ root: './dist' }));
app.get('*', (c) => {
  const page = join(root, 'dist', 'index.html');
  return existsSync(page) ? c.html(readFileSync(page, 'utf8')) : c.text('Brak zbudowanego interfejsu. Uruchom: npm start', 503);
});

// Tylko ten komputer: aplikacja trzyma dane zdrowotne i nie ma logowania.
const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => console.log(`fityou działa: http://localhost:${port}${demo ? '  (dane przykładowe)' : ''}`));
server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${port} jest zajęty. Zamknij drugą kopię albo ustaw PORT w pliku .env.` : err);
  process.exit(1);
});
