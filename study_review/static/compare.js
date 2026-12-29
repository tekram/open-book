// Rules against SPY and QQQ: growth, falls and years on one chart, the map of all rules, the cards worth a closer look, and any four rules side by side.
import { day, pct, strip } from './chart.js';
import { Plot, money, SHORT } from './plots.js';

export const NAME = { spy: 'SPY', qqq: 'QQQ' };
export const COLORS = ['buy', 'sell', 'l3', 'l4'];                 // rules, in the order they were picked; SPY and QQQ are always grey
const MARK = { spy: { name: 'SPY', col: 'mute', w: 1.7 }, qqq: { name: 'QQQ', col: 'mute', w: 1.5, dash: [5, 4] } };
const points = (v) => { const x = +(v * 100).toFixed(1); return (x > 0 ? '+' : x < 0 ? '\u2212' : '') + Math.abs(x).toFixed(1); };
const whole = (v) => pct(v, 0).replace(/^\+0%$|^\u22120%$/, '0%');

// ------------------------------------------------------------------ SPY and QQQ day by day
let mk = null, mkAt = null;
/** {dates, spy, qqq}. Asked for once per version of the studies; empty when there are no prices, and the page then leaves the lines out. */
export function market(api, at) { if (!mk || mkAt !== at) { mkAt = at; mk = api('market').catch(() => { mk = null; return { dates: [], spy: [], qqq: [] }; }); } return mk; }
/** Growth of $1 in SPY or QQQ on the days of a chart. Null when it did not trade yet on the first of them. */
export function follow(m, k, dates) {
  const D = m.dates, V = m[k]; if (!D.length || !dates.length) return null; let i = 0; while (i + 1 < D.length && D[i + 1] <= dates[0]) i++;
  const v0 = V[i]; if (v0 == null || D[i] > dates[0]) return null;
  return dates.map((d) => { while (i + 1 < D.length && D[i + 1] <= d) i++; return V[i] / v0; });
}
export const mark = (m, k, dates) => { const vals = follow(m, k, dates); return vals && { id: k, vals, ...MARK[k] }; };
/** A saved growth line with its days, which are SPY's trading days. */
export function withDays(c, m) { const i = m.dates.indexOf(c.from); return i < 0 || i + c.rule.length > m.dates.length ? null : { ...c, dates: m.dates.slice(i, i + c.rule.length) }; }

/** One entry per calendar year: the last day before it and its last day. */
export function calendar(dates) { const out = []; dates.forEach((d, i) => { const y = d.slice(0, 4), l = out[out.length - 1]; if (!l || l.y !== y) out.push({ y, a: Math.max(0, i - 1), z: i }); else l.z = i; }); return out.filter((x) => x.z > x.a); }
const made = (vals, x) => (vals[x.a] > 0 ? vals[x.z] / vals[x.a] - 1 : 0);

