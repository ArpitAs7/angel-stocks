const $ = id => document.getElementById(id);
const full = s => /\.(NS|BO)$|^\^/.test(s) ? s : s + '.NS';
let state = null, last = '';
// builds elements with textContent only, so shared text can never run as code
function el(tag, text, ...kids) { const e = document.createElement(tag); e.textContent = text; e.append(...kids); return e; }
function btn(text, run) { const b = el('button', text); b.type = 'button'; b.onclick = run; return b; }
function say(text) { $('msg').textContent = text; $('msg').hidden = !text; }
async function api(path, body) {
  const r = await fetch('/api/collab/' + path, body && {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const j = await r.json().catch(() => ({error: 'Collaboration is not set up on the server yet'}));
  if (!r.ok) throw Object.assign(new Error(j.error), {status: r.status});
  return j;
}
async function refresh() {
  try {
    const next = await api('state');
    $('in').hidden = false; $('out').hidden = true;
    const text = JSON.stringify(next);
    if (text !== last) { last = text; state = next; render(); }
  } catch (e) {
    if (e.status === 401) { $('in').hidden = true; $('out').hidden = false; last = ''; state = null; }
    else say(e.message);
  }
}
async function act(path, body) {
  try {
    say('');
    const j = await api(path, body);
    if (j.key) { $('codes').querySelector('pre').textContent = j.key; $('codes').hidden = false; }
    await refresh();
    return j;
  } catch (e) { say(e.message); }
}
const who = id => { const p = state.people[id]; return `${p.avatar || '👤'} ${p.name} ${p.online ? '🟢' : '⚪'}`; };
const friend = (id, action, label) => btn(label, () => (action !== 'block' && action !== 'remove') || confirm(label + '?') ? act('friend', {id, action}) : 0);
function render() {
  const {me, spaces} = state;
  $('me').replaceChildren(el('b', who(me.id)), el('div', 'ID: ' + me.id), el('small', `Joined ${new Date(me.created).toLocaleDateString('en-IN')} · Workspaces: ${spaces.map(w => w.name).join(', ')}`));
  const form = document.querySelector('[data-api=profile]');
  if (!form.contains(document.activeElement)) { form.username.value = me.name; form.avatar.value = me.avatar; }
  const row = (id, ...buttons) => { const d = el('div', who(id) + ' · ' + id + ' ', ...buttons); d.className = 'item'; return d; };
  $('people').replaceChildren(
    ...me.in.map(id => row(id, el('small', 'wants to connect '), friend(id, 'accept', 'Accept'), friend(id, 'reject', 'Reject'), friend(id, 'block', 'Block'))),
    ...me.out.map(id => row(id, el('small', 'pending '), friend(id, 'reject', 'Cancel'))),
    ...me.friends.map(id => row(id, friend(id, 'remove', 'Remove'), friend(id, 'block', 'Block'))),
    ...me.blocked.map(id => row(id, el('small', 'blocked '), friend(id, 'unblock', 'Unblock'))));
  const chosen = $('ws').value;
  $('ws').replaceChildren(...spaces.map(w => { const o = el('option', `${w.name} (${w.members.length > 1 ? 'shared' : 'private'})`); o.value = w.id; return o; }));
  if (spaces.some(w => w.id === chosen)) $('ws').value = chosen;
  space();
}
function space() {
  const w = state.spaces.find(s => s.id === $('ws').value), {me} = state;
  if (!w) return;
  const mine = w.owner === me.id;
  const invite = me.friends.filter(id => !w.members.includes(id));
  $('members').replaceChildren(
    ...w.members.map(id => el('div', who(id) + (id === w.owner ? ' (owner) ' : ' '), ...(id !== w.owner && (mine || id === me.id) ? [btn(id === me.id ? 'Leave' : 'Remove', () => act('member', {wid: w.id, id, action: 'remove'}))] : []))),
    ...(mine ? [btn('🔗 Private send link', async () => { try { const {token} = await api('link', {wid: w.id}), url = location.origin + '/collab.html#w=' + token; if (navigator.share) await navigator.share({url}).catch(() => prompt('Copy this link', url)); else prompt('Copy this link (valid 7 days; a new one replaces it)', url); } catch (e) { say(e.message); } })] : []),
    ...(mine ? invite.map(id => btn('Add ' + state.people[id].name, () => act('member', {wid: w.id, id, action: 'add'}))) : []));
  $('items').replaceChildren(...w.items.map(i => {
    const link = el('a', i.symbol); link.href = '/?s=' + encodeURIComponent(full(i.symbol)); link.target = '_top';
    const d = el('div', '', el('b', ({watch: '⭐ ', note: '📝 ', comment: '💬 ', drawing: '✏️ '})[i.type]), link, ' ', el('b', (i.type === 'watch' ? 'added by ' : 'by ') + (i.by === state.me.id ? 'you' : state.people[i.by].name)), el('small', ` · ${new Date(i.at).toLocaleString('en-IN')}`), el('div', i.text || ''));
    d.className = 'item';
    if (i.type === 'drawing') d.append(btn('Add to my chart', () => {
      try {
        const key = 'draw:' + full(i.symbol), have = JSON.parse(localStorage.getItem(key)) || [];
        const seen = new Set(have.map(x => JSON.stringify(x)));
        localStorage.setItem(key, JSON.stringify([...have, ...i.data.filter(x => !seen.has(JSON.stringify(x)))]));
        top.location.href = link.href;
      } catch { say('Could not save the drawings on this device'); }
    }));
    if (mine || i.by === me.id) d.append(btn('Delete', () => confirm('Delete this?') && act('remove', {wid: w.id, item: i.id})));
    return d;
  }));
  $('log').replaceChildren(...w.log.map(l => el('small', `${new Date(l.at).toLocaleString('en-IN')} · ${state.people[l.by].name} ${l.text}`, el('br', ''))));
}
document.querySelectorAll('.avatars').forEach(s => s.replaceChildren(...['', '🦁', '🐯', '🦊', '🐼', '🦅', '🐘', '🚀', '📊'].map(a => { const o = el('option', a || 'None'); o.value = a; return o; })));
document.querySelectorAll('form[data-api]').forEach(f => f.onsubmit = async e => {
  e.preventDefault();
  if (await act(f.dataset.api, Object.fromEntries(new FormData(f))) && f.dataset.api !== 'profile') f.reset();
});
$('add').onsubmit = async e => {
  e.preventDefault();
  const body = {wid: $('ws').value, ...Object.fromEntries(new FormData(e.target))};
  if (body.type === 'drawing') { try { body.data = JSON.parse(localStorage.getItem('draw:' + full(body.symbol.trim().toUpperCase()))); } catch {} }
  if (await act('add', body)) e.target.reset();
};
$('search').onsubmit = async e => {
  e.preventDefault();
  $('found').replaceChildren();
  const j = await act('find', {id: e.target.elements.id.value});
  if (j) $('found').replaceChildren(el('div', `${j.user.avatar || '👤'} ${j.user.name} `, friend(j.user.id, 'request', 'Send request'), friend(j.user.id, 'block', 'Block')));
};
$('ws').onchange = space;
$('logout').onclick = () => confirm('You need your login key to get back in. Log out?') && act('logout', {});
// match the theme chosen on the main site
function wear(look, colour) {
  const root = document.documentElement;
  root.dataset.look = look;
  for (const k of ['bg', 'fg', 'panel', 'grid', 'accent']) root.style.setProperty('--' + k, colour(k));
  root.style.setProperty('--font', EXTRA_THEMES[look]?.font || SANS);
  // a background set here would cover the gradient look
  document.body.style.background = look === 'Frosted Glass' ? '' : colour('bg');
  document.body.style.color = colour('fg');
}
// inside the main site the bottom bar replaces the back link
if (top !== self) {
  $('back').hidden = true;
  const theme = () => { const root = parent.document.documentElement, c = parent.getComputedStyle(root); wear(root.dataset.look, k => c.getPropertyValue('--' + k)); };
  theme();
  new MutationObserver(theme).observe(parent.document.documentElement, {attributes: true});
} else {
  let look = '';
  try { look = localStorage.getItem('look3'); } catch {}
  const c = EXTRA_THEMES[look]?.c;
  if (c) wear(look, k => c[['bg', 'fg', 'panel', 'grid', 'accent'].indexOf(k)]);
}
refresh();
setInterval(() => { if (!document.hidden && state && (!frameElement || frameElement.offsetParent)) refresh(); }, 8000);

// private invite link: stays in the address until you are logged in
const invited = setInterval(async () => {
  if (!location.hash.startsWith('#w=')) return clearInterval(invited);
  if (!state) return;
  clearInterval(invited);
  try { const {wid} = await api('join', {token: location.hash.slice(3)}); history.replaceState(null, '', location.pathname); location.reload(); }
  catch (e) { say(e.message); }
}, 1000);
