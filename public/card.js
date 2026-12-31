import { dots, h, icon, span } from '/kit.js';

const low = s => String(s ?? '').trim().toLowerCase();
const size = o => Object.keys(o).length;
const shared = (a, b) => Object.fromEntries(Object.entries(a).filter(([k, v]) => low(b[k]) === low(v)));
export const chips = facts => size(facts) ? h('div.facts', {}, Object.entries(facts).map(([k, v]) => h('span', {}, h('small', {}, k.replace(/-/g, ' ')), v))) : null;

/** Carry one fresh answer over to the cards still in the pile, until the server has caught up. */
export function absorb(list, ask, said) {
  const i = ask.options.indexOf(said);
  for (const o of list) {
    if (o === ask || o.id === ask.id || o.kind !== ask.kind || o.project !== ask.project || !o.learns || !ask.learns) continue;
    const none = size(o.facts) && !size(shared(o.facts, ask.facts));
    if (none) continue;
    o.backing = o.options.map((x, j) => {
      const b = o.backing[j];
      if (i < 0 || low(x) !== low(said)) return size(shared(b.when, ask.facts)) === size(b.when) ? { n: 0, when: {} } : b;
      const when = b.n ? shared(b.when, ask.facts) : shared(o.facts, ask.facts);
      return size(o.facts) && !size(when) ? b : { n: Math.min(2, b.n + 1), when };
    });
  }
}

function zoom(src, name) {
  const d = h('dialog.zoom', { 'aria-label': name, onclick: () => d.close(), onclose: () => d.remove() }, h('img', { src, alt: name }));
  document.body.append(d); d.showModal();
}

