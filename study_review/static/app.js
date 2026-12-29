// Study review page: studies list, one study (chart, trades, notes), notes inbox. All text goes in as textContent.
import { Chart, steps, usd, pct, day, words, name, minutes, barName, lasted, span } from './chart.js';
import { Mini, Trades, growth, summary, totals, tally, yearly } from './plots.js';
import { BASE, NAME, Versus, closeMap, comparePage, mark, market, pickButton, showPicks, startPicks, withDays } from './compare.js';
import { ideasPage, paperPage, scoreHead, scoreTable, setupPage, standardPage } from './pages.js';

const $ = (id) => document.getElementById(id);
const ROOT = document.querySelector('.sr'), WEB = ROOT.dataset.web === '1', OWNER = ROOT.dataset.owner !== '0', USER = OWNER || ROOT.dataset.user === '1', REPO = ROOT.dataset.repo || '';   // the website shows notes to the owner only
const el = (tag, p = {}, ...kids) => { const e = document.createElement(tag); for (const k in p) { if (k in e) e[k] = p[k]; else if (p[k] != null) e.setAttribute(k, p[k]); } e.append(...kids.filter((x) => x != null)); return e; };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } } };
const TAGS = ['Good', 'Bad', 'Missed'];
const VALUE = { s5: 'Stretch from 5 EMA (ADR)', s10: 'Stretch from 10 EMA (ADR)', s20: 'Stretch from 20 EMA (ADR)', e5: '5 EMA ($)', e10: '10 EMA ($)', e20: '20 EMA ($)', lo: 'Lower band ($)', mid: 'Middle band ($)', up: 'Upper band ($)', s200: '200-day average ($)' };
const S = { studies: [], notes: [], versions: {}, study: null, rule: null, sym: null, other: null, trade: null, date: null, errors: {}, watching: false, off: false, view: 'price', band: store.get('sr_band', 'rule'), byResult: false, agent: {}, suggested: 0, published: WEB, whole: true, mk: null };
const F = { year: '', result: '', note: '', all: false, sort: ['entry_date', 1] };
let chart = null, plot = null, mini = null, painters = [], lastNote = -1, token = 0;
const drafts = store.get('sr_drafts', {});

async function api(path, body) {
  const r = await fetch('/api/studies/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Study-Review': '1' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || j.detail || r.statusText || `error ${r.status}`); return j;
}
const q = (o) => new URLSearchParams(o).toString();
const link = (...p) => '#/' + p.map((x) => encodeURIComponent(x)).join('/');
const go = (h) => { if (location.hash === h) route(); else location.hash = h; };

// ------------------------------------------------------------------ notes
const busyOn = (t) => S.agent.state === 'working' && t.msgs.length > 0 && ((S.agent.ids || []).includes(t.msgs[t.msgs.length - 1].id) || (S.agent.at || []).some((k) => k.join('|') === t.k));
const keyOf = (n) => [n.study_id, n.scope, n.rule_id || '', n.symbol || '', n.date || ''].join('|');
function threads() {
  const m = new Map();
  for (const n of S.notes) { const k = keyOf(n); if (!m.has(k)) m.set(k, { k, at: n, msgs: [], tag: '', closed: false, unread: [], gone: false }); const t = m.get(k);
    if (n.text) t.msgs.push(n); if (n.tag === 'Public' || n.tag === 'Private') t.closed = n.tag === 'Private'; else if (n.tag != null) t.tag = n.tag; if (n.author === 'claude' && !n.read_at) t.unread.push(n.id); t.gone = !!n.gone; t.ts = n.ts; }
  for (const t of m.values()) t.wait = t.msgs.length > 0 && t.msgs[t.msgs.length - 1].author === 'owner';
  return m;
}
const thread = (at) => threads().get(keyOf(at)) || { msgs: [], tag: '', closed: false, unread: [], wait: false };
async function reloadNotes() { S.notes = (await api('notes')).notes; lastNote = Math.max(0, ...S.notes.map((n) => n.id)); repaint(); }
async function save(at, d) { await api('note', { ...at, ...d }); S.off = false; await reloadNotes(); }
const when = (ts) => new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const WHO = OWNER ? 'You' : 'Six7 Alpha';
const AGENT = () => (/Codex/.test(S.agent.name || '') ? 'Codex' : /Another/.test(S.agent.name || '') ? 'Agent' : 'Claude');
const said = (m) => el('div', { className: 'msg ' + m.author }, el('b', { textContent: m.author === 'owner' ? WHO : AGENT() }), el('span', { className: 'mute', textContent: '  ' + when(m.ts) }), el('div', { textContent: m.text }));
/** The owner's switch for one conversation. Public unless closed. */
function shareRow(at, t) {
  if (!S.published || at.scope === 'idea') return null;
  const b = el('button', { type: 'button', textContent: t.closed ? 'Make public' : 'Keep private', onclick: () => { b.disabled = true; save(at, { tag: t.closed ? 'Public' : 'Private' }).catch((e) => { b.disabled = false; fail(e); }); } });
  return el('div', { className: 'row' }, el('span', { className: 'badge' + (t.closed ? '' : ' good'), textContent: t.closed ? 'Private' : 'Public' }), b, el('span', { className: 'mute', textContent: t.closed ? 'Only you can read this conversation.' : 'Anyone on six7alpha.com can read this conversation.' }));
}
function threadBox(at, ask) {
  if (!OWNER) { const m = thread(at).msgs; return m.length ? el('div', { className: 'thread' }, ...m.map(said)) : null; }
  const k = keyOf(at), list = el('div'), ta = el('textarea', { placeholder: ask, 'aria-label': ask, value: drafts[k] || '' }), btn = el('button', { type: 'button' }), st = el('span', { className: 'mute' }), share = el('div');
  const paint = () => { const t = thread(at), row = shareRow(at, t);
    share.replaceChildren(...(row ? [row] : []));
    list.replaceChildren(...t.msgs.map(said));
    btn.textContent = t.msgs.length ? 'Reply' : 'Save note';
    st.textContent = !t.wait ? 'Ctrl+Enter saves' : busyOn(t) ? `${AGENT()} is working on this now.` : S.watching ? 'Saved. A session is reading notes now; the answer shows up here.' : S.agent.auto ? `Saved. ${AGENT()} starts on it by itself; the answer shows up here.` : 'Saved. It waits here until your coding agent runs.';
    if (t.unread.length) setTimeout(() => { if (list.isConnected && !document.hidden) api('read', { ids: t.unread }).then(() => { S.notes.forEach((n) => { if (t.unread.includes(n.id)) n.read_at = 'now'; }); badges(); }).catch(() => {}); }, 2500); };
  ta.oninput = () => { if (ta.value.trim()) drafts[k] = ta.value; else delete drafts[k]; store.set('sr_drafts', drafts); };
  btn.onclick = async () => { const text = ta.value.trim(); if (!text || btn.disabled) return; btn.disabled = true;
    try { await save(at, { text }); ta.value = ''; delete drafts[k]; store.set('sr_drafts', drafts); } catch (e) { st.textContent = `Not saved: ${e.message}. Your text is kept in this box.`; } finally { btn.disabled = false; } };
  ta.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); btn.click(); } if (e.key === 'Escape') ta.blur(); };
  paint(); painters.push(paint); return el('div', { className: 'thread' }, list, ta, el('div', { className: 'row' }, btn, st), share);
}
function tagBox(at) {
  const w = el('div', { className: 'seg', role: 'group', 'aria-label': 'Your verdict' });
  const paint = () => { const t = thread(at).tag; w.replaceChildren(...TAGS.map((v, i) => el('button', { type: 'button', textContent: v, title: `Key ${i + 1}`, 'aria-pressed': String(t === v), onclick: () => save(at, { tag: t === v ? '' : v }).catch(fail) }))); };
  paint(); painters.push(paint); return w;
}
const studyName = (n) => (n.scope === 'idea' ? { title: 'Idea to test' } : S.studies.find((x) => x.id === n.study_id) || { title: n.study_id }).title;
const placeName = (n) => (n.scope === 'idea' ? 'Your idea' : n.scope === 'study' ? 'The whole study' : n.symbol ? `${n.symbol} ${n.date.length > 4 ? day(n.date) : n.date}` : `Rule ${n.rule_id}`);
function placeLink(n) { return n.scope === 'idea' ? '#/new-idea' : n.scope === 'study' ? link(n.study_id) : n.scope === 'rule' ? link(n.study_id, n.rule_id, ...(n.symbol ? [n.symbol] : [])) : link(n.study_id, n.rule_id, n.symbol, n.scope === 'day' ? 'day' : 'trade', n.date); }
function threadList(only) {
  const ts = [...threads().values()].filter((t) => (t.msgs.length || t.tag) && (!only || t.at.study_id === only)).sort((a, b) => (OWNER ? 0 : a.ts < b.ts ? 1 : -1) || (b.unread.length > 0) - (a.unread.length > 0) || b.wait - a.wait || (b.msgs.length > 0) - (a.msgs.length > 0) || (a.ts < b.ts ? 1 : -1));
  if (!ts.length) return [el('p', { className: 'mute', textContent: 'No notes yet. Open a study, pick a trade or click a day on the chart, and write one.' })];
  return ts.map((t) => { const l = t.msgs[t.msgs.length - 1], st = !OWNER ? '' : t.unread.length ? 'New answer' : t.wait ? (busyOn(t) ? 'Being worked on' : 'Waiting for an answer') : '';
    return el('button', { type: 'button', className: 'th' + (!OWNER ? '' : t.unread.length ? ' new' : t.wait ? ' wait' : ''), onclick: () => { $('dlg').close(); go(placeLink(t.at)); } },
      el('span', {}, el('b', { textContent: placeName(t.at) }), t.tag ? el('span', { className: 'badge', style: 'display:inline-block;margin-left:6px', textContent: t.tag.split(':')[0] }) : null, OWNER && t.closed ? el('span', { className: 'badge', style: 'display:inline-block;margin-left:6px', textContent: 'Private' }) : null),
      el('span', { className: 'mute', textContent: studyName(t.at) + (t.at.symbol ? `, rule ${t.at.rule_id}` : '') }),
      t.gone ? el('span', { className: 'mute', textContent: 'This trade is no longer in this version of the study.' }) : null,
      l ? el('span', { textContent: (l.author === 'owner' ? WHO + ': ' : AGENT() + ': ') + l.text.slice(0, 160) + (l.text.length > 160 ? '...' : '') }) : null, st ? el('span', { className: 'pen', textContent: st }) : null); });
}
/** For visitors: the newest conversations first, the rest behind a button. */
function talk() { const l = threadList(), more = l.splice(8); if (more.length) { const b = el('button', { type: 'button', textContent: `Show ${more.length} more`, onclick: () => b.replaceWith(...more) }); l.push(b); } return l; }
function counts(id) { let un = 0, wait = 0; for (const t of threads().values()) if (!id || t.at.study_id === id) { un += t.unread.length > 0; wait += t.wait; } return { un, wait }; }
function badges() {
  if (!OWNER) { $('inboxb').hidden = true; $('live').textContent = S.off ? 'Connection lost. Trying again.' : ''; return; }
  $('inboxb').hidden = false;
  const c = counts(); $('inboxb').textContent = c.un ? `Notes: ${c.un} new answer${c.un > 1 ? 's' : ''}` : c.wait ? `Notes: ${c.wait} waiting` : 'Notes'; $('inboxb').className = c.un ? 'has' : '';
  $('live').textContent = S.off ? (WEB ? 'Connection lost. Notes cannot be saved right now.' : 'Dashboard server is off. Notes cannot be saved right now.') : S.agent.state === 'working' ? `${AGENT()} is working on your ${(S.agent.ids || S.agent.at || []).length > 1 ? 'notes' : 'note'}` : S.watching ? 'A session is reading notes now' : S.agent.auto ? `${AGENT()} answers notes by itself` : 'Notes wait for your agent'; $('live').className = (S.watching || S.agent.state === 'working') && !S.off ? 'on' : '';
  $('newb').textContent = S.suggested ? `Add an idea (${S.suggested} from visitors)` : 'Add an idea';
  const e = Object.entries(S.errors); $('alert').hidden = !e.length; $('alert').textContent = e.map(([f, m]) => `Could not load ${f}: ${m}. The last good version is shown.`).join(' ');
}
function repaint() { badges(); painters.forEach((p) => p()); if (S.study && chart) { overlay(); table(); } }
const cls = (v, list) => { ROOT.classList.toggle('fit', v); ROOT.classList.toggle('atlist', !!list && WEB && !OWNER); };      // atlist: visitors see the page title instead of the bar
function fail(e) { S.off = e instanceof TypeError; badges(); if (!S.off) { $('alert').hidden = false; $('alert').textContent = e.message; } }
function dialog(title, ...kids) { $('dlgt').textContent = title; $('dlgb').replaceChildren(...kids); if (!$('dlg').open) $('dlg').showModal(); }

