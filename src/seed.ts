/** A made-up team with eight weeks of history, to see Thrice full. Usage: npm run seed */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hashPass } from './auth.ts';
import { ask, savePicture, type Facts } from './core.ts';
import { newId, one, run, tx } from './db.ts';

const email = 'demo@thrice.test', password = randomBytes(6).toString('hex'), now = Date.now(), DAY = 86_400_000, H = 3_600_000, MIN = 60_000;
const old = one(`SELECT ws FROM users WHERE email=?`, email);
if (old) run(`DELETE FROM workspaces WHERE id=?`, old.ws);
const ws = newId(), pass = await hashPass(password);
const people = [['Sam', email, '["product","design","legal","money"]'], ['Noor', 'noor@thrice.test', '["code","ops"]'], ['Alex', 'alex@thrice.test', '["design"]']].map(p => [newId(), ...p]);
const sam = people[0]![0]!, noor = people[1]![0]!;

/* kind, topic, project, facts, question, answer, other answer, times a week, week it became a rule (9 = never), hours of waiting */
type Line = [string, string, string, Facts, string, string, string, number, number, number];
const lines: Line[] = [
  ['use-library', 'legal', 'web-shop', { license: 'MIT' }, 'May I use a small library for this?', 'Yes', 'No', 7, 2, 3.2],
  ['use-library', 'legal', 'web-shop', { license: 'AGPL-3.0' }, 'May I use this library for the invoices?', 'No', 'Yes', 1.6, 4, 4.1],
  ['store-personal-data', 'legal', 'web-shop', { data: 'birthday' }, 'May I store visitors’ birthdays?', 'No', 'Yes', 1.5, 3, 5],
  ['store-personal-data', 'legal', 'app', { data: 'email' }, 'May I store the email address for receipts?', 'Yes', 'No', 1.5, 4, 2.6],
  ['merge', 'code', 'web-shop', { touches: 'docs only', tests: 'green' }, 'Merge this change?', 'Merge', 'Hold', 5, 3, 3.6],
  ['keep-trying', 'money', 'app', { spent: 'under $5' }, 'Three tries so far. Keep going?', 'Keep going', 'Stop', 4, 5, 1.2],
  ['plan-sign-off', 'product', 'app', {}, 'Go ahead with this plan?', 'Go ahead', 'Change it', 3, 9, 5.4],
  ['release', 'ops', 'app', {}, 'Release to customers?', 'Release', 'Not yet', 1, 9, 3.4],
];
let r = 7; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
const past = (k: Line, at: number, end: number, rule: string | null) => run(
  `INSERT INTO asks(id,ws,project,agent,kind,topic,question,detail,link,options,facts,risky,rule,status,answer,by_user,auto,created_at,answered_at) VALUES(?,?,?,'Claude Code',?,?,?,'','',?,?,?,?,'answered',?,?,?,?,?)`,
  newId(), ws, k[2], k[0], k[1], k[4], JSON.stringify([k[5], k[6]]), JSON.stringify(k[3]), k[0] === 'release' ? 1 : 0, rule, k[5], rule ? null : k[1] === 'code' || k[1] === 'ops' ? noor : sam, rule ? 1 : 0, at, end);
const kind = (k: Line) => run(`INSERT OR IGNORE INTO kinds(ws,project,kind,topic,options,facts) VALUES(?,?,?,?,?,?)`, ws, k[2], k[0], k[1], JSON.stringify([k[5], k[6]]), JSON.stringify(Object.keys(k[3])));
tx(() => {
  run(`INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)`, ws, 'Demo shop', now - 60 * DAY);
  people.forEach(([id, name, mail, topics], i) => run(`INSERT INTO users VALUES(?,?,?,?,?,?,?,?)`, id!, ws, name!, mail!, pass, i ? 0 : 1, topics!, now - 60 * DAY));
  run(`INSERT INTO keys VALUES(?,?,?,?,?,?)`, newId(), ws, 'Claude Code', randomBytes(16).toString('hex'), now - 4 * MIN, now - 58 * DAY);
  for (const k of lines) {
    const [name, topic, project, facts, , answer, , weekly, from, wait] = k;
    kind(k);
    const rule = from < 9 ? newId() : null; let count = 0;
    for (let w = 0; w < 8; w++) for (let i = 0; i < Math.max(1, Math.round(weekly * (.7 + w * .09))); i++) {
      const at = Math.min(now - H, now - 56 * DAY + w * 7 * DAY + rnd() * 6.9 * DAY), auto = w >= from; if (auto) count++;
      past(k, at, auto ? at : Math.min(now - 5 * MIN, at + wait * H * (.4 + rnd())), auto ? rule : null);
    }
    if (rule) run(`INSERT INTO rules(id,ws,project,kind,facts,keys,answer,count,by_user,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`, rule, ws, project, name, JSON.stringify(facts), JSON.stringify(Object.keys(facts)), answer, count % 9, topic === 'code' ? noor : sam, now - (8 - from) * 7 * DAY);
  }
  // twice yes to Apache: the next one is the third
  const apache: Line = ['use-library', 'legal', 'web-shop', { license: 'Apache-2.0' }, 'May I use a library to resize photos?', 'Yes', 'No', 0, 9, 0];
  past(apache, now - 50 * H, now - 47 * H, null); past(apache, now - 26 * H, now - 25 * H, null);
});
const picture = (n: string) => savePicture(ws, readFileSync(new URL(`../public/demo-${n}.png`, import.meta.url)));
const open = (minutes: number, q: object) => ask(ws, { undo: 'easy', project: 'web-shop', ...q }, 'Claude Code', now - minutes * MIN);
open(52, { question: 'Someone cancels halfway through the month. What happens?', kind: 'open-spec', topic: 'product', project: 'app', options: ['Keep access until month end', 'Stop right away', 'Let them choose'], detail: 'The brief does not say. Customers will notice either way.' });
open(38, { question: 'Which checkout should I finish?', kind: 'pick-design', topic: 'design', options: ['One page', 'In steps'], pictures: [picture('a'), picture('b')], detail: 'Both work. The left one is faster, the right one is calmer.' });
open(24, { question: 'May I use a library to draw the sales graph?', kind: 'use-library', topic: 'legal', facts: { license: 'Apache-2.0' }, detail: 'It saves me about a day.' });
open(11, { question: 'Six tries, $18. Keep going?', kind: 'keep-trying', topic: 'money', project: 'app', facts: { spent: 'over $10' }, options: ['Stop', '3 more tries'], detail: 'The login test still fails about one time in five.' });
open(6, { question: 'Two of us are changing the login page. Who goes first?', kind: 'collision', topic: 'product', project: 'app', options: ['Dark mode', 'Passkeys'], detail: 'Whoever goes second has to redo part of the work.' });
open(2, { question: 'Release version 2.4 to customers?', kind: 'release', topic: 'product', project: 'app', undo: 'hard', options: ['Release', 'Not yet'], detail: 'All 312 tests pass. It adds saved carts.' });
console.log(`Log in with ${email} / ${password}`);