/** One question. `reply(answer, remember, point, instant)` is called once. */
export function card(ask, { reply, pass, drop, team = [] }) {
  const backing = i => ask.backing[i]?.n ?? 0, most = ask.learns ? Math.max(...ask.options.map((_, i) => backing(i))) : 0;
  const counter = dots(most, `${most} of 3 the same answer`);
  const preview = i => [...counter.children].forEach((d, n) => { d.className = i == null ? (n < most ? 'on' : '') : n < backing(i) ? 'on' : n === backing(i) ? 'next' : ''; });
  let done = false, offered = null;
  const fly = (dir, then) => {
    if (done) return; done = true;
    el.classList.add('fly'); el.style.transform = dir ? `translateX(${dir * 130}%) rotate(${dir * 14}deg)` : 'translateY(-60px) scale(.94)'; el.style.opacity = 0;
    setTimeout(then, 230);
  };
  const point = e => { const r = (e?.currentTarget ?? el).getBoundingClientRect?.() ?? el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const choose = (i, e) => {
    if (done || offered) return;
    const at = point(e), o = ask.options[i];
    if (ask.learns && backing(i) === 2) return offer(o, ask.backing[i].when);
    fly(ask.options.length === 2 ? (i ? 1 : -1) : 0, () => reply(o, false, at, false));
  };
  function offer(o, when) {
    el.style.transform = '';
    const go = (keep, e) => { const at = point(e); fly(0, () => reply(o, keep, at, true)); };
    const yes = h('button.btn', { type: 'button', onclick: e => go(true, e) }, 'Stop asking me');
    el.classList.add('offer');
    el.replaceChildren(dots(3), h('h2', {}, `Always “${o}”?`), chips(when) ?? '', h('div.opts', {}, yes, h('button.btn.light', { type: 'button', onclick: e => go(false, e) }, 'Just this once')));
    offered = go; yes.focus({ preventScroll: true });
  }
  const buttons = ask.options.map((o, i) => h(i ? 'button.btn.light' : 'button.btn', {
    type: 'button', onclick: e => choose(i, e), onpointerenter: () => preview(i), onpointerleave: () => preview(), onfocus: () => preview(i), onblur: () => preview(),
  }, o));
  const pics = ask.pictures?.length ? ask.pictures.map(p => p.startsWith('/') ? p : `/api/pictures/${p}`) : null;
  const input = h('input', { 'aria-label': 'Your own answer', maxlength: 2000, placeholder: 'Your answer' });
  const other = h('form.other', { hidden: true, onsubmit: e => { e.preventDefault(); const v = input.value.trim(); if (v) fly(0, () => reply(v, false, point(), false)); } }, input, h('button.btn.small', {}, 'Send'));
  const people = h('select', { 'aria-label': 'Give it to', onchange: () => fly(0, () => pass(people.value)) }, h('option', { value: '' }, 'Give it to…'), team.map(t => h('option', { value: t.id }, t.name)));
  const hand = h('div.other', { hidden: true }, team.length ? people : null, drop && h('button.btn.light.small', { type: 'button', onclick: () => fly(0, drop) }, 'Not needed'));
  const wait = h('span', { title: 'Waiting for' }); const tick = () => { wait.textContent = ask.created_at ? span(Date.now() - ask.created_at) : ''; }; tick();
  const short = ask.options.length === 2 && ask.options.every(o => o.length < 18);

  const el = h(pics ? 'article.card.wide' : 'article.card', { 'data-id': ask.id, 'aria-label': ask.question },
    h('div.top', {}, h('span', {}, `${ask.project} · ${ask.topic}`), wait),
    h('h2', {}, ask.question),
    ask.detail ? h('p.detail', {}, ask.detail) : null,
    pics ? null : chips(ask.facts ?? {}),
    ask.link ? h('a.link', { href: ask.link, target: '_blank', rel: 'noopener noreferrer' }, 'Take a look', icon('out', 18)) : null,
    pics ? h('div.pics', {}, pics.map((src, i) => h('div', {}, h('button.pic1', { type: 'button', 'aria-label': `Look closer: ${ask.options[i]}`, onclick: () => zoom(src, ask.options[i]) }, h('img', { src, alt: ask.options[i], draggable: 'false' })), buttons[i])))
      : h(short ? 'div.opts.pair' : 'div.opts', {}, buttons),
    other, hand,
    !ask.learns && pics && !pass ? null : h('div.foot', {},
      ask.learns ? counter : pics ? h('span') : h('span.lock', { title: ask.spot ? 'Checking in: still right?' : 'Always asks a person' }, icon(ask.spot ? 'handled' : 'lock', 20), ask.spot ? 'Still right?' : 'Always you'),
      pass || drop ? h('span.right', {},
        h('button.quiet', { type: 'button', onclick: () => { other.hidden = !other.hidden; hand.hidden = true; if (!other.hidden) input.focus(); } }, 'Something else'),
        h('button.quiet', { type: 'button', onclick: () => { hand.hidden = !hand.hidden; other.hidden = true; } }, 'Not me')) : null));
  el.tick = tick;

  /* keys: 1 to 4, or the arrows when there are two answers */
  el.key = e => {
    if (e.target.matches?.('input,select,textarea') || e.metaKey || e.ctrlKey || e.altKey || done || document.querySelector('dialog[open]')) return;
    if (offered) { if (e.key === '1' || e.key === '2') offered(e.key === '1'); return; }
    const i = ask.options.length === 2 && e.key === 'ArrowLeft' ? 0 : ask.options.length === 2 && e.key === 'ArrowRight' ? 1 : Number(e.key) - 1;
    if (ask.options[i]) { e.preventDefault(); choose(i, { currentTarget: buttons[i] }); }
  };
  /* swipe: towards the answer you pick */
  let from = null, dx = 0;
  el.addEventListener('pointerdown', e => { if (ask.options.length === 2 && !offered && !e.target.closest('button,a,input,select')) { from = e.clientX; dx = 0; el.setPointerCapture(e.pointerId); } });
  el.addEventListener('pointermove', e => {
    if (from == null) return; dx = e.clientX - from;
    el.style.transform = `translateX(${dx}px) rotate(${dx / 26}deg)`;
    buttons.forEach((b, i) => b.classList.toggle('hot', Math.abs(dx) > 90 && (dx > 0) === !!i));
  });
  const release = () => { if (from == null) return; from = null; buttons.forEach(b => b.classList.remove('hot')); if (Math.abs(dx) > 90) { const i = dx > 0 ? 1 : 0; choose(i, { currentTarget: buttons[i] }); } else el.style.transform = ''; };
  el.addEventListener('pointerup', release); el.addEventListener('pointercancel', () => { dx = 0; release(); });
  return el;
}