// ------------------------------------------------------------------ sortable tables
/** cols = [[key, head, value(row), cell(row), right-aligned, wraps, largest first, what it means]]; sort = [key, 1 | -1], changed in place. */
function sortable(cols, rows, sort, onRow, redraw, isSel, most = Infinity) {
  const c = cols.find((x) => x[0] === sort[0]) || cols[0], val = (r) => c[2](r);
  rows.sort((a, b) => { const x = val(a), y = val(b); if (x == null || y == null) return (x == null) - (y == null); return (x < y ? -1 : x > y ? 1 : 0) * sort[1]; });
  const head = el('tr', {}, ...cols.map(([k, h, , , r, , down, tip]) => el('th', { title: tip || '', className: r ? 'r' : '', 'aria-sort': k === sort[0] ? (sort[1] > 0 ? 'ascending' : 'descending') : 'none' },
    el('button', { type: 'button', textContent: h + (k === sort[0] ? (sort[1] > 0 ? ' \u25b4' : ' \u25be') : ''), onclick: () => { if (sort[0] === k) sort[1] *= -1; else { sort[0] = k; sort[1] = down ? -1 : 1; } redraw(); } }))));
  const cell = (x) => (x instanceof Node ? x : document.createTextNode(x ?? ''));
  return el('table', {}, el('thead', {}, head), el('tbody', {}, ...(rows.length > most ? rows.slice(0, most) : rows).map((r) => { const tr = el('tr', { onclick: () => onRow(r) }, ...cols.map(([, , , f, right, wrap]) => { const x = f(r); return el('td', { className: (right ? 'r' : '') + (wrap ? ' wrap' : '') + (typeof x === 'string' && x[0] === '\u2212' ? ' neg' : '') }, cell(x)); }));
    if (isSel && isSel(r)) tr.className = 'sel'; return tr; })));
}
const badge = (v) => (v ? el('span', { className: 'badge ' + (/FAIL/.test(v) ? 'fail' : /PASS|LEAD|NEAR/.test(v) ? 'good' : ''), textContent: v }) : '');

// ------------------------------------------------------------------ studies list
const homeSort = ['date', -1]; let homeKind = '', homeText = '', scores = null, scoresAt = '', byStudy = false;
/** Every rule's row, asked for once per version of the studies. */
async function getScores() { const at = JSON.stringify(S.versions); if (!scores || scoresAt !== at) { const d = await api('scores'); scores = d; scoresAt = at; } return scores; }
function home() {
  cls(false, true); $('crumbs').replaceChildren(); painters = []; document.title = WEB ? 'Backtests | Six7 Alpha' : 'Open Book';
  const box = el('div'), inbox = el('div'), found = el('span', { className: 'mute', role: 'status' }), inp = el('input', { type: 'search', placeholder: 'Find a study', 'aria-label': 'Find a study by name, idea or verdict', value: homeText });
  const nIntra = S.studies.filter((s) => minutes(s)).length, mixed = nIntra > 0 && nIntra < S.studies.length; if (!mixed) homeKind = ''; const ofKind = (intra) => !homeKind || (homeKind === 'intraday') === intra;
  const sum = (k) => S.studies.reduce((a, s) => a + (s[k] || 0), 0).toLocaleString('en-US');
  const draw = () => { const n = Object.fromEntries(S.studies.map((s) => [s.id, counts(s.id)])), w = homeText.toLowerCase().split(/\s+/).filter(Boolean), hit = S.studies.filter((s) => ofKind(!!minutes(s))).filter((s) => { const t = `${s.title} ${s.idea || ''} ${s.verdict || ''}`.toLowerCase(); return w.every((x) => t.includes(x)); });
    found.textContent = w.length || homeKind ? `${hit.length} of ${S.studies.length} studies` : `${S.studies.length} studies, ${sum('n_rules')} rules, ${sum('n_trades')} trades`;
    box.replaceChildren(!hit.length && w.length ? el('p', { className: 'pad mute', textContent: 'No study matches. Try fewer words.' }) : S.studies.length ? el('div', { className: 'sheet studies' }, sortable([
      ['title', 'Study', (s) => s.title, (s) => el('div', {}, el('a', { href: link(s.id), textContent: s.title, style: 'font-weight:600' }), ...(minutes(s) ? [el('span', { className: 'badge kind', textContent: 'Intraday', title: `Tested on ${barName(minutes(s))} bars` })] : []), ...(OWNER && n[s.id].un ? [el('span', { className: 'pen flag', textContent: n[s.id].un === 1 ? '1 new answer' : `${n[s.id].un} new answers` })] : []), ...(OWNER && n[s.id].wait ? [el('span', { className: 'mute flag', textContent: `${n[s.id].wait} waiting` })] : []), el('div', { className: 'idea', textContent: s.idea || '' })), 0, 1],
      ['date', 'Date', (s) => s.date, (s) => day(s.date)], ['verdict', 'Verdict', (s) => s.verdict, (s) => s.verdict || '', 0, 1],
      ['n_rules', 'Rules', (s) => s.n_rules, (s) => String(s.n_rules), 1],
      ...(S.studies.some((s) => s.n_filtered != null) ? [['filter', 'Market filter', (s) => s.n_filtered || 0, (s) => el('span', { className: 'mfilter' + (s.n_filtered ? ' on' : ''), title: 'Rules that buy only when the whole market is in some state, such as SPY above an average', textContent: !s.n_filtered ? 'none' : s.n_filtered === s.n_rules ? (s.n_rules === 1 ? 'yes' : `all ${s.n_rules}`) : `${s.n_filtered} of ${s.n_rules}` }), 0]] : []), ['n_trades', 'Trades', (s) => s.n_trades, (s) => s.n_trades.toLocaleString('en-US'), 1],
    ], hit, homeSort, (s) => go(link(s.id)), draw)) : el('p', { textContent: 'No studies yet. Add an idea, or build the example on the Set up page.' }));
    if (OWNER) inbox.replaceChildren(...threadList()); else if (S.notes.length) inbox.replaceChildren(el('h2', { textContent: 'Discussions' }), el('p', { className: 'mute', textContent: 'What we asked about single trades, and what the test said.' }), ...talk()); };
  inp.oninput = () => { homeText = inp.value; draw(); };
  draw(); painters.push(draw);
  // every rule next to SPY first; the list of studies is the other view
  const top = el('div'), view = el('div'), at = JSON.stringify(S.versions), ctx = { el, sortable, badge, go, link, store }, studies = el('div', {}, el('div', { className: 'finder' }, inp, found), box); let failed = '';
  const paint = () => { const ok = scores && scoresAt === at, seg = el('div', { className: 'seg views', role: 'group', 'aria-label': 'How to list the backtests' }, ...[[false, 'All rules'], [true, `By study (${S.studies.length})`]].map(([k, text]) => el('button', { type: 'button', 'aria-pressed': String(byStudy === k), textContent: text, onclick: () => { byStudy = k; paint(); } })));
    const kinds = mixed ? el('div', { className: 'seg views', role: 'group', 'aria-label': 'Swing or intraday' }, ...[['', 'All', 'Every study'], ['swing', 'Swing', `Held for days or longer, tested on daily bars (${S.studies.length - nIntra} studies)`], ['intraday', 'Intraday', `Bought and sold on minute bars (${nIntra} ${nIntra === 1 ? 'study' : 'studies'})`]].map(([k, text, title]) => el('button', { type: 'button', 'aria-pressed': String(homeKind === k), title, textContent: text, onclick: () => { homeKind = k; draw(); paint(); } }))) : null;
    const base = !byStudy && ok && scores.rows.some((r) => r.qqq != null) ? el('div', { className: 'seg views', role: 'group', 'aria-label': 'Compare with' }, ...['spy', 'qqq'].map((k) => el('button', { type: 'button', 'aria-pressed': String(BASE.k === k), textContent: `Against ${NAME[k]}`, title: `Compare every rule with holding ${NAME[k]} over the same days`, onclick: () => { BASE.k = k; store.set('sr_base', k); paint(); } }))) : null;
    closeMap(); top.replaceChildren(...(ok ? [scoreHead(ctx, scores)] : []), el('div', { className: 'switches' }, ...[seg, base, kinds].filter(Boolean))); view.replaceChildren(byStudy ? studies : ok ? scoreTable(ctx, { ...scores, rows: scores.rows.filter((r) => ofKind(!!r.minutes)) }, homeKind) : failed ? el('div', {}, el('p', { className: 'mute', textContent: failed }), studies) : el('p', { className: 'pad mute', role: 'status', textContent: 'Working out every rule against SPY. After a new study this can take a minute.' })); };
  if (S.studies.length) { paint(); if (scoresAt !== at) getScores().then(() => {}, (e) => { failed = `The comparison with SPY could not be loaded (${e.message}).`; }).then(() => { if (view.isConnected) paint(); }); } else view.append(box);
  $('app').replaceChildren(el('div', { className: OWNER ? 'home' : 'home one' }, el('div', {}, el('div', { className: 'title' }, el('h1', { textContent: WEB ? 'Backtests' : 'Studies' }), WEB && !OWNER ? el('button', { type: 'button', className: 'go', textContent: 'Add an idea', onclick: () => go('#/new-idea') }) : null), el('p', { className: 'lead', textContent: !WEB ? 'Every rule you tested, next to simply holding SPY. Click a rule to see each buy and sell on the chart.' : 'Every trading rule we tested, next to simply holding SPY. Click a rule to see each buy and sell on the chart.' }), el('p', {}, el('a', { href: '#/standard', textContent: 'What a rule must do to pass' }), ': it has to beat holding SPY, not just make money.'), top, view), OWNER ? el('div', {}, el('h1', { textContent: 'Your notes' }), inbox) : S.notes.length ? el('div', { className: 'talks' }, inbox) : null));
}