/** Growth, fall from the high and each year's result, one above the other on the same days. Colours: lines = [{ name, col, w, dash, vals }]. */
export class Versus extends Plot {
  constructor(box, onDay) { super(box); this.onDay = onDay; this.pick = (d) => { if (onDay) onDay(d); }; }
  set(o) { this.o = o; for (const l of o.lines) { let top = 0; l.drop = l.vals.map((v) => { top = Math.max(top, v); return top > 0 ? v / top - 1 : 0; }); } this.years = o.bars === false ? [] : calendar(o.dates); if (this.years.length < 2) this.years = []; this.cv.setAttribute('aria-label', o.label); this.draw(); }
  draw() {
    if (!this.o) return; const s = this.start(); if (!s) return; const { W, H, c, C } = s, { dates, lines, periods } = this.o, Y0 = this.years, n = dates.length, small = W < 620, L = small ? 42 : 54, R = small ? 84 : 158, E = W - R, w = E - L, T = 24;
    const bars = Y0.length > 0, room = H - T, g1 = T + room * (bars ? 0.5 : 0.66), d0 = g1 + 26, d1 = bars ? d0 + room * 0.15 : H - 24, b0 = d1 + 44, b1 = H - 20, X = (i) => L + (i / Math.max(1, n - 1)) * w;
    const text = (t, x, y, al = 'left', col = 'mute') => { c.fillStyle = C(col); c.textAlign = al; c.fillText(t, x, y); c.textAlign = 'left'; }, rule = (y, x1, x2, col) => { c.strokeStyle = C(col); c.lineWidth = 1; c.beginPath(); c.moveTo(x1, Math.round(y) + 0.5); c.lineTo(x2, Math.round(y) + 0.5); c.stroke(); };
    // growth, each step up the same percentage
    let lo = 1, hi = 1; for (const l of lines) for (const v of l.vals) { if (v > 0 && v < lo) lo = v; if (v > hi) hi = v; } lo *= 0.95; hi *= 1.05;
    const G = (v) => T + ((Math.log(hi) - Math.log(Math.max(v, lo))) / (Math.log(hi) - Math.log(lo))) * (g1 - T);
    if (periods && periods.length > 1) { const seen = []; for (const p of periods) { const a = dates.findIndex((d) => d >= p.start); let b = n - 1; while (b > 0 && dates[b] > p.end) b--; if (a >= 0 && b > a) seen.push({ p, x1: X(a), x2: X(b) }); } strip(c, seen, T, T - 6, 9, C); }
    let lastY = -99; const marks = []; for (let e = -4; e < 7; e++) for (const m of hi / lo > 30 ? [1, 3] : hi / lo < 2.2 ? [1, 1.2, 1.4, 1.6, 1.8, 2, 2.5, 3, 4, 5, 6, 7, 8, 9] : [1, 1.5, 2, 3, 5, 7]) if (m * 10 ** e >= lo && m * 10 ** e <= hi) marks.push(m * 10 ** e);
    for (const v of marks) { const y = G(v); if (Math.abs(y - lastY) < 15) continue; lastY = y; rule(y, L, E, Math.abs(v - 1) < 1e-9 ? 'line' : 'grid'); text(money(v), L - 7, y, 'right'); }
    // fall from the high
    const deep = Math.min(-0.02, ...lines.map((l) => l.drop.reduce((a, x) => Math.min(a, x), 0))) * 1.04, F = (v) => d0 + (v / deep) * (d1 - d0), st = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5].find((x) => -deep / x <= 3.2) || 0.5;
    text('Fall from its high', L, d0 - 13); for (let v = 0; v >= deep; v -= st) { rule(F(v), L, E, v === 0 ? 'line' : 'grid'); text(v === 0 ? '0%' : whole(v), L - 7, F(v), 'right'); }
    let last = -99; for (let i = 1; i < n; i++) if (dates[i].slice(0, 4) !== dates[i - 1].slice(0, 4) && X(i) - last > 44 && X(i) < E - 20) { last = X(i); text(dates[i].slice(0, 4), last, d1 + 12); c.fillRect(last, d1, 1, 4); }
    if (last < 0) for (let i = 0, k = Math.max(1, Math.ceil(n / (w / 90))); i < n; i += k) if (X(i) < E - 40) text(day(dates[i], false), X(i), d1 + 12);
    c.lineJoin = 'round'; for (const l of lines) { c.strokeStyle = C(l.col); c.lineWidth = l.w; c.setLineDash(l.dash || []); for (const [vals, f] of [[l.vals, G], [l.drop, F]]) { c.beginPath(); vals.forEach((v, i) => (i ? c.lineTo(X(i), f(v)) : c.moveTo(X(i), f(v)))); c.stroke(); } } c.setLineDash([]);
    const ends = lines.map((l) => ({ l, v: l.vals[n - 1], y: G(l.vals[n - 1]) })).sort((p, q) => p.y - q.y); for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 33); const over = ends.length ? ends[ends.length - 1].y + 16 - d0 : 0; if (over > 0) ends.forEach((e) => { e.y -= over; });
    for (const e of ends) { c.strokeStyle = C(e.l.col); c.lineWidth = 3; c.setLineDash(e.l.dash ? [4, 3] : []); c.beginPath(); c.moveTo(E + 8, e.y - 14); c.lineTo(E + 8, e.y + 14); c.stroke(); c.setLineDash([]); c.font = `600 13px ${C('font')}`; text(money(e.v), E + 15, e.y - 7, 'left', 'ink'); c.font = `12px ${C('font')}`; let t = e.l.name; while (c.measureText(t).width > R - 18 && t.length > 4) t = t.slice(0, -2); text(t === e.l.name ? t : t + '\u2026', E + 15, e.y + 8); }
    // each year
    const bE = W - 8, gw = (bE - L) / Math.max(1, Y0.length), k = lines.length, bw = Math.max(1.5, Math.min(16, (gw * 0.76) / k)), gap = bw > 5 ? 1.5 : 0; let up = 0.02, dn = -0.02, B = null;
    if (bars) {
      for (const x of Y0) for (const l of lines) { const v = made(l.vals, x); up = Math.max(up, v); dn = Math.min(dn, v); }
      B = (v) => b0 + ((up - v) / (up - dn)) * (b1 - b0); const q = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5].find((x) => (up - dn) / x <= 4) || 10;
      text('Result of each year', L, b0 - 12); for (let v = Math.ceil(dn / q) * q; v <= up; v += q) { const z = Math.abs(v) < 1e-9; rule(B(v), L, bE, z ? 'ind2' : 'grid'); text(z ? '0%' : whole(v), L - 7, B(v), 'right'); }
      const every = Math.ceil(34 / gw); Y0.forEach((x, i) => { const x0 = L + i * gw + (gw - k * bw) / 2; if (this.at && this.at[1] > b0 - 14 && this.at[0] >= L + i * gw && this.at[0] < L + (i + 1) * gw) { c.fillStyle = C('hover'); c.fillRect(L + i * gw, b0, gw, b1 - b0); }
        lines.forEach((l, j) => { const v = made(l.vals, x), y = B(v); c.fillStyle = C(l.col); c.globalAlpha = l.dash ? 0.5 : 1; c.fillRect(x0 + j * bw, Math.min(y, B(0)), bw - gap, Math.max(1, Math.abs(y - B(0)))); }); c.globalAlpha = 1; if (i % every === 0) text(x.y, L + (i + 0.5) * gw, H - 8, 'center'); });
    }
    this.hot = null; this.cv.style.cursor = 'default'; const p = this.at; if (!p || p[0] < L || p[0] > (p[1] > b0 - 14 ? bE : E)) { this.tip.hidden = true; return; }
    if (bars && p[1] > b0 - 14) { const x = Y0[Math.min(Y0.length - 1, Math.floor((p[0] - L) / gw))]; this.say([x.y, ...lines.map((l) => `${l.name}: ${pct(made(l.vals, x))}`)], p[0], W); this.tip.style.top = Math.max(0, b0 - this.tip.offsetHeight - 20) + 'px'; return; }
    const i = Math.min(n - 1, Math.max(0, Math.round(((p[0] - L) / w) * (n - 1)))), x = Math.round(X(i)) + 0.5; this.hot = dates[i]; if (this.onDay) this.cv.style.cursor = 'pointer';
    c.strokeStyle = C('mute'); c.lineWidth = 1; c.beginPath(); c.moveTo(x, T); c.lineTo(x, d1); c.stroke(); for (const l of lines) { c.fillStyle = C(l.col); c.strokeStyle = C('sheet'); c.lineWidth = 2; for (const y of [G(l.vals[i]), F(l.drop[i])]) { c.beginPath(); c.arc(x, y, 4.5, 0, 7); c.stroke(); c.fill(); } }
    this.say([day(dates[i]), ...lines.map((l) => `${l.name}: ${money(l.vals[i])}${l.drop[i] < -0.0005 ? `, ${whole(l.drop[i])} from its high` : ', at its high'}`), ...(this.onDay ? ['Click to see this day on the price chart'] : [])], x, W);
  }
}

