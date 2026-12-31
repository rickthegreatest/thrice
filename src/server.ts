import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { extname } from 'node:path';
import { createHash } from 'node:crypto';
import { config } from './config.ts';
import { all, one, run, type Row } from './db.ts';
import * as auth from './auth.ts';
import * as core from './core.ts';
import * as out from './outside.ts';
import { mcp } from './mcp.ts';
const { Oops } = core;

/* ---------- files, read once ---------- */
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const PUBLIC = new URL('../public/', import.meta.url);
const load = (name: string) => { const body = readFileSync(new URL(name, PUBLIC)); return { body, type: TYPES[extname(name)] ?? 'application/octet-stream', tag: `"${createHash('sha1').update(body).digest('base64url')}"` }; };
const files = new Map(readdirSync(PUBLIC).filter(f => TYPES[extname(f)]).map(f => [f, load(f)]));
const page = (path: string) => path === '/' ? 'index.html' : path === '/docs' ? 'docs.html'
  : path === '/app' || path.startsWith('/app/') ? 'app.html'
  : path === '/login' || path === '/join' || path === '/reset' || path.startsWith('/i/') ? 'enter.html' : path.slice(1);

const HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
  ...(config.baseUrl.startsWith('https') ? { 'cross-origin-opener-policy': 'same-origin', 'strict-transport-security': 'max-age=31536000' } : {}),
};