// ------------------------------------------------------------------ one study
const ruleMeta = (id) => S.study.rules.find((r) => r.id === id);
const at = (scope, x = {}) => ({ study_id: S.study.id, scope, rule_id: scope === 'study' ? '' : S.rule.id, ...x });
const symTrades = () => S.rule.trades.filter((t) => t.symbol === S.sym);

async function openStudy(sid, rid, sym, kind, date) {
  const me = ++token, fresh = !S.study || S.study.id !== sid || S.study.version !== S.versions[sid];
  const study = fresh ? await api('study?' + q({ id: sid })) : S.study; if (me !== token) return;
  const meta = study.rules.find((r) => r.id === rid) || (rid ? null : study.rules[0]);
  if (rid && !meta) { S.study = null; notice(`The rule "${rid}" is not in this version of the study.`, link(sid)); return; }
  const newRule = fresh || !S.rule || S.rule.id !== meta.id, rule = newRule ? await api('rule?' + q({ id: sid, rule: meta.id })) : S.rule;
  if (!study.symbols.includes(sym)) sym = (S.study && S.study.id === sid && S.sym) || (rule.trades.length ? rule.trades.reduce((a, t) => (t.entry_date > a.entry_date ? t : a)).symbol : study.symbols[0]);      // open on the stock traded last
  const newBars = fresh || S.sym !== sym || !chart, bars = newBars ? await api('bars?' + q({ id: sid, symbol: sym })) : null; if (me !== token) return;
  if (fresh) { S.other = null; S.span = ''; F.year = F.result = F.note = ''; F.all = !!minutes(study); F.sort = ['entry_date', 1]; }
  Object.assign(S, { study, rule, sym }); document.title = `${meta.name}: ${study.title}${WEB ? ' | Six7 Alpha' : ''}`; S.bars = newBars ? bars : S.bars; if (kind) S.view = 'price';
  if (fresh || newRule || !$('chartbox')) { const v = chart && !newBars ? [...chart.view] : null, old = chart && chart.d; shell(); if (!newBars) { chart.setBars(old); chart.view = v; } }
  if (newBars) chart.setBars(bars);
  if (fresh || newRule) { S.show = pickLines(meta); S.line = null; loadLines(); }
  S.date = kind === 'day' ? date : null; S.trade = kind === 'trade' ? rule.trades.find((t) => t.symbol === sym && t.entry_date === date) || null : null;
  const gone = kind === 'trade' && !S.trade;
  crumbs(); stats(); tools(); overlay(); if (S.trade) chart.focus(S.trade); else if (S.date || gone) chart.focusDay(date, true); else { chart.sel = chart.selDay = null; if (newBars || newRule) chart.reach(symTrades()); chart.draw(); }
  if (gone) S.date = null; side(gone ? date : null); table(); view(); badges();
  const row = document.querySelector('#tbl tr.sel'); if (row) row.scrollIntoView({ block: 'nearest' });
}
function notice(text, href) { cls(false); chart = null; $('app').replaceChildren(el('div', { className: 'pad' }, el('p', { textContent: text }), el('p', {}, el('a', { href, textContent: 'Open the study' })))); }
/** Start with the lines the rule talks about; the rest are one click away. */
function pickLines(r) {
  const t = `${r.buy_text} ${r.sell_text}`.toLowerCase(), out = new Set();
  for (const l of S.study.chart_lines || []) { const m = /^(EMA|SMA)(\d+)$/.exec(l); if (m ? new RegExp(m[1] === 'EMA' ? `\\b${m[2]} ema` : `\\b${m[2]}-(day|bar)`).test(t) || (m[1] === 'EMA' && /three emas|any one ema/.test(t)) : l === 'VWAP' ? /vwap/.test(t) : /band/.test(t)) out.add(l); }
  return out.size ? out : new Set((S.study.chart_lines || []).slice(0, 1));
}
/** The bar between the chart and the trades: drag it to share the space, double-click for the normal size. Kept in this browser. */
function grip() {
  let h = store.get('sr_tblh', 0), from = null; const bar = el('div', { className: 'grip', role: 'separator', tabIndex: 0, title: 'Drag up for more trades, down for a bigger chart. Double-click: normal size.', 'aria-label': 'Height of the trades list', 'aria-orientation': 'horizontal' });
  const paint = () => { $('left').classList.toggle('sized', h > 0); $('left').style.setProperty('--tblh', h + 'px'); }, room = () => { const t = $('tbl').offsetHeight, c = document.querySelector('.cbox:not([hidden])').offsetHeight; return { t, max: ROOT.classList.contains('fit') && innerWidth >= 1000 ? t + c - 160 : innerHeight * 2 }; };
  const to = (v, max) => { h = Math.round(Math.max(130, Math.min(max, v))); paint(); }, keep = () => store.set('sr_tblh', h);
  bar.onpointerdown = (e) => { e.preventDefault(); bar.setPointerCapture(e.pointerId); from = { y: e.clientY, ...room() }; };
  bar.onpointermove = (e) => { if (from) to(from.t + from.y - e.clientY, from.max); };
  bar.onpointerup = bar.onpointercancel = () => { if (from) { from = null; if (h) keep(); } };
  bar.ondblclick = () => { h = 0; paint(); keep(); };
  bar.onkeydown = (e) => { const d = { ArrowUp: 40, ArrowDown: -40 }[e.key]; if (!d) return; e.preventDefault(); const r = room(); to(r.t + d, r.max); keep(); };
  return [bar, paint];
}
function shell() {
  if (chart) chart.destroy(); if (plot) plot.destroy(); plot = null; cls(true); painters = [];
  const [bar, sized] = grip(), box = el('div', { id: 'chartbox', className: 'sheet cbox' }), alt = el('div', { id: 'altbox', className: 'sheet cbox', hidden: true });
  $('app').replaceChildren(el('div', { className: 'study' }, el('div', { className: 'rulebar', id: 'rulebar' }), el('div', { className: 'sheet', id: 'stats' }), el('div', { id: 'left' }, el('div', { className: 'tools', id: 'vtools' }), el('div', { className: 'tools', id: 'ctools' }), box, alt, bar, el('div', { className: 'tools', id: 'ttools' }), el('div', { id: 'tbl', className: 'sheet' })), el('aside', { id: 'side', className: 'sheet', 'aria-label': 'Trade and notes' })));
  sized(); chart = new Chart(box, { onDay: (d) => go(link(S.study.id, S.rule.id, S.sym, 'day', d)), onTrade: openTrade });
}
/** What the rule buys and sells on, as [EMA, ADRs]; the band follows the rule's own EMA unless the reader picks another. */
function band() {
  const n = S.study.adr_days, L = ruleMeta(S.rule.id).levels || { buy: [], sell: [] }; if (!n || S.band === 'off') return null;
  const own = [...L.buy, ...L.sell][0], ema = S.band === 'rule' ? own && own[0] : +S.band; if (!ema) return null;
  const lv = [...L.buy.filter((x) => x[0] === ema).map((x) => (x[1] === 'own' ? { k: -1, own: true, side: 'buy' } : { k: x[1], side: 'buy' })), ...L.sell.filter((x) => x[0] === ema).map((x) => ({ k: x[1], side: 'sell' }))];
  return { ema, days: n, levels: lv.length ? lv : [-2, -1, 0, 1, 2].map((k) => ({ k, side: null })) };
}
/** SPY, QQQ and the line of the whole rule come after the chart, so a slow answer never holds up the page. */
async function loadLines() {
  const id = S.study.id, rule = S.rule.id, m = await market(api, JSON.stringify(S.versions)), line = await lineOf(rule, m); if (!S.study || S.study.id !== id || S.rule.id !== rule || !chart) return;
  S.mk = m; S.line = line; stats(); if (S.view === 'growth') view(); if (!S.trade && !S.date) side(null);
}
const lineOf = async (rule, m) => { const c = m.dates.length ? await api('curve?' + q({ id: S.study.id, rule })).catch(() => null) : null; return c && withDays(c, m); };
/** Rules on several stocks: the money split evenly over all of them, as in the list of rules. */
const stocks = () => (S.rule.position ? 1 : new Set(S.rule.trades.map((t) => t.symbol)).size), stocksMany = () => stocks() > 1, together = () => stocksMany() && S.whole && !!S.line;
const SHOWN = { spy: true, qqq: true, hold: false, ...store.get('sr_lines', {}) };
/** The lines of the growth chart: the rule, a compared rule, then what doing nothing would have made. */
function growthLines() {
  const all = together(), own = all ? null : grow(S.rule), old = !all && S.line && !stocksMany() && own.dates[0] < S.mk.dates[0], g = all || old ? S.line : own, m = ruleMeta(S.rule.id), o = S.other && (all || old ? S.otherLine : grow(S.other)), at0 = o && g.dates.indexOf(o.dates[0]);
  const lines = [{ id: 'rule', name: m.name, col: 'buy', w: 2.2, vals: g.rule }, ...(o && at0 === 0 && o.dates.length === g.dates.length ? [{ id: 'other', name: ruleMeta(S.other.id).name, col: 'l3', w: 1.8, vals: o.rule }] : [])], idle = S.mk ? ['spy', 'qqq'].map((k) => mark(S.mk, k, g.dates)).filter(Boolean) : [];
  return { g, all, old, lines, idle: [...idle, { id: 'hold', name: all ? `Hold all ${stocks()}` : `Hold ${S.sym}`, col: 'ind1', w: 1.4, dash: [1.5, 3], vals: g.hold }] };
}
const VIEWS = [['price', 'Price'], ['growth', 'Growth of $1'], ['trades', 'All trades']];
const grow = (r) => growth(S.study, r, S.sym, S.bars);
function growthTools() {
  const { idle, old } = growthLines(), n = stocks(), own = S.line && S.line.own, tick = (l) => el('label', {}, el('input', { type: 'checkbox', checked: SHOWN[l.id], onchange: (e) => { SHOWN[l.id] = e.target.checked; store.set('sr_lines', SHOWN); view(); } }), l.name);
  return [...(n > 1 && S.line ? [el('span', { className: 'seg', role: 'group', 'aria-label': 'Which stocks' }, ...[[true, `All ${n} stocks`], [false, `Only ${S.sym}`]].map(([k, t]) => el('button', { type: 'button', textContent: t, 'aria-pressed': String(S.whole === k), onclick: () => { S.whole = k; view(); } })))] : []), ...idle.map(tick), pickButton({ el, store, go }, { study: S.study.id, rule: S.rule.id, name: ruleMeta(S.rule.id).name }),
    el('span', { className: 'mute', textContent: `After costs. Idle cash earns nothing.${old ? ' Starts in 1993, with SPY.' : ''}${idle.some((l) => l.id === 'spy') && !idle.some((l) => l.id === 'qqq') ? ' QQQ started in March 1999, after the first day here.' : ''}${own != null ? ` Worked out from the trades: the study's own result, ${pct(own)} a year on the judged days, is a little different.` : ''}` })];
}
function toView(v) { S.view = v; view(); }
/** Price chart, growth line, or one bar per trade: same box, one at a time. */
function view() {
  const v = S.view, m = ruleMeta(S.rule.id), price = v === 'price';
  $('vtools').replaceChildren(el('span', { className: 'seg', role: 'group', 'aria-label': 'Chart' }, ...VIEWS.map(([k, t]) => el('button', { type: 'button', textContent: t, 'aria-pressed': String(k === v), onclick: () => toView(k) }))),
    ...(v === 'trades' ? [el('label', {}, el('input', { type: 'checkbox', checked: S.byResult, onchange: (e) => { S.byResult = e.target.checked; view(); } }), 'Worst to best'), el('span', { className: 'mute', textContent: 'One bar per trade, after costs. The filters below the chart apply here too.' })] : []),
    ...(v === 'growth' ? growthTools() : []));
  $('left').classList.toggle('tall', v === 'growth');
  $('ctools').hidden = !price; $('chartbox').hidden = !price; $('altbox').hidden = price;
  if (price) { if (plot) plot.destroy(); plot = null; return; }
  const Kind = v === 'growth' ? Versus : Trades; if (!(plot instanceof Kind)) { if (plot) plot.destroy(); plot = v === 'growth' ? new Versus($('altbox'), (d) => { d = chart.d.dates[chart.idx(d)] || d; S.view = 'price'; go(link(S.study.id, S.rule.id, S.sym, 'day', d)); if (S.date === d) view(); }) : new Trades($('altbox'), openTrade); }
  if (v === 'growth') { const { g, lines, idle } = growthLines(), all = [...lines, ...idle.filter((l) => SHOWN[l.id])]; plot.set({ dates: g.dates, lines: all, periods: S.study.periods, label: `Growth of $1. ${all.map((l) => { const x = summary(l.vals); return `${l.name}: ${yearly(x)}, largest drop ${pct(x.dd)}`; }).join('. ')}.` }); }
  else plot.set(shown, S.trade, S.byResult, `Result of each of ${shown.length} trades. The table below lists the same trades.`);
}
const openTrade = (t) => { S.view = 'price'; const h = link(S.study.id, S.rule.id, t.symbol, 'trade', t.entry_date); if (location.hash === h) route(); else location.hash = h; };

/** What the rule asks of the whole market before it buys, worked out by the server (db.market_filter). */
const marketFilter = (m) => m.market || { text: m.filter_text || 'not named by this study', on: !!m.filter_text && !/^none\b/i.test(m.filter_text) };
/** The page draws one stock at a time, but a rule is tested on many: say so next to the stock. */
function oneOf() {
  const n = new Set(S.rule.trades.map((t) => t.symbol)); if (n.size < 2) return [];
  return [el('span', { className: 'mute', textContent: n.has(S.sym) ? `1 of the ${n.size} stocks this rule traded` : `not traded by this rule, which traded ${n.size} others`, title: 'The chart shows one stock at a time. The first line of the table counts all of them' })];
}
function crumbs() {
  const m = ruleMeta(S.rule.id), y = S.study.symbols;
  $('crumbs').replaceChildren(el('span', { className: 'mute', textContent: S.study.title }), ...(minutes(S.study) ? [el('span', { className: 'badge kind', textContent: `Intraday, ${barName(minutes(S.study))} bars`, title: 'Times are New York time, the start of each bar' })] : []), el('button', { type: 'button', id: 'ruleb', textContent: `${m.name}  \u25be`, title: 'Choose a rule', onclick: () => ruleTable('Rules in this study', (r) => { $('dlg').close(); go(link(S.study.id, r.id, S.sym)); }) }),
    badge(m.verdict || m.status), ...(y.length > 1 ? [y.length < 9 ? el('span', { className: 'seg' }, ...y.map((s) => el('button', { type: 'button', textContent: s, 'aria-pressed': String(s === S.sym), onclick: () => go(link(S.study.id, S.rule.id, s)) }))) : el('select', { 'aria-label': 'Stock', onchange: (e) => go(link(S.study.id, S.rule.id, e.target.value)) }, ...y.map((s) => el('option', { textContent: s, selected: s === S.sym }))), ...oneOf()] : []),
    el('button', { type: 'button', textContent: S.other ? `Compared with ${ruleMeta(S.other.id).name}` : 'Compare', onclick: () => ruleTable('Compare with', async (r) => { $('dlg').close(); try { S.other = r.id === S.rule.id ? null : await api('rule?' + q({ id: S.study.id, rule: r.id })); S.otherLine = S.other && S.mk ? await lineOf(r.id, S.mk) : null; } catch (e) { fail(e); } crumbs(); stats(); tools(); overlay(); view(); }) }),
    ...(S.other ? [el('button', { type: 'button', textContent: 'Stop comparing', onclick: () => { S.other = null; crumbs(); stats(); tools(); overlay(); view(); } })] : []));
  const w = words(S.rule.trades[0] || { side: 'long' }), sh = w[0] === 'Short', p = (k, v) => (v ? el('span', {}, el('b', { textContent: k + ' ' }), v) : null);
  $('rulebar').replaceChildren(...[p(sh ? 'Short:' : 'Buy:', m.buy_text), p(sh ? 'Cover:' : 'Sell:', m.sell_text), p('Stop:', m.stop_text), el('span', { className: 'mfilter' + (marketFilter(m).on ? ' on' : '') }, el('b', { textContent: 'Market filter: ' }), marketFilter(m).text)].filter(Boolean));
}
const pc = (k, n) => (x) => (x[k] == null ? '' : pct(x[k], n)), share = (k) => (x) => (x[k] == null ? '' : Math.round(x[k] * 100) + '%'), num = (k) => (x) => (x[k] == null ? '' : x[k].toFixed(2));
/** [key in totals(), heading, cell text, what it means]: the table on top of the page and the list of rules show the same numbers. */
const NUMBERS = [['cagr', 'A year', (x) => (x.cagr == null && x.end != null ? 'too short' : pc('cagr')(x)), 'Yearly growth after costs. Tests shorter than 60 trading days get none'], ['end', '$1 became', (x) => (x.end == null ? '' : usd(x.end)), 'After costs'], ['dd', 'Largest drop', pc('dd'), 'Worst fall from a high, at daily closes'], ['sharpe', 'Sharpe', num('sharpe'), 'Return for the bumpiness, higher is better. Idle cash earns nothing here, so the study\'s own Sharpe can differ.'], ['held', 'Invested', share('held'), 'Average share of the account in the market. Over 100% means borrowed.'],
  ['n', 'Trades', (x) => (x.n == null ? '' : String(x.n)), 'Trades bought in these years'], ['win', 'Won', share('win'), 'Share of trades that made money after costs'], ['mean', 'Average trade', pc('mean', 2), 'After costs'], ['pf', 'Profit factor', num('pf'), 'Money won divided by money lost, each trade counted the same'], ['worst', 'Worst trade', pc('worst'), 'After costs']];
const yrs = (a, b) => (a.slice(0, 4) === b.slice(0, 4) ? span(a.slice(0, 10), b.slice(0, 10)) : `${a.slice(0, 4)} to ${b.slice(0, 4)}`), period = () => (S.study.periods || []).find((x) => x.name === S.span) || {};
/** Which years the numbers cover. One choice for the whole page. */
function years(g, after) {
  const P = S.study.periods || []; if (P.length < 2) return el('span', { textContent: yrs(g.dates[0], g.dates[g.dates.length - 1]) });
  return el('span', { className: 'seg', role: 'group', 'aria-label': 'Years' }, ...[['', 'All', yrs(P[0].start, P[P.length - 1].end)], ...P.map((x) => [x.name, /^\d/.test(x.name) ? '' : x.name[0].toUpperCase() + x.name.slice(1), yrs(x.start, x.end), x.note])].map(([k, t, y, note]) => el('button', { type: 'button', textContent: `${t} ${y}`.trim(), title: note || '', 'aria-pressed': String((period().name || '') === k), onclick: () => { S.span = k; after(); } })));
}
/** A rule that only has a result in words: no trades to show and no steps. */
const wordsOnly = () => !S.rule.trades.length && !S.rule.position;
/** Overall numbers of the chosen rule, always on screen: against buy and hold, and the compared rule if there is one. */
function stats() {
  const st = ruleMeta(S.rule.id).stats, g = grow(S.rule), p = period(), mine = (r) => r.trades.filter((t) => t.symbol === S.sym);
  const names = new Set(S.rule.trades.map((t) => t.symbol)).size, all = names > 1 && !S.rule.position;
  const rows = wordsOnly() ? [[ruleMeta(S.rule.id).name, 'buy', { n: st && st.n, win: st && st.win, mean: st && st.mean }]] : [...(all ? [[`${ruleMeta(S.rule.id).name}, all ${names} stocks`, 'buy', { ...(S.line ? totals(S.line, 'rule', p.start, p.end) : {}), ...tally(S.rule.trades, p.start, p.end) }]] : []), [all ? `Only ${S.sym}` : ruleMeta(S.rule.id).name, 'buy', totals(g, 'rule', p.start, p.end, mine(S.rule))], [`Buy and hold ${S.sym}`, 'ind1', totals(g, 'hold', p.start, p.end)], ...['spy', 'qqq'].map((k) => [k, S.mk && mark(S.mk, k, g.dates)]).filter((x) => x[1]).map(([k, l]) => [`Hold ${NAME[k]}`, 'mute', totals({ dates: g.dates, hold: l.vals }, 'hold', p.start, p.end)]), ...(S.other ? [[ruleMeta(S.other.id).name, 'l3', totals(grow(S.other), 'rule', p.start, p.end, mine(S.other))]] : [])];
  $('stats').replaceChildren(el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, wordsOnly() ? '' : years(g, stats)), ...NUMBERS.map(([, h, , title]) => el('th', { className: 'r', textContent: h, title })))), el('tbody', {}, ...rows.map(([h, col, x], i) => el('tr', { className: i ? '' : 'main' }, el('td', {}, el('i', { className: 'dot', style: `background:var(--${col})` }), h), ...NUMBERS.map(([, , f]) => { const v = f(x); return el('td', { className: 'r' + (v[0] === '\u2212' ? ' neg' : ''), textContent: v }); }))))), el('p', { className: 'mute', textContent: wordsOnly() ? 'After costs. This rule has a written result only, so its trades are not on the chart.' : `After costs. ${!all ? '' : S.line ? `The first line splits the money evenly over the ${names} stocks, the second is only ${S.sym}. ` : `The first line counts every trade of the rule, the second only those in ${S.sym}. `}${S.mk && mark(S.mk, 'spy', g.dates) ? 'SPY and QQQ over the same days, with dividends.' : ''} Idle cash earns nothing here, so the study's own yearly return and Sharpe can differ a little.${st && st.cagr != null && st.n == null && S.rule.trades.length ? ' This rule changes how much it holds: the trades are those changes, not its whole result.' : ''}` }));
}
/** The same numbers for every rule of the study on the chosen stock: rule id -> period name ('' = all years) -> totals. Kept until the stock or the study changes. */
let sums = null;
async function allNumbers() {
  const at = [S.study.id, S.study.version, S.sym].join('|'), { study, sym, bars } = S; if (sums && sums.at === at) return sums;
  const d = await api('trades?' + q({ id: study.id, symbol: sym })), spans = [{ name: '' }, ...(study.periods || [])], rules = new Map(); let hold = null;
  for (const [id, r] of Object.entries(d.rules)) {
    const trades = r.trades.map((t) => ({ symbol: sym, ...Object.fromEntries(d.fields.map((k, i) => [k, t[i]])) })), g = growth(study, { trades, position: r.position }, sym, bars), of = (key, list) => Object.fromEntries(spans.map((p) => [p.name, totals(g, key, p.start, p.end, list)]));
    hold = hold || of('hold'); rules.set(id, trades.length || r.position ? of('rule', trades) : null);
  }
  return (sums = { at, rules, hold });
}
/** What the verdict words mean here: the study's own bars, or Our standard for studies judged by it. */
function criteria() {
  const s = S.study, std = s.standard, how = (S.standard && S.standard.how) || {}, rows = s.criteria || (std && S.standard ? [['PASS', 'Every bar below, on days the rule had never seen.'], ...S.standard.rows.filter((r) => std[r.id] !== false && std[r.id] !== 'off' && !(r.id === 'max_drop' && !std[r.id])).map((r) => [r.name, r.kind === 'how' ? how[std[r.id]] || '' : r.kind === 'yes' ? 'Yes' : r.id === 'luck' || r.id === 'max_drop' ? `${+(std[r.id] * 100).toFixed(2)}%` : String(std[r.id])]), ['LEAD', 'Every bar, but this version was made after those days had been seen. It needs new days.'], ['FAIL', 'Missed at least one bar.'], ['exploration', 'Not judged.']] : null);
  return el('details', { className: 'how', open: store.get('sr_criteria', false), ontoggle: (e) => store.set('sr_criteria', e.target.open) }, el('summary', { textContent: 'How the verdict is decided' }), rows ? el('dl', {}, ...rows.flatMap(([k, t]) => [el('dt', { textContent: k }), el('dd', { textContent: t })])) : el('p', { className: 'mute', textContent: 'This study did not record its bars.' }));
}
/** The verdict on one line; "Why" opens what stood in the way of a better one. What is open stays open while sorting. */
const whyOpen = new Set(); let whyAll = false;
function verdict(r) {
  const text = (r.missed || []).length ? `Missed: ${r.missed.join('; ')}` : r.finding, k = `${S.study.id}|${r.id}`, on = whyAll || whyOpen.has(k); if (!text) return badge(r.verdict || r.status);
  const box = el('div', { className: 'mute', hidden: !on, textContent: text, title: r.missed_goal ? `Closest to ${r.missed_goal}` : '' });
  const b = el('button', { type: 'button', textContent: 'Why', 'aria-expanded': String(on), title: text, onclick: (e) => { e.stopPropagation(); box.hidden = !box.hidden; b.setAttribute('aria-expanded', String(!box.hidden)); if (box.hidden) whyOpen.delete(k); else whyOpen.add(k); } });
  return el('div', { className: 'why' }, badge(r.verdict || r.status), b, box);
}
const ruleSort = ['ord', 1]; let ruleText = '', ruleMarket = 'all';
function ruleTable(title, pick) {
  const box = el('div'), head = el('div', { className: 'tools' }), rows = S.study.rules.map((r, ord) => ({ ...r, ord })), inp = el('input', { type: 'search', placeholder: 'Filter rules by name or text', 'aria-label': 'Filter rules', value: ruleText, size: 34 }), g = grow(S.rule); let all = null, failed = '';
  const of = (r) => (all ? (all.rules.get(r.id) || {})[period().name || ''] || {} : failed ? { n: r.n, mean: r.avg, win: r.win, worst: r.worst } : {}), hold = () => (all ? all.hold[period().name || ''] : {});
  const nums = NUMBERS.filter(([k]) => k !== 'end').map(([k, h, f, t]) => [k, h, (r) => of(r)[k], (r) => f(of(r)), 1, 0, 1, t]);
  nums.splice(1, 0, ['more', 'Against holding', (r) => (of(r).cagr == null ? null : of(r).cagr - hold().cagr), (r) => (of(r).cagr == null ? '' : pct(of(r).cagr - hold().cagr)), 1, 0, 1, `Yearly growth minus that of buying and holding ${S.sym}`]);
  const nOn = rows.filter((r) => marketFilter(r).on).length, both = nOn > 0 && nOn < rows.length, pickMarket = el('span', { className: 'seg', role: 'group', 'aria-label': 'Market filter' });
  const draw = () => { const only = both ? ruleMarket : 'all'; if (both) pickMarket.replaceChildren(...[['all', `All rules ${rows.length}`], ['with', `With a market filter ${nOn}`], ['without', `Without ${rows.length - nOn}`]].map(([k, t]) => el('button', { type: 'button', textContent: t, 'aria-pressed': String(only === k), onclick: () => { ruleMarket = k; draw(); } })));
    ruleText = inp.value; const w = ruleText.toLowerCase().split(/\s+/).filter(Boolean), hit = rows.filter((r) => { const t = `${r.id} ${r.name} ${r.round} ${r.status} ${r.verdict} ${r.buy_text} ${r.sell_text} ${marketFilter(r).text}`.toLowerCase(); return (only === 'all' || marketFilter(r).on === (only === 'with')) && w.every((x) => t.includes(x)); }), h = hold();
    head.replaceChildren(...(failed ? [] : [years(g, () => { stats(); draw(); })]), el('span', { textContent: all ? `Buy and hold ${S.sym}: ${yearly(h)}, largest drop ${pct(h.dd)}${h.sharpe == null ? '' : `, Sharpe ${num('sharpe')(h)}`}` : failed || 'Working out the numbers...' }), ...(rows.some((r) => r.finding || (r.missed || []).length) ? [el('label', {}, el('input', { type: 'checkbox', checked: whyAll, onchange: (e) => { whyAll = e.target.checked; if (!whyAll) whyOpen.clear(); draw(); } }), 'Show every reason')] : []));
    box.replaceChildren(sortable([['ord', 'Order', (r) => r.ord, (r) => String(r.ord + 1), 1], ['name', 'Rule', (r) => r.name.toLowerCase(), (r) => el('b', { textContent: r.name, style: 'font-weight:600' }), 0, 1], ['round', 'Round', (r) => r.round, (r) => String(r.round ?? ''), 0, typeof rows[0].round === 'string'],
      ['filter', 'Market filter', (r) => (marketFilter(r).on ? '0' : '1') + marketFilter(r).text, (r) => el('span', { className: 'mfilter' + (marketFilter(r).on ? ' on' : ''), textContent: marketFilter(r).text })], ['verdict', 'Verdict', (r) => r.verdict || r.status, verdict], ...nums], hit, ruleSort, pick, draw, (r) => r.id === S.rule.id)); };
  inp.oninput = draw; draw(); dialog(title, el('div', { className: 'tools' }, inp, ...(both ? [pickMarket] : []), el('span', { className: 'mute', textContent: `After costs, ${S.sym} only. ${rows.length > 9 ? `With ${rows.length} rules side by side, the best numbers are partly luck: ` : 'These are not the test result: '}the verdict says whether a rule passed.` })), criteria(), head, box); inp.focus();
  allNumbers().then((x) => { all = x; }, (e) => { failed = `Only the basic numbers, all years${S.study.symbols.length > 1 ? ' and stocks' : ''} (${e.message})`; }).then(draw);
}