// ------------------------------------------------------------------ small pictures
const NS = 'http://www.w3.org/2000/svg', svg = (t, a) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
/** The rule in blue over SPY and QQQ in grey. */
export function spark(r, spans, label) {
  const b = spans[`${r.from}|${r.to}`] || {}, L = [['qqq', b.qqq], ['spy', b.spy], ['rule', r.spark]].filter((x) => x[1]), all = L.flatMap((x) => x[1]).filter((v) => v > 0).map(Math.log), lo = Math.min(...all), hi = Math.max(...all), W = 240, H = 64;
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'spark', ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' }) });
  for (const [k, v] of L) s.append(svg('polyline', { class: k, points: v.map((x, i) => `${((i / (v.length - 1)) * W).toFixed(1)},${(3 + ((hi - Math.log(Math.max(x, 1e-9))) / (hi - lo || 1)) * (H - 6)).toFixed(1)}`).join(' ') }));
  return s;
}

// ------------------------------------------------------------------ which index the page compares with
export const BASE = { k: 'spy' };
export const more = (r, k = BASE.k) => (r.cagr == null || r[k] == null ? null : r.cagr - r[k]);
export const safer = (r, k = BASE.k) => (r.dd == null || r[k + '_dd'] == null ? null : r.dd - r[k + '_dd']);
const lead = (r) => /^(LEAD|NEAR|PASS)/.test(r.verdict || '') || /near miss/i.test(r.verdict || '');

