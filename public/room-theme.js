// Royal Blue theme for chart rooms: range pills, volume waves and a range navigator.
// Each person picks their own theme; it is not synced to the room.

// two smoothed lines of real traded volume, drawn as glowing areas behind the candles
function waves(from, count, step, base, height) {
  if (count < 2) return;
  for (const [days, share, alpha] of [[15, .42, .5], [5, .26, .75]]) {
    const at = i => { const s = bars.slice(Math.max(0, i - days + 1), i + 1); return s.reduce((a, b) => a + b.v, 0) / s.length; };
    const values = Array.from({length: count}, (_, k) => at(from + k)), max = Math.max(...values);
    if (!max) return;
    const pts = values.map((v, k) => [(from + k - view.start + .5) * step, base - v / max * height * share]);
    const fill = ctx.createLinearGradient(0, base - height * share, 0, base);
    fill.addColorStop(0, '#0A62FF'); fill.addColorStop(1, 'rgba(10,50,200,.15)');
    ctx.beginPath(); ctx.moveTo(pts[0][0], base); ctx.lineTo(...pts[0]);
    for (let k = 1; k < pts.length; k++) ctx.quadraticCurveTo(...pts[k-1], (pts[k-1][0] + pts[k][0]) / 2, (pts[k-1][1] + pts[k][1]) / 2);
    ctx.lineTo(...pts.at(-1)); ctx.lineTo(pts.at(-1)[0], base); ctx.closePath();
    ctx.globalAlpha = alpha; ctx.fillStyle = fill; ctx.fill(); ctx.globalAlpha = 1;
  }
}

// ---------- range pills ----------
const RANGES = [['1D', 1], ['5D', 5], ['1M', 31], ['3M', 92], ['6M', 183], ['1Y', 366], ['All', 0]];
let range = '';
const barsIn = days => {
  if (!days) return bars.length;
  // 1D and 5D count trading days; longer ranges count calendar days
  if (days <= 5) { const keep = new Set([...new Set(bars.map(b => b.d.slice(0, 10)))].slice(-days)); return bars.filter(b => keep.has(b.d.slice(0, 10))).length; }
  return bars.filter(b => b.t > bars.at(-1).t - days * 864e5).length;
};
function pills() {
  $('pills').replaceChildren(...RANGES.map(([name, days]) => {
    const b = btn(name, () => {
      if (!bars.length) return;
      const n = barsIn(days);
      range = name; view = {count: n + 2, start: bars.length - n, shift: 0, scale: 1};
      draw(); pills();
    });
    // too few candles to show at this timeframe
    b.disabled = bars.length > 0 && barsIn(days) < 5;
    b.setAttribute('aria-pressed', name === range);
    return b;
  }));
}

// ---------- navigator: drag the window or its two handles ----------
let pillKey = '';
function navigator2() {
  if (!T.royal) return;
  const key = state.room.symbol + state.room.tf + bars.length;
  if (key !== pillKey) { pillKey = key; range = ''; pills(); }
  const c = $('navc'), W = c.clientWidth, H = c.clientHeight, r = devicePixelRatio || 1;
  c.width = W * r; c.height = H * r;
  const g = c.getContext('2d'); g.scale(r, r);
  const lo = Math.min(...bars.map(b => b.c)), hi = Math.max(...bars.map(b => b.c));
  g.strokeStyle = '#1E7BFF'; g.beginPath();
  bars.forEach((b, i) => g.lineTo(i / bars.length * W, H - 5 - (b.c - lo) / (hi - lo || 1) * (H - 10)));
  g.stroke();
  const a = Math.max(0, view.start) / bars.length * W, z = Math.min(bars.length, view.start + view.count) / bars.length * W;
  g.fillStyle = 'rgba(60,160,255,.2)'; g.fillRect(a, 0, z - a, H);
  g.strokeStyle = '#4FA8FF'; g.strokeRect(a, .5, z - a, H - 1);
  g.fillStyle = '#4FA8FF';
  for (const x of [a, z]) { g.beginPath(); g.roundRect(Math.max(0, Math.min(W - 8, x - 4)), H / 2 - 11, 8, 22, 3); g.fill(); }
}
let slide = null;
const barAt = e => { const box = $('navc').getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * bars.length; };
$('navc').onpointerdown = e => {
  if (!bars.length) return;
  $('navc').setPointerCapture(e.pointerId);
  const at = barAt(e), near = bars.length * 18 / $('navc').clientWidth, end = view.start + view.count;
  const part = Math.abs(at - view.start) < near ? 'left' : Math.abs(at - end) < near ? 'right' : 'move';
  if (part === 'move' && (at < view.start || at > end)) view.start = at - view.count / 2;
  slide = {part, at, start: view.start, end: view.start + view.count};
  view.fixed = null; view.shift = 0; range = ''; pills(); draw();
};
$('navc').onpointermove = e => {
  if (!slide) return;
  const d = barAt(e) - slide.at, min = Math.min(10, bars.length);
  if (slide.part === 'move') view.start = Math.max(0, Math.min(bars.length - min, slide.start + d));
  else if (slide.part === 'left') { view.start = Math.max(0, Math.min(slide.end - min, slide.start + d)); view.count = slide.end - view.start; }
  else view.count = Math.max(min, Math.min(bars.length + 3, slide.end + d) - view.start);
  draw();
};
$('navc').onpointerup = $('navc').onpointercancel = () => slide = null;

function applyTheme(name) {
  T = THEMES[name] || THEMES.classic;
  document.documentElement.dataset.look = name; // for the button styles in themes.css
  document.body.classList.toggle('royal', !!T.royal);
  $('theme').value = THEMES[name] ? name : 'classic';
  $('color').value = (T.picture ? T.accent : T.up).toLowerCase();
  document.body.classList.toggle('picture', !!T.picture);
  document.body.classList.toggle('trader', !!T.trader);
  const vars = {bg: T.bg, fg: T.fg, card: T.card, line: T.grid, up: T.up, down: T.down, accent: T.accent, font: T.family};
  for (const [k, v] of Object.entries(vars)) T.card && v ? document.body.style.setProperty('--' + k, v) : document.body.style.removeProperty('--' + k);
  pillKey = ''; draw();
}
$('theme').onchange = () => { try { localStorage.setItem('roomTheme', $('theme').value); } catch {} applyTheme($('theme').value); };
let saved = 'classic';
try { saved = localStorage.getItem('roomTheme') || saved; } catch {}
applyTheme(saved);
