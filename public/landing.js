import { dots, field, h, icon } from '/kit.js';
import { absorb, card } from '/card.js';
document.getElementById('origin').textContent = location.origin;
document.getElementById('prs').append(...Array.from({ length: 26 }, (_, i) => h(i < 20 ? 'i' : 'i.new')));
const huge = document.getElementById('huge'); huge.onclick = () => huge.setAttribute('aria-checked', String(huge.getAttribute('aria-checked') !== 'true'));

/* the product itself, playable, no account needed */
const demo = document.getElementById('demo');
const lib = (what, detail, license = 'MIT') => ({ kind: 'use-library', topic: 'legal', question: `May I use a library ${what}?`, detail, facts: { license }, options: ['Yes', 'No'] });
const morning = () => [
  lib('to draw the sales graph', 'It saves me about a day.'),
  { kind: 'pick', topic: 'design', question: 'Which checkout should I finish?', facts: {}, options: ['One page', 'In steps'], pictures: ['/demo-a.png', '/demo-b.png'], learns: false },
  lib('for the calendar', 'Mine keeps getting leap years wrong.'),
  { kind: 'keep-trying', topic: 'money', question: 'Six tries, $18. Keep going?', detail: 'The login test still fails about one time in five.', facts: {}, options: ['Stop', '3 more tries'] },
  lib('for the store map', 'Drawing maps myself would take weeks.'),
].map((a, i) => ({ id: `d${i}`, project: 'web shop', learns: true, backing: a.options.map(() => ({ n: 0, when: {} })), ...a }));
let pile, current;
const show = el => { current = el; demo.replaceChildren(h('div', { class: `stack${pile.length > 2 ? ' more' : pile.length === 2 ? ' two' : ''}` }, el)); };
function next() {
  const ask = pile[0];
  if (!ask) return end();
  show(card(ask, { reply: (said, remember, at) => {
    pile.shift(); absorb(pile, ask, said);
    if (remember) { field(true, ...at); rush(said); return; }
    if (!pile.length && ask.id !== 'last') pile.push(stranger());
    if (!pile.length) field(true, ...at);
    next();
  } }));
}
/* same question, other license: this one still needs you */
const stranger = () => ({ ...morning()[0], id: 'last', ...lib('for the invoices', 'With this license you may have to share your own code.', 'AGPL') });
function rush(said) {
  const box = h('div.rush'), what = ['for the search box', 'for the photo album', 'for the date picker', 'for the menu']; current = null; demo.replaceChildren(box);
  what.forEach((w, i) => setTimeout(() => box.append(h('div', {}, h('span.tick', {}, icon('handled', 16)), `Library ${w}`, h('span.pill', {}, 'MIT'), h('span.pill.yes', {}, said))), 350 + i * 380));
  setTimeout(() => { field(false, innerWidth * .75, innerHeight / 2); pile = [stranger()]; next(); }, 350 + what.length * 380 + 1200);
}
function end() {
  current = null;
  demo.replaceChildren(h('div.clear', {}, dots(3, 'All clear'), h('h1', {}, 'All clear'), h('button.quiet', { type: 'button', onclick: start }, 'Again')));
}
function start() { field(false); pile = morning(); next(); }
document.addEventListener('keydown', e => { if (scrollY < innerHeight / 2 && !e.target.closest?.('a,button:not(.card *)')) current?.key(e); });
start();
