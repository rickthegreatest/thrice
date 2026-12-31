import { call, dots, h } from '/kit.js';
const box = document.getElementById('enter'), path = location.pathname;
const invite = path.startsWith('/i/') ? path.slice(3) : '', reset = path === '/reset' ? location.hash.slice(1) : '';
const F = {
  name: ['Your name', { autocomplete: 'name', maxlength: 60 }],
  email: ['Email', { type: 'email', autocomplete: 'email' }],
  password: ['Password', { type: 'password', autocomplete: path === '/login' ? 'current-password' : 'new-password', minlength: path === '/login' ? 1 : 8 }],
};
function form(title, fields, button, send, ...after) {
  const err = h('p.err', { role: 'alert' }), go = h('button.btn', {}, button);
  const inputs = fields.map(f => h('input', { name: f, id: f, required: true, ...F[f][1] }));
  const f = h('form', { onsubmit: async e => {
    e.preventDefault(); go.disabled = true; err.textContent = '';
    try { await send(Object.fromEntries(inputs.map(i => [i.name, i.value]))); } catch (x) { err.textContent = x.message; go.disabled = false; }
  } }, h('h1', {}, title), inputs.map((i, n) => h('label', {}, F[fields[n]][0], i)), err, go, after);
  box.replaceChildren(h('a.logo', { href: '/' }, dots(2, ''), h('span', {}, 'Thrice')), f);
  inputs[0]?.focus();
}
const enter = (what, extra) => async b => { await call('POST', what, { ...b, ...extra }); location.href = what === 'signup' ? '/app/connect' : '/app'; };
const link = (href, text) => h('a.quiet', { href }, text);
const forgot = () => form('New password', ['email'], 'Send me a link', async b => { await call('POST', 'forgot', b); box.querySelector('form').replaceChildren(h('h1', {}, 'Check your email')); }, link('/login', 'Back'));

if (invite) call('GET', `invite?t=${encodeURIComponent(invite)}`)
  .then(({ team }) => form(`Join ${team}`, ['name', 'email', 'password'], 'Join', enter('join', { token: invite })))
  .catch(e => box.replaceChildren(h('form', {}, h('h1', {}, e.message), link('/', 'Home'))));
else if (path === '/reset') form('New password', ['password'], 'Save', enter('reset', { token: reset }));
else if (path === '/login') form('Welcome back', ['email', 'password'], 'Log in', enter('login'), h('button.quiet', { type: 'button', onclick: forgot }, 'Forgot password?'), link('/join', 'New here'));
else form('Let’s go', ['name', 'email', 'password'], 'Start', enter('signup'), link('/login', 'I have an account'));
