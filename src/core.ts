/** What Thrice does: agents ask, people answer, and what three equal answers have in common can become a rule. */
import { all, newId, one, run, tx, type Row } from './db.ts';

export type Facts = Record<string, string>;

export const TOPICS = ['code', 'product', 'design', 'money', 'legal', 'ops'] as const;
export const SPOT_EVERY = 10;               // every 10th automatic answer goes back to a person
export const WIDEN_MS = 30 * 60_000;        // unanswered for 30 minutes: everyone sees it
/** Words that always need a person, whatever the agent claims about being able to undo it. */
const RISKY = /\b(prod|production|release|releases|releasing|deploy|deploys|deployment|publish|roll ?out|go live|delete|deletes|deleting|erase|revoke|drop|destroy|wipe|purge|truncate|refund|refunds|pay|paying|buy|purchase|invoice|payment|payments|payout|charge|transfer|secret|secrets|credential|credentials|password|passwords|api key|force push|migration|migrations|migrate)\b/i;

export class Oops extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }
const norm = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const slug = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
export const isRisky = (undo: unknown, ...texts: string[]) => undo !== 'easy' || texts.some(t => RISKY.test(t.replace(/[-_]+/g, ' ')));

type Listener = (ws: string, ask?: Row) => void;
const listeners = new Set<Listener>();
export const onChange = (fn: Listener) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const changed = (ws: string, fresh?: Row) => { for (const fn of listeners) fn(ws, fresh); };

const waiters = new Map<string, Set<() => void>>();
const wake = (id: string) => { for (const fn of waiters.get(id) ?? []) fn(); waiters.delete(id); };

function text(v: unknown, name: string, max: number, required = false): string {
  if (v == null || v === '') { if (required) throw new Oops(400, `"${name}" is missing`); return ''; }
  if (typeof v !== 'string') throw new Oops(400, `"${name}" must be text`);
  const s = v.trim();
  if (required && !s) throw new Oops(400, `"${name}" is missing`);
  if (s.length > max) throw new Oops(400, `"${name}" is longer than ${max} characters`);
  return s;
}

