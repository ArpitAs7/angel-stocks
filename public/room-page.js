const $ = id => document.getElementById(id);
function el(tag, text, ...kids) { const e = document.createElement(tag); e.textContent = text; e.append(...kids); return e; }
function btn(text, run) { const b = el('button', text); b.type = 'button'; b.onclick = run; return b; }
async function api(path, body) {
  const r = await fetch('/api/rooms' + path, body && {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const j = await r.json().catch(() => ({error: 'Chart rooms are not set up on the server'}));
  if (!r.ok) throw new Error(j.error);
  return j;
}
const nse = s => { s = s.trim().toUpperCase(); return /\.NS$|^\^/.test(s) ? s : s + '.NS'; };

// ---------- lobby ----------
async function lobby() {
  $('app').hidden = true; $('lobby').hidden = false;
  try {
    const {rooms} = await api('');
    const post = (path, body) => api(path, body).then(lobby).catch(e => $('lobbynote').textContent = e.message);
    $('list').replaceChildren(...rooms.map(r => {
      const d = el('div', '', el('b', r.name), el('div', `${r.symbol} · ${r.role}${r.archived ? ' · archived' : ''} · ${r.id}`));
      d.className = 'card';
      if (r.status === 'invited') d.append('You are invited. ', btn('Accept', () => post('/answer', {room: r.id, accept: true})), btn('Decline', () => post('/answer', {room: r.id, accept: false})));
      else {
        d.append(btn('Open', () => location.hash = r.id), btn('Duplicate', () => post('/duplicate', {room: r.id})));
        if (r.role === 'owner') d.append(btn(r.archived ? 'Unarchive' : 'Archive', () => post('/archive', {room: r.id})), btn('Delete', () => confirm('Delete this room and all its drawings and chat for everyone?') && post('/delete', {room: r.id})));
      }
      return d;
    }));
    if (!rooms.length) $('list').textContent = 'No rooms yet.';
  } catch (e) { $('lobbynote').textContent = e.message; }
}
$('create').onsubmit = async e => {
  e.preventDefault();
  const f = e.target.elements;
  try { location.hash = (await api('/create', {name: f.name.value, symbol: nse(f.symbol.value)})).id; e.target.reset(); }
  catch (err) { $('lobbynote').textContent = err.message; }
};

// ---------- room state ----------
let ws, roomId = '', state = null, retry = 0, timer;
let shapes = new Map(), pending = new Map(), outbox = [], cursors = {}, bars = [], view = {start: 0, count: 100, shift: 0, scale: 1};
let tool = 'select', selected = '', draft = null, clicks = [], mouse = null, tab = 'people', replyTo = null, flash = null, names = true;
const canEdit = () => state && state.role !== 'viewer' && !state.room.archived;
const note = text => { $('note').textContent = text; $('note').hidden = !text; if (text) { clearTimeout(note.t); note.t = setTimeout(() => $('note').hidden = true, 4000); } };
// changes wait in the outbox until the connection is back
function send(message, keep = true) {
  if (ws?.readyState === 1) ws.send(JSON.stringify(message));
  else if (keep) outbox.push(message);
}
function connect() {
  clearTimeout(timer);
  const id = roomId, socket = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/rooms/socket?room=${id}`);
  $('conn').textContent = '○ Connecting';
  socket.onopen = () => { retry = 0; $('conn').textContent = '● Live'; };
  socket.onmessage = e => ws === socket && receive(JSON.parse(e.data));
  socket.onclose = () => {
    if (ws !== socket || roomId !== id) return;
    $('conn').textContent = '○ Reconnecting';
    cursors = {};
    timer = setTimeout(connect, Math.min(15000, 1000 * 2 ** retry++));
  };
}
function receive(m) {
  if (m.type === 'gone') { note(''); location.hash = ''; return; }
  if (m.type === 'error') return note(m.text);
  if (m.type === 'state') {
    const changed = !state || state.room.symbol !== m.room.symbol || state.room.tf !== m.room.tf;
    state = m;
    shapes = new Map(m.shapes.map(s => [s.id, s]));
    for (const [id, s] of pending) shapes.has(id) ? pending.delete(id) : shapes.set(id, s);
    outbox.splice(0).forEach(x => send(x));
    header(); panel(); if (changed) load();
  } else if (m.type === 'shape') { pending.delete(m.shape.id); shapes.set(m.shape.id, m.shape); }
  else if (m.type === 'removed') { shapes.delete(m.id); if (selected === m.id) selected = ''; }
  else if (m.type === 'cursor') { cursors[m.user] = {...m, seen: Date.now()}; return drawSoon(); }
  else if (m.type === 'left') delete cursors[m.user];
  else if (m.type === 'view') { Object.assign(state.room, {symbol: m.symbol, tf: m.tf}); selected = ''; header(); load(); note(`${m.by} changed the chart to ${m.symbol} ${m.tf}`); }
  else if (m.type === 'chat') { state.chat.push(m.message); if (tab === 'chat') panel(); else $('tabchat').textContent = 'Chat •'; }
  else if (m.type === 'link') {
    const link = `${location.origin}/room.html#join=${m.token}`;
    prompt('Private link, valid 7 days. Anyone with it who has an account can join. Copy it:', link);
  }
  draw();
}
async function open(id) {
  ws?.close(); roomId = id; state = null; shapes.clear(); pending.clear(); outbox = []; bars = []; cursors = {}; selected = '';
  $('lobby').hidden = true; $('app').hidden = false; $('panel').hidden = true;
  connect(); resize();
}
async function route() {
  const h = location.hash.slice(1);
  if (h.startsWith('join=')) {
    try { location.hash = (await api('/join', {token: h.slice(5)})).id; } catch (e) { await lobby(); $('lobbynote').textContent = e.message; }
  } else if (h) open(h);
  else { roomId = ''; ws?.close(); lobby(); }
}

// ---------- market data ----------
async function load(refresh) {
  const {symbol, tf} = state.room, want = symbol + tf;
  if (!refresh) { bars = []; draw(); }
  try {
    const r = await fetch(`/api/history?s=${encodeURIComponent(symbol)}&i=${tf}`);
    if (!r.ok) throw new Error();
    const data = await r.json();
    if (want !== state.room.symbol + state.room.tf) return;
    bars = Object.keys(data).sort().map(d => ({t: Date.parse(d), d, o: data[d][0], h: data[d][1], l: data[d][2], c: data[d][3], v: data[d][4]}));
    if (!refresh) fit();
    draw();
  } catch { if (!refresh) note('No market data for ' + symbol); }
}
setInterval(() => { if (state && !document.hidden) { load(true); send({type: 'ping'}, false); } }, 20000);
function fit() { view = {count: Math.min(120, bars.length || 120), shift: 0, scale: 1}; view.start = bars.length - view.count + 3; }

// ---------- coordinates: drawings are stored as time and price ----------
const gap = () => ({'1m': 6e4, '5m': 3e5, '15m': 9e5, '30m': 18e5, '60m': 36e5, '1d': 864e5})[state.room.tf];
function indexOf(t) {
  const n = bars.length - 1;
  if (t <= bars[0].t) return (t - bars[0].t) / gap();
  if (t >= bars[n].t) return n + (t - bars[n].t) / gap();
  let a = 0, b = n;
  while (b - a > 1) { const m = (a + b) >> 1; bars[m].t <= t ? a = m : b = m; }
  return a + (t - bars[a].t) / (bars[b].t - bars[a].t);
}
function timeAt(i) {
  const n = bars.length - 1;
  if (i <= 0) return bars[0].t + i * gap();
  if (i >= n) return bars[n].t + (i - n) * gap();
  const a = Math.floor(i);
  return bars[a].t + (i - a) * (bars[a+1].t - bars[a].t);
}
let G = null; // geometry of the last frame
const X = t => (indexOf(t) - view.start + 0.5) * G.step;
const Y = p => G.top + (G.hi - p) / (G.hi - G.lo) * G.ph;
const point = q => ({t: timeAt(q.x / G.step - 0.5 + view.start), p: G.hi - (q.y - G.top) / G.ph * (G.hi - G.lo)});

// ---------- drawing ----------
const THEMES = {
  classic: {up: '#00C087', down: '#F04452', grid: '#303A44', fg: '#E6EDF3', bg: '#101419'},
  royal: {up: '#00C2FF', down: '#0A62FF', grid: '#14307A', fg: '#8FB8FF', bg: '#03134A', royal: true},
};
THEMES.Trader = {up: '#00e000', down: '#ff2020', grid: '#333333', fg: '#ffffff', bg: '#000000', card: '#000000', accent: '#ffff00', trader: true, font: 'bold 11px Arimo,Arial,sans-serif'};
for (const [name, t] of Object.entries(EXTRA_THEMES)) {
  const [bg, fg, card, grid, accent, up, down] = t.c;
  THEMES[name] = {bg, fg, card, grid, accent, up, down, picture: true, band: t.band, hollow: t.hollow, dash: t.dash, d3: t.d3, family: t.font || SANS, font: '11px ' + (t.font || SANS)};
}
let T = THEMES.classic;
const ctx = $('c').getContext('2d');
function resize() { const c = $('c'), r = devicePixelRatio || 1; c.width = c.clientWidth * r; c.height = c.clientHeight * r; ctx.setTransform(r, 0, 0, r, 0, 0); draw(); }
new ResizeObserver(resize).observe($('stage'));
function path(points, close) { ctx.beginPath(); points.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); if (close) ctx.closePath(); ctx.stroke(); }
function block(x, y, w, h, d, color) {
  const base = ctx.globalAlpha;
  for (const q of blockParts(T.d3, x, y, w, h, d)) {
    ctx.beginPath();
    if (q.p) { q.p.forEach((p, i) => i ? ctx.lineTo(...p) : ctx.moveTo(...p)); ctx.closePath(); } else ctx.ellipse(...q.e, 0, 0, 7);
    ctx.globalAlpha = base * q.alpha; ctx.fillStyle = q.tint || color; ctx.fill();
    if (q.line) { ctx.globalAlpha = base; ctx.strokeStyle = color; ctx.lineWidth = .8; ctx.stroke(); }
  }
  ctx.globalAlpha = base;
}
function label(text, x, y, color) { ctx.fillStyle = color; ctx.fillText(text, x, y); }
// draws one shape and returns the line segments used for tapping it
function shape(s) {
  const P = s.pts.map(p => [X(p.t), Y(p.p)]), [a, b = a, c = b] = P, segs = [], R = G.w;
  const line = (p, q) => { segs.push([p, q]); path([p, q]); };
  ctx.strokeStyle = ctx.fillStyle = s.color; ctx.lineWidth = s.width;
  const t = s.tool;
  if (t === 'hline' || t === 'support' || t === 'resistance') {
    line([0, a[1]], [R, a[1]]);
    label(`${t === 'hline' ? '' : t + ' '}${s.pts[0].p.toFixed(2)}`, 4, a[1] - 4, s.color);
  } else if (t === 'vline') line([a[0], 0], [a[0], G.bottom]);
  else if (t === 'trend') line(a, b);
  else if (t === 'arrow') {
    line(a, b);
    const g = Math.atan2(b[1]-a[1], b[0]-a[0]);
    for (const k of [-0.5, 0.5]) line(b, [b[0] - 12*Math.cos(g+k), b[1] - 12*Math.sin(g+k)]);
  } else if (t === 'rect') { const q = [a, [b[0], a[1]], b, [a[0], b[1]]]; q.forEach((p, i) => line(p, q[(i+1) % 4])); }
  else if (t === 'ellipse') {
    ctx.beginPath(); ctx.ellipse((a[0]+b[0])/2, (a[1]+b[1])/2, Math.abs(b[0]-a[0])/2, Math.abs(b[1]-a[1])/2, 0, 0, 7); ctx.stroke();
    segs.push([a, b]);
  } else if (t === 'triangle') { line(a, b); if (P.length > 2) { line(b, c); line(c, a); } }
  else if (t === 'fib' || t === 'fibext') {
    line(a, b); if (t === 'fibext' && P.length > 2) line(b, c);
    if (t === 'fib' || P.length > 2) for (const k of t === 'fib' ? [0, .236, .382, .5, .618, .786, 1] : [0, .618, 1, 1.272, 1.618, 2.618]) {
      const price = t === 'fib' ? s.pts[1].p + (s.pts[0].p - s.pts[1].p) * k : s.pts[2].p + (s.pts[1].p - s.pts[0].p) * k;
      const x = t === 'fib' ? Math.min(a[0], b[0]) : c[0], y = Y(price);
      line([x, y], [R, y]); label(`${k}  ${price.toFixed(2)}`, x + 2, y - 3, s.color);
    }
  } else if (t === 'brush') { path(P); P.slice(1).forEach((p, i) => segs.push([P[i], p])); }
  else if (t === 'text' || t === 'price') {
    const text = t === 'price' ? `${s.text || ''} ₹${s.pts[0].p.toFixed(2)}`.trim() : s.text, w = ctx.measureText(text).width;
    if (t === 'price') path([a, [a[0]+10, a[1]-10], [a[0]+16+w, a[1]-10], [a[0]+16+w, a[1]+8], [a[0]+10, a[1]+8]], true);
    label(text, a[0] + (t === 'price' ? 13 : 0), a[1] + 3, s.color);
    segs.push([a, [a[0] + w + 14, a[1]]]);
  } else if (t === 'measure') {
    const d = s.pts[1] ? s.pts[1].p - s.pts[0].p : 0;
    line(a, b); ctx.globalAlpha = .15; ctx.fillStyle = d >= 0 ? T.up : T.down; ctx.fillRect(a[0], a[1], b[0]-a[0], b[1]-a[1]); ctx.globalAlpha = 1;
    label(`${d.toFixed(2)} (${(d / s.pts[0].p * 100).toFixed(2)}%) · ${Math.round(Math.abs(b[0]-a[0]) / G.step)} bars`, Math.min(a[0], b[0]), Math.min(a[1], b[1]) - 5, T.fg);
  }
  if (names && s.authorName) label(s.authorName, a[0] + 4, a[1] + 14, s.color);
  if (s.id && s.id === selected) for (const p of t === 'brush' ? [a] : P) { ctx.beginPath(); ctx.arc(p[0], p[1], 6, 0, 7); ctx.fillStyle = T.bg; ctx.fill(); ctx.stroke(); }
  return segs;
}
let hits = [];
// at most one redraw per screen frame
let frame = 0;
function drawSoon() { frame ||= requestAnimationFrame(() => { frame = 0; draw(); }); }
function draw() {
  const W = $('c').clientWidth, H = $('c').clientHeight;
  ctx.clearRect(0, 0, W, H); ctx.font = T.font || '11px system-ui'; G = null; hits = [];
  if (!state || !bars.length) { ctx.fillStyle = T.fg; ctx.fillText('Loading market data…', 12, 24); return; }
  const w = W - 58, bottom = H - 18, n = ind.rsi + ind.macd, paneH = n ? Math.min(90, H * 0.18) : 0, base = bottom - n * paneH, volume = Math.min(70, H * 0.12), ph = base - volume - 24, step = w / view.count;
  const from = Math.max(0, Math.floor(view.start)), visible = bars.slice(from, Math.max(0, Math.ceil(view.start + view.count)));
  const seen = visible.length ? visible : bars.slice(-1);
  const low = Math.min(...seen.map(b => b.l)), high = Math.max(...seen.map(b => b.h)), range = view.fixed?.range || (high - low) * 1.1 || 1, mid = (view.fixed?.mid ?? (high + low) / 2) + view.shift * range;
  G = {w, bottom, top: 20, ph, step, lo: mid - range * view.scale / 2, hi: mid + range * view.scale / 2};
  if (T.royal) {
    ctx.strokeStyle = T.grid; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
    for (let i = 1; i < 6; i++) path([[w * i / 6, 0], [w * i / 6, bottom]]);
  }
  if (T.dash) ctx.setLineDash(T.dash);
  for (let i = 0; i <= 5; i++) {
    const price = G.lo + (G.hi - G.lo) * i / 5, y = Y(price);
    ctx.strokeStyle = T.grid; ctx.lineWidth = 1; T.d3 ? path([[0, y], [w - 12, y], [w, y - 7], [12, y - 7]], true) : path([[0, y], [w, y]]); label(price.toFixed(1), w + 4, y + 4, T.fg);
  }
  ctx.setLineDash([]);
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, base); ctx.clip();
  const vmax = Math.max(1, ...seen.map(b => b.v)), kind = $('kind').value, bw = Math.max(1, step * 0.7);
  if (T.royal) waves(from, visible.length, step, base, ph);
  if (T.band && visible.length > 1) {
    const at = k => (from + k - view.start + 0.5) * step;
    ctx.beginPath(); ctx.moveTo(at(0), G.top + ph);
    visible.forEach((b, k) => ctx.lineTo(at(k), Y(b.l) + 18));
    ctx.lineTo(at(visible.length - 1), G.top + ph); ctx.closePath();
    ctx.globalAlpha = .15; ctx.fillStyle = T.accent; ctx.fill(); ctx.globalAlpha = 1;
  }
  visible.forEach((b, k) => {
    const x = (from + k - view.start + 0.5) * step, color = b.c >= b.o ? T.up : T.down;
    ctx.fillStyle = color;
    const bs = step * 0.55, bd = Math.min(8, step * 0.3), left = x - (bs + bd) / 2;
    if (T.d3) { const vh = b.v/vmax*volume; ctx.globalAlpha = .7; block(left, base - vh, bs, vh, bd, color); ctx.globalAlpha = 1; }
    else if (!T.royal) { ctx.globalAlpha = .4; ctx.strokeStyle = color; ctx.lineWidth = 1; ctx[T.hollow && b.c >= b.o ? 'strokeRect' : 'fillRect'](x - bw/2, base - b.v/vmax*volume, bw, b.v/vmax*volume); ctx.globalAlpha = 1; }
    if (kind !== 'Candles') return;
    ctx.strokeStyle = color; ctx.lineWidth = 1; path([[x, Y(b.h)], [x, Y(b.l)]]);
    if (T.d3) return block(left, Y(Math.max(b.o, b.c)), bs, Math.max(1.5, Math.abs(Y(b.o) - Y(b.c))), bd, color);
    ctx.beginPath(); ctx.roundRect(x - bw/2, Y(Math.max(b.o, b.c)), bw, Math.max(1, Math.abs(Y(b.o) - Y(b.c))), T.royal ? Math.min(3, bw/3) : 0);
    if (T.hollow && b.c >= b.o) { ctx.fillStyle = T.bg; ctx.lineWidth = 1; ctx.fill(); ctx.stroke(); } else ctx.fill();
  });
  if (kind !== 'Candles' && visible.length) {
    const pts = visible.map((b, k) => [(from + k - view.start + 0.5) * step, Y(b.c)]);
    ctx.strokeStyle = T.up; ctx.lineWidth = 2; path(pts);
    if (kind === 'Area') { ctx.lineTo(pts.at(-1)[0], G.top + ph); ctx.lineTo(pts[0][0], G.top + ph); ctx.globalAlpha = .15; ctx.fillStyle = T.up; ctx.fill(); ctx.globalAlpha = 1; }
  }
  if (T.picture && visible.length) { ctx.strokeStyle = T.accent; ctx.lineWidth = 1; ctx.setLineDash([6, 5]); path([[0, Y(visible.at(-1).c)], [w, Y(visible.at(-1).c)]]); ctx.setLineDash([]); }
  overlays(step);
  for (const s of shapes.values()) if (s.symbol === state.room.symbol) hits.push({s, segs: shape(s)});
  if (draft) shape(draft);
  if (flash) { ctx.strokeStyle = T.fg; ctx.setLineDash([3, 3]); path([[0, Y(flash)], [w, Y(flash)]]); ctx.setLineDash([]); }
  for (const c of Object.values(cursors)) if (Date.now() - c.seen < 30000) {
    const x = X(c.t), y = Y(c.p), color = `hsl(${[...c.user].reduce((a, ch) => a + ch.charCodeAt(0), 0) * 47 % 360} 80% 65%)`;
    ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x+4, y+13); ctx.lineTo(x+11, y+8); ctx.fill(); label(c.name, x + 10, y + 22, color);
  }
  if (mouse) { ctx.strokeStyle = T.fg; ctx.lineWidth = 1; ctx.setLineDash([3, 4]); path([[mouse.x, 0], [mouse.x, bottom]]); path([[0, mouse.y], [w, mouse.y]]); ctx.setLineDash([]); }
  ctx.restore();
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, bottom); ctx.clip(); panes(base, paneH, w, step); ctx.restore();
  timeAxis(w, H, step);
  navigator2();
  if (mouse && mouse.y < base) { ctx.fillStyle = T.grid; ctx.fillRect(w, mouse.y - 8, 58, 16); label(point(mouse).p.toFixed(1), w + 4, mouse.y + 4, T.fg); }
  if (visible.length) { const end = visible.at(-1); label(`₹${end.c.toFixed(2)}`, w - 70, 14, end.c >= end.o ? T.up : T.down); }
}

