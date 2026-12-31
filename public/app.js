import { call, code, dots, field, h, icon, copy, span, words } from '/kit.js';
import { absorb, card, chips } from '/card.js';
const main = document.getElementById('main'), bar = document.getElementById('bar');
let me, asks = [], everyone = false, pending = null, toastBox = null, shown = null, wanted = location.hash.slice(1), fresh = null, way = 'Claude Code', heard = false;
const gone = new Set();
const view = () => location.pathname.split('/')[2] || 'now';

/* ---------- messages at the bottom ---------- */
function toast(text, action, fn) {
  toastBox?.remove();
  const box = toastBox = h('div.toast', { role: 'status' }, h('span', {}, text), action && h('button', { type: 'button', onclick: fn }, action));
  document.body.append(box);
  if (!action) setTimeout(() => box.remove(), 4000);
  return box;
}
const oops = e => { if (e.status === 401) location.href = '/login'; else toast(e.message); };
const act = (...a) => call(...a).catch(e => { oops(e); throw e; });

/* ---------- answering: sent after a moment, so a slip can be undone ---------- */
function commit() {
  if (!pending) return Promise.resolve();
  const p = pending; pending = null; clearTimeout(p.timer); p.box.remove();
  return call('POST', `asks/${p.ask.id}/answer`, { answer: p.said, remember: p.remember }, { keepalive: true }).catch(e => { oops(e); }).then(r => refresh().then(() => r));
}
async function reply(ask, said, remember, at, instant) {
  await commit();
  gone.add(ask.id); absorb(asks, ask, said);
  pending = { ask, said, remember, box: h('div'), timer: 0 };
  if (instant) { const p = commit(); draw(at); if ((await p)?.learned) toast(`${words(ask.kind)}: handled from now on`); return; }
  pending.box = toast(said, 'Undo', () => { clearTimeout(pending?.timer); pending = null; gone.delete(ask.id); toastBox.remove(); refresh(); });
  pending.timer = setTimeout(commit, 4000);
  draw(at);
}
addEventListener('pagehide', commit);
document.addEventListener('visibilitychange', () => { if (document.hidden) commit(); });

/* ---------- screens ---------- */
const NAV = [['now', 'Now', 'now'], ['handled', 'Handled', 'handled'], ['wait', 'Waiting time', 'time'], ['team', 'Team', 'team'], ['connect', 'Connect', 'plug']];
const mine = () => asks.filter(a => !gone.has(a.id) && (a.mine || everyone || a.id === wanted));
let first = true;
function draw(at) {
  const list = mine(), n = list.length;
  if (first) { document.body.className = n ? '' : 'go'; first = false; }
  field(!n, ...(at ?? []));
  document.title = n ? `(${n}) Thrice` : 'Thrice';
  document.querySelector('meta[name=theme-color]').content = n ? '#ff6b3d' : '#3ecf83';
  bar.replaceChildren(h('a.logo', { href: '/app', 'aria-label': 'Thrice' }, dots(n ? 2 : 3, ''), h('b', {}, 'Thrice')),
    h('nav', {}, NAV.map(([id, text, ic]) => h('a', { href: id === 'now' ? '/app' : `/app/${id}`, 'aria-current': view() === id && 'page', 'aria-label': text, title: text }, icon(ic), h('span', {}, id === 'now' && n ? `${text} ${n}` : text)))));
  if (view() === 'now') now(list);
}
function now(list) {
  const top = list.find(a => a.id === wanted) ?? list[0];
  if (!top) {
    shown = null; const others = asks.filter(a => !gone.has(a.id)).length;
    main.replaceChildren(h('section.clear', {}, dots(3, 'All clear'), h('h1', {}, 'All clear'),
      me.today ? h('p', {}, `${me.today} handled for you today`) : null,
      others ? h('button.btn', { type: 'button', onclick: () => { everyone = true; draw(); } }, `${others} with others`) : !me.connected ? h('a.btn', { href: '/app/connect' }, 'Connect an agent') : null));
    return;
  }
  const key = JSON.stringify([top.id, top.backing, top.learns]), stack = main.querySelector('.stack');
  const depth = `stack${list.length === 2 ? ' two' : list.length > 2 ? ' more' : ''}`;
  if (shown?.key === key && stack) { stack.className = depth; main.querySelector('.count').textContent = count(list.length); return; }
  if (shown?.id === top.id && stack && main.contains(document.activeElement) && document.activeElement.matches('input,select')) return;  // never wipe what someone is typing
  const el = card(top, {
    reply: (...a) => { wanted = ''; reply(top, ...a); },
    pass: to => { gone.add(top.id); draw(); act('POST', `asks/${top.id}/pass`, { to }).finally(() => { gone.delete(top.id); wanted = ''; refresh(); }); },
    drop: () => { gone.add(top.id); draw(); act('POST', `asks/${top.id}/drop`, {}).catch(() => gone.delete(top.id)).finally(refresh); },
    team: me.team.filter(t => t.id !== me.id),
  });
  shown = { key, id: top.id, el };
  main.replaceChildren(h('p.count', {}, count(list.length)), h(`div`, { class: depth }, el));
}
const count = n => n === 1 ? '1 agent is waiting' : `${n} agents are waiting`;
document.addEventListener('keydown', e => { if (view() === 'now' && shown?.el.isConnected) shown.el.key(e); });
setInterval(() => shown?.el.tick(), 20_000);

