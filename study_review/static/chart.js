// Price chart for one stock: candles, the study's lines, trades, stops, notes, and how much is held underneath.
// Plain canvas. The x position is a (fractional) bar index, so any click maps back to a day.
const AX = 60, TOP = 20, STRIP = 46, DATES = 20;
const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export const usd = (v) => '$' + Number(v).toFixed(2);
export const pct = (v, n = 1) => (v >= 0 ? '+' : '\u2212') + Math.abs(v * 100).toFixed(n) + '%';
/** "2026-01-05" or, on intraday bars, "2026-01-05 10:30" (New York time). */
export const day = (s, year = true) => `${MON[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}${year ? ', ' + s.slice(0, 4) : ''}${s.length > 10 ? ', ' + s.slice(11) : ''}`;
/** Bar length in minutes, null for daily bars. The same rule as minutes() in db.py. */
export const minutes = (study) => { const m = /^(\d{1,3})(m|h)$/.exec(study.timeframe || ''); return m ? +m[1] * (m[2] === 'h' ? 60 : 1) : null; };
export const barName = (m) => (!m ? 'daily' : m % 60 ? `${m}-minute` : m === 60 ? '1-hour' : `${m / 60}-hour`);
/** '10-min': an average on an intraday chart counts bars of this length, not days. */
let every = ''; const step = (D) => { const at = (s) => +s.slice(11, 13) * 60 + +s.slice(14, 16), n = D.length > 1 ? Math.abs(at(D[1]) - at(D[0])) : 0; return !n ? '' : n % 60 ? `${n}-min` : `${n / 60}-hour`; };
const DOW = 'Sun Mon Tue Wed Thu Fri Sat'.split(' ');
/** Intraday bars by day: [number of the day, first bar, last bar]. */
const sessions = (D) => { const out = []; for (let i = 0; i < D.length; i++) { if (!i || D[i].slice(0, 10) !== D[i - 1].slice(0, 10)) out.push([out.length, i, i]); out[out.length - 1][2] = i; } return out; };
/** How long a trade lasted, in words. */
export function lasted(t) {
  if (t.entry_date.length < 11 || !t.exit_date || t.exit_date.slice(0, 10) !== t.entry_date.slice(0, 10)) return t.days == null ? '' : `${t.days} day${t.days === 1 ? '' : 's'}`;
  const at = (s) => +s.slice(11, 13) * 60 + +s.slice(14, 16), n = at(t.exit_date) - at(t.entry_date); return !n ? 'one bar' : n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`;
}
/** From and to, without saying the year or the day twice. */
export function span(a, b) { const same = (n) => a.slice(0, n) === b.slice(0, n); return same(10) && a.length > 10 ? `${day(a)} to ${b.slice(11)}` : same(4) ? `${day(a, false)} to ${day(b)}` : `${day(a)} to ${day(b)}`; }
let unit = 'day';

/** Holding after each change as [date, weight]: the rule's own steps, or built from its trades. */
export function steps(rule, symbol) {
  if (rule.position) return rule.position;
  const ev = new Map(), add = (d, w) => ev.set(d, (ev.get(d) || 0) + w);
  for (const t of rule.trades) {
    if (t.symbol !== symbol) continue;
    const w = (t.size == null ? 1 : t.size) * (t.side === 'long' ? 1 : -1);
    add(t.entry_date, w); if (t.exit_date) add(t.exit_date, -w);
  }
  let w = 0;
  return [...ev].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, x]) => [d, (w = Math.round((w + x) * 1000) / 1000)]);
}

/** The periods along the top of a plot. Periods that share days get one label with all their names, so texts never lie on top of each other. */
export function strip(c, list, clip, h, y, C) {
  const groups = [];
  for (const s of [...list].sort((a, b) => a.x1 - b.x1)) { const g = groups[groups.length - 1]; if (g && s.x1 < g.x2 - 3) { g.x2 = Math.max(g.x2, s.x2); g.all.push(s.p); } else groups.push({ x1: s.x1, x2: s.x2, all: [s.p] }); }
  for (const g of groups) {
    c.fillStyle = C('hover'); c.fillRect(g.x1 + 1, 0, g.x2 - g.x1 - 2, h); c.fillStyle = C('mute');
    c.save(); c.beginPath(); c.rect(g.x1, 0, g.x2 - g.x1, clip); c.clip(); c.fillText(g.all.length > 1 ? g.all.map((p) => p.name).join('; ') : `${g.all[0].name}: ${g.all[0].note || ''}`, Math.max(g.x1, 0) + 6, y); c.restore();
  }
}

export class Chart {
  constructor(box, { onDay, onTrade }) {
    this.box = box; this.cv = document.createElement('canvas'); this.tip = document.createElement('div');
    this.tip.className = 'tip'; this.tip.hidden = true; box.replaceChildren(this.cv, this.tip);
    this.cv.setAttribute('role', 'img');
    this.d = null; this.view = [0, 1]; this.sel = null; this.selDay = null; this.hits = [];
    this.onDay = onDay; this.onTrade = onTrade;
    this.ro = new ResizeObserver(() => this.draw()); this.ro.observe(box);
    this.mq = matchMedia('(prefers-color-scheme: dark)'); this.mqf = () => this.draw(); this.mq.addEventListener('change', this.mqf); document.addEventListener('s7:theme', this.mqf);
    const c = this.cv; let drag = null;
    c.addEventListener('wheel', (e) => { if (!this.d) return; e.preventDefault();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return this.pan(e.deltaX / this.px());
      this.zoom(Math.exp(Math.sign(e.deltaY) * 0.18), this.at(e)); }, { passive: false });
    c.addEventListener('pointerdown', (e) => { if (e.button) return; drag = { x: e.clientX, v: [...this.view], moved: false }; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => {
      if (drag && Math.abs(e.clientX - drag.x) > 4) drag.moved = true;
      if (drag && drag.moved) { this.tip.hidden = true; const s = (drag.x - e.clientX) / this.px(); return this.range(drag.v[0] + s, drag.v[1] + s); }
      this.hover(e); });
    c.addEventListener('pointerup', (e) => { const g = drag; drag = null; if (!g || g.moved || !this.d) return;
      const h = this.hit(e); if (h) return this.onTrade(h);
      const i = Math.round(this.at(e)); if (this.d.dates[i]) this.onDay(this.d.dates[i]); });
    c.addEventListener('pointercancel', () => { drag = null; });
    c.addEventListener('pointerleave', () => { this.tip.hidden = true; if (this.cross != null) { this.cross = null; this.draw(); } });
  }
  destroy() { cancelAnimationFrame(this.raf); document.removeEventListener('s7:theme', this.mqf); this.ro.disconnect(); this.mq.removeEventListener('change', this.mqf); }

  /** bars = API reply. The view is kept when only the rule changes. */
  setBars(bars) { cancelAnimationFrame(this.raf); this.d = bars; this.intra = (bars.dates[0] || '').length > 10; unit = this.intra ? 'bar' : 'day'; every = this.intra ? step(bars.dates) : ''; this.days = this.intra ? sessions(bars.dates) : []; this.adr = null; this.ix = new Map(bars.dates.map((d, i) => [d, i])); this.view = [Math.max(0, bars.dates.length - 252), bars.dates.length]; }
  /** o = {trades, passed, steps, other: {trades, steps} | null, notes: Set of dates, periods, show: Set of line names, label} */
  setOverlay(o) { this.o = o; this.cv.setAttribute('aria-label', o.label); this.draw(); }
  /** First bar on or after a date. */
  idx(date) {
    if (this.ix.has(date)) return this.ix.get(date);
    const a = this.d.dates; let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < date) lo = m + 1; else hi = m; } return lo;
  }
  /** Last bar of a day: a period ends on a date, intraday bars carry a time. */
  end(date) { return this.intra && date.length < 11 ? Math.max(0, this.idx(date + '~') - 1) : this.idx(date); }
  focus(t) { this.sel = t; this.selDay = null; const a = this.idx(t.entry_date), b = t.exit_date ? this.idx(t.exit_date) : this.d.dates.length - 1, p = Math.max(25, (b - a) * 0.5); this.glide(a - p, b + p); }
  /** If no trade is in view, move to the newest one, so the chart never opens on an empty stretch. */
  reach(trades) {
    const at = trades.map((t) => [this.idx(t.entry_date), t.exit_date ? this.idx(t.exit_date) : this.d.dates.length - 1]);
    if (!at.length || at.some(([a, b]) => b >= this.view[0] && a <= this.view[1])) return;
    const [a, b] = at.reduce((x, y) => (y[0] > x[0] ? y : x)), p = Math.max(60, (b - a) * 0.5); this.view = [Math.max(0, a - p), Math.min(this.d.dates.length, b + p)];
  }
  focusDay(d, move) { this.sel = null; this.selDay = d; const i = this.idx(d); if (move && (i < this.view[0] || i > this.view[1])) this.glide(i - 60, i + 60); else this.draw(); }
  years(a, b) { this.glide(this.idx(a), this.idx(b)); }
  /** Show about n bars around the middle of the view. */
  near(n) { const m = (this.view[0] + this.view[1]) / 2; this.glide(m - n / 2, m + n / 2); }
  px() { return this.W / (this.view[1] - this.view[0]); }
  at(e) { return this.view[0] + (e.clientX - this.cv.getBoundingClientRect().left) / this.px() - 0.5; }
  zoom(k, at = (this.view[0] + this.view[1]) / 2) { this.range(at - (at - this.view[0]) * k, at + (this.view[1] - at) * k); }
  pan(n) { this.range(this.view[0] + n, this.view[1] + n); }
  /** Move to a view smoothly, so the eye can follow where it went. Straight there when the reader asked for less motion or the page is hidden. */
  glide(a, b) {
    const from = [...this.view]; this.range(a, b); const to = [...this.view]; if (this.calm || document.hidden || !this.W || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (Math.abs(from[0] - to[0]) + Math.abs(from[1] - to[1]) < 1) return; this.view = from; this.draw(); const t0 = performance.now();
    const go = (t) => { const q = Math.min(1, Math.max(0, (t - t0) / 240)), e = 1 - (1 - q) ** 3; this.view = [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e]; this.draw(); if (q < 1) this.raf = requestAnimationFrame(go); }; this.raf = requestAnimationFrame(go);
  }
  /** Average daily range over n days: the mean of high / low - 1, as the studies compute it. Null until n days are there. */
  adrs(n) { if (this.adr && this.adr.n === n) return this.adr.v; const { high, low } = this.d, v = []; let s = 0; for (let i = 0; i < high.length; i++) { s += high[i] / low[i] - 1; if (i >= n) s -= high[i - n] / low[i - n] - 1; v.push(i >= n - 1 ? s / n : null); } this.adr = { n, v }; return v; }
  range(a, b) {
    cancelAnimationFrame(this.raf);
    const n = this.d.dates.length, w = Math.min(Math.max(b - a, 15), n + 8), mid = (a + b) / 2; a = mid - w / 2;
    a = Math.min(Math.max(a, -4), n + 4 - w); this.view = [a, a + w]; this.draw();
  }
  hit(e) {
    const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let best = null, bd = 14;
    for (const h of this.hits) { const q = Math.hypot(h.x - x, h.y - y); if (q < bd) { bd = q; best = h.t; } } return best;
  }
  hover(e) {
    if (!this.d) return; const i = Math.round(this.at(e)), d = this.d; if (!d.dates[i]) { this.tip.hidden = true; return; }
    if (this.cross !== i) { this.cross = i; this.draw(); }
    const p = this.o.passed.find((x) => x.date === d.dates[i]), t = this.hit(e), g = i ? d.close[i] / d.close[i - 1] - 1 : 0;
    this.cv.style.cursor = t ? 'pointer' : 'crosshair';
    const L = [`${day(d.dates[i])}  ${pct(g)}`, `Open ${usd(d.open[i])}  High ${usd(d.high[i])}`, `Low ${usd(d.low[i])}  Close ${usd(d.close[i])}`];
    for (const k of this.o.show) if (d.lines[k] && d.lines[k][0][i] != null) L.push(`${name(k)} ${d.lines[k].map((s) => usd(s[i])).join(' / ')}`);
    const bd = this.o.band; if (bd && d.lines['EMA' + bd.ema]) { const a = this.adrs(bd.days)[i], e = d.lines['EMA' + bd.ema][0][i]; if (a && e) { const s = (d.close[i] / e - 1) / a; L.push(`${Math.abs(s).toFixed(2)} ADR ${s < 0 ? 'below' : 'above'} the ${bd.ema} EMA (1 ADR = ${(a * 100).toFixed(1)}%)`); }
      const z = bd.levels.some((q) => q.own) && d.zones && (d.zones[bd.ema] || [])[i]; if (z) L.push(`Buy order waiting at ${usd(z)}`); }
    L.push(`Held: ${Math.round(this.held(this.o.steps, d.dates[i]) * 100)}%`);
    if (t) L.push(`Trade bought ${day(t.entry_date)}: ${pct(t.net_return)}. Click to open.`);
    if (p) L.push('Passed on: ' + p.why);
    this.tip.textContent = L.join('\n'); this.tip.style.maxWidth = '320px'; this.tip.hidden = false;
    const b = this.box.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, w = this.tip.offsetWidth, hh = this.tip.offsetHeight;
    this.tip.style.left = (x + 16 + w > b.width ? Math.max(0, x - 16 - w) : x + 16) + 'px'; this.tip.style.top = Math.max(0, Math.min(y + 14, b.height - hh)) + 'px';
  }
  held(st, date) { let w = 0; for (const [d, x] of st) { if (d > date) break; w = x; } return w; }

  draw() {
    const { box, cv, d, o } = this, W0 = box.clientWidth, H = box.clientHeight; if (!d || !o || !W0) return;
    const r = devicePixelRatio || 1; cv.width = W0 * r; cv.height = H * r; const c = cv.getContext('2d'); c.scale(r, r);
    const css = getComputedStyle(box), C = (k) => css.getPropertyValue('--' + k).trim(), font = (w = 400) => { c.font = `${w} 12px ${C('font')}`; };
    const band = o.band && d.lines['EMA' + o.band.ema] ? o.band : null, NM = W0 > 620 && (o.show.size || band) ? 114 : 0;   // line names get their own margin, off the candles
    this.W = W0 - AX - NM; const W = this.W, AXX = W + NM, [a, b] = this.view, k = this.px(), X = (i) => (i - a + 0.5) * k, B = H - DATES - STRIP - 8, SY = H - DATES;
    const i0 = Math.max(0, Math.floor(a)), i1 = Math.min(d.dates.length - 1, Math.ceil(b)), show = [...o.show].filter((s) => d.lines[s]);
    c.fillStyle = C('sheet'); c.fillRect(0, 0, W0, H); font();
    if (this.intra) { c.fillStyle = C('well'); c.globalAlpha = 0.6; for (const [n, s, e] of this.days) if (n % 2 && e >= i0 && s <= i1) { const x = Math.max(0, X(s) - k / 2); c.fillRect(x, TOP, Math.min(W, X(e) + k / 2) - x, SY - TOP); } c.globalAlpha = 1; }      // every second day is shaded
    c.textBaseline = 'middle'; this.hits = [];
    // price range
    let lo = Infinity, hi = -Infinity;
    for (let i = i0; i <= i1; i++) { lo = Math.min(lo, d.low[i]); hi = Math.max(hi, d.high[i]); for (const s of show) for (const l of d.lines[s]) if (l[i] != null && !s.startsWith('SMA')) { lo = Math.min(lo, l[i]); hi = Math.max(hi, l[i]); } }
    const BE = band && d.lines['EMA' + band.ema][0], BA = band && this.adrs(band.days), at = (i, q) => (q.own ? ((d.zones || {})[band.ema] || [])[i] ?? null : BE[i] == null || BA[i] == null ? null : BE[i] * (1 + q.k * BA[i]));
    if (band) for (let i = i0; i <= i1; i++) for (const q of band.levels) { const v = at(i, q); if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    if (this.sel && this.sel.stop_price != null) lo = Math.min(lo, this.sel.stop_price);
    if (this.sel) for (const [, v] of this.sel.marks || []) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (!(hi > lo)) { hi = lo * 1.01 + 0.01; }
    const log = hi / lo > 2.5, f = log ? Math.log : (v) => v, pd = (f(hi) - f(lo)) * 0.11, L = f(lo) - pd, U = f(hi) + pd, Y = (v) => TOP + ((U - f(v)) / (U - L)) * (B - TOP);
    // periods along the top
    c.save(); c.beginPath(); c.rect(0, 0, W, H); c.clip();
    const inView = [];
    for (const p of o.periods) {
      const x1 = X(this.idx(p.start)) - k / 2, x2 = X(Math.min(this.end(p.end), d.dates.length - 1)) + k / 2; if (x2 < 0 || x1 > W || x2 <= x1) continue;
      inView.push({ p, x1, x2 });
    }
    strip(c, inView, TOP, TOP - 4, 8, C);
    c.restore();
    // grid + axis
    c.strokeStyle = C('grid'); c.lineWidth = 1; c.fillStyle = C('mute'); c.textAlign = 'left';
    for (const v of ticks(lo, hi, log)) { const y = Math.round(Y(v)) + 0.5; if (y < TOP || y > B) continue; c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); c.fillText('$' + (v < 10 ? +v.toFixed(2) : Math.round(v * 10) / 10), AXX + 6, y); }
    let last = -99; const span = b - a;
    if (this.intra) {      // each day is its own block: a line where it starts, its name under it, and the hours when there is room
      const hours = this.hourPx() > 58, wide = k * (d.dates.length / Math.max(1, this.days.length)); font(600); const nw = c.measureText('Wed, Nov 30').width; font();
      for (const [n, s, e] of this.days) {
        if (e < i0 || s > i1) continue; const x1 = Math.max(0, X(s) - k / 2), x2 = Math.min(W, X(e) + k / 2);
        if (s > i0 && wide > 5) { const x = Math.round(x1) + 0.5; c.strokeStyle = C(wide < nw + 10 ? 'line' : 'ind1'); c.beginPath(); c.moveTo(x, TOP); c.lineTo(x, wide < nw + 10 ? SY : H); c.stroke(); }
        let free = x1; const name = DOW[new Date(d.dates[s].slice(0, 10) + 'T12:00').getDay()] + ', ' + day(d.dates[s].slice(0, 10), false), full = x2 - x1 > nw + 10;
        if (full || (wide < nw + 10 && x1 - last > nw)) { c.fillStyle = C('ink'); font(600); c.fillText(name, hours || !full ? x1 + 5 : (x1 + x2 - c.measureText(name).width) / 2, H - 9); font(); last = x1; free = x1 + nw + 10; }
        if (hours) for (let i = Math.max(s + 1, i0); i <= Math.min(e, i1); i++) if (d.dates[i].endsWith(':00')) { const x = Math.round(X(i)) + 0.5; c.strokeStyle = C('grid'); c.beginPath(); c.moveTo(x, TOP); c.lineTo(x, SY); c.stroke(); if (x > free && x < x2 - 36) { c.fillStyle = C('mute'); c.fillText(d.dates[i].slice(11), x + 3, H - 9); } }
      }
    }
    else for (let i = Math.max(1, i0); i <= i1; i++) {
      const p = d.dates[i - 1], q = d.dates[i], yr = p.slice(0, 4) !== q.slice(0, 4), mo = p.slice(5, 7) !== q.slice(5, 7); if (!(yr || (mo && span < 700))) continue;
      const x = Math.round(X(i) - k / 2) + 0.5; c.strokeStyle = C('grid'); c.beginPath(); c.moveTo(x, TOP); c.lineTo(x, SY); c.stroke();
      if (x - last > 42 && x < W - 28) { c.fillStyle = C(yr ? 'ink' : 'mute'); c.fillText(yr ? q.slice(0, 4) : MON[+q.slice(5, 7) - 1], x + 3, H - 9); last = x; }
    }
    c.save(); c.beginPath(); c.rect(0, TOP - 4, W, H); c.clip();
    // the open trade or day: a shaded column
    const s = this.sel, sx = s && [X(this.idx(s.entry_date)), X(s.exit_date ? this.idx(s.exit_date) : d.dates.length - 1)];
    if (s) { c.fillStyle = C('span'); c.fillRect(sx[0] - k / 2, TOP, Math.max(k, sx[1] - sx[0] + k), SY - TOP); }
    if (this.selDay) { c.fillStyle = C('penbg'); c.fillRect(X(this.idx(this.selDay)) - Math.max(k, 5) / 2, TOP, Math.max(k, 5), B - TOP); }
    // the ADR band: how far price is stretched from the chosen EMA. Shaded from the EMA out to where the rule buys (blue) and sells (orange)
    const ends = [];
    if (band) { const run = (q, back) => { let on = back; for (let j = i0; j <= i1; j++) { const i = back ? i1 - (j - i0) : j, v = at(i, q); if (v == null) continue; on ? c.lineTo(X(i), Y(v)) : c.moveTo(X(i), Y(v)); on = true; } };
      for (const sg of [-1, 1]) { const far = band.levels.filter((q) => q.k * sg > 0).sort((p, q) => q.k * sg - p.k * sg)[0]; if (!far) continue; c.beginPath(); run({ k: 0 }); run(far, true); c.closePath(); c.fillStyle = C(far.side === 'buy' ? 'bandb' : far.side === 'sell' ? 'bands' : 'hover'); c.fill(); }
      for (const q of band.levels) { c.strokeStyle = C(q.side || 'ind1'); c.lineWidth = 1.6; c.setLineDash(q.k ? [] : [6, 3]); c.beginPath(); run(q); c.stroke(); const v = at(i1, q), z = q.own && v != null && BE[i1] && BA[i1] ? +((v / BE[i1] - 1) / BA[i1]).toFixed(1) : q.k; if (v != null) ends.push([Y(v), (q.side === 'buy' ? 'Buy ' : q.side === 'sell' ? 'Sell ' : '') + (z ? `${Math.abs(z)} ADR ${z < 0 ? 'below' : 'above'}` : `at ${band.ema} EMA`), q.side]); } c.setLineDash([]); }
    // study lines: greys with names at the right edge, so buys, sells and notes own the colour
    show.forEach((n, z) => { const g = d.lines[n]; g.forEach((l, m) => {
      c.strokeStyle = C(z % 2 ? 'ind2' : 'ind1'); c.lineWidth = n.startsWith('SMA') ? 2 : 1.3; c.setLineDash(g.length === 3 && m === 1 ? [5, 4] : n.startsWith('BB') ? [] : [[], [7, 3], [2, 3]][z % 3]);
      c.beginPath(); let on = false; for (let i = i0; i <= i1; i++) { if (l[i] == null) continue; on ? c.lineTo(X(i), Y(l[i])) : c.moveTo(X(i), Y(l[i])); on = true; } c.stroke();
      if (on && l[i1] != null) ends.push([Y(l[i1]), g.length === 3 ? ['upper band', 'middle band', 'lower band'][m] : name(n)]); }); }); c.setLineDash([]);
    // candles, or a line of closes when they would be thinner than a pixel
    if (k < 2.2) { c.strokeStyle = C('ink'); c.lineWidth = 1.2; c.beginPath(); for (let i = i0; i <= i1; i++) i === i0 ? c.moveTo(X(i), Y(d.close[i])) : c.lineTo(X(i), Y(d.close[i])); c.stroke(); }
    else { const w = Math.max(1, Math.min(k * 0.68, 14)); c.lineWidth = 1; const UP = C('cup'), DN = C('cdn'), UL = C('cul');
      for (let i = i0; i <= i1; i++) { const x = X(i), y1 = Y(Math.max(d.open[i], d.close[i])), h = Math.max(1, Math.abs(Y(d.open[i]) - Y(d.close[i]))), up = d.close[i] >= d.open[i]; c.strokeStyle = up ? UL : DN; c.beginPath(); c.moveTo(x, Y(d.high[i])); c.lineTo(x, Y(d.low[i])); c.stroke();
        c.fillStyle = up ? UP : DN; c.fillRect(x - w / 2, y1, w, h); if (w > 2) c.strokeRect(x - w / 2, y1, w, h); } }
    // labels sit on a small sheet-coloured plate, text in ink; a taken spot is skipped unless the label must show
    const used = [], dec = this.intra ? 2 : 1, plate = (t, x, y, must, col) => { font(600); const w = c.measureText(t).width + 8; x = Math.min(Math.max(x - w / 2, 2), W - w - 2); let q = null;
      for (const dy of must ? [0, 18, -18, 36, -36, 54, -54] : [0]) { const yy = Math.min(Math.max(y + dy, TOP + 9), B - 9); if (!used.some((u) => x < u[0] + u[2] && u[0] < x + w && Math.abs(u[1] - yy) < 17)) { q = yy; break; } }
      if (q == null) { if (!must) return; q = y; } used.push([x, q, w]); c.fillStyle = C('sheet'); c.globalAlpha = 0.9; c.fillRect(x, q - 8, w, 16); c.globalAlpha = 1; if (col) { c.fillStyle = C(col); c.fillRect(x, q - 8, 2, 16); } c.fillStyle = C('ink'); c.fillText(t, x + 5, q); };
    const tri = (x, y, up, col, hollow, z = 6) => { c.beginPath(); const q = up ? 1 : -1; c.moveTo(x, y); c.lineTo(x + z, y + q * z * 1.7); c.lineTo(x - z, y + q * z * 1.7); c.closePath(); c.fillStyle = hollow ? C('sheet') : C(col); c.fill(); c.lineWidth = 1.5; c.strokeStyle = hollow ? C(col) : C('sheet'); c.stroke(); };
    const vis = (t) => { const e = this.idx(t.entry_date), x = t.exit_date ? this.idx(t.exit_date) : d.dates.length - 1; return x >= a - 1 && e <= b + 1; };
    const seen = o.trades.filter(vis), few = seen.length <= 40 && k > 2.2;
    for (const p of o.passed) { const i = this.ix.get(p.date); if (i == null || i < a - 1 || i > b) continue; tri(X(i), Y(d.low[i]) + 5, true, 'mute', true, 4.5); }
    if (o.other) for (const t of o.other.trades.filter(vis)) this.mark(t, tri, X, Y, 16, true);
    // open trade first so its labels win their spots
    if (s) { const y1 = Y(s.entry_price), y2 = Y(s.exit_price), lng = s.side === 'long'; c.strokeStyle = C('ink'); c.lineWidth = 2; c.beginPath(); c.moveTo(sx[0], y1); c.lineTo(sx[1], y2); c.stroke(); }
    // price lines the open trade was taken from (support, resistance), as they stood on the day of the signal
    if (s) for (const [, v] of s.marks || []) { c.strokeStyle = C('pen'); c.lineWidth = 1.6; c.beginPath(); c.moveTo(X(this.idx(s.entry_date) - 60), Y(v)); c.lineTo(Math.max(sx[1], sx[0] + k), Y(v)); c.stroke(); }
    for (const t of seen) {
      if (t.stop_price != null && (few || t === s)) { const x1 = X(this.idx(t.entry_date)), x2 = X(t.exit_date ? this.idx(t.exit_date) : d.dates.length - 1); c.strokeStyle = C('stop'); c.lineWidth = t === s ? 2 : 1.2; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(x1, Y(t.stop_price)); c.lineTo(Math.max(x2, x1 + k), Y(t.stop_price)); c.stroke(); c.setLineDash([]); }
      this.mark(t, tri, X, Y, 4, false);
    }
    if (s) { const lng = s.side === 'long', e = this.idx(s.entry_date), x = s.exit_date ? this.idx(s.exit_date) : d.dates.length - 1, w = words(s);
      if (s.stop_price != null) plate(`Stop ${usd(s.stop_price)}`, sx[0] - 40, Y(s.stop_price), true, 'stop');
      plate(`${w[0]} ${usd(s.entry_price)}`, sx[0], lng ? Y(d.low[e]) + 30 : Y(d.high[e]) - 30, true, lng ? 'buy' : 'sell');
      plate(`${s.exit_date ? w[1] : 'Still open'} ${usd(s.exit_price)}  ${pct(s.net_return, dec)}`, sx[1], lng ? Y(d.high[x]) - 30 : Y(d.low[x]) + 30, true, s.exit_date ? (lng ? 'sell' : 'buy') : null); }
    if (s) for (const [n, v] of s.marks || []) plate(`${n} ${usd(v)}`, X(this.idx(s.entry_date) - 40), Y(v) - 10, true, 'pen');
    if (few) for (const t of seen) if (t !== s && t.exit_date) { const x = this.idx(t.exit_date), lng = t.side === 'long'; plate(pct(t.net_return, dec), X(x), lng ? Y(d.high[x]) - 25 : Y(d.low[x]) + 25, false); }
    font();
    // the owner's pen: a violet flag over every day or trade with a note
    for (const n of o.notes) { const i = this.ix.get(n); if (i == null || i < a - 1 || i > b) continue; const x = X(i); c.strokeStyle = c.fillStyle = C('pen'); c.lineWidth = 1.5; c.beginPath(); c.moveTo(x, TOP + 1); c.lineTo(x, TOP + 17); c.stroke(); c.beginPath(); c.moveTo(x, TOP); c.lineTo(x + 11, TOP + 4.5); c.lineTo(x, TOP + 9); c.fill(); }
    // how much is held
    const top = Math.max(1, ...o.steps.map((q) => Math.abs(q[1])), ...(o.other ? o.other.steps.map((q) => Math.abs(q[1])) : [])), neg = [o, o.other].some((q) => q && q.steps.some((z) => z[1] < 0));
    const base = neg ? SY - STRIP / 2 : SY, scale = (neg ? STRIP / 2 : STRIP) - 3, HY = (w) => base - (w / top) * scale;
    const path = (st) => { let w = this.held(st, d.dates[i0]); c.beginPath(); c.moveTo(X(i0) - k / 2, HY(w)); for (const [q, v] of st) { const i = this.idx(q); if (i <= i0) continue; if (i > i1) break; c.lineTo(X(i), HY(w)); c.lineTo(X(i), HY(v)); w = v; } c.lineTo(X(i1) + k / 2, HY(w)); };
    path(o.steps); c.lineTo(X(i1) + k / 2, base); c.lineTo(X(i0) - k / 2, base); c.closePath(); c.fillStyle = C('hold'); c.fill(); path(o.steps); c.strokeStyle = C('buy'); c.lineWidth = 1.2; c.stroke();
    if (o.other) { path(o.other.steps); c.strokeStyle = C('ink'); c.lineWidth = 1.5; c.setLineDash([4, 3]); c.stroke(); c.setLineDash([]); }
    if (this.cross != null) { c.strokeStyle = C('mute'); c.lineWidth = 1; const x = Math.round(X(this.cross)) + 0.5; c.beginPath(); c.moveTo(x, TOP); c.lineTo(x, SY); c.stroke(); }
    c.restore();
    c.strokeStyle = C('line'); c.lineWidth = 1; c.beginPath(); c.moveTo(0, SY + 0.5); c.lineTo(W, SY + 0.5); c.stroke();
    c.fillStyle = C('mute'); c.fillText(Math.round(top * 100) + '%', AXX + 6, HY(top) + 5); c.fillText('held', AXX + 6, SY - 7);
    // line names in the margin beside the plot, nudged apart, tied to their line by a short stroke
    let py = -99; const names = ends.sort((p, q) => p[0] - q[0]).map(([y, t, col]) => { py = Math.max(Math.min(Math.max(y, TOP + 6), B - 4), py + 14); return [y, py, t, col]; }); const spill = names.length ? py - (B - 4) : 0; if (spill > 0) for (let q = names.length - 1, m = B - 4; q >= 0; q--, m = Math.min(m - 14, 1e9)) names[q][1] = Math.min(names[q][1], m);
    for (const [y, q, t, col] of names) { if (NM) { c.strokeStyle = C(col || 'ind1'); c.lineWidth = 1; if (y > TOP - 4 && y < B + 4) { c.beginPath(); c.moveTo(W, y); c.lineTo(W + 8, q); c.stroke(); } c.fillStyle = C(col ? 'ink' : 'mute'); c.fillText(t, W + 11, q); } else if (col) { c.textAlign = 'right'; c.lineWidth = 3; c.strokeStyle = C('sheet'); c.strokeText(t, W - 4, q - 7); c.fillStyle = C('ink'); c.fillText(t, W - 4, q - 7); c.textAlign = 'left'; } }
    if (log) { c.fillStyle = C('mute'); c.fillText('log scale', AXX + 6, 8); }
  }
  /** Width of one hour on an intraday chart. */
  hourPx() { const at = (s) => +s.slice(11, 13) * 60 + +s.slice(14, 16), D = this.d.dates, step = D.length > 1 ? Math.abs(at(D[1]) - at(D[0])) || 60 : 60; return (60 / step) * this.px(); }
  mark(t, tri, X, Y, off, hollow) {
    const d = this.d, lng = t.side === 'long', e = this.idx(t.entry_date), z = this.px() < 2.2 ? 4 : 6; if (e >= d.dates.length) return;
    const put = (i, up) => { const x = X(i), y = up ? Y(d.low[i]) + off : Y(d.high[i]) - off; tri(x, y, up, up ? 'buy' : 'sell', hollow, z); if (!hollow) this.hits.push({ x, y: y + (up ? 6 : -6), t }); };
    put(e, lng); if (t.exit_date) { const x = this.idx(t.exit_date); if (x < d.dates.length) put(x, !lng); }
  }
}

/** What the two ends of a trade are called. */
export function words(t) { return t.side === 'trim' ? ['Trim', 'Refill'] : t.side === 'short' ? ['Short', 'Cover'] : ['Buy', 'Sell']; }
export function name(k) { const m = /^(EMA|SMA)(\d+)$/.exec(k); return m ? (m[1] === 'EMA' ? `${m[2]} EMA${every && ` (${every})`}` : `${m[2]}-${unit} average`) : k.startsWith('BB') ? 'Bollinger Bands' : k; }
function ticks(lo, hi, log) {
  if (log) { const out = []; for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) for (const m of hi / lo > 12 ? [1, 2, 5] : [1, 1.5, 2, 3, 4, 5, 7]) out.push(m * 10 ** e); return out; }
  const raw = (hi - lo) / 6, p = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].find((m) => m * p >= raw) * p, out = []; for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) out.push(v); return out;
}
