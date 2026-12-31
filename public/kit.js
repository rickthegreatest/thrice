/** Small shared pieces. Text always goes in as text, never as markup. */
export function h(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.'), el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(k => k != null && k !== false));
  return el;
}
const PATHS = {
  now: 'M4 5h16v11H9l-5 4z', handled: 'M4 12.5l5 5L20 6.5', time: 'M12 7v5l3.5 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', team: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.4c2.1.8 3.5 2.8 3.5 5.6',
  plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4', lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3', out: 'M8 16L17 7M10 7h7v7', x: 'M6 6l12 12M18 6L6 18',
};
export function icon(name, size = 22) {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  p.setAttribute('d', PATHS[name]); s.append(p); return s;
}
export const dots = (n, label) => h('span.dots', { role: 'img', 'aria-label': label ?? `${n} of 3` }, [0, 1, 2].map(i => h(i < n ? 'i.on' : 'i')));
export const words = kind => { const s = kind.replace(/-/g, ' '); return s[0].toUpperCase() + s.slice(1); };
export function span(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 2880) return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
  return `${Math.floor(m / 1440)}d ${Math.round(m % 1440 / 60)}h`;
}
export async function call(method, path, body, opts = {}) {
  const r = await fetch(`/api/${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), ...opts });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error ?? 'No connection'), { status: r.status });
  return j;
}
const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** The whole screen is the status: orange when someone waits for you, green when nobody does. */
export function field(go, x = innerWidth / 2, y = innerHeight / 2) {
  if (document.body.classList.contains('go') === go) return;
  if (calm.matches || document.hidden) { document.body.classList.toggle('go', go); return; }
  const f = h('div.flood'); f.style.background = go ? 'var(--go)' : 'var(--wait)';
  document.body.append(f);
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  f.animate([{ clipPath: `circle(0 at ${x}px ${y}px)` }, { clipPath: `circle(${r}px at ${x}px ${y}px)` }], { duration: 620, easing: 'cubic-bezier(.3,.7,.2,1)' })
    .finished.finally(() => { document.body.classList.toggle('go', go); f.remove(); });
}
export async function copy(text, btn) {
  try { await navigator.clipboard.writeText(text); }
  catch {                                          // clipboard needs https; this works on a plain http address too
    const t = h('textarea'); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  const was = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = was; }, 1400);
}
export const code = text => { const b = h('button', { type: 'button', onclick: () => copy(text, b) }, 'Copy'); return h('div.code', {}, h('pre', {}, text), b); };
