import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { config } from './config.ts';

if (config.db !== ':memory:') mkdirSync(dirname(config.db), { recursive: true });
export const db = new DatabaseSync(config.db);
db.exec(`
PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;
CREATE TABLE IF NOT EXISTS workspaces(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0, slack_url TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE, pass TEXT NOT NULL, owner INTEGER NOT NULL DEFAULT 0, topics TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(hash TEXT PRIMARY KEY, use TEXT NOT NULL, ws TEXT, user TEXT, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS keys(
  id TEXT PRIMARY KEY, ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE, last_used INTEGER, created_at INTEGER NOT NULL);
-- every kind of question a project has asked, with the words and facts used last
CREATE TABLE IF NOT EXISTS kinds(
  ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, project TEXT NOT NULL, kind TEXT NOT NULL, topic TEXT NOT NULL,
  options TEXT NOT NULL, facts TEXT NOT NULL, locked INTEGER NOT NULL DEFAULT 0, quiet INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(ws, project, kind));
-- what Thrice may answer: "when these facts hold, say this". keys = every fact people saw while teaching it
CREATE TABLE IF NOT EXISTS rules(
  id TEXT PRIMARY KEY, ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, project TEXT NOT NULL, kind TEXT NOT NULL,
  facts TEXT NOT NULL, keys TEXT NOT NULL, answer TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, by_user TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS rules_kind ON rules(ws, project, kind);
CREATE TABLE IF NOT EXISTS asks(
  id TEXT PRIMARY KEY, ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, project TEXT NOT NULL, agent TEXT NOT NULL,
  kind TEXT NOT NULL, topic TEXT NOT NULL, question TEXT NOT NULL, detail TEXT NOT NULL, link TEXT NOT NULL, options TEXT NOT NULL,
  facts TEXT NOT NULL DEFAULT '{}', pictures TEXT NOT NULL DEFAULT '[]',
  risky INTEGER NOT NULL, spot INTEGER NOT NULL DEFAULT 0, rule TEXT, status TEXT NOT NULL DEFAULT 'open', to_user TEXT,
  answer TEXT, by_user TEXT, auto INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, answered_at INTEGER);
CREATE INDEX IF NOT EXISTS asks_open ON asks(ws, status, created_at);
CREATE INDEX IF NOT EXISTS asks_kind ON asks(ws, project, kind, answered_at);
CREATE INDEX IF NOT EXISTS asks_auto ON asks(ws, auto, answered_at);
CREATE TABLE IF NOT EXISTS pictures(
  id TEXT PRIMARY KEY, ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, type TEXT NOT NULL, data BLOB NOT NULL, created_at INTEGER NOT NULL);
`);

type Val = string | number | null | Uint8Array;
export type Row = Record<string, any>;
const cache = new Map<string, ReturnType<typeof db.prepare>>();
const prep = (sql: string) => cache.get(sql) ?? (cache.set(sql, db.prepare(sql)), cache.get(sql)!);
export const one = (sql: string, ...v: Val[]) => prep(sql).get(...v) as Row | undefined;
export const all = (sql: string, ...v: Val[]) => prep(sql).all(...v) as Row[];
export const run = (sql: string, ...v: Val[]) => Number(prep(sql).run(...v).changes);
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
export const newId = () => randomBytes(9).toString('base64url');
export const newSecret = () => randomBytes(24).toString('base64url');
export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
