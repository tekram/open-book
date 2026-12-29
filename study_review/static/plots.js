// The growth of $1 behind every number, its small picture, and one bar per trade. Plain canvas, same colours as the price chart.
import { steps, pct, day, words, lasted } from './chart.js';

const css = (box) => { const s = getComputedStyle(box); return (k) => s.getPropertyValue('--' + k).trim(); };
export const money = (v) => '$' + (v >= 100 ? Math.round(v).toLocaleString('en-US') : v >= 10 ? String(+v.toFixed(1)) : v.toFixed(2));

/** Daily value of $1 in the rule and in buy and hold, over the study's own periods, after costs.
 *  Position rules change at the close; other rules are marked from their trades' own prices. Idle cash earns nothing, borrowing is free. */
export function growth(study, rule, symbol, bars) {
  const D = bars.dates, C = bars.close, P = study.periods || [], cost = (parseFloat(study.costs) || 0) / 200, first = (d) => { let i = 0; while (i < D.length && D[i] < d) i++; return i; };
  const a = P.length ? first(P[0].start) : 0; let z = D.length - 1; if (P.length) while (z > a && D[z].slice(0, 10) > P[P.length - 1].end) z--;
  const ret = new Float64Array(D.length), inv = new Float64Array(D.length), ix = new Map(D.map((d, i) => [d, i]));
  if (rule.position) { const st = new Map(steps(rule, symbol)); let w = 0;
    for (let i = a; i <= z; i++) { if (i > a) ret[i] += w * (C[i] / C[i - 1] - 1); inv[i] = Math.abs(w); const n = st.get(D[i]); if (n != null) { ret[i] -= Math.abs(n - w) * cost; w = n; } }
  } else for (const t of rule.trades) { if (t.symbol !== symbol) continue;
    const e = ix.get(t.entry_date), x = t.exit_date ? ix.get(t.exit_date) : z, w = (t.size == null ? 1 : t.size) * (t.side === 'long' ? 1 : -1); if (e == null || x == null) continue;
    const end = t.net_return == null ? t.exit_price : t.entry_price * (1 + (t.side === 'long' ? 1 : -1) * (t.net_return + 2 * cost));   // the trade's own result: a trade sold in two halves has no single sell price
    let mark = t.entry_price; for (let i = e; i <= x; i++) { const p = i === x ? end : C[i]; ret[i] += w * (p / mark - 1); mark = p; if (i > e) inv[i] += Math.abs(w); }
    ret[e] -= Math.abs(w) * cost; ret[x] -= Math.abs(w) * cost; }
  const out = { dates: D.slice(a, z + 1), rule: [], hold: [], held: Array.from(inv.subarray(a, z + 1)) }; let v = 1;
  for (let i = a; i <= z; i++) { v = Math.max(0, v * (1 + ret[i])); out.rule.push(v); out.hold.push(C[i] / C[a]); }
  if (!D.length || D[0].length < 11) return out;
  const g = { dates: [], rule: [], hold: [], held: [] }; let sum = 0, n = 0;      // intraday: one point a day, so yearly numbers mean the same as on daily bars
  out.dates.forEach((d, i) => { sum += out.held[i]; n++; const nx = out.dates[i + 1]; if (nx && nx.slice(0, 10) === d.slice(0, 10)) return; g.dates.push(d.slice(0, 10)); g.rule.push(out.rule[i]); g.hold.push(out.hold[i]); g.held.push(sum / n); sum = n = 0; });
  return g;
}
/** Below this many days a yearly number would be a guess, so none is given. */
export const SHORT = 60;
export const yearly = (x) => (x.cagr == null ? `${pct(x.end - 1)} in all` : `${pct(x.cagr)} a year`);
export function summary(vals) { let top = 0, dd = 0; for (const v of vals) { top = Math.max(top, v); dd = Math.min(dd, v / top - 1); } return { cagr: vals.length <= SHORT ? null : Math.pow(vals[vals.length - 1], 252 / Math.max(1, vals.length - 1)) - 1, dd, end: vals[vals.length - 1] }; }