/* ---------- small helpers ---------- */
const json = (res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => {
  res.writeHead(status, { ...HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store', ...extra });
  res.end(body === undefined ? '' : JSON.stringify(body));
};
async function bytes(req: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size <= max) chunks.push(c);
    else if (size > max * 5) break;            // far too big: hang up
    else chunks.length = 0;                    // too big: hear it out, or the sender sees a broken connection instead of the reason
  }
  if (size > max) throw new Oops(413, 'That is too big');
  return Buffer.concat(chunks);
}
async function body(req: IncomingMessage): Promise<Row> {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new Oops(415, 'Send JSON');
  let v: unknown;
  try { v = JSON.parse((await bytes(req, 64_000)).toString('utf8')); } catch (e) { if (e instanceof Oops) throw e; throw new Oops(400, 'That is not valid JSON'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Oops(400, 'Send a JSON object');
  return v as Row;
}
const cookie = (req: IncomingMessage) => /(?:^|;\s*)thrice=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
const setCookie = (token: string, age = 60 * 86400) => ({ 'set-cookie': `thrice=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${config.baseUrl.startsWith('https') ? '; Secure' : ''}` });
const ip = (req: IncomingMessage) => (config.trustProxy && String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim()) || req.socket.remoteAddress || '';

/** Where agents should connect. Not every agent can reach a ".local" name, so without a real address it gets the number of this machine. */
export function agentAddress(req: IncomingMessage) {
  if (process.env.BASE_URL && !new URL(config.baseUrl).hostname.endsWith('.local')) return config.baseUrl;
  const at = (req.socket.localAddress ?? '127.0.0.1').replace(/^::ffff:/, '').replace(/%.*/, '');
  return `http://${at === '::1' ? '127.0.0.1' : at.includes(':') ? `[${at}]` : at}:${req.socket.localPort}`;
}

const hits = new Map<string, { n: number; until: number }>();
function limit(key: string, max: number, ms: number) {
  const now = Date.now(), h = hits.get(key);
  if (!h || h.until < now) { hits.set(key, { n: 1, until: now + ms }); return; }
  if (++h.n > max) throw new Oops(429, 'Too many tries. Wait a few minutes.');
}
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (h.until < now) hits.delete(k); }, 60_000).unref();

/** Browsers say where a request comes from; other sites may not change anything here. */
function sameSite(req: IncomingMessage) {
  const from = req.headers.origin;
  if (from && (!URL.canParse(from) || new URL(from).host !== req.headers.host)) throw new Oops(403, 'Wrong site');
}

/* ---------- live updates ---------- */
const streams = new Map<ServerResponse, string>();
core.onChange((ws, fresh) => {
  for (const [res, w] of streams) if (w === ws) res.write('data: 1\n\n');
  if (fresh) void out.tellSlack(fresh);
});
setInterval(() => { for (const res of streams.keys()) res.write(': still here\n\n'); }, 25_000).unref();

/* ---------- what the app can do ---------- */
const teamOf = (ws: string) => all(`SELECT id,name,owner,topics FROM users WHERE ws=? ORDER BY created_at`, ws).map(u => ({ ...u, owner: !!u.owner, topics: JSON.parse(u.topics) }));
function me(u: Row) {
  const ws = one(`SELECT * FROM workspaces WHERE id=?`, u.ws)!;
  return {
    id: u.id, name: u.name, owner: !!u.owner, topics: core.TOPICS, team: teamOf(u.ws),
    workspace: { name: ws.name, paused: !!ws.paused, slack: !!ws.slack_url },
    connected: !!one(`SELECT id FROM keys WHERE ws=? AND last_used IS NOT NULL`, u.ws),
    today: one(`SELECT COUNT(*) n FROM asks WHERE ws=? AND auto=1 AND answered_at>?`, u.ws, Date.now() - 86_400_000)!.n,
  };
}
const ownerOnly = (u: Row) => { if (!u.owner) throw new Oops(403, 'Only the owner can do this'); };

type Handler = (u: Row, b: Row, id: string) => unknown;
const api: Record<string, Handler> = {
  'GET me': u => me(u),
  'GET asks': u => core.openAsks(u),
  'POST asks/:id/answer': (u, b, id) => ({ learned: !!core.answer(u, id, b.answer, b.remember === true).learned }),
  'POST asks/:id/pass': (u, b, id) => core.pass(u, id, b.to),
  'POST asks/:id/drop': (u, _b, id) => core.drop(u, id),
  'GET handled': u => core.handled(u.ws),
  'POST rules/:id/forget': (u, _b, id) => core.forget(u, id),
  'POST lock': (u, b) => core.lock(u, b.project, b.kind, b.locked === true),
  'POST pause': (u, b) => { run(`UPDATE workspaces SET paused=? WHERE id=?`, b.paused ? 1 : 0, u.ws); },
  'GET flow': u => core.flow(u.ws),
  'GET keys': u => all(`SELECT id,name,last_used,created_at FROM keys WHERE ws=? ORDER BY created_at DESC`, u.ws),
  'POST keys': (u, b) => auth.newKey(u.ws, b.name),
  'POST keys/:id/remove': (u, _b, id) => { run(`DELETE FROM keys WHERE id=? AND ws=?`, id, u.ws); },
  'POST try': u => { core.ask(u.ws, { question: 'May I use “chart-kit” to draw the sales graph?', kind: 'use-library', facts: { license: 'MIT' }, undo: 'easy', project: 'try-out', topic: 'legal', detail: 'It saves about a day of work.' }, 'Test'); },
  'POST invite': u => ({ url: `/i/${auth.makeToken('invite', u.ws, null, 7 * 86_400_000)}` }),
  'POST people/:id/topics': (u, b, id) => {
    if (id !== u.id) ownerOnly(u);
    const topics = Array.isArray(b.topics) ? core.TOPICS.filter(t => b.topics.includes(t)) : [];
    run(`UPDATE users SET topics=? WHERE id=? AND ws=?`, JSON.stringify(topics), id, u.ws);
  },
  'POST people/:id/remove': (u, _b, id) => {
    ownerOnly(u);
    if (id === u.id) throw new Oops(400, 'You cannot remove yourself');
    if (run(`DELETE FROM users WHERE id=? AND ws=?`, id, u.ws)) run(`UPDATE asks SET to_user=NULL WHERE to_user=? AND ws=?`, id, u.ws);
  },
  'POST workspace': (u, b) => {
    ownerOnly(u);
    if (typeof b.name === 'string' && b.name.trim()) run(`UPDATE workspaces SET name=? WHERE id=?`, b.name.trim().slice(0, 60), u.ws);
    if (typeof b.slack === 'string') {
      const s = b.slack.trim();
      if (s && !out.isSlackUrl(s)) throw new Oops(400, 'That is not a Slack webhook address');
      run(`UPDATE workspaces SET slack_url=? WHERE id=?`, s || null, u.ws);
    }
  },
};

async function enter(req: IncomingMessage, res: ServerResponse, what: string) {
  sameSite(req);
  const b = await body(req);
  limit(`enter ${ip(req)}`, 30, 15 * 60_000);
  if (typeof b.email === 'string') limit(`mail ${b.email.trim().toLowerCase()}`, 10, 15 * 60_000);
  if (what === 'forgot') {
    const u = typeof b.email === 'string' ? one(`SELECT id,email FROM users WHERE email=?`, b.email.trim().toLowerCase()) : undefined;
    if (u) void out.sendMail(u.email, 'Your Thrice password', `Choose a new password: ${config.baseUrl}/reset#${auth.makeToken('reset', null, u.id, 3_600_000)}\n\nThis link works for one hour.`).catch(e => console.error('Mail failed:', e.message));
    return json(res, 200, {});                    // same reply either way: never reveals who has an account
  }
  const user = what === 'signup' ? await auth.signUp(b) : what === 'login' ? await auth.logIn(b) : what === 'join' ? await auth.join(b) : await auth.resetPass(b);
  json(res, 200, {}, setCookie(auth.openSession(user)));
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://x'), path = url.pathname, m = req.method ?? 'GET';

  /* agents: MCP and plain HTTP, both with a key */
  if (path === '/mcp' || path === '/v1/asks' || path.startsWith('/v1/asks/')) {
    const key = auth.keyOwner(req.headers.authorization);
    if (!key) return json(res, 401, { error: 'Missing or unknown key' }, { 'www-authenticate': 'Bearer' });
    if (path === '/mcp' && m !== 'POST') return json(res, 405, { error: 'POST only' }, { allow: 'POST' });
    limit(`key ${key.id}`, 600, 60_000);
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    if (path === '/mcp') {
      const reply = await mcp(key, await body(req), gone.signal, agentAddress(req));
      return reply ? json(res, 200, reply) : json(res, 202, undefined);
    }
    const hold = Math.min(50, Math.max(0, Number(url.searchParams.get('wait')) || 0)) * 1000;
    if (path === '/v1/asks' && m === 'POST') { const a = core.ask(key.ws, await body(req), key.name); return json(res, 200, core.result(await core.wait(key.ws, a.id, hold, gone.signal))); }
    if (path !== '/v1/asks' && m === 'GET') return json(res, 200, core.result(await core.wait(key.ws, path.slice(9), hold, gone.signal)));
    return json(res, 405, { error: 'Not allowed' });
  }

  if (path === '/health') return json(res, 200, { ok: true, db: !!one('SELECT 1 ok') });
  if (path.startsWith('/p/') && (m === 'PUT' || m === 'POST')) {          // a one-time picture upload, see the "picture" tool
    const { ws, hash } = auth.readToken('picture', path.slice(3).split('/')[0]);
    const id = core.savePicture(ws, await bytes(req, 4_000_000));
    run(`DELETE FROM tokens WHERE hash=?`, hash);
    return json(res, 200, { picture: id });
  }
  const door = /^\/api\/(signup|login|join|reset|forgot)$/.exec(path);
  if (door && m === 'POST') return enter(req, res, door[1]!);
  if (path === '/api/invite' && m === 'GET') return json(res, 200, auth.inviteInfo(url.searchParams.get('t')));

  if (path.startsWith('/api/')) {
    const user = auth.sessionUser(cookie(req));
    if (!user) throw new Oops(401, 'Log in first');
    if (path === '/api/stream') {
      res.writeHead(200, { ...HEADERS, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      res.write('data: 1\n\n'); streams.set(res, user.ws); res.on('close', () => streams.delete(res)); return;
    }
    if (m !== 'GET') sameSite(req);
    if (path === '/api/logout' && m === 'POST') { auth.closeSession(cookie(req)); return json(res, 200, {}, setCookie('', 0)); }
    if (path.startsWith('/api/pictures/') && m === 'GET') {
      const p = core.getPicture(user.ws, path.slice(14));
      if (!p) throw new Oops(404, 'This picture is gone');
      res.writeHead(200, { ...HEADERS, 'content-security-policy': "default-src 'none'; sandbox", 'content-type': p.type, 'cache-control': 'private, max-age=86400' });
      return void res.end(p.data);
    }
    const parts = path.slice(5).split('/');
    const id = parts.length === 3 ? parts[1]! : '';
    const fn = api[`${m} ${id ? `${parts[0]}/:id/${parts[2]}` : parts.join('/')}`];
    if (!fn) throw new Oops(404, 'Not found');
    const reply = (await fn(user, m === 'GET' ? {} : await body(req), id)) ?? {};
    return json(res, 200, path === '/api/me' ? { ...reply, address: agentAddress(req) } : reply);
  }

  if (m !== 'GET' && m !== 'HEAD') throw new Oops(405, 'Not allowed');
  const name = page(path), f = process.env.DEV ? (files.has(name) ? load(name) : undefined) : files.get(name);
  if (!f) { res.writeHead(302, { ...HEADERS, location: '/' }); res.end(); return; }
  if (req.headers['if-none-match'] === f.tag) { res.writeHead(304, HEADERS); res.end(); return; }
  res.writeHead(200, { ...HEADERS, 'content-type': f.type, etag: f.tag, 'cache-control': name.endsWith('.woff2') ? 'public, max-age=31536000, immutable' : 'no-cache' });
  res.end(m === 'HEAD' ? undefined : f.body);
}

export const server = createServer((req, res) => {
  handle(req, res).catch(e => {
    const known = e instanceof Oops;
    if (!known) console.error(e);
    if (res.headersSent) return res.end();
    json(res, known ? e.status : 500, { error: known ? e.message : 'Something broke on our side' });
  });
});
server.requestTimeout = 120_000;
if (import.meta.main) {
  server.listen(config.port, '::', () => console.log(`Thrice is on ${config.baseUrl}`));
  for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => { for (const r of streams.keys()) r.end(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
}
