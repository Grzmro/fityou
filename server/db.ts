import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type DB = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  origin TEXT,
  sport TEXT NOT NULL,
  name TEXT NOT NULL,
  start_ms INTEGER NOT NULL,
  start_local TEXT NOT NULL,
  duration_s REAL NOT NULL,
  moving_s REAL,
  distance_m REAL,
  elev_gain_m REAL,
  avg_hr REAL,
  max_hr REAL,
  calories REAL,
  avg_power REAL,
  device TEXT,
  rpe REAL,
  notes TEXT,
  load REAL,
  load_method TEXT,
  analysis TEXT,
  merged_into INTEGER REFERENCES activities(id),
  hr_from INTEGER REFERENCES activities(id),
  deleted INTEGER NOT NULL DEFAULT 0,
  sport_fixed INTEGER NOT NULL DEFAULT 0,
  UNIQUE (source, source_id)
);
CREATE INDEX IF NOT EXISTS activities_start ON activities(start_ms);

CREATE TABLE IF NOT EXISTS streams (
  activity_id INTEGER PRIMARY KEY REFERENCES activities(id),
  data BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS efforts (
  activity_id INTEGER NOT NULL REFERENCES activities(id),
  sport TEXT NOT NULL,
  kind TEXT NOT NULL,
  target REAL NOT NULL,
  value REAL NOT NULL,
  start_s INTEGER NOT NULL,
  PRIMARY KEY (activity_id, kind, target)
);

CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY,
  sport TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  value REAL,
  method TEXT NOT NULL,
  quality REAL,
  status TEXT NOT NULL,
  reason TEXT NOT NULL,
  activity_id INTEGER REFERENCES activities(id),
  UNIQUE (activity_id, kind, method)
);

CREATE TABLE IF NOT EXISTS wellness (
  date TEXT NOT NULL,
  source TEXT NOT NULL,
  hrv REAL,
  rhr REAL,
  sleep_s REAL,
  sleep_score REAL,
  weight REAL,
  respiration REAL,
  ans_charge REAL,
  steps REAL,
  vo2max REAL,
  PRIMARY KEY (date, source)
);

CREATE TABLE IF NOT EXISTS checkins (
  date TEXT PRIMARY KEY,
  sleep INTEGER NOT NULL,
  energy INTEGER NOT NULL,
  soreness INTEGER NOT NULL,
  stress INTEGER NOT NULL,
  pain INTEGER NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS plan_sessions (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  sport TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  duration_min REAL NOT NULL,
  target_load REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned',
  activity_id INTEGER REFERENCES activities(id),
  template TEXT
);
CREATE INDEX IF NOT EXISTS plan_date ON plan_sessions(date);

CREATE TABLE IF NOT EXISTS strength_sets (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  exercise TEXT NOT NULL,
  set_no INTEGER NOT NULL,
  weight REAL NOT NULL,
  reps INTEGER NOT NULL,
  rpe REAL,
  activity_id INTEGER REFERENCES activities(id)
);
CREATE INDEX IF NOT EXISTS sets_ex ON strength_sets(exercise, date);

CREATE TABLE IF NOT EXISTS chat (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL,
  display TEXT NOT NULL,
  content TEXT NOT NULL,
  created_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export function openDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

export function kvGet<T>(db: DB, key: string): T | null {
  const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as T) : null;
}

export function kvSet(db: DB, key: string, value: unknown): void {
  db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
}

export function kvDelete(db: DB, key: string): void {
  db.prepare('DELETE FROM kv WHERE key = ?').run(key);
}

export function transaction<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