function swatch(kind) { const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('width', 16); s.setAttribute('height', 12); s.setAttribute('aria-hidden', 'true');
  const [d, a] = { up: ['M5 1h6v10h-6z', { fill: 'var(--cup)', stroke: 'var(--cul)' }], down: ['M5 1h6v10h-6z', { fill: 'var(--cdn)', stroke: 'var(--cdn)' }], buy: ['M8 1l6 10h-12z', { fill: 'var(--buy)' }], sell: ['M8 11l6 -10h-12z', { fill: 'var(--sell)' }], stop: ['M0 6h16', { stroke: 'var(--stop)', 'stroke-width': 2, 'stroke-dasharray': '4 3' }], note: ['M4 0v12M4 0l10 3.5l-10 3.5', { stroke: 'var(--pen)', fill: 'var(--pen)' }], pass: ['M8 2l5 8h-10z', { stroke: 'var(--mute)', fill: 'none', 'stroke-width': 1.5 }], other: ['M8 1l6 10h-12z', { stroke: 'var(--buy)', fill: 'none', 'stroke-width': 1.5 }], held: ['M0 2h16v10h-16z', { fill: 'var(--hold)' }], oheld: ['M0 6h16', { stroke: 'var(--ink)', 'stroke-width': 1.5, 'stroke-dasharray': '4 3' }] }[kind];
  p.setAttribute('d', d); for (const k in a) p.setAttribute(k, a[k]); s.append(p); return s; }
