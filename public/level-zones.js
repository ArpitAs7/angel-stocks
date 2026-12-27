/* Level Zones: supply/demand zones with role reversal, target levels, trendlines, channels, data high.
   candles: [{open, high, low, close}], oldest first.
   LevelZones.calc(candles)  -> numbers only
   LevelZones.draw(ctx, result, {x:i=>px, y:price=>px, width:px})

   The idea: price levels carry memory. A sharp turn shows where one side overwhelmed the other.
   If price later closes through that area, the people caught on the wrong side tend to exit
   when price returns to their entry, so old resistance can act as support and vice versa. */
(function (root) {
  function atr(c, n = 14) {
    const s = c.slice(-n - 1);
    let sum = 0;
    for (let i = 1; i < s.length; i++)
      sum += Math.max(s[i].high - s[i].low,
        Math.abs(s[i].high - s[i - 1].close), Math.abs(s[i].low - s[i - 1].close));
    return sum / Math.max(1, s.length - 1);
  }

  function pivots(c, n, key, better) {
    const out = [];
    for (let i = n; i < c.length - n; i++) {
      let ok = true;
      for (let j = i - n; j <= i + n; j++)
        if (j !== i && (better(c[j][key], c[i][key]) || (j < i && c[j][key] === c[i][key]))) ok = false;
      if (ok) out.push({ i, price: c[i][key] });
    }
    return out;
  }

  // Zone from the swing candle (wick to body), then replay every later candle over it.
  // A break needs 2 closes beyond it, or 1 close beyond by half an ATR (filters fake-outs).
  // First break: the zone swaps role. Second break: it is used up.
  function zone(c, p, type, a) {
    const k = c[p.i];
    const body = type === 'supply' ? Math.max(k.open, k.close) : Math.min(k.open, k.close);
    const size = Math.min(Math.max(Math.abs(p.price - body), a * 0.25), a);
    const z = type === 'supply'
      ? { type, top: p.price, bottom: p.price - size }
      : { type, top: p.price + size, bottom: p.price };
    Object.assign(z, { from: p.i, touches: 0, flipped: false });
    let closes = 0, away = false;
    for (let j = p.i + 1; j < c.length; j++) {
      const q = c[j];
      const past = z.type === 'supply' ? q.close - z.top : z.bottom - q.close;
      closes = past > 0 ? closes + 1 : 0;
      if (closes >= 2 || past > a * 0.5) {
        if (z.flipped) return null;
        z.type = z.type === 'supply' ? 'demand' : 'supply';
        z.flipped = true;
        z.touches = closes = 0;
        away = false;
        continue;
      }
      // a test = price left the zone and came back
      const hit = q.high >= z.bottom && q.low <= z.top;
      if (hit && away) z.touches++;
      away = !hit;
    }
    return z;
  }

  // Nearest zones of one role. Zones at about the same price count as one, the most tested first.
  function pick(zones, type, last, a, max) {
    const merged = [];
    zones.filter(z => z && z.type === type)
      .sort((m, n) => n.touches - m.touches || n.from - m.from)
      .forEach(z => {
        const same = merged.find(k => z.bottom <= k.top + a * 0.25 && z.top >= k.bottom - a * 0.25);
        if (same) same.from = Math.min(same.from, z.from);
        else merged.push({ ...z });
      });
    const gap = z => Math.max(z.bottom - last, last - z.top, 0);
    return merged.sort((m, n) => gap(m) - gap(n)).slice(0, max);
  }

  // Swing points price has never closed beyond, outside the drawn zones: the next places to watch.
  function targets(c, points, up, zones, a, max) {
    const last = c[c.length - 1].close, out = [];
    points
      .filter(p => (up ? p.price > last : p.price < last) &&
        !c.slice(p.i + 1).some(q => up ? q.close > p.price : q.close < p.price) &&
        !zones.some(z => p.price >= z.bottom - a * 0.25 && p.price <= z.top + a * 0.25))
      .sort((m, n) => up ? m.price - n.price : n.price - m.price)
      .forEach(p => {
        if (out.length < max && !out.some(l => Math.abs(l.p1 - p.price) < a * 0.5))
          out.push({ type: 'level', label: (up ? 'T' : 'S') + (out.length + 1),
            i1: p.i, p1: p.price, i2: c.length - 1, p2: p.price });
      });
    return out;
  }

  // Best line through two recent swing points: most touches, then most recent.
  // A line broken in the last 15 candles is kept (marked broken) so the breakout stays visible.
  // A parallel "channel" line is added when two or more opposite swings sit on it.
  function trendline(c, points, opposite, type, a) {
    const sign = type === 'resistance' ? 1 : -1, list = points.slice(-6), end = c.length - 1;
    let best = null;
    for (let x = 0; x < list.length; x++)
      for (let y = x + 1; y < list.length; y++) {
        const p = list[x], q = list[y];
        if (sign * (q.price - p.price) >= 0) continue; // falling highs / rising lows only
        const slope = (q.price - p.price) / (q.i - p.i), at = i => p.price + slope * (i - p.i);
        let brokenAt = null;
        for (let i = p.i + 1, closes = 0; i <= end && brokenAt === null; i++) {
          const past = sign * (c[i].close - at(i));
          closes = past > a * 0.25 ? closes + 1 : 0;
          if (closes >= 2 || past > a * 0.5) brokenAt = i;
        }
        if (brokenAt !== null && (brokenAt <= q.i || end - brokenAt > 15)) continue;
        if (Math.abs(at(end) - c[end].close) > a * 8) continue; // too far away to matter
        const upTo = brokenAt === null ? end : brokenAt;
        const touches = list.filter(s => s.i >= p.i && s.i <= upTo && Math.abs(s.price - at(s.i)) <= a * 0.35).length;
        const better = !best || (brokenAt === null) > !best.line.broken ||
          ((brokenAt === null) === !best.line.broken && (touches > best.line.touches || (touches === best.line.touches && q.i > best.q)));
        if (better) best = { q: q.i, at, upTo, line: { type, touches, broken: brokenAt !== null, i1: p.i, p1: p.price, i2: end, p2: at(end) } };
      }
    if (!best) return [];
    const { line, at, upTo } = best;
    const swings = opposite.filter(s => s.i >= line.i1 && s.i <= upTo);
    if (swings.length < 2) return [line];
    const gaps = swings.map(s => s.price - at(s.i));
    const off = sign > 0 ? Math.min(...gaps) : Math.max(...gaps);
    const onIt = gaps.filter(g => Math.abs(g - off) <= a * 0.35).length;
    const crossed = c.some((k, i) => i >= line.i1 && i <= upTo && sign * (at(i) + off - k.close) > a * 0.25);
    if (onIt < 2 || crossed || sign * off >= 0) return [line];
    return [line, { type: 'channel', broken: line.broken, i1: line.i1, p1: line.p1 + off, i2: end, p2: line.p2 + off }];
  }

  function calc(candles, opts = {}) {
    const { swing = 5, maxZones = 4, maxTargets = 3 } = opts;
    const empty = { zones: [], lines: [], high: null, trend: 'Not enough data' };
    if (!candles || candles.length < swing * 2 + 2) return empty;

    const a = atr(candles);
    const last = candles[candles.length - 1].close;
    const highs = pivots(candles, swing, 'high', (p, q) => p > q);
    const lows = pivots(candles, swing, 'low', (p, q) => p < q);

    const all = [...highs.map(p => zone(candles, p, 'supply', a)), ...lows.map(p => zone(candles, p, 'demand', a))];
    const zones = [...pick(all, 'supply', last, a, maxZones), ...pick(all, 'demand', last, a, maxZones)];

    const lines = [
      ...trendline(candles, highs, lows, 'resistance', a),
      ...trendline(candles, lows, highs, 'support', a),
      ...targets(candles, highs, true, zones, a, maxTargets),
      ...targets(candles, lows, false, zones, a, maxTargets)
    ];

    let trend = 'Range';
    if (highs.length > 1 && lows.length > 1) {
      const up = l => l[l.length - 1].price > l[l.length - 2].price;
      if (up(highs) && up(lows)) trend = 'Uptrend';
      else if (!up(highs) && !up(lows)) trend = 'Downtrend';
    }

    let high = { i: 0, price: candles[0].high };
    candles.forEach((k, i) => { if (k.high > high.price) high = { i, price: k.high }; });

    return { zones, lines, high, trend };
  }

  function draw(ctx, r, m) {
    ctx.save();
    ctx.font = '11px sans-serif';
    r.zones.forEach(z => {
      const x = m.x(z.from), y = m.y(z.top), h = m.y(z.bottom) - y;
      const rgb = z.type === 'supply' ? '239,68,68' : '34,197,94';
      ctx.fillStyle = `rgba(${rgb},0.18)`;
      ctx.fillRect(x, y, m.width - x, h);
      ctx.strokeStyle = ctx.fillStyle = `rgb(${rgb})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, m.width - x, h);
      const text = `${z.type.toUpperCase()}${z.flipped ? ' (flipped)' : ''} ${z.bottom.toFixed(2)}-${z.top.toFixed(2)} (${z.touches} tests)`;
      ctx.fillText(text, Math.min(Math.max(x, 0) + 4, m.width - ctx.measureText(text).width - 4), y - 3); // keep label on screen
    });
    ctx.strokeStyle = ctx.fillStyle = '#888';
    r.lines.forEach(l => {
      const level = l.type === 'level';
      ctx.lineWidth = level ? 1 : 1.5;
      ctx.setLineDash(l.broken ? [3, 3] : []);
      ctx.beginPath();
      ctx.moveTo(m.x(l.i1), m.y(l.p1));
      ctx.lineTo(level ? m.width : m.x(l.i2), m.y(l.p2));
      ctx.stroke();
      if (level) {
        const text = `${l.label} ${l.p1.toFixed(2)}`;
        ctx.fillText(text, m.width - ctx.measureText(text).width - 4, m.y(l.p1) - 3);
      }
    });
    if (r.high) {
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(m.x(r.high.i), m.y(r.high.price));
      ctx.lineTo(m.width, m.y(r.high.price));
      ctx.stroke();
      ctx.fillText(`Data high ${r.high.price.toFixed(2)}`, m.width - 120, m.y(r.high.price) - 16);
    }
    ctx.fillText(`Trend: ${r.trend}`, 8, 14);
    ctx.restore();
  }

  root.LevelZones = { calc, draw };
})(typeof window !== 'undefined' ? window : globalThis);
