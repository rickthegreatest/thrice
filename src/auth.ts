import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { newId, newSecret, one, run, sha, tx, type Row } from './db.ts';
import { changed, Oops } from './core.ts';
import { config } from './config.ts';

const kdf = promisify(scrypt) as (p: string, s: string, n: number) => Promise<Buffer>;
const SESSION = 60 * 86_400_000;

export async function hashPass(p: unknown): Promise<string> {
  if (typeof p !== 'string' || p.length < 8 || p.length > 200) throw new Oops(400, 'Use a password of at least 8 characters');
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await kdf(p, salt, 32)).toString('hex')}`;
}
const DUMMY = `${'0'.repeat(32)}:${'0'.repeat(64)}`;
async function checkPass(p: string, stored: string) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await kdf(p, salt!, 32), Buffer.from(hash!, 'hex'));
}
const cleanEmail = (e: unknown) => {
  const s = typeof e === 'string' ? e.trim().toLowerCase() : '';
  if (s.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new Oops(400, 'That email address looks wrong');
  return s;
};
const cleanName = (n: unknown, what: string) => {
  const s = typeof n === 'string' ? n.trim() : '';
  if (!s || s.length > 60) throw new Oops(400, `${what} is missing or too long`);
  return s;
};

export function openSession(user: string): string {
  const token = newSecret();
  run(`DELETE FROM sessions WHERE expires<?`, Date.now());
  run(`INSERT INTO sessions VALUES(?,?,?)`, sha(token), user, Date.now() + SESSION);
  return token;
}
export const closeSession = (token: string) => run(`DELETE FROM sessions WHERE hash=?`, sha(token));
export const sessionUser = (token: string) =>
  token ? one(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user WHERE s.hash=? AND s.expires>?`, sha(token), Date.now()) : undefined;

function insertUser(ws: string, name: string, email: string, pass: string, owner: boolean): string {
  if (one(`SELECT id FROM users WHERE email=?`, email)) throw new Oops(409, 'That email address already has an account');
  const id = newId();
  run(`INSERT INTO users(id,ws,name,email,pass,owner,created_at) VALUES(?,?,?,?,?,?,?)`, id, ws, name, email, pass, owner ? 1 : 0, Date.now());
  return id;
}

export async function signUp(b: Row): Promise<string> {
  const name = cleanName(b.name, 'Your name'), email = cleanEmail(b.email), pass = await hashPass(b.password);
  return tx(() => {
    if (config.closed && one(`SELECT id FROM users LIMIT 1`)) throw new Oops(403, 'This Thrice is invite only. Ask a teammate for a link.');
    const ws = newId();
    run(`INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)`, ws, `${name}'s team`, Date.now());
    return insertUser(ws, name, email, pass, true);
  });
}
export async function logIn(b: Row): Promise<string> {
  const email = cleanEmail(b.email), u = one(`SELECT id,pass FROM users WHERE email=?`, email);
  const good = await checkPass(typeof b.password === 'string' ? b.password.slice(0, 200) : '', u?.pass ?? DUMMY);
  if (!u || !good) throw new Oops(401, 'Wrong email or password');
  return u.id;
}

export function makeToken(use: 'invite' | 'reset' | 'picture', ws: string | null, user: string | null, ms: number): string {
  const t = newSecret();
  run(`DELETE FROM tokens WHERE expires<?`, Date.now());
  run(`INSERT INTO tokens VALUES(?,?,?,?,?)`, sha(t), use, ws, user, Date.now() + ms);
  return t;
}
export const readToken = (use: string, t: unknown) => {
  const row = typeof t === 'string' ? one(`SELECT * FROM tokens WHERE hash=? AND use=? AND expires>?`, sha(t), use, Date.now()) : undefined;
  if (!row) throw new Oops(410, 'This link has expired. Ask for a new one.');
  return row;
};
export const inviteInfo = (t: unknown) => ({ team: one(`SELECT name FROM workspaces WHERE id=?`, readToken('invite', t).ws)!.name });

export async function join(b: Row): Promise<string> {
  const name = cleanName(b.name, 'Your name'), email = cleanEmail(b.email), pass = await hashPass(b.password);
  return tx(() => {
    const { ws } = readToken('invite', b.token);
    return insertUser(ws, name, email, pass, false);
  });
}
export async function resetPass(b: Row): Promise<string> {
  readToken('reset', b.token);
  const pass = await hashPass(b.password);
  return tx(() => {
    const { user, hash } = readToken('reset', b.token);
    run(`DELETE FROM tokens WHERE hash=?`, hash);
    run(`UPDATE users SET pass=? WHERE id=?`, pass, user);
    run(`DELETE FROM sessions WHERE user=?`, user);
    return user as string;
  });
}

export function newKey(ws: string, name: unknown): { id: string; key: string } {
  const key = `thr_${newSecret()}`, id = newId();
  run(`INSERT INTO keys(id,ws,name,hash,created_at) VALUES(?,?,?,?,?)`, id, ws, cleanName(name, 'A name'), sha(key), Date.now());
  return { id, key };
}
export function keyOwner(header: string | undefined): Row | undefined {
  const m = /^Bearer (thr_[\w-]{20,80})$/.exec(header ?? '');
  const k = m && one(`SELECT * FROM keys WHERE hash=?`, sha(m[1]!));
  if (!k) return;
  run(`UPDATE keys SET last_used=? WHERE id=?`, Date.now(), k.id);
  if (!k.last_used) changed(k.ws);          // the Connect page is waiting to see this
  return k;
}
