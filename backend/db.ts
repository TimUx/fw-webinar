import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { config } from './config.ts';

/** Every entry is executed once. Never change an existing entry, append a new one. */
const MIGRATIONS = [`
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE webinars (
    id TEXT PRIMARY KEY,
    draft TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    published TEXT,
    published_at TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    invite_only INTEGER NOT NULL DEFAULT 0,
    source_file TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE invitations (
    id TEXT PRIMARY KEY,
    webinar_id TEXT NOT NULL REFERENCES webinars(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    created_at TEXT NOT NULL,
    sent_at TEXT
  );
  CREATE INDEX invitations_webinar ON invitations(webinar_id);
  -- Results are kept if the webinar is deleted, therefore no foreign key
  CREATE TABLE results (
    id TEXT PRIMARY KEY,
    webinar_id TEXT NOT NULL,
    webinar_title TEXT NOT NULL,
    invitation_id TEXT,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    score INTEGER NOT NULL,
    total_questions INTEGER NOT NULL,
    percentage INTEGER NOT NULL,
    passed INTEGER NOT NULL,
    confirmed INTEGER NOT NULL,
    answers TEXT NOT NULL,
    completed_at TEXT NOT NULL,
    certificate_token TEXT NOT NULL UNIQUE
  );
  CREATE INDEX results_webinar ON results(webinar_id);
  CREATE TABLE jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    webinar_id TEXT,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    attempts INTEGER NOT NULL DEFAULT 0,
    run_after INTEGER NOT NULL DEFAULT 0,
    progress INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX jobs_status ON jobs(status);
`];

fs.mkdirSync(config.dataDir, { recursive: true });
const database = new DatabaseSync(path.join(config.dataDir, 'webinar.db'));
database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

/** Everything inside is stored completely or not at all. Must not contain await. */
export function transaction<T>(action: () => T): T {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

const current = (database.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
if (current > MIGRATIONS.length) {
  throw new Error('Die Datenbank stammt aus einer neueren Programmversion.');
}
MIGRATIONS.slice(current).forEach((sql, index) => transaction(() => {
  database.exec(sql);
  database.exec(`PRAGMA user_version = ${current + index + 1}`);
}));

export const all = <T>(sql: string, ...values: SQLInputValue[]) => database.prepare(sql).all(...values) as T[];
export const get = <T>(sql: string, ...values: SQLInputValue[]) => database.prepare(sql).get(...values) as T | undefined;
export const run = (sql: string, ...values: SQLInputValue[]) => database.prepare(sql).run(...values);
export const closeDatabase = () => database.close();

export function readSetting<T>(key: string, fallback: T): T {
  const row = get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
  return row ? JSON.parse(row.value) as T : fallback;
}

export function writeSetting(key: string, value: unknown): void {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key, JSON.stringify(value));
}