/** Totals for the days from..to (both optional): the rule's line or the hold line, and the trades bought in those days. */
export function totals(g, key, from, to, trades) {
  const D = g.dates; let a = 0, z = D.length - 1; while (from && a < z && D[a] < from) a++; while (to && z > a && D[z] > to) z--;
  const b = Math.max(0, a - 1), vals = g[key].slice(b, z + 1).map((v) => v / g[key][b]), r = vals.slice(1).map((v, i) => (vals[i] > 0 ? v / vals[i] - 1 : 0)), n = r.length, m = r.reduce((s, x) => s + x, 0) / n, sd = Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1));
  const out = { ...summary(vals), sharpe: sd > 1e-9 && n >= SHORT ? (m / sd) * Math.sqrt(252) : null, held: key === 'rule' ? g.held.slice(b + 1, z + 1).reduce((s, x) => s + x, 0) / n : 1 };
  return trades ? Object.assign(out, tally(trades, from, to)) : out;
}
/** Numbers that need only the trades, so they also work for all stocks together. */
export function tally(trades, from, to) {
  const T = trades.filter((t) => t.net_return != null && (!from || t.entry_date >= from) && (!to || t.entry_date.slice(0, 10) <= to)).map((t) => t.net_return), sum = (l) => l.reduce((s, x) => s + x, 0), lost = -sum(T.filter((x) => x < 0));
  return { n: T.length, win: T.length ? T.filter((x) => x > 0).length / T.length : null, mean: T.length ? sum(T) / T.length : null, pf: lost > 0 ? sum(T.filter((x) => x > 0)) / lost : null, worst: T.length ? T.reduce((a, x) => Math.min(a, x)) : null };
}

export class Plot {
  constructor(box) {
    this.box = box; this.cv = document.createElement('canvas'); this.cv.setAttribute('role', 'img'); this.tip = document.createElement('div'); this.tip.className = 'tip'; this.tip.hidden = true; box.replaceChildren(this.cv, this.tip);
    this.ro = new ResizeObserver(() => this.draw()); this.ro.observe(box);
    this.cv.addEventListener('pointermove', (e) => { const r = this.cv.getBoundingClientRect(); this.at = [e.clientX - r.left, e.clientY - r.top]; this.draw(); });
    this.cv.addEventListener('pointerleave', (e) => { if (this.hold && e.pointerType === 'touch') return; this.at = null; this.tip.hidden = true; this.draw(); });
    this.cv.addEventListener('click', () => { if (this.hot != null) this.pick(this.hot); });
  }
  destroy() { this.ro.disconnect(); }
  pick() {}
  start() { const W = this.box.clientWidth, H = this.box.clientHeight, r = devicePixelRatio || 1; if (!W || !H) return null; this.cv.width = W * r; this.cv.height = H * r; const c = this.cv.getContext('2d'), C = css(this.box); c.scale(r, r);
    c.fillStyle = C('sheet'); c.fillRect(0, 0, W, H); c.font = `12px ${C('font')}`; c.textBaseline = 'middle'; return { W, H, c, C }; }
  say(lines, x, W) { this.tip.textContent = lines.join('\n'); this.tip.hidden = false; const w = this.tip.offsetWidth; this.tip.style.left = Math.max(0, x + 14 + w > W ? x - 14 - w : x + 14) + 'px'; this.tip.style.top = '26px'; }
}

/** The small growth picture beside the chart: lines = [{ vals, col, w, dash }] on the same days. */
export class Mini extends Plot {
  set(lines, label) { this.lines = lines; this.cv.setAttribute('aria-label', label); this.draw(); }
  draw() {
    if (!this.lines) return; const s = this.start(); if (!s) return; const { W, H, c, C } = s; let lo = 1, hi = 1; for (const l of this.lines) for (const v of l.vals) { if (v > 0 && v < lo) lo = v; if (v > hi) hi = v; }
    lo *= 0.95; hi *= 1.05; const Y = (v) => 4 + ((Math.log(hi) - Math.log(Math.max(v, lo))) / (Math.log(hi) - Math.log(lo))) * (H - 8); c.lineJoin = 'round';
    for (const l of this.lines) { const n = l.vals.length; c.strokeStyle = C(l.col); c.lineWidth = l.w * 0.8; c.setLineDash(l.dash || []); c.beginPath(); l.vals.forEach((v, i) => { const x = (i / Math.max(1, n - 1)) * W; if (i) c.lineTo(x, Y(v)); else c.moveTo(x, Y(v)); }); c.stroke(); }
  }
}