// ---------- pointer ----------
const need = {hline: 1, vline: 1, support: 1, resistance: 1, text: 1, price: 1, fibext: 3, triangle: 3};
const id = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => (x % 36).toString(36)).join('');
const style = pts => ({tool, pts, color: $('color').value, width: +$('width').value, text: ''});
function add(data) {
  if (data.tool === 'text' || data.tool === 'price') { data.text = prompt(data.tool === 'text' ? 'Text' : 'Label (optional)') ?? null; if (data.text === null || (data.tool === 'text' && !data.text)) return; }
  const s = {...data, id: id(), symbol: state.room.symbol, author: state.you, authorName: state.members.find(m => m.user === state.you).name, version: 0};
  shapes.set(s.id, s); pending.set(s.id, s); selected = s.id;
  send({type: 'add', shape: s});
}
function distance(p, [a, b]) {
  const dx = b[0]-a[0], dy = b[1]-a[1], t = Math.max(0, Math.min(1, ((p.x-a[0])*dx + (p.y-a[1])*dy) / (dx*dx + dy*dy || 1)));
  return Math.hypot(p.x - a[0] - t*dx, p.y - a[1] - t*dy);
}
const pos = e => { const r = $('c').getBoundingClientRect(); return {x: e.clientX - r.left, y: e.clientY - r.top}; };
let gesture = null, lastCursor = 0;
const pointers = new Map();
$('c').onpointerdown = e => {
  if (!G) return;
  $('c').setPointerCapture(e.pointerId);
  const q = pos(e); pointers.set(e.pointerId, q);
  if (pointers.size === 2) { const [a, b] = [...pointers.values()]; draft = null; gesture = {type: 'pinch', d: Math.hypot(a.x-b.x, a.y-b.y), count: view.count}; return; }
  // keep the chart where it is: take the current position (including any up/down pan) as the new base
  const free = () => { view.fixed = {mid: (G.hi + G.lo) / 2, range: (G.hi - G.lo) / view.scale}; view.shift = 0; };
  if (q.x > G.w || q.y > G.bottom) { free(); gesture = {type: q.x > G.w ? 'price' : 'time', q, scale: view.scale, count: view.count}; return; }
  if (tool === 'select' || !canEdit()) {
    free();
    const chosen = shapes.get(selected);
    const handle = chosen && canEdit() ? chosen.pts.findIndex(p => Math.hypot(X(p.t) - q.x, Y(p.p) - q.y) < 16) : -1;
    const hit = handle >= 0 ? chosen : [...hits].reverse().find(h => h.segs.some(s => distance(q, s) < 10))?.s;
    selected = hit?.id || '';
    gesture = hit && canEdit() ? {type: 'move', q, handle, base: structuredClone(hit)} : {type: 'pan', q, start: view.start, shift: view.shift};
  } else if ((need[tool] || 2) === 2) { draft = style([point(q), point(q)]); if (tool === 'brush') draft.pts.pop(); gesture = {type: 'draw'}; }
  else gesture = {type: 'tap', q};
  draw();
};
$('c').onpointermove = e => {
  if (!G) return;
  const q = pos(e); mouse = q;
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, q);
  if (Date.now() - lastCursor > 100) { lastCursor = Date.now(); send({type: 'cursor', ...point(q)}, false); }
  const g = gesture;
  if (g?.type === 'pinch' && pointers.size === 2) { const [a, b] = [...pointers.values()]; zoom(g.count * g.d / Math.max(20, Math.hypot(a.x-b.x, a.y-b.y))); }
  else if (g?.type === 'price') view.scale = Math.max(.1, Math.min(10, g.scale * Math.exp((q.y - g.q.y) / 250)));
  else if (g?.type === 'time') zoom(g.count * Math.exp((g.q.x - q.x) / 300));
  else if (g?.type === 'pan') { view.start = g.start - (q.x - g.q.x) / G.step; view.shift = g.shift + (q.y - g.q.y) / G.ph * view.scale; }
  else if (g?.type === 'draw' && draft) tool === 'brush' ? draft.pts.length < 600 && draft.pts.push(point(q)) : draft.pts[1] = point(q);
  else if (g?.type === 'move') {
    const s = structuredClone(g.base);
    if (g.handle >= 0 && s.tool !== 'brush') s.pts[g.handle] = point(q);
    else { const dx = (q.x - g.q.x) / G.step, dp = point(q).p - point(g.q).p; s.pts = s.pts.map(p => ({t: timeAt(indexOf(p.t) + dx), p: p.p + dp})); }
    g.now = s; shapes.set(s.id, s);
  }
  drawSoon();
};
$('c').onpointerup = $('c').onpointercancel = e => {
  pointers.delete(e.pointerId);
  const g = gesture; gesture = null;
  if (g?.type === 'draw' && draft) {
    const [a, b] = [draft.pts[0], draft.pts.at(-1)];
    if (draft.pts.length > 1 && Math.hypot(X(a.t) - X(b.t), Y(a.p) - Y(b.p)) > 4) { add(draft); useSelect(); }
    draft = null;
  } else if (g?.type === 'tap') {
    clicks.push(point(g.q));
    if (clicks.length === need[tool]) { add(style(clicks)); clicks = []; draft = null; useSelect(); } else draft = style([...clicks]);
  } else if (g?.type === 'move' && g.now) send({type: 'update', id: g.base.id, version: g.base.version, shape: g.now});
  if (e.pointerType !== 'mouse') mouse = null;
  draw();
};
$('c').onpointerleave = () => { mouse = null; draw(); };
function zoom(count) { const mid = view.start + view.count / 2; view.count = Math.max(15, Math.min(Math.max(120, bars.length), count)); view.start = mid - view.count / 2; draw(); }
$('c').onwheel = e => { e.preventDefault(); if (!G) return; if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { view.start += (e.deltaX || e.deltaY) * .5 / G.step; draw(); } else zoom(view.count * Math.exp(Math.max(-50, Math.min(50, e.deltaY)) * .0015)); };

