/** The whole thing over real HTTP, with a stand-in for the mail service. */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const outbox: any[] = [];
const fake = createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  outbox.push({ path: req.url, method: req.method, body: b });
  res.setHeader('content-type', 'application/json');
  res.end('{}');
});
await new Promise<void>(r => fake.listen(0, '127.0.0.1', r));
const fakeUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
Object.assign(process.env, { DB_PATH: ':memory:', MAIL_KEY: 'k', MAIL_URL: `${fakeUrl}/mail`, MAIL_FROM: 'a@b.c' });
const { server } = await import('../src/server.ts');
const { slackMessage, isSlackUrl } = await import('../src/outside.ts');
await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => { server.closeAllConnections(); server.close(); fake.closeAllConnections(); fake.close(); });

async function http(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(base + path, { method, redirect: 'manual', headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await r.text();
  return { status: r.status, body: t && r.headers.get('content-type')?.includes('json') ? JSON.parse(t) : t as any, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '', headers: r.headers };
}
const signup = async (name: string) => { const r = await http('POST', '/api/signup', { name, email: `${name}@x.nl`, password: 'long enough' }); assert.equal(r.status, 200); return { cookie: r.cookie }; };
const rpc = (key: string, method: string, params: object = {}, id: number | undefined = 1) => http('POST', '/mcp', { jsonrpc: '2.0', id, method, params }, { authorization: `Bearer ${key}` });
const Q = { question: 'Use chart-kit?', kind: 'use-library', facts: { license: 'MIT' }, undo: 'easy', project: 'shop', topic: 'legal' };

test('sign up, connect an agent, answer from the app, agent gets it', async () => {
  const me = await signup('ann'), key = (await http('POST', '/api/keys', { name: 'Claude' }, me)).body.key;
  const init = await rpc(key, 'initialize', { protocolVersion: '2025-06-18' });
  assert.equal(init.body.result.protocolVersion, '2025-06-18');
  assert.equal((await http('POST', '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, { authorization: `Bearer ${key}` })).status, 202);
  assert.deepEqual((await rpc(key, 'tools/list')).body.result.tools.map((t: any) => t.name), ['ask', 'picture', 'check']);
  const waiting = rpc(key, 'tools/call', { name: 'ask', arguments: Q });
  let open: any[] = [];
  while (!open.length) open = (await http('GET', '/api/asks', undefined, me)).body;
  await http('POST', `/api/asks/${open[0].id}/answer`, { answer: 'Yes' }, me);
  const got = JSON.parse((await waiting).body.result.content[0].text);
  assert.deepEqual([got.status, got.answer, got.by], ['answered', 'Yes', 'ann']);
  assert.match((await rpc(key, 'tools/list')).body.result.tools[0].description, /use-library \(Yes \/ No; facts: license\)/);
  assert.equal((await rpc(key, 'tools/call', { name: 'ask', arguments: { ...Q, kind: '' } })).body.result.isError, true);
});
test('plain HTTP works too, and keys can be taken away', async () => {
  const me = await signup('bob'), k = (await http('POST', '/api/keys', { name: 'CI' }, me)).body, auth = { authorization: `Bearer ${k.key}` };
  const a = await http('POST', '/v1/asks', Q, auth);
  assert.equal(a.body.status, 'waiting');
  assert.equal((await http('GET', `/v1/asks/${a.body.id}`, undefined, auth)).body.status, 'waiting');
  await http('POST', `/api/keys/${k.id}/remove`, {}, me);
  assert.equal((await http('GET', `/v1/asks/${a.body.id}`, undefined, auth)).status, 401);
});
test('strangers, other sites and other teams get nothing', async () => {
  const a = await signup('cat'), b = await signup('dan');
  for (const p of ['me', 'asks', 'handled', 'flow', 'keys', 'stream']) assert.equal((await http('GET', `/api/${p}`)).status, 401, p);
  assert.equal((await http('POST', '/mcp', {}, { authorization: 'Bearer thr_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })).status, 401);
  assert.equal((await http('POST', '/api/pause', { paused: true }, { ...a, origin: 'https://evil.example' })).status, 403);
  await http('POST', '/api/try', {}, a);
  const id = (await http('GET', '/api/asks', undefined, a)).body[0].id;
  assert.equal((await http('POST', `/api/asks/${id}/answer`, { answer: 'Yes' }, b)).status, 404);
  assert.equal((await http('GET', '/api/asks', undefined, b)).body.length, 0);
  assert.equal((await http('GET', '/../src/server.ts')).status, 302);
  assert.equal((await http('GET', '/')).headers.get('content-security-policy')?.includes("script-src 'self'"), true);
});
test('pictures: one-time upload, shown only to the team', async () => {
  const me = await signup('eve'), other = await signup('fay'), key = (await http('POST', '/api/keys', { name: 'Claude' }, me)).body.key;
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(50)]);
  const address = async () => /curl -sS -T \S+ (\S+)$/.exec((await rpc(key, 'tools/call', { name: 'picture' })).body.result.content[0].text)![1]!;
  const put = (to: string, body: Buffer) => fetch(to, { method: 'PUT', body: new Uint8Array(body) });
  const to = await address(), id = (await (await put(to, png)).json() as any).picture;
  assert.equal((await put(to, png)).status, 410, 'the address works once');
  assert.equal((await put(await address(), Buffer.from('<html>'))).status, 415);
  assert.equal((await put(await address(), Buffer.alloc(4_100_000))).status, 413);
  await http('POST', '/v1/asks', { ...Q, options: ['Left', 'Right'], pictures: [id, id] }, { authorization: `Bearer ${key}` });
  assert.deepEqual((await http('GET', '/api/asks', undefined, me)).body[0].pictures, [id, id]);
  const seen = await http('GET', `/api/pictures/${id}`, undefined, me);
  assert.deepEqual([seen.status, seen.headers.get('content-type')], [200, 'image/png']);
  assert.equal((await http('GET', `/api/pictures/${id}`, undefined, other)).status, 404);
  assert.equal((await http('GET', `/api/pictures/${id}`)).status, 401);
});
test('invite as many people as you like', async () => {
  const me = await signup('gus'), token = (await http('POST', '/api/invite', {}, me)).body.url.slice(3);
  assert.equal((await http('GET', `/api/invite?t=${token}`)).body.team, "gus's team");
  for (const n of ['hal', 'ivy', 'jo', 'kay']) assert.equal((await http('POST', '/api/join', { token, name: n, email: `${n}@x.nl`, password: 'long enough' })).status, 200);
  assert.equal((await http('GET', '/api/me', undefined, me)).body.team.length, 5);
});
test('forgotten password: one link, works once, ends old sessions', async () => {
  const me = await signup('ian');
  assert.equal((await http('POST', '/api/forgot', { email: 'nobody@x.nl' })).status, 200);
  const before = outbox.length;
  await http('POST', '/api/forgot', { email: 'ian@x.nl' });
  while (outbox.length === before) await new Promise(r => setTimeout(r, 5));
  const token = /reset#([\w-]+)/.exec(JSON.parse(outbox.at(-1).body).text)![1];
  assert.equal((await http('POST', '/api/reset', { token, password: 'brand new one' })).status, 200);
  assert.equal((await http('POST', '/api/reset', { token, password: 'brand new two' })).status, 410);
  assert.equal((await http('GET', '/api/me', undefined, me)).status, 401);
  assert.equal((await http('POST', '/api/login', { email: 'ian@x.nl', password: 'long enough' })).status, 401);
  assert.equal((await http('POST', '/api/login', { email: 'IAN@x.nl', password: 'brand new one' })).status, 200);
});
test('Slack: only real Slack addresses, and text cannot smuggle in markup', () => {
  assert.equal(isSlackUrl('https://hooks.slack.com/services/T0/B0/abc'), true);
  for (const bad of ['http://hooks.slack.com/services/a', 'https://hooks.slack.com.evil.io/services/a', 'https://127.0.0.1/services/a']) assert.equal(isSlackUrl(bad), false);
  assert.match(JSON.stringify(slackMessage({ id: 'x', question: '<!channel> hi', project: 'p', topic: 'code' })), /&lt;!channel&gt; hi/);
});
test('guessing passwords is slowed down', async () => {
  let last = 0;
  for (let i = 0; i < 11; i++) last = (await http('POST', '/api/login', { email: 'zed@x.nl', password: 'nope' })).status;
  assert.equal(last, 429);
});
test('agents get an address they can reach', async () => {
  const me = await signup('lou'), { address } = (await http('GET', '/api/me', undefined, me)).body;
  assert.equal(address, base);
  assert.equal((await fetch(`${address}/health`)).status, 200);
});