/* ---------- facts: what an answer depends on, such as license = MIT ---------- */
function readFacts(v: unknown): Facts {
  if (v == null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw new Oops(400, '"facts" must be names with values, such as {"license":"MIT"}');
  const out: Facts = {};
  for (const [k, x] of Object.entries(v)) {
    const key = slug(k), val = typeof x === 'number' || typeof x === 'boolean' ? String(x) : text(x, 'facts', 60);
    if (key && val) out[key] = val;
  }
  if (Object.keys(out).length > 4) throw new Oops(400, '"facts" holds at most 4: only what decides the answer');
  return out;
}
const fits = (f: Facts, when: Facts) => Object.entries(when).every(([k, v]) => norm(f[k]) === norm(v));
const shared = (a: Facts, ...rest: Facts[]) => Object.fromEntries(Object.entries(a).filter(([k, v]) => rest.every(r => norm(r[k]) === norm(v))));
const size = (f: Facts) => Object.keys(f).length;

interface Lesson { n: 0 | 1 | 2; when: Facts; keys: string[] }
/**
 * If a person gives `option` now, how many earlier answers back it up, and what do those questions share?
 * Two backers make this the third. A newer, different answer to a matching question cancels the lesson.
 */
export function lesson(a: Row, option: string): Lesson {
  const facts: Facts = JSON.parse(a.facts);
  const past = all(`SELECT answer,options,facts FROM asks WHERE ws=? AND project=? AND kind=? AND id!=? AND status='answered' AND auto=0 AND risky=0 AND pictures='[]'
                    ORDER BY answered_at DESC, rowid DESC LIMIT 40`, a.ws, a.project, a.kind, a.id)
    .map(p => ({ answer: norm(p.answer), facts: JSON.parse(p.facts) as Facts }));
  const same = past.filter(p => p.answer === norm(option));
  const holds = (when: Facts, need: number) => {
    if (size(facts) && !size(when)) return false;            // facts were given but none are shared: nothing to go on
    const match = past.filter(p => fits(p.facts, when) && (size(when) || !size(p.facts))).slice(0, need);
    return match.length === need && match.every(p => p.answer === norm(option));
  };
  let best: Lesson | null = null;
  for (let i = 0; i < same.length; i++) for (let j = i + 1; j < same.length; j++) {
    const when = shared(facts, same[i]!.facts, same[j]!.facts);
    if (holds(when, 2) && (!best || size(when) > size(best.when))) best = { n: 2, when, keys: [...new Set([facts, same[i]!.facts, same[j]!.facts].flatMap(Object.keys))] };
  }
  if (best) return best;
  for (const p of same) { const when = shared(facts, p.facts); if (holds(when, 1)) return { n: 1, when, keys: [] }; }
  return { n: 0, when: {}, keys: [] };
}

/** The rule that may answer this, if there is exactly one best answer and nothing about the question is new. */
function ruleFor(a: { ws: string; project: string; kind: string; facts: Facts; options: string[] }): (Row & { option: string }) | undefined {
  const hits = all(`SELECT * FROM rules WHERE ws=? AND project=? AND kind=?`, a.ws, a.project, a.kind).filter(r => {
    const when = JSON.parse(r.facts) as Facts, keys = JSON.parse(r.keys) as string[];
    return fits(a.facts, when) && Object.keys(a.facts).every(k => keys.includes(k));
  }).sort((x, y) => size(JSON.parse(y.facts)) - size(JSON.parse(x.facts)));
  const top = hits[0];
  if (!top || hits.some(r => size(JSON.parse(r.facts)) === size(JSON.parse(top.facts)) && norm(r.answer) !== norm(top.answer))) return;
  const option = a.options.find(o => norm(o) === norm(top.answer));
  return option ? { ...top, option } : undefined;
}

export function ask(ws: string, input: Row, agent = 'agent', now = Date.now()): Row {
  const question = text(input.question, 'question', 300, true);
  const detail = text(input.detail, 'detail', 1200);
  const link = text(input.link, 'link', 600);
  if (link && !/^https?:\/\//i.test(link)) throw new Oops(400, '"link" must start with http:// or https://');
  const project = text(input.project, 'project', 80) || 'general';
  const kind = slug(text(input.kind, 'kind', 80, true));
  if (!kind) throw new Oops(400, '"kind" needs letters or numbers, such as "use-library"');
  const topic = (TOPICS as readonly string[]).includes(input.topic) ? input.topic : 'code';
  if (input.options != null && !Array.isArray(input.options)) throw new Oops(400, '"options" must be a list');
  const raw: unknown[] = input.options?.length ? input.options : ['Yes', 'No'];
  const options = raw.map(o => text(o, 'options', 60, true));
  if (options.length < 2 || options.length > 4) throw new Oops(400, '"options" needs 2 to 4 answers');
  if (new Set(options.map(norm)).size !== options.length) throw new Oops(400, '"options" has the same answer twice');
  const facts = readFacts(input.facts);
  if (input.pictures != null && !Array.isArray(input.pictures)) throw new Oops(400, '"pictures" must be a list');
  const pictures = (input.pictures ?? []).map((p: unknown) => text(p, 'pictures', 40, true)) as string[];
  if (pictures.length && pictures.length !== options.length) throw new Oops(400, '"pictures" needs one picture for each option, in the same order');
  for (const p of pictures) if (!one(`SELECT id FROM pictures WHERE id=? AND ws=?`, p, ws)) throw new Oops(400, `There is no picture "${p}". Use the "picture" tool first.`);
  const risky = isRisky(input.undo, question, kind, ...options, ...Object.values(facts));

  let fresh: Row | undefined;
  const id = tx(() => {
    // the same question asked again while it is still open is a retry, not a second card
    const twin = one(`SELECT id FROM asks WHERE ws=? AND project=? AND kind=? AND question=? AND options=? AND facts=? AND pictures=? AND risky=? AND status='open'`,
      ws, project, kind, question, JSON.stringify(options), JSON.stringify(facts), JSON.stringify(pictures), risky ? 1 : 0);
    if (twin) return twin.id as string;
    run(`INSERT INTO kinds(ws,project,kind,topic,options,facts) VALUES(?,?,?,?,?,?)
         ON CONFLICT DO UPDATE SET topic=excluded.topic, options=excluded.options, facts=excluded.facts`, ws, project, kind, topic, JSON.stringify(options), JSON.stringify(Object.keys(facts)));
    const locked = one(`SELECT locked FROM kinds WHERE ws=? AND project=? AND kind=?`, ws, project, kind)!.locked;
    const paused = one(`SELECT paused FROM workspaces WHERE id=?`, ws)!.paused;
    const rule = locked || paused || risky || pictures.length ? undefined : ruleFor({ ws, project, kind, facts, options });
    if (rule) run(`UPDATE rules SET count=count+1 WHERE id=?`, rule.id);
    const spot = !!rule && (rule.count + 1) % SPOT_EVERY === 0, auto = !!rule && !spot;
    const nid = newId();
    run(`INSERT INTO asks(id,ws,project,agent,kind,topic,question,detail,link,options,facts,pictures,risky,spot,rule,status,answer,auto,created_at,answered_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      nid, ws, project, agent.slice(0, 60), kind, topic, question, detail, link, JSON.stringify(options), JSON.stringify(facts), JSON.stringify(pictures),
      risky ? 1 : 0, spot ? 1 : 0, rule?.id ?? null, auto ? 'answered' : 'open', auto ? rule!.option : null, auto ? 1 : 0, now, auto ? now : null);
    fresh = auto ? undefined : one(`SELECT * FROM asks WHERE id=?`, nid);
    return nid;
  });
  changed(ws, fresh);
  return one(`SELECT * FROM asks WHERE id=?`, id)!;
}

/** What an agent gets to see about its question. */
export function result(a: Row): Row {
  if (a.status === 'answered') {
    const by = a.auto ? 'Thrice (answered the same way before)' : one(`SELECT name FROM users WHERE id=?`, a.by_user)?.name ?? 'a teammate';
    return { status: 'answered', id: a.id, answer: a.answer, by };
  }
  return { status: a.status === 'dropped' ? 'dropped' : 'waiting', id: a.id };
}

export function getAsk(ws: string, id: string): Row {
  const a = one(`SELECT * FROM asks WHERE id=? AND ws=?`, id, ws);
  if (!a) throw new Oops(404, 'No question with that id');
  return a;
}

export async function wait(ws: string, id: string, ms: number, signal?: AbortSignal): Promise<Row> {
  const a = getAsk(ws, id);
  if (a.status !== 'open' || ms <= 0) return a;
  await new Promise<void>(done => {
    const end = () => { clearTimeout(t); waiters.get(id)?.delete(end); signal?.removeEventListener('abort', end); done(); };
    const t = setTimeout(end, ms);
    if (!waiters.has(id)) waiters.set(id, new Set());
    waiters.get(id)!.add(end);
    signal?.addEventListener('abort', end);
  });
  return getAsk(ws, id);
}

const learns = (a: Row, k: Row) => !a.risky && !a.spot && !k.locked && a.pictures === '[]';

export function openAsks(user: Row, now = Date.now()): Row[] {
  const team = all(`SELECT id,name,topics FROM users WHERE ws=?`, user.ws).map(u => ({ ...u, topics: JSON.parse(u.topics) as string[] })) as Row[];
  return all(`SELECT * FROM asks WHERE ws=? AND status='open' ORDER BY created_at`, user.ws).map(a => {
    const k = one(`SELECT * FROM kinds WHERE ws=? AND project=? AND kind=?`, a.ws, a.project, a.kind)!;
    const owners = a.to_user ? team.filter(u => u.id === a.to_user) : team.filter(u => u.topics.includes(a.topic));
    const mine = !owners.length || owners.some(u => u.id === user.id) || now - a.created_at > WIDEN_MS;
    const options = JSON.parse(a.options) as string[], can = learns(a, k);
    return {
      id: a.id, project: a.project, agent: a.agent, kind: a.kind, topic: a.topic, question: a.question, detail: a.detail, link: a.link,
      options, facts: JSON.parse(a.facts), pictures: JSON.parse(a.pictures), created_at: a.created_at, spot: !!a.spot, mine, with: owners.map(u => u.name), learns: can,
      // per option: how many earlier answers back it up, and what they have in common
      backing: can ? options.map(o => { const l = lesson(a, o); return { n: Math.min(l.n, 2 - k.quiet), when: l.when }; }) : [],
    };
  });
}

export function answer(user: Row, id: string, value: unknown, remember = false, now = Date.now()): Row {
  const said = text(value, 'answer', 2000, true);
  const settled: string[] = [];
  let made = false;
  tx(() => {
    const a = getAsk(user.ws, id);
    const option = (JSON.parse(a.options) as string[]).find(o => norm(o) === norm(said));
    const learned = option ? lesson(a, option) : undefined;   // looked up before this answer joins the past
    if (!run(`UPDATE asks SET status='answered', answer=?, by_user=?, answered_at=? WHERE id=? AND ws=? AND status='open'`, option ?? said, user.id, now, id, user.ws))
      throw new Oops(409, 'Someone already answered this one');
    if (a.risky || a.pictures !== '[]') return;               // a yes to something risky, or to a picture, never builds a habit
    const k = one(`SELECT * FROM kinds WHERE ws=? AND project=? AND kind=?`, a.ws, a.project, a.kind)!;
    const facts = JSON.parse(a.facts) as Facts;
    // people changed their mind: every rule that would have said something else here is gone
    let known = false;
    for (const r of all(`SELECT * FROM rules WHERE ws=? AND project=? AND kind=?`, a.ws, a.project, a.kind)) {
      const when = JSON.parse(r.facts) as Facts;
      if (!fits(facts, when) || (!size(when) && size(facts))) continue;
      if (norm(r.answer) === norm(option ?? said)) known = true; else run(`DELETE FROM rules WHERE id=?`, r.id);
    }
    if (known || k.locked || learned?.n !== 2 || k.quiet) {
      if (k.quiet) run(`UPDATE kinds SET quiet=quiet-1 WHERE ws=? AND project=? AND kind=?`, a.ws, a.project, a.kind);
      return;
    }
    if (!remember) { run(`UPDATE kinds SET quiet=2 WHERE ws=? AND project=? AND kind=?`, a.ws, a.project, a.kind); return; }   // not now: offer again three answers later
    const rule = newId(), facts2 = JSON.stringify(learned.when);
    run(`INSERT INTO rules(id,ws,project,kind,facts,keys,answer,by_user,created_at) VALUES(?,?,?,?,?,?,?,?,?)`, rule, a.ws, a.project, a.kind, facts2, JSON.stringify(learned.keys), option!, user.id, now);
    // the same thing may already be waiting further down the pile: settle that too
    for (const o of all(`SELECT * FROM asks WHERE ws=? AND project=? AND kind=? AND status='open' AND risky=0 AND spot=0 AND pictures='[]'`, a.ws, a.project, a.kind)) {
      const r = ruleFor({ ws: o.ws, project: o.project, kind: o.kind, facts: JSON.parse(o.facts), options: JSON.parse(o.options) });
      if (r?.id !== rule || settled.length === SPOT_EVERY - 1) continue;
      run(`UPDATE asks SET status='answered', answer=?, auto=1, rule=?, answered_at=? WHERE id=?`, r.option, rule, now, o.id);
      settled.push(o.id);
    }
    run(`UPDATE rules SET count=? WHERE id=?`, settled.length, rule);
    made = true;
  });
  wake(id); settled.forEach(wake); changed(user.ws);
  return { ...getAsk(user.ws, id), learned: made };
}

export function drop(user: Row, id: string) {
  if (!run(`UPDATE asks SET status='dropped', by_user=?, answered_at=? WHERE id=? AND ws=? AND status='open'`, user.id, Date.now(), id, user.ws))
    throw new Oops(409, 'Someone already answered this one');
  wake(id); changed(user.ws);
}

export function pass(user: Row, id: string, to: unknown) {
  if (typeof to !== 'string' || !one(`SELECT id FROM users WHERE id=? AND ws=?`, to, user.ws)) throw new Oops(400, 'Pick a teammate');
  if (!run(`UPDATE asks SET to_user=? WHERE id=? AND ws=? AND status='open'`, to, id, user.ws)) throw new Oops(409, 'Someone already answered this one');
  changed(user.ws);
}

/** "Ask me again": the rule goes, and it takes three new answers before Thrice offers it again. */
export function forget(user: Row, id: string) {
  const r = one(`SELECT * FROM rules WHERE id=? AND ws=?`, id, user.ws);
  if (!r) throw new Oops(404, 'That rule is already gone');
  tx(() => {
    run(`DELETE FROM rules WHERE id=?`, id);
    run(`UPDATE kinds SET quiet=2 WHERE ws=? AND project=? AND kind=?`, r.ws, r.project, r.kind);
  });
  changed(user.ws);
}
/** Locked: always a person, and never an offer. */
export function lock(user: Row, project: unknown, kind: unknown, locked: boolean) {
  if (typeof project !== 'string' || typeof kind !== 'string') throw new Oops(400, 'Unknown kind');
  tx(() => {
    if (!run(`UPDATE kinds SET locked=?, quiet=? WHERE ws=? AND project=? AND kind=?`, locked ? 1 : 0, locked ? 0 : 2, user.ws, project, kind)) throw new Oops(404, 'Unknown kind');
    if (locked) run(`DELETE FROM rules WHERE ws=? AND project=? AND kind=?`, user.ws, project, kind);
  });
  changed(user.ws);
}

export function handled(ws: string): Row {
  return {
    paused: !!one(`SELECT paused FROM workspaces WHERE id=?`, ws)!.paused,
    rules: all(`SELECT r.id,r.project,r.kind,r.facts,r.answer,u.name AS by_name,(SELECT COUNT(*) FROM asks a WHERE a.rule=r.id AND a.auto=1) AS times
                FROM rules r LEFT JOIN users u ON u.id=r.by_user WHERE r.ws=? ORDER BY r.kind, r.project, times DESC`, ws).map(r => ({ ...r, facts: JSON.parse(r.facts) })),
    locked: all(`SELECT project,kind FROM kinds WHERE ws=? AND locked=1 ORDER BY kind`, ws),
    recent: all(`SELECT id,project,question,answer,answered_at FROM asks WHERE ws=? AND auto=1 ORDER BY answered_at DESC LIMIT 10`, ws),
  };
}

const DAY = 86_400_000;
export function flow(ws: string, now = Date.now()): Row {
  const start = now - 56 * DAY;
  const rows = all(`SELECT project,kind,auto,status,created_at,answered_at FROM asks WHERE ws=? AND status!='dropped' AND COALESCE(answered_at,?)>=?`, ws, now, start);
  const weeks = Array.from({ length: 8 }, (_, i) => ({ from: start + i * 7 * DAY, people: 0, handled: 0, waited: 0 }));
  const by = new Map<string, Row>();
  for (const r of rows) {
    const end = r.answered_at ?? now, w = weeks[Math.min(7, Math.floor((end - start) / (7 * DAY)))]!, waited = end - r.created_at;
    if (r.auto) { w.handled++; continue; }
    if (r.status === 'answered') w.people++;
    w.waited += waited;
    if (end < now - 28 * DAY) continue;
    const key = JSON.stringify([r.project, r.kind]);
    const b = by.get(key) ?? { project: r.project, kind: r.kind, waited: 0, count: 0 };
    b.waited += waited; b.count++; by.set(key, b);
  }
  return { weeks, slow: [...by.values()].sort((a, b) => b.waited - a.waited).slice(0, 6) };
}

/* ---------- pictures: so "which one?" can be answered by looking ---------- */
const MAGIC: [string, (b: Buffer) => boolean][] = [
  ['image/png', b => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))],
  ['image/jpeg', b => b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))],
  ['image/gif', b => /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))],
  ['image/webp', b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
];
export function savePicture(ws: string, data: Buffer, now = Date.now()): string {
  const type = MAGIC.find(([, is]) => is(data))?.[0];
  if (!type) throw new Oops(415, 'Send a PNG, JPEG, GIF or WebP picture');
  const id = newId();
  run(`INSERT INTO pictures(id,ws,type,data,created_at) VALUES(?,?,?,?,?)`, id, ws, type, data, now);
  run(`DELETE FROM pictures WHERE ws=? AND (created_at<? OR id NOT IN (SELECT id FROM pictures WHERE ws=? ORDER BY created_at DESC, rowid DESC LIMIT 200))`, ws, now - 30 * DAY, ws);
  return id;
}
export const getPicture = (ws: string, id: string) => one(`SELECT type,data FROM pictures WHERE id=? AND ws=?`, id, ws);

export function knownKinds(ws: string): string {
  return all(`SELECT kind,options,facts FROM kinds WHERE ws=? GROUP BY kind ORDER BY MAX(rowid) DESC LIMIT 40`, ws).map(k => {
    const facts = JSON.parse(k.facts) as string[];
    return `${k.kind} (${(JSON.parse(k.options) as string[]).join(' / ')}${facts.length ? `; facts: ${facts.join(', ')}` : ''})`;
  }).join('; ');
}