/** Price bar colours, kept in this browser: green and red, plain, or the reader's own two. */
const BARS = { mode: 'color', up: '#1fa67a', down: '#c8323e', ...store.get('sr_bars', {}) };
function paintBars() { const r = document.querySelector('.sr'), own = BARS.mode === 'own'; r.dataset.bars = BARS.mode; for (const [k, v] of [['--cup', BARS.up], ['--cdn', BARS.down]]) { if (own) r.style.setProperty(k, v); else r.style.removeProperty(k); } if (chart) chart.draw(); }
function barTools() {
  const set = (ch) => { Object.assign(BARS, ch); store.set('sr_bars', BARS); paintBars(); }, pick = (k, t) => el('input', { type: 'color', value: BARS[k], 'aria-label': t, title: t, oninput: (e) => set({ [k]: e.target.value }) });
  return [el('label', { title: 'Up: closed above its own open. Down: closed below it. After a gap, an up bar can still end lower than the one before.' }, 'Bars', el('select', { 'aria-label': 'Colours of the price bars', onchange: (e) => { set({ mode: e.target.value }); tools(); } }, ...[['color', 'Green and red'], ['plain', 'White and grey'], ['own', 'My colours']].map(([v, t]) => el('option', { value: v, textContent: t, selected: BARS.mode === v })))),
    ...(BARS.mode === 'own' ? [pick('up', 'Colour of up bars'), pick('down', 'Colour of down bars')] : []), key('up', S.study && minutes(S.study) ? 'Up bar' : 'Up day'), key('down', S.study && minutes(S.study) ? 'Down bar' : 'Down day')];
}
const key = (k, t) => el('span', { className: 'key' }, swatch(k), t);
function tools() {
  const D = chart.d.dates, all = () => chart.range(0, D.length), b = (t, f, l) => el('button', { type: 'button', textContent: t, onclick: f, 'aria-label': l || t }), lines = S.study.chart_lines || [];
  $('ctools').replaceChildren(b('\u2212', () => chart.zoom(1.5), 'Zoom out'), b('+', () => chart.zoom(1 / 1.5), 'Zoom in'), ...(minutes(S.study) ? [b('1 day', () => chart.near(Math.round(390 / minutes(S.study)) + 2)), b('1 week', () => chart.near(5 * Math.round(390 / minutes(S.study)))), b('All days', () => chart.glide(0, D.length))] : [b('All years', () => chart.glide(0, D.length))]), ...(S.study.adr_days ? [el('label', {}, 'ADR band', el('select', { 'aria-label': 'ADR band around an EMA', title: `How far price is stretched from the EMA, in average daily ranges (${S.study.adr_days} days). Blue: where the rule buys. Orange: where it sells.`, onchange: (e) => { S.band = e.target.value; store.set('sr_band', S.band); overlay(); } }, ...[['rule', "The rule's EMA"], ...lines.filter((l) => l.startsWith('EMA')).map((l) => [l.slice(3), `${l.slice(3)} EMA`]), ['off', 'Off']].map(([v, t]) => el('option', { value: v, textContent: t, selected: String(S.band) === v }))))] : []), ...lines.map((l) => el('label', {}, el('input', { type: 'checkbox', checked: S.show.has(l), onchange: (e) => { if (e.target.checked) S.show.add(l); else S.show.delete(l); overlay(); } }), name(l))), ...barTools(),
    key('buy', 'Buy'), key('sell', 'Sell'), ...(S.rule.trades.some((t) => t.stop_price != null) ? [key('stop', 'Stop')] : []), ...(OWNER || S.notes.length ? [key('note', OWNER ? 'Your note' : 'Discussion')] : []), key('held', 'How much is held'), ...(S.rule.passed.length ? [key('pass', 'Passed on')] : []), ...(S.other ? [key('other', 'Compared rule'), key('oheld', 'Held by it')] : []));
  const yr = [...new Set(S.rule.trades.map((t) => t.entry_date.slice(0, 4)))].sort(), sel = (k, lab, os, after) => el('select', { 'aria-label': lab, onchange: (e) => { F[k] = e.target.value; if (after) after(); table(); if (S.view === 'trades') view(); } }, ...os.map(([v, t]) => el('option', { value: v, textContent: t, selected: F[k] === v })));
  if (F.year && !yr.includes(F.year)) F.year = '';
  $('ttools').replaceChildren(...(yr.length < 2 ? [] : [sel('year', 'Year', [['', 'All years'], ...yr.map((y) => [y, y])], () => (F.year ? chart.years(F.year + '-01-01', F.year + '-12-31') : all()))]), sel('result', 'Result', [['', 'Won and lost'], ['won', 'Won'], ['lost', 'Lost'], ['stop', 'Stopped out'], ['open', 'Still open']]),
    ...(!OWNER ? [] : [sel('note', 'Notes', [['', 'With or without notes'], ['any', 'With a note or verdict'], ...TAGS.map((t) => [t, 'Marked ' + t])])]), ...(S.study.symbols.length > 1 ? [el('label', {}, el('input', { type: 'checkbox', checked: F.all, onchange: (e) => { F.all = e.target.checked; table(); if (S.view === 'trades') view(); } }), 'All stocks')] : []),
    el('span', { id: 'tcount' }), el('span', { className: 'mute', textContent: 'Left / right arrow: previous or next trade.' + (OWNER ? ' N: write a note. 1, 2, 3: Good, Bad, Missed.' : '') }));
}
function overlay() {
  const m = ruleMeta(S.rule.id), notes = new Set([...threads().values()].filter((t) => t.at.study_id === S.study.id && t.at.rule_id === S.rule.id && t.at.symbol === S.sym && (t.at.scope === 'day' || t.at.scope === 'trade') && (t.msgs.length || t.tag)).map((t) => t.at.date));
  chart.setOverlay({ trades: symTrades(), passed: S.rule.passed.filter((p) => p.symbol === S.sym), steps: steps(S.rule, S.sym), other: S.other && { trades: S.other.trades.filter((t) => t.symbol === S.sym), steps: steps(S.other, S.sym) }, notes, periods: S.study.periods || [], show: S.show, band: band(), label: `${S.sym} ${barName(minutes(S.study))} prices with the trades of ${m.name}. The table below lists the same trades.` });
}
let shown = []; const MANY = 1000;
function table() {
  const th = threads(), tk = (t) => th.get(keyOf(at('trade', { symbol: t.symbol, date: t.entry_date })));
  shown = S.rule.trades.filter((t) => { const n = tk(t); return (F.all || t.symbol === S.sym) && (!F.year || t.entry_date.startsWith(F.year)) && (!F.result || (F.result === 'won' ? t.net_return > 0 : F.result === 'lost' ? t.net_return <= 0 : t.exit_kind === F.result)) && (!F.note || (n && (F.note === 'any' ? n.msgs.length || n.tag : n.tag === F.note))); });
  const note = (t) => { const n = tk(t); const mine = n ? n.msgs.filter((m) => m.author === 'owner').pop() : null; return n ? [n.tag, mine ? mine.text : ''].filter(Boolean).join(': ') : ''; }, avg = shown.length ? shown.reduce((s, t) => s + t.net_return, 0) / shown.length : 0;
  $('tcount').textContent = shown.length ? `${shown.length.toLocaleString('en-US')} trades, ${shown.filter((t) => t.net_return > 0).length.toLocaleString('en-US')} won, average ${pct(avg, 2)}${shown.length > MANY ? `. The first ${MANY} are listed; choose a stock to see its own.` : ''}` : '';
  const top = $('tbl').scrollTop, dec = minutes(S.study) ? 2 : 1, w = words(S.rule.trades[0] || { side: 'long' });
  $('tbl').replaceChildren(S.rule.trades.length ? sortable([['entry_date', w[0] === 'Short' ? 'Shorted' : 'Bought', (t) => t.entry_date, (t) => day(t.entry_date) + (t.side === 'trim' ? ' (trim)' : '')], ...(F.all ? [['symbol', 'Stock', (t) => t.symbol, (t) => t.symbol]] : []), ['net_return', 'Result', (t) => t.net_return, (t) => pct(t.net_return, dec), 1], ...[['worst_dip', 'Worst dip'], ['best_gain', 'Best gain']].filter(([k]) => S.rule.trades.some((t) => t[k] != null)).map(([k, h]) => [k, h, (t) => t[k], (t) => (t[k] == null ? '' : pct(t[k], dec)), 1]), minutes(S.study) ? ['days', 'Held', (t) => (t.exit_date ? (t.days || 0) * 1e4 + Date.parse(t.exit_date.replace(' ', 'T')) / 6e4 - Date.parse(t.entry_date.replace(' ', 'T')) / 6e4 : 1e9), lasted, 1] : ['days', 'Days', (t) => t.days, (t) => String(t.days ?? ''), 1],
    ['exit_date', w[0] === 'Short' ? 'Covered' : 'Sold', (t) => t.exit_date || '9999', (t) => (t.exit_date ? day(t.exit_date) : 'still open')], ['exit_why', w[0] === 'Short' ? 'Why covered' : 'Why sold', (t) => t.exit_why, (t) => t.exit_why || '', 0, 1], ['period', 'Period', (t) => t.period, (t) => t.period || ''], ...(!OWNER && !shown.some(note) ? [] : [['note', OWNER ? 'Your note' : 'Discussion', (t) => note(t) || null, (t) => { const x = note(t); return x ? el('span', { className: 'pen', textContent: x.length > 60 ? x.slice(0, 60) + '...' : x }) : ''; }, 0, 1]])],
  shown, F.sort, openTrade, table, (t) => t === S.trade, MANY) : el('p', { className: 'pad mute', textContent: wordsOnly() ? 'No list of trades for this rule. Its result is under "What the test found".' : 'This rule moves in steps, so it has no separate trades. The strip under the chart shows how much it held' + (OWNER ? '; click any day to leave a note.' : '.') }));
  $('tbl').scrollTop = top;
}