/** Every rule as a dot: higher made more than the index, further right fell less. */
export class RuleMap extends Plot {
  constructor(box, ctx) { super(box); this.ctx = ctx; this.pick = (r) => { if (this.touch && this.shown !== r) { this.shown = r; return; } ctx.go(ctx.link(r.study, r.rule)); };
    this.cv.addEventListener('pointerdown', (e) => { this.touch = e.pointerType === 'touch'; const r = this.cv.getBoundingClientRect(); this.at = [e.clientX - r.left, e.clientY - r.top]; this.shown = this.touch ? this.shown : null; this.draw(); }); this.hold = true; }
  set(rows, spans) { this.spans = spans; this.P = rows.map((r) => ({ r, x: safer(r), y: more(r) })).filter((p) => p.x != null && p.y != null).sort((a, b) => a.r.judged - b.r.judged || lead(a.r) - lead(b.r)); this.cv.setAttribute('aria-label', `Map of ${this.P.length} rules against ${NAME[BASE.k]}. The table below lists the same rules.`); this.draw(); }
  draw() {
    if (!this.P) return; const s = this.start(); if (!s) return; const { W, H, c, C } = s, P = this.P, small = W < 620, L = 46, E = W - 14, T = 14, B = H - 40, name = NAME[BASE.k]; if (!P.length) { this.tip.hidden = true; return; }
    const ext = (k, pad) => { const v = P.map((p) => p[k]), a = Math.min(-0.02, ...v), b = Math.max(0.02, ...v), m = (b - a) * pad; return [a - m, b + m]; }, [x0, x1] = ext('x', 0.05), [y0, y1] = ext('y', 0.08), X = (v) => L + ((v - x0) / (x1 - x0)) * (E - L), Y = (v) => T + ((y1 - v) / (y1 - y0)) * (B - T);
    c.fillStyle = C('span'); c.fillRect(X(0), T, E - X(0), Y(0) - T); c.lineWidth = 1;
    const step = (r, n) => [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1].find((q) => r / q <= n) || 2, sx = step(x1 - x0, small ? 5 : 10), sy = step(y1 - y0, 7), line = (a, b, d, e, col) => { c.strokeStyle = C(col); c.beginPath(); c.moveTo(a, b); c.lineTo(d, e); c.stroke(); };
    c.fillStyle = C('mute'); for (let v = Math.ceil(x0 / sx) * sx; v <= x1; v += sx) { const z = Math.abs(v) < 1e-9, x = Math.round(X(v)) + 0.5; line(x, T, x, B, z ? 'ind1' : 'grid'); c.textAlign = 'center'; c.fillStyle = C('mute'); c.fillText(z ? 'same' : points(v).replace('.0', ''), x, B + 12); }
    for (let v = Math.ceil(y0 / sy) * sy; v <= y1; v += sy) { const z = Math.abs(v) < 1e-9, y = Math.round(Y(v)) + 0.5; line(L, y, E, y, z ? 'ind1' : 'grid'); c.textAlign = 'right'; c.fillStyle = C('mute'); c.fillText(z ? name : points(v).replace('.0', ''), L - 6, y); }
    c.textAlign = 'center'; c.fillText(small ? `Largest drop against ${name}: right = smaller` : `Largest drop, points smaller or larger than that of ${name}`, (L + E) / 2, H - 10);
    c.font = `600 12.5px ${C('font')}`; const corner = (t, x, y, al, strong) => { c.textAlign = al; c.fillStyle = C(strong ? 'ink' : 'mute'); c.fillText(t, x, y); }; corner(small ? 'More, safer' : 'Made more, fell less', E - 8, T + 13, 'right', true); corner(small ? 'Less, safer' : 'Made less, fell less', E - 8, B - 12, 'right'); if (!small || X(0) - L > 90) { corner(small ? 'More, riskier' : 'Made more, fell more', L + 8, T + 13, 'left'); corner(small ? 'Less, riskier' : 'Made less, fell more', L + 8, B - 12, 'left'); } c.font = `12px ${C('font')}`; c.textAlign = 'left';
    let hit = null; if (this.at) { let best = this.touch ? 26 : 16; for (const p of P) { const d = Math.hypot(X(p.x) - this.at[0], Y(p.y) - this.at[1]); if (d <= best) { best = d; hit = p; } } }
    const kin = (p) => hit && p.r.study === hit.r.study && p.r.family === hit.r.family;
    for (const p of P) { const x = X(p.x), y = Y(p.y), top = p === hit || lead(p.r); c.globalAlpha = hit && !kin(p) ? 0.22 : 1; c.beginPath(); c.arc(x, y, top ? 6 : 4.5, 0, 7); if (p.r.judged) { c.fillStyle = C('buy'); c.strokeStyle = C(top ? 'ink' : 'sheet'); c.lineWidth = top ? 2 : 1.5; c.fill(); c.stroke(); } else { c.fillStyle = C('sheet'); c.strokeStyle = C(p === hit ? 'ink' : 'ind1'); c.lineWidth = p === hit ? 2 : 1.4; c.fill(); c.stroke(); } } c.globalAlpha = 1;
    this.hot = hit ? hit.r : null; this.cv.style.cursor = hit ? 'pointer' : 'default'; if (!hit) { this.tip.hidden = true; this.shown = null; return; }
    const { el } = this.ctx, r = hit.r, kinN = P.filter(kin).length; this.tip.replaceChildren(el('b', { textContent: r.name }), el('div', { className: 'mute', textContent: r.title }), r.spark ? spark(r, this.spans) : '', el('div', { textContent: `${pct(r.cagr)} a year, ${name} ${pct(r[BASE.k])}` }), el('div', { textContent: `Largest drop ${whole(r.dd)}, ${name} ${whole(r[BASE.k + '_dd'])}` }), el('div', { className: 'mute', textContent: r.judged ? `Full test: ${r.verdict || 'judged'}` : 'Never took the full test' }), kinN > 1 ? el('div', { className: 'mute', textContent: `${kinN} similar rules are lit up` }) : '', el('div', { className: 'mute', textContent: this.touch ? 'Tap again to open' : 'Click to open' }));
    this.tip.hidden = false; const tw = this.tip.offsetWidth, th = this.tip.offsetHeight, px = X(hit.x), py = Y(hit.y); this.tip.style.left = Math.max(4, px + 16 + tw > W ? px - 16 - tw : px + 16) + 'px'; this.tip.style.top = Math.max(4, Math.min(H - th - 4, py - th / 2)) + 'px';
  }
}

