import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const { run, one } = await import('../src/db.ts');
const core = await import('../src/core.ts');

let n = 0;
function team(...topics: string[][]) {
  const ws = `w${++n}`;
  run(`INSERT INTO workspaces(id,name,created_at) VALUES(?,?,0)`, ws, ws);
  return topics.map((t, i) => { const id = `${ws}u${i}`; run(`INSERT INTO users VALUES(?,?,?,?,?,?,?,0)`, id, ws, `P${i}`, `${id}@x.y`, 'x', i ? 0 : 1, JSON.stringify(t)); return one(`SELECT * FROM users WHERE id=?`, id)!; });
}
let q = 0;
const lib = (license = 'MIT', o = {}) => ({ question: `Use library ${++q}?`, kind: 'use-library', facts: { license }, undo: 'easy', project: 'shop', topic: 'legal', ...o });
const plain = (o = {}) => { const { facts, ...rest } = lib(); return { ...rest, kind: 'test-name', ...o }; };
const say = (u: any, a: any, v: string, remember = false) => core.answer(u, a.id, v, remember);
const teach = (u: any, make = () => lib(), v = 'Yes') => { for (let i = 0; i < 3; i++) say(u, core.ask(u.ws, make()), v, i === 2); };
const back = (u: any, i = 0) => core.openAsks(u)[0]!.backing[i];