const sheet = (...k) => h('section.sheet', {}, k);
const ago = t => { const s = span(Date.now() - t); return s === 'now' ? 'just now' : `${s} ago`; };
const screens = {
  async handled() {
    const d = await act('GET', 'handled');
    const lock = (r, locked) => act('POST', 'lock', { project: r.project, kind: r.kind, locked }).then(open);
    const sw = h('button.switch', { type: 'button', role: 'switch', 'aria-checked': String(d.paused), onclick: () => act('POST', 'pause', { paused: !d.paused }).then(open) }, 'Ask me everything', h('i'));
    return [
      sheet(h('div.head', {}, h('h1', {}, 'Handled'), d.rules.length || d.paused ? sw : null),
        d.rules.length ? d.rules.map(r => h('div.row.rule', {}, h('div.grow', {}, h('b', {}, words(r.kind)), h('small', {}, `${r.project} · ${r.times}×${r.by_name ? ` · ${r.by_name}` : ''}`)),
          chips(r.facts), h(/^(no|don.t|never|stop)\b/i.test(r.answer) ? 'span.pill.no' : 'span.pill.yes', {}, r.answer),
          h('span.acts', {}, h('button.btn.light.small', { type: 'button', onclick: () => act('POST', `rules/${r.id}/forget`, {}).then(open) }, 'Ask me again'), h('button.quiet', { type: 'button', title: 'Always ask me', 'aria-label': `Always ask me: ${words(r.kind)}`, onclick: () => lock(r, true) }, icon('lock', 20)))))
          : h('p.quiet', {}, 'Nothing yet. Three equal answers, and it moves here.')),
      d.locked.length ? sheet(h('div.head', {}, h('h2', {}, 'Always you')), d.locked.map(r => h('div.row', {}, icon('lock'), h('div.grow', {}, h('b', {}, words(r.kind)), h('small', {}, r.project)), h('button.btn.light.small', { type: 'button', onclick: () => lock(r, false) }, 'Unlock')))) : null,
      d.recent.length ? sheet(h('div.head', {}, h('h2', {}, 'Lately')), d.recent.map(r => h('div.row', {}, h('div.grow', {}, h('b', {}, r.question), h('small', {}, `${r.project} · ${ago(r.answered_at)}`)), h('span.pill', {}, r.answer)))) : null];
  },
  async wait() {
    const { weeks, slow } = await act('GET', 'flow'), cur = weeks[7], prev = weeks[6], max = Math.max(1, ...weeks.map(w => w.people + w.handled));
    const day = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const plot = h('div.plot', {}, weeks.map(w => {
      const col = h('div.slot', { tabindex: 0, 'aria-label': `Week from ${day(w.from)}: ${w.people} by people, ${w.handled} handled` });
      for (const [k, c] of [['handled', '--handled'], ['people', '--people']]) if (w[k]) { const i = h('i'); i.style.height = `${w[k] / max * 185}px`; i.style.background = `var(${c})`; col.append(i); }
      col.append(h('div.tip', {}, h('div', {}, `${w.people} by people`), h('div', {}, `${w.handled} handled`), h('div', {}, `${span(w.waited)} waiting`)));
      return col;
    }));
    const top = Math.max(1, ...slow.map(s => s.waited));
    return [
      sheet(h('div.big', {}, cur.waited < 30000 ? '0m' : span(cur.waited)), h('p', {}, 'agents waited for people this week', prev.waited ? `, ${span(prev.waited)} the week before` : '')),
      sheet(h('div.head', {}, h('h2', {}, 'Who answered'), h('div.legend', {}, [['People', '--people'], ['Thrice', '--handled']].map(([t, c]) => { const i = h('i'); i.style.background = `var(${c})`; return h('span', {}, i, t); }))), plot,
        h('div.axis', {}, weeks.map(w => h('span', {}, day(w.from)))),
        h('details', {}, h('summary', {}, 'As a table'), h('table', {}, h('tr', {}, ['Week from', 'People', 'Thrice', 'Waiting'].map(t => h('th', {}, t))), weeks.map(w => h('tr', {}, [day(w.from), w.people, w.handled, w.waited ? span(w.waited) : '0m'].map(t => h('td', {}, String(t)))))))),
      slow.length ? sheet(h('h2', {}, 'What agents waited for'), h('div.waits', {}, slow.map(s => { const i = h('i'); i.style.width = `${s.waited / top * 100}%`; return h('div', {}, h('div.line', {}, h('span', {}, h('b', {}, words(s.kind)), ` · ${s.project}`), h('span', {}, `${s.count}×  `, h('b', {}, span(s.waited)))), h('div.track', {}, i)); }))) : null];
  },
  async team() {
    const url = h('div');
    const people = me.team.map(t => h('div.row', {}, h('span.face', {}, [...t.name][0].toUpperCase()), h('div.grow', {}, h('b', {}, t.name),
      h('div.chips', {}, me.topics.map(x => h('button', { type: 'button', 'aria-pressed': String(t.topics.includes(x)), disabled: !me.owner && t.id !== me.id, onclick: () => act('POST', `people/${t.id}/topics`, { topics: t.topics.includes(x) ? t.topics.filter(y => y !== x) : [...t.topics, x] }).then(open) }, words(x))))),
      me.owner && t.id !== me.id ? h('button.quiet', { type: 'button', 'aria-label': `Remove ${t.name}`, title: 'Remove', onclick: e => { const b = e.currentTarget; if (b.dataset.sure) act('POST', `people/${t.id}/remove`, {}).then(open); else { b.dataset.sure = 1; b.replaceChildren('Remove?'); } } }, icon('x', 20)) : null));
    const slack = h('input', { id: 'slack', placeholder: me.workspace.slack ? 'Connected. Paste a new address to change it' : 'https://hooks.slack.com/services/…', 'aria-label': 'Slack webhook address' });
    const name = h('input', { id: 'wsname', value: me.workspace.name, 'aria-label': 'Team name', maxlength: 60 });
    return [
      sheet(h('div.head', {}, h('h1', {}, 'Who knows what?'), h('button.btn.small', { type: 'button', onclick: async () => { const r = await act('POST', 'invite', {}); url.replaceChildren(code(location.origin + r.url)); } }, 'Invite')), url, people),
      me.owner ? sheet(h('div.head', {}, h('h2', {}, 'Tell us in Slack')), h('form.other', { class: 'other row', onsubmit: e => { e.preventDefault(); act('POST', 'workspace', { slack: slack.value }).then(() => { toast(slack.value ? 'Slack is connected' : 'Slack is off'); open(); }); } }, h('div.grow', {}, slack), h('button.btn.small', {}, 'Save'))) : null,
      sheet(me.owner ? h('form', { class: 'row', onsubmit: e => { e.preventDefault(); act('POST', 'workspace', { name: name.value }).then(() => { toast('Saved'); open(); }); } }, h('div.grow', {}, name), h('button.btn.small', {}, 'Rename')) : null,
        h('button.quiet', { type: 'button', onclick: async () => { await commit(); await call('POST', 'logout', {}); location.href = '/'; } }, 'Log out'))];
  },
  async connect() {
    const keys = await act('GET', 'keys'), live = heard = !!keys.find(k => k.id === fresh?.id)?.last_used, box = h('div');
    const at = `${me.address}/mcp`;
    const ways = k => ({
      'Claude Code': `claude mcp add --transport http thrice ${at} --header "Authorization: Bearer ${k}" && echo 'Need a choice, answer or approval from a person? Ask it with the thrice "ask" tool, not in the chat: nobody may be reading along. Never guess.' >> CLAUDE.md`,
      'Cursor': JSON.stringify({ mcpServers: { thrice: { url: at, headers: { Authorization: `Bearer ${k}` } } } }, null, 2),
      'Anything else': `curl "${me.address}/v1/asks?wait=50" \\\n  -H "Authorization: Bearer ${k}" -H "Content-Type: application/json" \\\n  -d '{"question":"May I use this library?","kind":"use-library","facts":{"license":"MIT"},"undo":"easy","project":"shop","topic":"legal"}'`,
    });
    const line = (k, pick = way) => { way = pick; const w = ways(k); box.replaceChildren(h('div.tabs', { role: 'tablist' }, Object.keys(w).map(n => h('button', { type: 'button', role: 'tab', 'aria-selected': String(n === pick), onclick: () => line(k, n) }, n))), code(w[pick]), h('div', { class: live ? 'live on' : 'live' }, h('i'), live ? 'Connected' : 'Listening for your agent')); };
    const make = async () => { fresh = await act('POST', 'keys', { name: `Agent ${keys.length + 1}` }); open(); };
    if (fresh) line(fresh.key);
    else if (!keys.length) { fresh = await act('POST', 'keys', { name: 'Agent 1' }); return screens.connect(); }
    return [
      sheet(h('div.head', {}, h('h1', {}, fresh ? 'Paste this line' : 'Connect'), h('div', {}, fresh ? null : h('button.btn.small', { type: 'button', onclick: make }, 'Connect another'))), box,
        fresh ? h('p.quiet', {}, 'You see this key only once.') : null),
      sheet(h('div.head', {}, h('h2', {}, 'No agent at hand?'), h('button.btn.light.small', { type: 'button', onclick: () => act('POST', 'try', {}).then(() => go('/app')) }, 'Send a test question'))),
      sheet(h('h2', {}, 'Agents'), keys.map(k => h('div.row', {}, h('div.grow', {}, h('b', {}, k.name), h('small', {}, k.last_used ? `Active ${ago(k.last_used)}` : 'Not used yet')), h('button.btn.light.small', { type: 'button', onclick: () => act('POST', `keys/${k.id}/remove`, {}).then(() => { fresh = null; open(); }) }, 'Disconnect'))))];
  },
};
let turn = 0;
async function open() {
  const v = view(), t = ++turn;
  me = await act('GET', 'me');
  if (screens[v]) { const parts = await screens[v](); if (t === turn) main.replaceChildren(...parts.filter(Boolean)); }
  draw();
}
let busy = false, again = false;
async function refresh() {
  if (busy) { again = true; return; }
  busy = true;
  try {
    const [m, list] = await Promise.all([call('GET', 'me'), call('GET', 'asks')]);
    me = m; asks = list;
    for (const id of gone) if (!list.some(a => a.id === id)) gone.delete(id);
    if (pending) absorb(asks, pending.ask, pending.said);
    if (view() === 'connect' && fresh && !heard) open(); else draw();
  } catch (e) { if (e.status === 401) location.href = '/login'; }
  busy = false; if (again) { again = false; refresh(); }
}
/* moving between screens without reloading */
document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href^="/app"]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault(); go(a.getAttribute('href'));
});
function go(path) { if (path !== location.pathname) history.pushState(null, '', path); if (view() !== 'connect') fresh = null; everyone = false; shown = null; scrollTo(0, 0); open(); }
addEventListener('popstate', () => { shown = null; open(); });
addEventListener('hashchange', () => { wanted = location.hash.slice(1); shown = null; draw(); });

[me, asks] = await Promise.all([act('GET', 'me'), act('GET', 'asks')]);
await open();
const live = new EventSource('/api/stream'); live.onmessage = refresh; setInterval(refresh, 60_000);