export class Trades extends Plot {
  constructor(box, onPick) { super(box); this.pick = onPick; }
  /** list = trades to draw, sel = the open one, byResult = worst to best instead of by date */
  set(list, sel, byResult, label) { this.list = byResult ? [...list].sort((a, b) => a.net_return - b.net_return) : [...list].sort((a, b) => (a.entry_date < b.entry_date ? -1 : 1)); this.sel = sel; this.by = byResult; this.cv.setAttribute('aria-label', label); this.draw(); }
  draw() {
    if (!this.list) return; const s = this.start(); if (!s) return; const { W, H, c, C } = s, L = this.list, n = L.length, w = W - 56, T = 16, B = H - 22; this.hot = null;
    if (!n) { c.fillStyle = C('mute'); c.fillText('No trades to show with these filters.', 16, 30); this.tip.hidden = true; return; }
    const hi = Math.max(0.005, ...L.map((t) => t.net_return)) * 1.06, lo = Math.min(-0.005, ...L.map((t) => t.net_return)) * 1.06, Y = (v) => T + ((hi - v) / (hi - lo)) * (B - T), k = Math.min(w / n, 26), gap = k > 5 ? 2 : k > 2.5 ? 1 : 0;
    const raw = (hi - lo) / 5, p = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 5, 10].find((m) => m * p >= raw) * p; c.lineWidth = 1;
    for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) { const y = Math.round(Y(v)) + 0.5; c.strokeStyle = C(Math.abs(v) < 1e-9 ? 'mute' : 'grid'); c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); c.fillStyle = C('mute'); c.fillText(pct(Math.abs(v) < 1e-9 ? 0 : v, st < 0.01 ? 1 : 0).replace(/^\+0%$/, '0%'), w + 6, y); }
    const i0 = this.at && this.at[0] < k * n ? Math.min(n - 1, Math.floor(this.at[0] / k)) : -1;
    L.forEach((t, i) => { const y0 = Y(0), y = Y(t.net_return), on = t === this.sel || i === i0; c.fillStyle = C(t.net_return > 0 ? 'buy' : 'stop'); c.globalAlpha = on || (!this.sel && i0 < 0) ? 1 : 0.55; c.fillRect(i * k, Math.min(y, y0), Math.max(1, k - gap), Math.max(1, Math.abs(y - y0))); if (t === this.sel) { c.globalAlpha = 1; c.fillStyle = C('ink'); c.fillRect(i * k, B + 1, Math.max(3, k - gap), 3); } }); c.globalAlpha = 1;
    if (!this.by) { let last = -99; L.forEach((t, i) => { if (i && t.entry_date.slice(0, 4) === L[i - 1].entry_date.slice(0, 4)) return; const x = i * k; if (x - last < 40 || x > w - 26) return; last = x; c.fillStyle = C('mute'); c.fillText(t.entry_date.slice(0, 4), x, H - 8); });
      if (L[0].entry_date.slice(0, 4) === L[n - 1].entry_date.slice(0, 4)) { last = 0; L.forEach((t, i) => { const x = i * k, d = t.entry_date.slice(0, 10); if (!i || d === L[i - 1].entry_date.slice(0, 10) || x - last < 70 || x > w - 40) return; last = x; c.fillText(day(d, false), x, H - 8); }); } } else { c.fillStyle = C('mute'); c.fillText('worst', 0, H - 8); c.textAlign = 'right'; c.fillText('best', k * n, H - 8); c.textAlign = 'left'; }
    this.cv.style.cursor = i0 >= 0 ? 'pointer' : 'default';
    if (i0 >= 0) { const t = L[i0], v = words(t); this.hot = t; this.say([`${t.symbol} ${pct(t.net_return, 2)}`, `${v[0]} ${day(t.entry_date)}`, t.exit_date ? `${v[1]} ${day(t.exit_date)}, ${lasted(t)}` : 'Still open', t.exit_why || '', 'Click to open'].filter(Boolean), this.at[0], W); } else this.tip.hidden = true;
  }
}