test('the third time can be the last, for what the three had in common', () => {
  const [u] = team([]);
  for (let i = 0; i < 3; i++) {
    const a = core.ask(u!.ws, lib('MIT', { facts: { license: i ? 'mit' : 'MIT', size: String(i) } }));
    assert.equal(a.status, 'open');
    assert.equal(back(u).n, i);
    if (i) assert.deepEqual(back(u).when, { license: 'mit' });
    say(u, a, 'yes', i === 2);
  }
  const yes = core.ask(u!.ws, lib('MIT', { facts: { license: 'MIT', size: '99' } }));
  assert.deepEqual([yes.status, yes.answer, yes.auto], ['answered', 'Yes', 1]);
  assert.equal(core.ask(u!.ws, lib('AGPL')).status, 'open', 'another license is another question');
});
test('different answers for different facts do not disturb each other', () => {
  const [u] = team([]);
  for (const [l, v] of [['MIT', 'Yes'], ['AGPL', 'No'], ['MIT', 'Yes'], ['AGPL', 'No'], ['MIT', 'Yes'], ['AGPL', 'No']] as const) say(u, core.ask(u!.ws, lib(l)), v, true);
  assert.equal(core.ask(u!.ws, lib('MIT')).answer, 'Yes');
  assert.equal(core.ask(u!.ws, lib('AGPL')).answer, 'No', 'a standing no works too');
});
test('three yeses with nothing in common prove nothing', () => {
  const [u] = team([]);
  for (const l of ['MIT', 'ISC', 'Apache']) say(u, core.ask(u!.ws, lib(l)), 'Yes', true);
  assert.equal(core.ask(u!.ws, lib('AGPL')).status, 'open');
  assert.equal(core.ask(u!.ws, lib('MIT')).status, 'open');
});
test('a fact nobody saw while teaching goes to a person', () => {
  const [u] = team([]);
  teach(u);
  assert.equal(core.ask(u!.ws, lib('MIT', { facts: { license: 'MIT', tracks: 'visitors' } })).status, 'open');
  assert.equal(core.ask(u!.ws, lib('MIT', { facts: {} })).status, 'open', 'a missing fact too');
});
test('questions without facts simply count', () => {
  const [u] = team([]);
  teach(u, plain);
  assert.equal(core.ask(u!.ws, plain()).answer, 'Yes');
  assert.equal(core.ask(u!.ws, plain({ facts: { touches: 'production code' } })).status, 'open');
});
test('"remember" cannot skip ahead, and a different answer starts the count again', () => {
  const [u] = team([]);
  say(u, core.ask(u!.ws, lib()), 'Yes', true);
  assert.equal(core.ask(u!.ws, lib()).status, 'open');
  const [v] = team([]);
  for (const x of ['Yes', 'Yes', 'No']) say(v, core.ask(v!.ws, lib()), x, x === 'No');
  core.ask(v!.ws, lib());
  assert.deepEqual([back(v, 0).n, back(v, 1).n], [0, 1]);
});
test('"just this once" and "ask me again" both take three new answers', () => {
  const [u] = team([]);
  for (let i = 0; i < 3; i++) say(u, core.ask(u!.ws, lib()), 'Yes');
  const count = () => { const a = core.ask(u!.ws, lib()), n = back(u).n; say(u, a, 'Yes', true); return n; };
  assert.deepEqual([count(), count(), count()], [0, 1, 2]);
  assert.equal(core.ask(u!.ws, lib()).auto, 1);
  core.forget(u!, core.handled(u!.ws).rules[0].id);
  assert.deepEqual([count(), count(), count()], [0, 1, 2]);
});
test('risky questions and pictures always reach a person and never teach', () => {
  const [u] = team([]);
  teach(u);
  assert.equal(core.ask(u!.ws, lib('MIT', { undo: 'hard' })).status, 'open');
  assert.equal(core.ask(u!.ws, lib('MIT', { undo: undefined })).status, 'open', 'no claim about undo counts as risky');
  assert.equal(core.ask(u!.ws, lib('MIT', { question: 'Delete the old customers?' })).status, 'open', 'claimed easy, but it deletes');
  for (let i = 0; i < 4; i++) say(u, core.ask(u!.ws, lib('MIT', { kind: 'deploy-production' })), 'Yes', true);
  assert.equal(core.ask(u!.ws, lib('MIT', { kind: 'deploy-production' })).status, 'open');
  const png = Buffer.from('89504e470d0a1a0a00', 'hex'), look = () => lib('MIT', { kind: 'pick', options: ['Left', 'Right'], pictures: [core.savePicture(u!.ws, png), core.savePicture(u!.ws, png)] });
  for (let i = 0; i < 4; i++) say(u, core.ask(u!.ws, look()), 'Left', true);
  assert.equal(core.ask(u!.ws, look()).status, 'open');
});
test('every tenth automatic answer is checked, and a changed mind ends the rule', () => {
  const [u] = team([]);
  const ten = () => { for (let i = 1; i <= 9; i++) assert.equal(core.ask(u!.ws, lib()).auto, 1); return core.ask(u!.ws, lib()); };
  teach(u);
  const first = ten(); assert.deepEqual([first.status, first.spot], ['open', 1]);
  say(u, first, 'Yes');
  const second = ten(); assert.equal(second.status, 'open');
  say(u, second, 'No');
  assert.equal(core.ask(u!.ws, lib()).status, 'open');
});
test('a rule only answers when its answer is on offer, in its own project and team', () => {
  const [u] = team([]), [v] = team([]);
  teach(u);
  assert.equal(core.ask(u!.ws, lib('MIT', { options: ['Left', 'Right'] })).status, 'open');
  assert.equal(core.ask(u!.ws, lib('MIT', { project: 'other' })).status, 'open');
  assert.equal(core.ask(v!.ws, lib()).status, 'open');
});
test('pause and lock both bring a person back', () => {
  const [u] = team([]);
  teach(u);
  run(`UPDATE workspaces SET paused=1 WHERE id=?`, u!.ws);
  assert.equal(core.ask(u!.ws, lib()).status, 'open');
  run(`UPDATE workspaces SET paused=0 WHERE id=?`, u!.ws);
  core.lock(u!, 'shop', 'use-library', true);
  for (let i = 0; i < 4; i++) say(u, core.ask(u!.ws, lib()), 'Yes', true);
  assert.equal(core.ask(u!.ws, lib()).status, 'open');
});
test('a new rule also settles the same questions that were already waiting', () => {
  const [u] = team([]);
  const five = Array.from({ length: 5 }, () => core.ask(u!.ws, lib())), hard = core.ask(u!.ws, lib('MIT', { undo: 'hard' })), other = core.ask(u!.ws, lib('AGPL'));
  five.slice(0, 3).forEach((a, i) => say(u, a, 'Yes', i === 2));
  assert.deepEqual(five.map(a => core.getAsk(u!.ws, a.id).status), Array(5).fill('answered'));
  for (const a of [hard, other]) assert.equal(core.getAsk(u!.ws, a.id).status, 'open');
});
test('a question goes to whoever knows the topic, then to everyone', () => {
  const [dev, lawyer] = team(['code'], ['legal']);
  const a = core.ask(dev!.ws, lib());
  assert.equal(core.openAsks(dev!)[0]!.mine, false);
  assert.equal(core.openAsks(lawyer!)[0]!.mine, true);
  assert.equal(core.openAsks(dev!, Date.now() + core.WIDEN_MS + 1)[0]!.mine, true);
  core.pass(lawyer!, a.id, dev!.id);
  assert.equal(core.openAsks(dev!)[0]!.mine, true);
  assert.equal(core.openAsks(lawyer!)[0]!.mine, false);
});
test('nobody can touch another team', () => {
  const [u] = team([]), [v] = team([]);
  teach(u);
  const a = core.ask(u!.ws, lib('AGPL')), pic = core.savePicture(u!.ws, Buffer.from('89504e470d0a1a0a', 'hex'));
  assert.throws(() => core.answer(v!, a.id, 'Yes'), /No question/);
  assert.throws(() => core.drop(v!, a.id));
  assert.throws(() => core.pass(u!, a.id, v!.id), /teammate/);
  assert.throws(() => core.getAsk(v!.ws, a.id), /No question/);
  assert.throws(() => core.forget(v!, core.handled(u!.ws).rules[0].id), /gone/);
  assert.throws(() => core.ask(v!.ws, lib('MIT', { options: ['A', 'B'], pictures: [pic, pic] })), /no picture/);
});
test('first answer wins, a retry is not a second card, and waiting wakes up', async () => {
  const [u] = team([]);
  const t = lib(), a = core.ask(u!.ws, t);
  assert.equal(core.ask(u!.ws, t).id, a.id);
  const w = core.wait(u!.ws, a.id, 5000);
  say(u, a, 'Only if we can swap it out later');
  assert.equal((await w).answer, 'Only if we can swap it out later');
  assert.throws(() => say(u, a, 'No'), /already/);
});
test('bad input is refused in plain words', () => {
  const [u] = team([]);
  for (const bad of [{ question: '' }, { kind: '--' }, { link: 'javascript:alert(1)' }, { options: ['A'] }, { options: ['A', 'a'] }, { options: 'x' }, { question: 'x'.repeat(301) }, { facts: 'MIT' }, { facts: { a: 1, b: 2, c: 3, d: 4, e: 5 } }, { pictures: ['x'] }, { pictures: ['x', 'y'] }])
    assert.throws(() => core.ask(u!.ws, lib('MIT', bad)), core.Oops);
  assert.throws(() => core.savePicture(u!.ws, Buffer.from('<svg onload="alert(1)">')), /PNG/);
});