const fmt = (v) => (typeof v === 'number' ? (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(2)) : v == null ? '' : String(v));
const kv = (...p) => el('dl', { className: 'kv' }, ...p.filter((x) => x && x[1] != null && x[1] !== '').flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
function values(a, b, w) { a = a || {}; b = b || {}; const ks = [...new Set([...Object.keys(a), ...Object.keys(b)])], two = Object.keys(b).length > 0; if (!ks.length) return null;
  return el('table', { className: 'vals' }, el('thead', {}, el('tr', {}, el('th', { textContent: minutes(S.study) ? 'Numbers at that time' : 'Numbers that day' }), el('th', { className: 'r', textContent: 'At the ' + w[0].toLowerCase() }), two ? el('th', { className: 'r', textContent: 'At the ' + w[1].toLowerCase() }) : null)),
    el('tbody', {}, ...ks.map((k) => el('tr', {}, el('td', { textContent: (S.study.value_labels || {})[k] || VALUE[k] || k }), el('td', { className: 'r', textContent: fmt(a[k]) }), two ? el('td', { className: 'r', textContent: fmt(b[k]) }) : null)))); }
function periodNote(name, what = 'trade') { const p = (S.study.periods || []).find((x) => x.name === name);
  return el('p', { className: 'warn', textContent: p ? `Period "${name}": ${p.note || 'part of the test'}. An idea taken from this ${what} needs new data before it counts as proven.` : 'The study did not record whether this period was used for testing. Treat an idea from this ' + what + ' as unproven.' }); }
function side(gone) {
  painters = []; if (mini) mini.destroy(); mini = null; const s = $('side'), t = S.trade, sec = (h, ...k) => (!OWNER && /^Notes/.test(h || '') && !k[0] ? null : el('section', {}, h ? el('h2', { textContent: h }) : null, ...k)), put = (...k) => s.replaceChildren(...k.filter(Boolean)), wide = () => sec('Notes on this rule, all trades', threadBox(at('rule'), 'What should this rule do differently on every trade?')); s.scrollTop = 0;
  if (t || gone) {
    const a = at('trade', { symbol: S.sym, date: t ? t.entry_date : gone });
    if (!t) return put(sec(`Trade bought ${day(gone)}`, el('p', { className: 'warn', textContent: 'This trade is no longer in this version of the study. Your notes on it are kept.' })), sec('Notes', threadBox(a, 'Add to this note')));
    const w = words(t), past = { Buy: 'bought', Sell: 'sold', Trim: 'trimmed', Refill: 'refilled', Short: 'shorted', Cover: 'covered' }, i = chart.ix.get(t.entry_date), off = i == null || t.entry_price < chart.d.low[i] * 0.995 || t.entry_price > chart.d.high[i] * 1.005;
    const other = t.other_exits ? el('details', {}, el('summary', { textContent: 'Same trade with other exits' }), kv(...Object.entries(t.other_exits))) : null;
    return put(sec(null, el('h2', { textContent: `${t.symbol}, ${t.exit_date ? span(t.entry_date, t.exit_date) : `${day(t.entry_date)} to now`}` }), el('div', { className: 'big' + (t.net_return < 0 ? ' neg' : ''), textContent: pct(t.net_return, 2) }), el('p', { className: 'mute', textContent: `after costs, ${minutes(S.study) ? `held ${lasted(t)}. New York time` : `${t.days} trading day${t.days === 1 ? '' : 's'}`}${t.size == null ? ', size varies' : t.size !== 1 ? `, on ${t.size}x of the account` : ''}` }), OWNER ? el('div', { style: 'margin-top:8px' }, tagBox(a)) : null),
      ...(off ? [el('p', { className: 'warn', textContent: 'The buy price is outside the range of its bar on this chart, so the study used other prices. Trust the numbers here, not the marker height.' })] : []),
      sec(`Why it ${past[w[0]]}`, el('p', { textContent: t.entry_why }), kv(['Price', usd(t.entry_price)], ['Market filter', marketFilter(ruleMeta(S.rule.id)).text], ['Stop', t.stop_price == null ? 'none' : `${usd(t.stop_price)} (${pct(t.stop_price / t.entry_price - 1)})`], ...(t.marks || []).map(([n, v]) => [n, `${usd(v)} (${pct(v / t.entry_price - 1)})`]))),
      sec(t.exit_date ? `Why it ${past[w[1]]}` : 'Still open', el('p', { textContent: t.exit_why }), kv(['Price', usd(t.exit_price)], ['Worst dip on the way', t.worst_dip == null ? null : pct(t.worst_dip)], ['Best gain on the way', t.best_gain == null ? null : pct(t.best_gain)]), periodNote(t.period)),
      sec('Notes on this trade', threadBox(a, 'What do you think of this trade?')), wide(), sec(null, values(t.entry_values, t.exit_values, w), other));
  }
  if (S.date) { const i = chart.ix.get(S.date), a = at('day', { symbol: S.sym, date: S.date }), D = chart.d, p = S.rule.passed.find((x) => x.symbol === S.sym && x.date === S.date), per = (S.study.periods || []).find((x) => x.start <= S.date && S.date.slice(0, 10) <= x.end), on = symTrades().find((x) => x.entry_date <= S.date && (!x.exit_date || x.exit_date >= S.date));
    put(sec(`${S.sym}, ${day(S.date)}`, i == null ? el('p', { className: 'mute', textContent: 'No prices here.' }) : kv(['Open', usd(D.open[i])], ['High', usd(D.high[i])], ['Low', usd(D.low[i])], ['Close', usd(D.close[i])], ['Held', Math.round(chart.held(steps(S.rule, S.sym), S.date) * 100) + '%']), on ? el('p', {}, el('a', { href: link(S.study.id, S.rule.id, S.sym, 'trade', on.entry_date), textContent: `Open the trade from ${day(on.entry_date)}` })) : null, OWNER ? el('div', { style: 'margin-top:8px' }, tagBox(a)) : null),
      ...(p ? [sec('The rule looked and passed', el('p', { textContent: p.why }), kv(['If bought anyway', p.ret == null ? 'could not have bought' : pct(p.ret)]))] : []), sec('Notes', threadBox(a, 'What did you see on this day?'), periodNote(per && per.name, 'day')), wide());
    if (OWNER && !drafts[keyOf(a)]) s.querySelector('textarea').focus({ preventScroll: true }); return undefined; }
  const m = ruleMeta(S.rule.id), st = m.stats || {}, P = (x, n) => (x == null ? null : pct(x, n));
  const mb = el('button', { type: 'button', className: 'mini', 'aria-label': 'Open the growth chart', onclick: () => toView('growth') }), g = grow(S.rule), ga = summary(g.rule), gb = summary(g.hold);
  const about = sec('About the study', el('p', { className: 'mute', textContent: `${S.study.idea || ''} ${S.study.verdict || ''}. Costs: ${S.study.costs || 'not recorded'}. Fills: ${S.study.fills || 'not recorded'}.` }), S.study.standard_note ? el('p', { className: 'warn', textContent: S.study.standard_note }) : null, S.study.tries ? el('p', {}, `Versions tried so far, failed ones included: ${S.study.tries}. `, el('a', { href: '#/standard', textContent: 'How a rule passes' })) : null);
  put(sec(m.name, el('p', { className: 'mute', textContent: `Pick a trade in the table or on the chart, or click any ${minutes(S.study) ? 'bar' : 'day'}${OWNER ? ' to leave a note there' : ''}.` })),
    wordsOnly() ? null : sec(`Growth of $1 in ${S.sym}, ${yrs(g.dates[0], g.dates[g.dates.length - 1])}`, mb, el('table', { className: 'vals' }, el('thead', {}, el('tr', {}, el('th', { textContent: '' }), el('th', { className: 'r', textContent: ga.cagr == null ? 'In all' : 'A year' }), el('th', { className: 'r', textContent: 'Largest drop' }))), el('tbody', {}, ...[['This rule', ga, 'buy'], ['Buy and hold', gb, 'ind1']].map(([h, x, col]) => el('tr', {}, el('td', {}, el('i', { className: 'dot', style: `background:var(--${col})` }), h), el('td', { className: 'r', textContent: pct(x.cagr == null ? x.end - 1 : x.cagr) }), el('td', { className: 'r', textContent: pct(x.dd) })))))), ...(m.finding ? [sec('What the test found', el('p', { textContent: m.finding }))] : []),
    ...(m.stats && (st.cagr != null || st.mean != null) ? [sec((S.study.periods || []).some((x) => x.name === 'judged') ? `Test result, ${(S.study.periods.find((x) => x.name === 'judged')).start.slice(0, 4)} on` : 'Test result', kv(['Verdict', m.verdict], ['Made money', st.cagr == null ? null : `${st.cagr > 0 ? 'Yes' : 'No'}, ${P(st.cagr)} a year`], ['Beat holding SPY', st.spy_cagr == null ? null : `${st.cagr > st.spy_cagr ? 'Yes' : 'No'}, SPY made ${P(st.spy_cagr)} a year`], ['Better than SPY for the risk', st.spy_sharpe == null ? null : `${st.sharpe > st.spy_sharpe ? 'Yes' : 'No'}, Sharpe ${st.sharpe.toFixed(2)} against ${st.spy_sharpe.toFixed(2)}`], ['Trades', st.n], ['Average trade', P(st.mean, 2)], ['Against similar trades', P(st.edge, 2)], ['Won', st.win == null ? null : Math.round(st.win * 100) + '%'], ['Yearly return', st.spy_cagr == null ? P(st.cagr) : null], ['Holding the same stocks, yearly', P(st.hold_cagr)], ['Same exposure, no timing', P(st.matched_cagr)], ['Sharpe', st.sharpe == null ? null : st.sharpe.toFixed(2)], ['Sharpe of holding the same stocks', st.hold_sharpe == null ? null : st.hold_sharpe.toFixed(2)], ['Largest drop', P(st.dd)], ['p-value (lower is better)', st.p == null ? null : st.p.toFixed(3)]))] : m.status === 'exploration' ? [el('p', { className: 'warn', textContent: 'Exploration only: looked at while choosing rules, never judged.' })] : []),
    sec('Notes on this rule', threadBox(at('rule'), 'What should this rule do differently?')), ...[...threads().values()].filter((x) => x.at.study_id === S.study.id && x.at.scope === 'rule' && x.at.rule_id === S.rule.id && x.at.symbol).map((x) => sec(`Notes on ${x.at.symbol} ${x.at.date}`, threadBox(x.at, 'Reply'))),
    about, sec('Notes on the whole study', ...[...threads().values()].filter((x) => x.at.study_id === S.study.id && x.at.scope === 'study' && x.at.date).map((x) => threadBox(x.at, 'Reply')), threadBox(at('study', { rule_id: '' }), 'What do you think of the study?')));
  if (!wordsOnly()) (mini = new Mini(mb)).set([{ vals: g.hold, col: 'ind1', w: 1.4 }, ...['spy', 'qqq'].map((k) => S.mk && mark(S.mk, k, g.dates)).filter(Boolean), { vals: g.rule, col: 'buy', w: 2.2 }], 'Growth of the rule against buy and hold, SPY and QQQ');
  return undefined;
}
function step(n) { if (!shown.length) return; const i = shown.indexOf(S.trade); openTrade(shown[i < 0 ? (n > 0 ? 0 : shown.length - 1) : Math.min(Math.max(i + n, 0), shown.length - 1)]); }

// ------------------------------------------------------------------ start, address, keys, live updates
async function extra(which, rest = []) {
  const me = ++token; closeMap(); if (chart) chart.destroy(); if (plot) plot.destroy(); chart = plot = null; S.study = null; cls(false); painters = []; $('crumbs').replaceChildren(); document.title = { setup: 'Set up', standard: 'Our standard', paper: 'Paper tests', compare: 'Compare rules' }[which] || 'Add an idea';
  const ctx = { sortable, badge, el, api, S, WEB, OWNER, USER, REPO, threads, threadBox, painters, save, when, link, go, store, fail, badges, reloadNotes, reload: load, q, scores: getScores, published: () => (WEB ? OWNER : S.published) };
  if (!WEB && which === 'new-idea') { try { S.published = (await api('setup')).published; } catch (e) { /* the page works without it */ } }
  const page = which === 'setup' ? await setupPage(ctx) : which === 'standard' ? standardPage(ctx) : which === 'paper' ? await paperPage(ctx) : which === 'compare' ? await comparePage(ctx, rest, JSON.stringify(S.versions)) : ideasPage(ctx); if (me === token) { plot = page.plot || null; $('app').replaceChildren(page); badges(); } else if (page.plot) page.plot.destroy();
}
async function route() {
  const p = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  closeMap(); showPicks({ el, store, go });
  try { if (p[0] === 'compare') await extra('compare', p.slice(1)); else if (p[0] === 'new-idea' || p[0] === 'standard' || (['setup', 'paper'].includes(p[0]) && !WEB)) await extra(p[0]); else if (p[0]) await openStudy(...p); else { token++; if (chart) chart.destroy(); if (plot) plot.destroy(); chart = plot = null; S.study = null; home(); badges(); } } catch (e) { fail(e); if (!chart && p[0]) notice(`Could not open this: ${e.message}`, '#/'); }
}
async function load() { const j = await api('list'); Object.assign(S, { studies: j.studies, notes: j.notes, versions: j.versions, errors: j.errors, watching: j.watching, agent: j.agent || {}, suggested: j.suggested || 0, published: WEB || !!j.published, standard: j.standard || null, off: false }); lastNote = j.last_note; }
let tick = 0;
async function poll() {
  if (document.hidden && tick++ % 6) return;
  try { const j = await api('poll'), w = j.watching !== S.watching || S.off || JSON.stringify(j.agent || {}) !== JSON.stringify(S.agent) || (j.suggested || 0) !== S.suggested; S.watching = j.watching; S.agent = j.agent || {}; S.suggested = j.suggested || 0; S.errors = j.errors; S.off = false;
    if (JSON.stringify(j.versions) !== JSON.stringify(S.versions)) { await load(); await route(); } else if (j.last_note !== lastNote) await reloadNotes(); else if (w) { badges(); painters.forEach((f) => f()); } } catch (e) { fail(e); }
}
addEventListener('hashchange', route);
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || $('dlg').open || !S.study || !chart || /TEXTAREA|INPUT|SELECT/.test(e.target.tagName)) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); }
  else if (!OWNER) return;
  else if (e.key.toLowerCase() === 'n') { const t = document.querySelector('#side textarea'); if (t) { e.preventDefault(); t.focus(); t.scrollIntoView({ block: 'nearest' }); } }
  else if ('123'.includes(e.key) && (S.trade || S.date)) { const b = document.querySelectorAll('#side .seg button')[e.key - 1]; if (b) b.click(); }
});
$('newb').onclick = () => go('#/new-idea'); if (!WEB) { $('setupb').onclick = () => go('#/setup'); $('paperb').onclick = () => go('#/paper'); }
if (WEB && location.search === '?new-idea') { history.replaceState(null, '', '/studies#/new-idea'); }
$('inboxb').onclick = () => dialog('Your notes', el('div', { style: 'padding-top:12px' }, ...threadList()));
$('dlgx').onclick = () => $('dlg').close();
if (!WEB) $('theme').onclick = () => { const r = document.documentElement, dark = r.dataset.theme ? r.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; r.dataset.theme = dark ? 'light' : 'dark'; try { localStorage.setItem('sr_theme', r.dataset.theme); } catch (e) { /* storage blocked */ } if (chart) chart.draw(); if (plot) plot.draw(); if (mini) mini.draw(); };
document.addEventListener('s7:theme', () => { if (plot) plot.draw(); if (mini) mini.draw(); });
paintBars();
if (store.get('sr_base', 'spy') === 'qqq') BASE.k = 'qqq';
startPicks({ el, store, go }, ROOT);
load().then(() => { if (!WEB && !S.studies.length && !location.hash) location.hash = '#/setup'; return route(); }).catch( (e) => { fail(e); $('app').replaceChildren(el('p', { className: 'pad', textContent: `Could not load the studies: ${e.message}` })); }).then(() => setInterval(poll, WEB ? (OWNER ? 15000 : 300000) : 4000));
