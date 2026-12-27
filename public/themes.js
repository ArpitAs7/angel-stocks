// Themes shared by the main site and the Chart Room.
// Order: bg, fg, panel, grid, accent, up, down, muted
const EXTRA_THEMES = {
  'E-Ink':           {c: ['#ededE6','#141414','#e4e4dc','#b9b9b0','#141414','#141414','#141414','#55554f'], hollow: true, dash: [3,5], font: "'Source Serif 4',Georgia,serif"},
  'Carbon Terminal': {c: ['#050505','#f2f2f2','#111111','#2a2a2a','#ff9f1a','#ff9f1a','#3da5ff','#dcdcdc']},
  'Nordic Slate':    {c: ['#2b313c','#eceff4','#333a47','#444d5e','#88c0d0','#88c0d0','#d08770','#d8dee9'], band: true},
  'Rose Quartz':     {c: ['#fff6f5','#3a2a2e','#ffffff','#f0dad7','#8e4a6b','#2f8f83','#c9486a','#5c484d']},
  'High Contrast':   {c: ['#000000','#ffffff','#000000','#6e6e6e','#ffffff','#00e5ff','#ffd400','#ffffff']},
  'Midnight Gold':   {c: ['#0d0d10','#f2e9d0','#16161b','#2c2a24','#d4af37','#d4af37','#7a6a45','#d8d0ba']},
  'Emerald Desk':    {c: ['#071712','#e4f5ee','#0d231c','#1c3a30','#2ee6a6','#2ee6a6','#ff6b6b','#cfe3da']},
  'Ivory Research':  {c: ['#faf7f0','#26231d','#ffffff','#e4ddcf','#26415e','#1f7a5c','#b8443a','#4a463e']},
  'Violet Pro':      {c: ['#120f24','#ece9ff','#1c1836','#322c58','#8b7cff','#8b7cff','#ff5fa2','#d6d2f5'], band: true},
  'Neon Arcade': {c: ['#0b0221','#f2eeff','#12062e','#3a2d55','#00f0ff','#39ff14','#ff2bd6','#b8b0d0'], font: "'IBM Plex Mono',monospace"},
  'Blueprint': {c: ['#0f4c81','#eaf4ff','#12558f','#3a709f','#eaf4ff','#ffffff','#ffc857','#c2d8ee'], font: "'IBM Plex Mono',monospace", dash: [6,4]},
  'Soft Clay': {c: ['#e4e9f0','#3b465c','#e4e9f0','#c8ced8','#4a58c4','#35a277','#d9525f','#566076']},
  'Frosted Glass': {c: ['#46339f','#ffffff','#4a3aa6','#7565c4','#ffffff','#7dffd0','#ff9db5','#dcd7f7']},
  'Brutalist': {c: ['#f4f1e8','#111111','#ffffff','#cfccc4','#111111','#111111','#ff4d00','#4a4a4a']},
  'Retro 95': {c: ['#008080','#000000','#c3c7cb','#006a6a','#000080','#005500','#990000','#001a1a']},
  'Sunset Drive': {c: ['#23103a','#ffe8df','#2e1647','#4a3560','#ffb347','#ffb347','#ff5e7e','#cbb3c8']},
  'Matcha': {c: ['#eef3e2','#2f3b22','#e3ecd0','#cdd6bb','#4f7f2e','#5a8a38','#c2703d','#56624a'], font: "Georgia,'Source Serif 4',serif"},
  'Vault': {c: ['#1c120c','#f1e2c0','#251910','#4a3a22','#c8a45c','#c8a45c','#b0493a','#c2ae86'], font: "Georgia,'Source Serif 4',serif"},
  'Arctic': {c: ['#f5fafd','#12344d','#ffffff','#d3e2ec','#0872b0','#0a84c6','#e0575b','#4d6a80']},
  'Glass Towers': {c: ['#0a1430','#e8f0ff','#101d40','#24396b','#5fd4ee','#35c5e0','#ee6a86','#a9bbdd'], d3: 'glass'},
  'Toy Bricks': {c: ['#fdf6d8','#2b2a22','#fffbe8','#e6dcae','#2360b8','#1f9d55','#d6382f','#5e5a44'], d3: 'brick'},
  'Ruby & Emerald': {c: ['#130b14','#f6e9ef','#1d121f','#352838','#20c98b','#20c98b','#e23e68','#c4aebd'], d3: 'gem'},
  'Ivory Blocks': {c: ['#f5f1e8','#2a2822','#fdfaf3','#ded8c9','#2f6f5a','#2f8f6a','#c65a4a','#5c584c'], d3: 'solid'},
  'Notebook': {c: ['#fffdf2','#24304a','#fbf7e6','#e4dfc8','#24304a','#2f7d4f','#c0432f','#5a6275'], font: "Georgia,'Source Serif 4',serif"},
  'Mono Grid': {c: ['#ffffff','#000000','#ffffff','#d9d9d9','#000000','#000000','#8c8c8c','#4a4a4a'], font: "'IBM Plex Mono',monospace"},
  'Signal': {c: ['#121212','#f0f0f0','#1b1b1b','#333333','#00d26a','#00d26a','#ff3b30','#b5b5b5'], font: "'IBM Plex Mono',monospace"}
};
const SANS = "Inter,system-ui,sans-serif";

// A 3D candle or volume bar. x, y, w, h is the front face and d is the depth.
// Each part is a polygon or a stud; tint '' means the up/down colour, otherwise a light or shadow over it.
function blockParts(style, x, y, w, h, d) {
  const front = [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
  const top = [[x,y],[x+d,y-d],[x+w+d,y-d],[x+w,y]];
  const side = [[x+w,y],[x+w+d,y-d],[x+w+d,y+h-d],[x+w,y+h]];
  if (style === 'glass') return [[side,.3],[top,.65],[front,.45]].map(([p, alpha]) => ({p, tint: '', alpha, line: true}));
  const out = [front, top, side].map(p => ({p, tint: '', alpha: 1}));
  out.push({p: top, tint: '#fff', alpha: style === 'gem' ? .45 : .28}, {p: side, tint: '#000', alpha: .28});
  if (style === 'gem') out.push({p: [[x,y],[x+w,y],[x,y+h]], tint: '#fff', alpha: .2});
  if (style === 'brick' && w >= 4) for (const k of [.3, .7]) {
    const e = [x + w*k + d/2, y - d/2, w*.17, Math.max(1, d*.3)];
    out.push({e: [e[0], e[1] - 1.5, e[2], e[3]], tint: '', alpha: 1}, {e: [e[0], e[1] - 1.5, e[2], e[3]], tint: '#fff', alpha: .35});
  }
  return out;
}