// ------------------------------------------------------------------ rules picked to compare
const MAX = 4, idOf = (r) => `${r.study}:${r.rule}`; let picks = [], keep = () => {};
export const comparing = (list) => '#/compare/' + list.map(encodeURIComponent).join('/');
export function startPicks(ctx, root) {
  keep = () => ctx.store.set('sr_picks', picks); picks = ctx.store.get('sr_picks', []).filter((p) => p && p.id && p.name).slice(0, MAX);
  root.append(ctx.el('div', { id: 'picks', role: 'region', 'aria-label': 'Rules picked to compare', hidden: true })); showPicks(ctx);
}
/** The bar at the bottom: what is picked, and the way to the comparison. */
export function showPicks(ctx) {
  const { el } = ctx, box = document.getElementById('picks'); if (!box) return; box.hidden = !picks.length || /^#\/compare\//.test(location.hash);
  box.replaceChildren(...picks.map((p) => el('span', { className: 'chip' }, el('span', { textContent: p.name, title: p.name }), el('button', { type: 'button', textContent: '\u00d7', 'aria-label': `Remove ${p.name}`, onclick: () => toggle(ctx, p) }))), el('span', { className: 'grow' }), picks.length < 2 ? el('span', { className: 'mute', textContent: 'Pick one more rule' }) : el('button', { type: 'button', className: 'go', textContent: `Compare ${picks.length} rules`, onclick: () => ctx.go(comparing(picks.map((p) => p.id))) }), el('button', { type: 'button', textContent: 'Clear', onclick: () => { picks = []; changed(ctx); } }));
  document.querySelectorAll('.pickb').forEach((b) => { const on = picks.some((p) => p.id === b.dataset.id); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'Picked' : '+ Compare'; b.disabled = !on && picks.length >= MAX; b.title = b.disabled ? `Up to ${MAX} rules at once` : 'Put this rule on one chart with others, SPY and QQQ'; });
}
function changed(ctx) { keep(); showPicks(ctx); }
function toggle(ctx, p) { picks = picks.some((x) => x.id === p.id) ? picks.filter((x) => x.id !== p.id) : [...picks, { id: p.id, name: p.name }].slice(0, MAX); changed(ctx); }
export function pickButton(ctx, r) { const id = idOf(r), on = picks.some((p) => p.id === id), b = ctx.el('button', { type: 'button', className: 'pickb', textContent: on ? 'Picked' : '+ Compare', 'aria-pressed': String(on), disabled: !on && picks.length >= MAX, onclick: (e) => { e.stopPropagation(); toggle(ctx, { id, name: r.name }); } }); b.dataset.id = id; return b; }