// ---------- toolbars and panels ----------
const tools = [['✛','select','Select and move'],['╱','trend','Trendline'],['―','hline','Horizontal line'],['│','vline','Vertical line'],['S','support','Support level'],['R','resistance','Resistance level'],['≣','fib','Fib retracement'],['⋰','fibext','Fib extension (tap 3 points)'],['▭','rect','Rectangle'],['◯','ellipse','Ellipse'],['△','triangle','Triangle (tap 3 points)'],['➚','arrow','Arrow'],['✎','brush','Freehand'],['T','text','Text'],['₹','price','Price label'],['📏','measure','Measure']];
function rail() {
  $('rail').replaceChildren(...tools.map(([icon, key, name]) => { const b = btn(icon, () => { tool = key; clicks = []; draft = null; selected = ''; rail(); note(key === 'select' ? '' : name); draw(); }); b.append(' ' + name); b.addEventListener('click', () => { $('rail').hidden = true; $('toolbtn').textContent = icon + ' ' + name + ' ▾'; }); b.title = name; b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', tool === key); return b; }));
}
// after a drawing is added, go back to Select and move
function useSelect() { tool = 'select'; rail(); $('rail').hidden = true; $('toolbtn').textContent = '✛ Select and move ▾'; note(''); }
function header() {
  const r = state.room;
  $('title').textContent = r.name; document.title = r.name + ' · Chart Room';
  $('symbol').value = r.symbol; $('symbol').disabled = !canEdit();
  $('tfs').replaceChildren(...['1m','5m','15m','30m','60m','1d'].map(t => { const b = btn(t === '60m' ? '1H' : t === '1d' ? '1D' : t, () => send({type: 'view', symbol: r.symbol, tf: t}, false)); b.disabled = !canEdit(); b.setAttribute('aria-pressed', t === r.tf); return b; }));
  $('toolbtn').hidden = !canEdit(); if (!canEdit()) $('rail').hidden = true;
  $('ext').disabled = !canEdit();
  for (const k of ['undo', 'redo', 'del', 'edit']) $(k).disabled = !canEdit();
}
function panel() {
  if (!state) return;
  $('tabpeople').setAttribute('aria-pressed', tab === 'people'); $('tabchat').setAttribute('aria-pressed', tab === 'chat');
  $('say').hidden = tab !== 'chat';
  const owner = state.role === 'owner';
  if (tab === 'people') {
    const rows = state.members.map(m => {
      const d = el('div', `${m.online ? '🟢' : '⚪'} ${m.name} · ${m.role}${m.status === 'invited' ? ' (invited)' : ''}`); d.className = 'card';
      if (owner && m.user !== state.you) d.append(el('br', ''), btn(m.role === 'editor' ? 'Make viewer' : 'Make editor', () => send({type: 'role', id: m.user, role: m.role === 'editor' ? 'viewer' : 'editor'}, false)), btn('Remove', () => confirm('Remove ' + m.name + '?') && send({type: 'remove', id: m.user}, false)));
      return d;
    });
    if (owner) {
      const input = el('input', ''), role = el('select', '', el('option', 'editor'), el('option', 'viewer'));
      input.placeholder = 'STK-XXXX-XXXX';
      rows.push(el('div', 'Invite', el('br', ''), input, role, btn('Invite by ID', () => send({type: 'invite', id: input.value, role: role.value}, false)), btn('Private link', () => send({type: 'link', role: role.value}, false))));
    }
    rows.push(el('small', 'Room ID: ' + state.room.id));
    if (!$('scroll').contains(document.activeElement)) $('scroll').replaceChildren(...rows);
  } else {
    $('tabchat').textContent = 'Chat';
    $('scroll').replaceChildren(...state.chat.map(m => {
      const parent = state.chat.find(x => x.id === m.reply);
      const d = el('div', '', el('b', m.name), el('small', ' ' + new Date(m.at).toLocaleString('en-IN')));
      d.className = 'card';
      if (parent) d.append(el('div', '', el('small', `↪ ${parent.name}: ${parent.text.slice(0, 60)}`)));
      d.append(el('div', m.text));
      if (m.price != null) d.append(btn(`${m.symbol} @ ₹${m.price.toFixed(2)}`, () => { if (m.symbol !== state.room.symbol) return note('That price is for ' + m.symbol); flash = m.price; draw(); setTimeout(() => { flash = null; draw(); }, 3000); }));
      d.append(btn('Reply', () => { replyTo = m.id; $('replying').textContent = 'Replying to ' + m.name; $('say').elements.text.focus(); }));
      return d;
    }));
    $('scroll').scrollTop = $('scroll').scrollHeight;
  }
}
let lastPrice = null;
$('c').addEventListener('pointerdown', e => { if (G) lastPrice = point(pos(e)).p; });
$('say').onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements;
  if (!f.text.value.trim()) return;
  send({type: 'chat', text: f.text.value, reply: replyTo, price: f.atprice.checked && lastPrice != null ? +lastPrice.toFixed(2) : null});
  f.text.value = ''; replyTo = null; $('replying').textContent = '';
};
$('tabpeople').onclick = () => { tab = 'people'; panel(); };
$('tabchat').onclick = () => { tab = 'chat'; panel(); };
$('panelbtn').onclick = () => { $('panel').hidden = !$('panel').hidden; };
$('leave').onclick = () => location.hash = '';
$('symbol').onchange = () => send({type: 'view', symbol: nse($('symbol').value), tf: state.room.tf}, false);
$('undo').onclick = () => send({type: 'undo'}, false);
$('redo').onclick = () => send({type: 'redo'}, false);
$('del').onclick = () => { const s = shapes.get(selected); if (!s) return note('Select a drawing first'); send({type: 'delete', id: s.id, version: s.version}, false); };
function change(patch) { const s = shapes.get(selected); if (s && canEdit()) send({type: 'update', id: s.id, version: s.version, shape: {...s, ...patch}}, false); }
$('color').onchange = () => change({color: $('color').value});
$('width').onchange = () => change({width: +$('width').value});
$('edit').onclick = () => { const s = shapes.get(selected); if (!s || !['text', 'price'].includes(s.tool)) return note('Select a text or price label first'); const text = prompt('Text', s.text); if (text !== null) change({text}); };
$('kind').onchange = draw;
$('names').onclick = () => { names = !names; $('names').setAttribute('aria-pressed', names); draw(); };
$('zin').onclick = () => zoom(view.count * 0.75);
$('zout').onclick = () => zoom(view.count * 1.33);
$('fit').onclick = () => { fit(); draw(); };
$('snap').onclick = () => {
  const src = $('c'), out = document.createElement('canvas'), r = devicePixelRatio || 1;
  out.width = src.width; out.height = src.height + 28 * r;
  const o = out.getContext('2d');
  o.fillStyle = T.bg; o.fillRect(0, 0, out.width, out.height);
  o.fillStyle = T.fg; o.font = `${14*r}px system-ui`; o.fillText(`${state.room.name} · ${state.room.symbol} ${state.room.tf}`, 8*r, 19*r);
  o.drawImage(src, 0, 28 * r);
  const a = el('a', ''); a.download = state.room.symbol + '-chart-room.png'; a.href = out.toDataURL(); a.click();
};
addEventListener('keydown', e => {
  if (!state || e.target.matches('input,select')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) { e.preventDefault(); $(k === 'y' || e.shiftKey ? 'redo' : 'undo').click(); }
  else if (k === 'delete' || k === 'backspace') $('del').click();
  else if (k === 'escape') $('rail').firstChild.click();
});
addEventListener('hashchange', route);
addEventListener('online', () => roomId && ws.readyState > 1 && connect());
rail(); route();
$('toolbtn').onclick = () => $('rail').hidden = !$('rail').hidden;
$('ext').onclick = () => { const s = shapes.get(selected); if (s?.tool !== 'rect') return note('Select a box first'); const i = s.pts[0].t > s.pts[1].t ? 0 : 1, pts = structuredClone(s.pts); pts[i].t = timeAt(Math.max(indexOf(pts[i].t) + 10, view.start + view.count - 1)); change({pts}); };
$('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
for (const i of document.querySelectorAll('[data-ind]')) { const k = i.dataset.ind, box = i.type === 'checkbox'; box ? i.checked = ind[k] : i.value = ind[k]; i.onchange = () => { ind[k] = box ? i.checked : i.value; try { localStorage.roomInd = JSON.stringify(ind); } catch {} draw(); }; }
setInterval(countdown, 1000);