// ------------------------------------------------------------------ the map and the cards on the first page
const KINDS = [
  ['both', 'More, with a smaller drop', (r) => r.cagr > 0 && more(r) > 0 && safer(r) > 0, (n) => `Made more a year than ${n} and fell less on the way.`],
  ['close', 'Close, not proven', (r) => lead(r), () => 'The full test came near a pass, or looked good on part of it.'],
  ['calm', 'Much calmer', (r) => r.cagr > 0.02 && more(r) <= 0 && more(r) >= -0.03 && r.dd > r[BASE.k + '_dd'] * 0.5, (n) => `Gave up at most 3 points a year against ${n} and fell less than half as far.`]];
const V = { kind: 'both', all: false }; let map = null;
export function closeMap() { if (map) map.destroy(); map = null; }
/** One entry per idea: versions that move together day by day are folded into the best one, a fully tested one first. */
export function ideas(rows) {
  const m = new Map(); for (const r of rows) { const k = `${r.study}|${r.family}`; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  const order = (a, b) => b.judged - a.judged || (more(b) ?? -9) - (more(a) ?? -9); return [...m.values()].map((l) => l.sort(order)[0]).sort(order);
}
export function discover(ctx, d, versions) {
  closeMap(); const { el, badge, go, link } = ctx, rows = d.rows.filter((r) => more(r) != null), n = NAME[BASE.k]; if (rows.length < 3) return null;
  const size = new Map(); for (const r of d.rows) { const k = `${r.study}|${r.family}`; size.set(k, (size.get(k) || 0) + 1); }
  const sets = KINDS.map(([k, t, f, say]) => { const hit = rows.filter(f); return { k, t, say, hit, list: ideas(hit) }; }), box = el('div', { className: 'sheet mapbox' }), cards = el('div'), key = (cls, t) => el('span', { className: 'key' }, el('i', { className: 'pt ' + cls }), t);
  const card = (r) => { const v = size.get(`${r.study}|${r.family}`), won = BASE.k === 'spy' ? r.years : r.years_qqq;
    return el('article', { className: 'sheet card' }, el('div', { className: 'chead' }, el('a', { href: link(r.study, r.rule), textContent: r.name }), r.judged ? badge(r.verdict) : el('span', { className: 'badge', textContent: 'not fully tested' })), el('div', { className: 'mute oneline', textContent: r.title, title: r.title }),
      r.spark ? el('button', { type: 'button', className: 'pic', 'aria-label': `Open ${r.name}`, onclick: () => go(link(r.study, r.rule)) }, spark(r, d.spans || {})) : null,
      r.cagr == null ? null : el('dl', {}, el('dt', { textContent: 'A year' }), el('dd', {}, el('b', { textContent: pct(r.cagr) }), el('span', { className: 'mute', textContent: ` ${n} ${pct(r[BASE.k])}` })), el('dt', { textContent: 'Largest drop' }), el('dd', {}, el('b', { textContent: r.dd == null ? '' : whole(r.dd) }), el('span', { className: 'mute', textContent: r[BASE.k + '_dd'] == null ? '' : ` ${n} ${whole(r[BASE.k + '_dd'])}` })), ...(won ? [el('dt', { textContent: `Ahead of ${n}` }), el('dd', { textContent: `${won[0]} of ${won[1]} years` })] : [])),
      r.held > 1.05 ? el('p', { className: 'lever', textContent: 'Borrowed money or a 2x/3x fund' }) : null,
      el('p', { className: 'catch' }, el('b', { textContent: 'The catch: ' }), r.judged ? (r.why ? r.why.short : 'see the study') + '.' : 'never took the full test, and measured on the years it was chosen on.'),
      el('div', { className: 'row' }, pickButton(ctx, r), v > 1 ? el('button', { type: 'button', className: 'plain', textContent: `Best of ${v} similar rules`, title: 'These rules move together day by day, so they count as one idea. The best of many always looks better than it is. Click to list them.', onclick: () => versions(r) }) : null)); };
  const draw = () => {
    if (!sets.find((s) => s.k === V.kind).list.length) V.kind = (sets.find((s) => s.list.length) || sets[0]).k; const s = sets.find((x) => x.k === V.kind), list = V.all ? s.list : s.list.slice(0, 3);
    cards.replaceChildren(el('div', { className: 'seg', role: 'group', 'aria-label': 'What to look for' }, ...sets.map((x) => el('button', { type: 'button', 'aria-pressed': String(x.k === V.kind), disabled: !x.list.length, textContent: `${x.t} (${x.list.length})`, onclick: () => { V.kind = x.k; V.all = false; draw(); } }))),
      el('p', { className: 'mute', textContent: `${s.say(n)} ${s.hit.length > s.list.length ? `${s.hit.length} rules, but only ${s.list.length} different ideas.` : ''}` }), el('div', { className: 'cards' }, ...list.map(card)), ...(s.list.length > 3 ? [el('p', {}, el('button', { type: 'button', textContent: V.all ? 'Show fewer' : `Show all ${s.list.length} ideas`, onclick: () => { V.all = !V.all; draw(); } }))] : []));
  };
  draw(); map = new RuleMap(box, ctx); map.set(rows, d.spans || {});
  return el('div', { className: 'discover' }, el('section', {}, el('h2', { textContent: `Every rule against ${n}` }), el('p', { className: 'mute', textContent: `Each dot is one rule. Up: made more a year than ${n}, in points. Right: its worst fall was smaller. The shaded corner is where to dig.` }), el('div', { className: 'tools' }, key('full', 'Took the full test'), key('', 'Never took it'), ...(rows.some(lead) ? [key('full near', 'LEAD or near miss')] : [])), box),
    el('section', {}, el('h2', { textContent: 'Worth a closer look' }), el('p', { className: 'mute', textContent: d.passed ? 'Places to dig, not advice on what to trade.' : 'Places to dig, not advice on what to trade: no rule has passed the full test yet.' }), cards));
}

// ------------------------------------------------------------------ up to four rules on one chart
/** Sharpe, yearly return, largest drop and years ahead of SPY over exactly the days on the chart. */
export function measure(vals, dates, spy) {
  const r = vals.slice(1).map((v, i) => (vals[i] > 0 ? v / vals[i] - 1 : 0)), n = r.length, m = r.reduce((s, x) => s + x, 0) / n, sd = Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, n - 1)); let top = 0, dd = 0; for (const v of vals) { top = Math.max(top, v); dd = Math.min(dd, v / top - 1); }
  const Y = calendar(dates).filter((x) => x.z - x.a >= 120), ys = Y.map((x) => made(vals, x)), long = n >= SHORT;
  return { cagr: long ? Math.pow(vals[n], 252 / n) - 1 : null, end: vals[n], dd, sharpe: long && sd > 1e-9 ? (m / sd) * Math.sqrt(252) : null, worst: ys.length ? Math.min(...ys) : null, ahead: spy && Y.length ? [Y.filter((x, i) => ys[i] > made(spy, x)).length, Y.length] : null };
}
export async function comparePage(ctx, ids, at) {
  const { el, api, q, go, link, badge } = ctx, want = [...new Set(ids)].slice(0, MAX), [m, sc, ...got] = await Promise.all([market(api, at), ctx.scores(), ...want.map((id) => { const i = id.indexOf(':'); return api('curve?' + q({ id: id.slice(0, i), rule: id.slice(i + 1) })).catch(() => null); })]);
  const rows = want.map((id, i) => ({ id, i, row: sc.rows.find((r) => idOf(r) === id), c: got[i] && withDays(got[i], m) })), ok = rows.filter((x) => x.c), bad = rows.filter((x) => !x.c), label = (x) => (x.row ? x.row.name : x.id), drop = (x) => () => { const left = want.filter((id) => id !== x.id); picks = picks.filter((p) => p.id !== x.id); keep(); go(left.length ? comparing(left) : '#/'); };
  const page = el('div', { className: 'home one compare' }), chips = el('div', { className: 'row' }, ...rows.map((x) => el('span', { className: 'chip' }, el('i', { className: 'dot', style: `background:var(--${COLORS[x.i]})` }), x.row ? el('a', { href: link(x.row.study, x.row.rule), textContent: x.row.name, title: x.row.title }) : el('span', { textContent: x.id }), x.row && x.row.judged ? badge(x.row.verdict) : el('span', { className: 'badge', textContent: 'not fully tested' }), el('button', { type: 'button', textContent: '\u00d7', 'aria-label': `Remove ${label(x)}`, onclick: drop(x) }))), want.length < MAX ? el('button', { type: 'button', textContent: 'Add a rule', onclick: () => { picks = rows.filter((x) => x.row).map((x) => ({ id: x.id, name: x.row.name })); keep(); go('#/'); } }) : null);
  const head = [el('h1', { textContent: 'Compare rules' }), chips, ...bad.map((x) => el('p', { className: 'warn', textContent: `${label(x)} has no growth line: it was tested on fewer than ${SHORT} trading days, or its prices are missing.` }))], from = ok.map((x) => x.c.dates[0]).sort().pop(), to = ok.map((x) => x.c.dates[x.c.dates.length - 1]).sort()[0];
  if (!ok.length || from >= to) { page.append(...head, el('p', { textContent: ok.length ? 'These rules were never tested on the same days, so they cannot share a chart. Remove one of them.' : 'Pick rules on the first page with "+ Compare".' })); return page; }
  const dates = m.dates.filter((d) => d >= from && d <= to), lines = ok.map((x) => { const a = x.c.dates.indexOf(from), v = x.c.rule.slice(a, a + dates.length); return { id: x.id, name: label(x), col: COLORS[x.i], w: 2.2, vals: v.map((y) => (v[0] > 0 ? y / v[0] : 0)) }; }), base = ['spy', 'qqq'].map((k) => mark(m, k, dates)).filter(Boolean), all = [...lines, ...base], spy = base.find((b) => b.id === 'spy');
  const cut = ok.some((x) => x.c.dates[0] !== from || x.c.dates[x.c.dates.length - 1] !== to), box = el('div', { className: 'sheet cbox vs' }), num = (v, f) => (v == null ? '' : f(v)), cell = (t, cls = '') => el('td', { className: 'r ' + cls + (typeof t === 'string' && t[0] === '\u2212' ? ' neg' : ''), textContent: t }), name = (l) => el('td', {}, el('i', { className: 'dot', style: `background:var(--${l.col})` }), l.name), table = (heads, body) => el('div', { className: 'sheet numbers', tabIndex: 0 }, el('table', {}, el('thead', {}, el('tr', {}, ...heads.map((h, i) => el('th', { className: i ? 'r' : '', textContent: h })))), el('tbody', {}, ...body)));
  const Y = calendar(dates);
  page.append(...head, el('p', { className: 'mute', textContent: `${day(dates[0])} to ${day(dates[dates.length - 1])}${cut ? ', the days all of them were tested on' : ''}. After costs, idle cash earns nothing, SPY and QQQ with dividends.${base.length < 2 ? ' QQQ started in March 1999, so it is left out here.' : ''}` }), box,
    table(['', 'A year', '$1 became', 'Largest drop', 'Sharpe', 'Worst year', 'Years ahead of SPY'], all.map((l) => { const x = measure(l.vals, dates, spy && l !== spy ? spy.vals : null); return el('tr', {}, name(l), cell(num(x.cagr, pct)), cell(money(x.end)), cell(whole(x.dd)), cell(num(x.sharpe, (v) => v.toFixed(2))), cell(num(x.worst, pct)), cell(num(x.ahead, (v) => `${v[0]} of ${v[1]}`))); })),
    ...ok.filter((x) => x.c.own != null).map((x) => el('p', { className: 'mute note', textContent: `${label(x)}: the study's own result, ${pct(x.c.own)} a year on its judged days, differs a little from what its trades give here.` })),
    el('h2', { textContent: 'Year by year' }), table(['', ...Y.map((x) => x.y)], all.map((l) => el('tr', {}, name(l), ...Y.map((x) => { const v = made(l.vals, x), t = cell(whole(v), 'heat'); t.style.background = `color-mix(in srgb, var(--${v > 0 ? 'cup' : 'stop'}) ${Math.round(Math.min(34, Math.abs(v) * 90))}%, transparent)`; return t; })))),
    el('p', { className: 'mute', textContent: 'Worked out from each rule\'s trades. Rules without the full test were chosen on some of these years, so they look better than they should. The first and last year can be part of a year.' }));
  page.plot = new Versus(box, null); page.plot.set({ dates, lines: all, bars: false, label: `Growth of $1: ${all.map((l) => `${l.name} ${money(l.vals[l.vals.length - 1])}`).join(', ')}. The table below has the numbers.` });
  return page;
}
