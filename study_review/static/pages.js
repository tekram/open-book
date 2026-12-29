// The pages beside the studies: the list of all rules, adding an idea, paper tests, the standard, and setting up prices and the coding agent.
import { BASE, NAME, discover, more, pickButton } from './compare.js';

const EX = ['Buy QQQ when it closes 1.5 average daily ranges below its 20 EMA. Sell when it is back at the 20 EMA. Stop 3% under the buy.',
  'NVDA, AMD and TSLA: buy a close at a new 50-day high when the stock is above its 200-day average. Sell the first close under the 20 EMA.',
  'SPY: buy after three red days in a row, sell on the first green close. Skip it when SPY is under its 200-day average.'];
const STATE = { new: ['Waiting', ''], Working: ['Being tested', 'pen'], 'Needs you': ['Question for you', 'pen'], Done: ['Ready', 'done'] };

/** ctx = what app.js shares: el, api, S, WEB, OWNER, USER, threads, threadBox, painters, save, when, link, go, store, fail, badges */
export function ideasPage(ctx) {
  const { el, api, S, WEB, OWNER, USER, threads, threadBox, painters, save, when, link, store, REPO } = ctx, ask = OWNER ? 'Save the idea' : 'Send the idea';
  const ta = el('textarea', { id: 'idea', rows: 5, maxLength: OWNER ? 20000 : 1500, 'aria-label': 'Your idea', placeholder: 'Which stocks, when to buy, when to sell, and where the stop goes. Plain words are fine.', value: store.get('sr_idea', '') });
  const say = el('p', { className: 'mute', role: 'status' }), btn = el('button', { type: 'button', className: 'go', textContent: ask }), mail = el('input', { type: 'checkbox', checked: true }), list = el('div'), queue = el('div');
  ta.oninput = () => store.set('sr_idea', ta.value);
  const clear = () => { ta.value = ''; store.set('sr_idea', ''); };
  btn.onclick = async () => { const text = ta.value.trim(); if (text.length < 15) { say.textContent = 'Write a little more: which stock, when to buy and when to sell.'; ta.focus(); return; }
    if (!OWNER && !USER) { store.set('sr_idea', text); location.href = '/login?next=' + encodeURIComponent('/studies?new-idea'); return; }
    btn.disabled = true;
    try { if (OWNER) { await save({ study_id: 'ideas', scope: 'idea', rule_id: 'i' + Date.now().toString(36), symbol: '', date: '' }, { text }); say.textContent = next(); } else { await api('suggest', { text, email_me: mail.checked }); say.textContent = 'Sent. We read every idea before it is tested.'; await mine(); } clear(); }
    catch (e) { say.textContent = `Not sent: ${e.message}. Your text is still here.`; } finally { btn.disabled = false; } };
  const next = () => (S.agent.auto ? `Saved. ${S.agent.name} starts on it in about a minute${WEB ? ', as long as your computer is on' : ''}.` : S.watching ? 'Saved. Your open coding session sees it now.' : 'Saved. It waits until your coding agent is set up or you start a session.');
  const drawIdeas = () => { const ts = [...threads().values()].filter((t) => t.at.scope === 'idea').sort((a, b) => (a.at.rule_id < b.at.rule_id ? 1 : -1)), open = new Set([...list.querySelectorAll('details[open]')].map((d) => d.dataset.id));
    if (list.contains(document.activeElement)) return;          // never pull the box away while the owner types in it
    list.replaceChildren(...(ts.length ? ts.map((t) => { const first = t.msgs[0], [st, study] = (t.tag || '').split(':'), wait = t.msgs.length && t.msgs[t.msgs.length - 1].author === 'owner' && st !== 'Working', [word, c] = STATE[wait ? 'new' : st] || STATE.new, busy = S.agent.state === 'working' && st === 'Working';
      return el('details', { className: 'idea-row', 'data-id': t.at.rule_id, open: open.has(t.at.rule_id) || t.unread.length > 0 || st === 'Needs you' },
        el('summary', {}, el('span', { className: 'badge ' + c, textContent: st === 'Working' && !busy ? 'Started' : word }), el('span', { className: 'txt', textContent: first ? first.text : '' }), el('span', { className: 'mute', textContent: when(t.at.ts) })),
        study ? el('p', {}, el('a', { href: link(study), textContent: 'Open the finished study' })) : null, threadBox(t.at, 'Answer, or ask for a change')); }) : [el('p', { className: 'mute', textContent: 'No ideas yet. The first one you add shows up here with its progress.' })])); };
  const MINE = { new: 'Waiting to be read', testing: 'Being tested', ready: 'Ready', declined: 'Not picked' };
  async function mine() { const j = await api('mine'); list.replaceChildren(...(j.ideas.length ? j.ideas.map((x) => el('div', { className: 'idea-row' }, el('p', {}, el('span', { className: 'badge ' + (x.state === 'ready' ? 'done' : ''), textContent: MINE[x.state] }), ' ', el('span', { className: 'mute', textContent: when(x.ts) })), el('p', { className: 'whole', textContent: x.text }), x.study ? el('a', { href: link(x.study), textContent: 'Open the finished study' }) : null)) : [el('p', { className: 'mute', textContent: 'Ideas you send show up here with their progress.' })])); }
  async function visitors() { const j = await api('suggestions'); S.suggested = j.ideas.length; ctx.badges();
    queue.replaceChildren(...(j.ideas.length ? [el('h2', { textContent: `Ideas from visitors (${j.ideas.length})` }), el('p', { className: 'mute', textContent: 'Nothing here runs until you approve it. The agent gets exactly the text in the box, so read it all and change what you like.' }),
      ...j.ideas.map((x) => { const t = el('textarea', { value: x.text, rows: 4, 'aria-label': 'Suggested idea' }), m = el('span', { className: 'mute', textContent: when(x.ts) });
        const act = (approve) => async (e) => { e.target.disabled = true; try { await api('decide', { id: x.id, approve, text: t.value }); await ctx.reloadNotes(); await visitors(); } catch (er) { m.textContent = `Not saved: ${er.message}`; e.target.disabled = false; } };
        return el('div', { className: 'idea-row' }, t, el('div', { className: 'row' }, el('button', { type: 'button', className: 'go', textContent: 'Approve and test', onclick: act(true) }), el('button', { type: 'button', textContent: 'Decline', onclick: act(false) }), m)); })] : [])); }
  if (OWNER) { drawIdeas(); painters.push(drawIdeas); if (WEB) visitors().catch(ctx.fail); } else if (USER) mine().catch(ctx.fail);
  const steps = OWNER ? ['Your coding agent writes the test and runs it on years of prices.', 'It judges the rule on days it never looked at while building it.', 'The finished study opens here, with every trade on the chart.'] : ['We read your idea. Not every one is picked.', 'Our coding agent tests it on years of prices and judges it on days it never saw.', 'The finished study is public on this page, pass or fail, without your name.'];
  return el('div', { className: 'home ideas' }, el('div', {}, el('h1', { textContent: 'What should we test?' }), el('p', { className: 'lead', textContent: 'Describe a trading rule in your own words.' }), ta,
    el('div', { className: 'row' }, btn, !OWNER && USER ? el('label', {}, mail, 'Email me when it is ready') : null, !OWNER && !USER ? el('span', { className: 'mute', textContent: 'You log in first, free, so you can follow it. Your text is kept.' }) : null), say,
    el('p', { className: 'mute', textContent: 'Or start from one of these:' }), ...EX.map((t) => el('button', { type: 'button', className: 'th', textContent: t, onclick: () => { ta.value = t; ta.oninput(); ta.focus(); } })), queue),
  el('div', {}, el('h2', { textContent: 'What happens next' }), el('ol', {}, ...steps.map((t) => el('li', { textContent: t }))), ctx.published() ? el('p', { className: 'warn', textContent: 'Finished studies are published on six7alpha.com/studies, where anyone can see them. So are your notes on them and the answers, except conversations you keep private. Ideas themselves stay private.' }) : null, OWNER || USER ? el('h2', { textContent: OWNER ? 'Your ideas' : 'Ideas you sent' }) : null, list,
    WEB && REPO ? el('p', {}, el('a', { href: REPO, textContent: 'Run this on your own computer' }), el('span', { className: 'mute', textContent: ': free and open source, with your own Claude or Codex.' })) : null));
}

export async function setupPage(ctx) {
  const { el, api, S } = ctx; let d = await api('setup'); S.published = d.published;
  const box = el('div', { className: 'home one setup' });
  const act = (label, busy, f, main) => { const say = el('span', { className: 'mute', role: 'status' }), b = el('button', { type: 'button', className: main ? 'go' : '', textContent: label }); b.onclick = async () => { b.disabled = true; say.className = 'mute'; say.textContent = busy; try { say.textContent = (await f()) || ''; } catch (e) { say.className = 'neg'; say.textContent = e.message; } finally { b.disabled = false; } }; return el('div', { className: 'row' }, b, say); };
  const keep = async (ch) => { d = await api('setup', { do: 'save', ...ch }); draw(); };
  const pick = (group, x, on, extra) => el('label', { className: 'pick' + (on ? ' on' : '') }, el('input', { type: 'radio', name: group, checked: on, disabled: x.found === false, onchange: () => keep({ [group]: x.id }).catch(ctx.fail) }), el('span', {}, el('b', { textContent: x.label }), extra ? el('span', { className: 'mute', textContent: extra }) : null));
  function draw() {
    const src = d.sources.find((x) => x.id === d.source), inputs = src.fields.map((f) => [f, el('input', { type: 'password', autocomplete: 'off', placeholder: f.saved ? 'Saved. Type to replace it' : '', 'aria-label': f.label })]);
    const dir = el('input', { type: 'text', value: d.csv_dir, size: 60, 'aria-label': 'Folder with the CSV files' }), cmd = el('input', { type: 'text', value: d.command, size: 60, placeholder: 'my-agent --stdin', 'aria-label': 'Command' }), max = el('input', { type: 'number', min: 1, max: 200, value: d.daily_max, 'aria-label': 'Most runs a day', onchange: () => keep({ daily_max: +max.value }).catch(ctx.fail) });
    const saveSrc = () => api('setup', { do: 'save', source: src.id, csv_dir: src.id === 'csv' ? dir.value : '', keys: Object.fromEntries(inputs.map(([f, i]) => [f.id, i.value.trim()])) });
    const chosen = d.agents.find((x) => x.id === d.agent);
    box.replaceChildren(el('div', {}, el('h1', { textContent: 'Set up' }), el('p', { className: 'lead', textContent: 'Everything here stays on this computer. Each step has a test, so you know it works before you go on.' }),
      el('section', {}, el('h2', { textContent: '1. Where prices come from' }), ...d.sources.map((x) => pick('source', x, x.id === d.source, x.help)), ...inputs.map(([f, i]) => el('label', { className: 'field' }, f.label, i)), src.id === 'csv' ? el('label', { className: 'field' }, 'Folder', dir) : null,
        act('Save and test', 'Fetching prices...', async () => { d = await saveSrc(); inputs.forEach(([, i]) => { i.value = ''; }); return (await api('setup', { do: 'test_prices' })).message; }, true)),
      el('section', {}, el('h2', { textContent: '2. Who does the testing' }), el('p', { className: 'mute', textContent: 'Your coding agent reads your notes and ideas, runs the tests and answers. It uses your own account with that agent.' }),
        ...d.agents.map((x) => pick('agent', x, x.id === d.agent, x.id === 'custom' ? 'Any program that reads its instructions from standard input.' : x.found ? 'Found on this computer.' : 'Not installed here.')), d.agent === 'custom' ? el('label', { className: 'field' }, 'Command', cmd) : null,
        chosen ? act('Test it', 'Asking it to say OK. This can take a minute...', async () => { if (d.agent === 'custom') d = await api('setup', { do: 'save', command: cmd.value }); return (await api('setup', { do: 'test_agent' })).message; }, true) : null,
        chosen ? el('label', { className: 'pick' }, el('input', { type: 'checkbox', checked: d.auto, onchange: (e) => keep({ auto: e.target.checked }).catch(ctx.fail) }), el('span', {}, el('b', { textContent: 'Start by itself when I leave a note or an idea' }), el('span', { className: 'mute', textContent: 'It waits until you stop writing for a moment, then runs in the background. It can write and run test scripts on this computer, so give it only ideas you wrote or read yourself.' }))) : null,
        chosen && d.auto ? el('label', { className: 'field' }, 'Most runs a day', max, el('span', { className: 'mute', textContent: `${d.runs_today} today` })) : null,
        el('details', {}, el('summary', { textContent: 'I would rather start it myself' }), el('p', { className: 'mute', textContent: `Open your agent in ${d.folder} and paste this:` }), el('pre', { textContent: d.by_hand }), act('Copy', '', async () => { await navigator.clipboard.writeText(d.by_hand); return 'Copied'; }))),
      el('section', {}, el('h2', { textContent: '3. Try it' }), d.example ? el('p', {}, el('a', { href: ctx.link('example_qqq_dip'), textContent: 'Open the example study' }), ', click a trade and leave a note. Or ', el('a', { href: '#/new-idea', textContent: 'add your own idea' }), '.') : act('Build the example study', 'Fetching prices and testing two rules...', async () => { const r = await api('setup', { do: 'example' }); await ctx.reload(); ctx.go(ctx.link(r.study)); return r.message; }, true)),
      (() => { const url = el('input', { type: 'url', value: d.paper_url || '', size: 60, placeholder: 'https://', 'aria-label': 'Address of a paper test list' });
        return el('section', {}, el('h2', { textContent: 'Paper tests from somewhere else' }), el('p', { className: 'mute', textContent: 'Optional. The address of a list of paper tests, shown next to your own. Example, the tests of six7alpha.com: https://www.six7alpha.com/api/lab/paper-tests' }), el('label', { className: 'field' }, 'Address', url),
          act('Save', 'Saving...', async () => { d = await api('setup', { do: 'save', paper_url: url.value.trim() }); return 'Saved'; })); })(),
      d.fresh ? el('section', {}, el('h2', { textContent: 'Start from scratch' }), el('p', { className: 'mute', textContent: 'Clears every study, note and idea. Your settings and keys stay. The old files move to data/old, so you can still get them back.' }), (() => { const ok = el('input', { type: 'text', 'aria-label': 'Type start fresh to confirm', placeholder: 'Type: start fresh' });
        return el('div', {}, el('label', { className: 'field' }, ok), act('Clear everything', 'Clearing...', async () => { const r = await api('setup', { do: 'fresh', sure: ok.value.trim().toLowerCase() }); ok.value = ''; await ctx.reload(); d = await api('setup'); draw(); return r.message; })); })(),
        d.starter.length ? act('Add the studies that came with Open Book', 'Loading...', async () => { const r = await api('setup', { do: 'starter' }); await ctx.reload(); d = await api('setup'); draw(); return r.message; }) : null) : null));
  }
  draw(); return box;
}

/** Rules that keep running on new days: the owner's own, and those of a website named on the Set up page. */
export async function paperPage(ctx) {
  const { el, api, sortable, go } = ctx, d = await api('paper'), sort = ['status', 1], box = el('div');
  const p = (v, n = 1) => { if (v == null) return ''; const x = +(v * 100).toFixed(n); return (x > 0 ? '+' : x < 0 ? '\u2212' : '') + Math.abs(x).toFixed(n) + '%'; };
  const order = ['passed', 'failed', 'ready', 'changed', 'silent', 'running', 'waiting', 'none', 'stopped'], tone = { passed: 'good', running: 'good', ready: 'good', failed: 'fail', changed: 'fail', silent: 'fail' };
  const open = (t) => { if (!t.url) return; if (t.url.startsWith('#/')) go(t.url); else window.open(t.url, '_blank', 'noopener'); };
  const name = (t) => el('div', {}, t.url ? el('a', { href: t.url, textContent: t.name, style: 'font-weight:600', onclick: (e) => e.stopPropagation(), ...(t.url.startsWith('#/') ? {} : { target: '_blank', rel: 'noopener' }) }) : el('b', { textContent: t.name }), el('div', { className: 'idea', textContent: [t.note, t.since && `since ${t.since}`].filter(Boolean).join(', ') }));
  const cols = [['name', 'Test', (t) => t.name.toLowerCase(), name, 0, 1], ['status', 'Status', (t) => order.indexOf(t.status), (t) => el('span', { className: 'badge ' + (tone[t.status] || ''), title: t.updated ? `Last update ${t.updated}` : '', textContent: t.status_label || t.status || '' })],
    ['ret', 'Account', (t) => t.ret, (t) => p(t.ret), 1, 0, 1, 'What the paper account made since the start'], ['bench', 'SPY', (t) => t.bench, (t) => p(t.bench) + (t.bench != null && t.bench_name && t.bench_name !== 'SPY' ? ` (${t.bench_name})` : ''), 1, 0, 1, 'What just holding SPY made over the same days'],
    ['closed', 'Closed', (t) => t.closed || 0, (t) => `${t.closed || 0}${t.need ? ` of ${t.need}` : ''}`, 1, 0, 1, 'Finished trades, and how many the test needs'], ['won', 'Won', (t) => t.won, (t) => (t.won == null ? '' : Math.round(t.won * 100) + '%'), 1, 0, 1],
    ['avg', 'Avg trade', (t) => t.avg, (t) => p(t.avg), 1, 0, 1, 'Average finished trade, after costs'], ['lead', 'Vs similar', (t) => t.lead, (t) => p(t.lead), 1, 0, 1, 'Average trade minus a fair comparison, where the test records one'], ['open', 'Open', (t) => t.open || 0, (t) => String(t.open ?? ''), 1, 0, 1]];
  const groups = [['mine', 'Your own tests'], ...[...new Set(d.tests.map((t) => t.source))].filter((s) => s !== 'mine').map((s) => [s, `From ${s}`])];
  const draw = () => box.replaceChildren(...groups.map(([s, title]) => { const rows = d.tests.filter((t) => t.source === s); return rows.length ? el('section', {}, el('h2', { textContent: `${title} (${rows.length})` }), el('div', { className: 'sheet papers' }, sortable(cols, rows, sort, open, draw))) : null; }).filter(Boolean),
    ...(d.tests.length ? [] : [el('p', { textContent: 'No paper tests yet.' })]));
  draw();
  return el('div', { className: 'home one' }, el('div', {}, el('h1', { textContent: 'Paper tests' }), el('p', { className: 'lead', textContent: 'Rules that keep running on new days with pretend money. A good backtest is a reason to watch a rule, not proof.' }), ...d.errors.map((e) => el('p', { className: 'warn', textContent: e })), box,
    el('details', {}, el('summary', { textContent: 'How to add one' }), el('p', { textContent: 'Leave a note on a rule: "start a paper test of this". Your agent freezes the rule and gives it a start day after the last price. Then run this once a day, after the market closes:' }), el('pre', { textContent: 'python -m study_review paper' }), el('p', { className: 'mute', textContent: 'Tests that run somewhere else can be shown here too: fill in their address on the Set up page.' }))));
}

/** Every rule of every study in one table, next to holding SPY or QQQ over the same days. */
const SC = { fam: null, text: '', study: '', show: '', all: false, sort: ['diff', -1], sort2: ['avg', -1] };
const MONTH = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
/** The years a rule covers; the months when it is all in one year. */
const covers = (r) => { if (!r.from) return ''; const y = (s) => s.slice(0, 4), m = (s) => MONTH[+s.slice(5, 7) - 1]; return y(r.from) !== y(r.to) ? `${y(r.from)}\u2013${y(r.to)}` : r.from.slice(5, 7) === r.to.slice(5, 7) ? `${m(r.from)} ${y(r.to)}` : `${m(r.from)}\u2013${m(r.to)} ${y(r.to)}`; };
export function scoreTable(ctx, d, kind = '') {
  const { el, sortable, badge, go, link } = ctx, box = el('div'), found = el('span', { className: 'mute', role: 'status' });
  const p = (v, n = 1) => { if (v == null) return ''; const x = +(v * 100).toFixed(n); return (x > 0 ? '+' : x < 0 ? '\u2212' : '') + Math.abs(x).toFixed(n) + '%'; }, diff = (r) => more(r), k = BASE.k, IX = NAME[k];
  const weeks = d.rows.length > 0 && d.rows.every((r) => r.cagr == null);      // short intraday tests: no yearly numbers, so show the trades instead
  const cols = [
    ['name', 'Rule', (r) => r.name.toLowerCase(), (r) => el('div', {}, el('a', { href: link(r.study, r.rule), textContent: r.name, style: 'font-weight:600' }), el('div', { className: 'idea', textContent: r.title }), r.minutes && !kind ? el('span', { className: 'badge kind', textContent: 'Intraday' }) : null, r.held > 1.05 ? el('div', { className: 'lever', textContent: 'Borrowed money or a 2x/3x fund' }) : null, r.cagr == null ? null : pickButton(ctx, r)), 0, 1],
    ['diff', `Against ${IX}`, diff, (r) => { const v = diff(r); return el('b', { className: v == null ? '' : v > 0 ? 'up' : 'down', textContent: v != null ? p(v).replace('%', '') : r.days != null && r.days < 60 ? 'too short' : k === 'qqq' && r.spy != null ? 'before QQQ' : `no ${IX} prices`, title: v == null && r.days != null && r.days < 60 ? `${r.days} trading days say nothing about a year. Average trade ${p(r.avg, 2)}` : '' }); }, 1, 0, 1, `Points a year more or less than holding ${IX}`],
    ['cagr', 'Rule a year', (r) => r.cagr, (r) => p(r.cagr), 1, 0, 1, 'Return a year after costs'], ['spy', `${IX} a year`, (r) => r[k], (r) => p(r[k]), 1, 0, 1, `Holding ${IX} over the same days, with dividends`],
    ['verdict', 'Verdict', (r) => r.verdict || '~', (r) => (r.judged ? el('div', {}, badge(r.verdict), r.why ? el('div', { className: 'why', title: r.why.full, textContent: r.why.short }) : null) : el('span', { className: 'mute', title: 'A version tried along the way. It never took the full test', textContent: 'not judged' }))],
    ['hold', 'Just held', (r) => r.hold, (r) => p(r.hold), 1, 0, 1, 'Simply holding what the rule traded, a year'],
    ['dd', 'Largest drop', (r) => r.dd, (r) => el('div', {}, p(r.dd, 0), r[k + '_dd'] == null ? null : el('div', { className: 'idea', textContent: `${IX} ${p(r[k + '_dd'], 0)}` })), 1, 0, 0, `The worst fall from a high, and the worst fall of ${IX} over the same days`],
    ['held', 'In market', (r) => r.held, (r) => (r.held == null ? '' : Math.round(r.held * 100) + '%'), 1, 0, 1, 'How much of the money was in the market on an average day. Over 100% means borrowed money or a 2x or 3x fund'],
    ['trades', 'Trades', (r) => r.trades, (r) => r.trades.toLocaleString('en-US'), 1, 0, 1], ['from', 'Years', (r) => r.from, covers]];
  const short = [cols[0], ['avg', 'Average trade', (r) => r.avg, (r) => el('b', { className: Math.abs(r.avg || 0) < 5e-5 ? '' : r.avg > 0 ? 'up' : 'down', textContent: p(r.avg, 2) }), 1, 0, 1, 'Average result of one trade, after costs'], ['win', 'Won', (r) => r.win, (r) => (r.win == null ? '' : Math.round(r.win * 100) + '%'), 1, 0, 1, 'Share of trades that made money after costs'],
    ...(d.rows.some((r) => r.edge != null) ? [['edge', 'Against similar trades', (r) => r.edge, (r) => p(r.edge, 2), 1, 0, 1, 'Average trade minus that of comparable buys without the signal, as the study measured it']] : []), cols.find((c) => c[0] === 'verdict'), cols.find((c) => c[0] === 'trades'), ['days', 'Days tested', (r) => r.days, (r) => String(r.days ?? ''), 1, 0, 1], ['from', 'When', (r) => r.from, covers]];
  const use = weeks ? short : cols, sort = weeks ? SC.sort2 : SC.sort;
  const shows = [['judged', 'Took the full test', (r) => r.judged], ['beat', `Made more than ${IX}`, (r) => diff(r) > 0], ['all', 'All', () => true]], seg = el('div', { className: 'seg', role: 'group', 'aria-label': 'Which rules to show' });
  const inp = el('input', { type: 'search', placeholder: 'Find a rule', 'aria-label': 'Find a rule by name or study', value: SC.text, oninput: () => { SC.text = inp.value; draw(); } });
  const pick = el('select', { 'aria-label': 'Show one study', onchange: () => { SC.study = pick.value; draw(); } }, el('option', { value: '', textContent: 'All studies' }), ...[...new Map(d.rows.map((r) => [r.study, r.title]))].map(([id, title]) => el('option', { value: id, textContent: title, selected: id === SC.study })));
  if (!SC.show) SC.show = d.judged ? 'judged' : 'all';
  if (SC.study && !d.rows.some((r) => r.study === SC.study)) { SC.study = ''; pick.value = ''; }
  const chip = el('span');
  const draw = () => {
    const w = SC.text.toLowerCase().split(/\s+/).filter(Boolean), base = d.rows.filter((r) => (!SC.study || r.study === SC.study) && (!SC.fam || (r.study === SC.fam.study && r.family === SC.fam.family)) && w.every((x) => `${r.name} ${r.title}`.toLowerCase().includes(x))), is = shows.find((s) => s[0] === SC.show), none = is[0] !== 'all' && !base.some(is[2]), show = none ? 'all' : SC.show, hit = none ? base : base.filter(is[2]);      // never an empty table while there are rules: show them all
    seg.replaceChildren(...shows.map(([k, label, f]) => el('button', { type: 'button', 'aria-pressed': String(k === show), disabled: k !== 'all' && !base.some(f), textContent: `${label} (${base.filter(f).length})`, onclick: () => { SC.show = k; SC.all = false; draw(); } })));
    chip.replaceChildren(...(SC.fam ? [el('span', { className: 'chip' }, el('span', { textContent: `Similar to ${SC.fam.name}` }), el('button', { type: 'button', textContent: '\u00d7', 'aria-label': 'Show all rules again', onclick: () => { SC.fam = null; draw(); } }))] : []));
    const table = sortable(use, hit, sort, (r) => go(link(r.study, r.rule)), draw), body = table.tBodies[0]; if (!SC.all) while (body.rows.length > 50) body.lastChild.remove();
    found.textContent = hit.length > 50 && !SC.all ? `First 50 of ${hit.length} rules` : `${hit.length} rules`;
    box.replaceChildren(hit.length ? el('div', { className: 'sheet score', tabIndex: 0, role: 'region', 'aria-label': `All rules against ${IX}` }, table) : el('p', { className: 'pad mute', textContent: 'No rule matches.' }), ...(hit.length > 50 && !SC.all ? [el('p', {}, el('button', { type: 'button', textContent: `Show all ${hit.length}`, onclick: () => { SC.all = true; draw(); } }))] : []));
  };
  if (SC.fam && !d.rows.some((r) => r.study === SC.fam.study && r.family === SC.fam.family)) SC.fam = null;
  draw();
  const finder = el('div', { className: 'finder' }, seg, inp, pick, chip, found), look = weeks ? null : discover(ctx, d, (r) => { Object.assign(SC, { fam: { study: r.study, family: r.family, name: r.name }, study: '', text: '', show: 'all', all: false }); inp.value = pick.value = ''; draw(); finder.scrollIntoView({ block: 'start' }); });
  return el('div', {}, look, look ? el('h2', { className: 'listhead', textContent: 'All rules in a list' }) : null, finder, box,
    el('details', {}, el('summary', { textContent: 'How this is compared' }), el('p', { textContent: 'Each rule, SPY and QQQ cover the same days, after trading costs. SPY and QQQ include their dividends; QQQ started in 1999, so rules that begin earlier have no QQQ number. The bar for a PASS is SPY. Where a study published its own test result, that number is shown and covers only the years kept apart for judging. The other rules cover all the years they were run on, including years used to choose them, so they look better than they should.' }),
      el('p', { textContent: 'With several stocks the money is split evenly over the ones the rule traded, and idle cash earns nothing. A rule that is rarely in the market therefore makes little a year, even when its trades are good. A test shorter than 60 trading days gets no yearly number: choose Intraday above to see its average trade instead. Some studies use prices without dividends, which costs their rules up to about 2 points a year here.' }), el('p', { textContent: 'Similar rules are rules of one study whose daily results move together (correlation of 0.6 or more). The cards show the best of them, a fully tested one first, and the best of many always looks better than it is. The small pictures and the growth charts are worked out from the trades; for a few rules they differ from the result the study published, and the rule page then says so.' })));
}
/** The three numbers above the table. */
export function scoreHead(ctx, d) {
  const { el } = ctx, tile = (n, text) => el('div', {}, el('b', { textContent: n.toLocaleString('en-US') }), el('span', { textContent: text }));
  return el('div', { className: 'tiles' }, tile(d.n, 'rules tested'), tile(d.beat_spy, `made more a year than holding SPY (${d.compared} could be compared)`), tile(d.passed, `of the ${d.judged} that took the full test passed it`),
    d.beat_spy ? el('p', {}, `Do not read the ${d.beat_spy} as winners. `, `${d.beat_unjudged} of them never took the full test: many were picked on the same years they are measured on. ${d.beat_borrowed} use borrowed money or a 2x/3x fund.`) : null);
}

/** The bars for a PASS. Read-only here; the open-source copy can change them. */
export function standardPage(ctx) {
  const { el, api, S, WEB, REPO } = ctx, box = el('div', { className: 'home one setup' });
  const text = (r, v, how) => (r.kind === 'how' ? how[v] : r.kind === 'yes' ? (v ? 'Yes' : 'No') : r.id === 'luck' ? `${+(v * 100).toFixed(2)}%` : r.id === 'max_drop' ? (v ? `${+(v * 100).toFixed(1)}%` : 'No limit') : String(v));
  function draw() {
    const d = S.standard; if (!d) { box.replaceChildren(el('p', { textContent: 'The standard could not be loaded. Reload the page.' })); return; }
    const input = (r) => (r.kind === 'how' ? el('select', { 'aria-label': r.name }, ...Object.entries(d.how).map(([v, t]) => el('option', { value: v, textContent: t, selected: v === r.value }))) : r.kind === 'yes' ? el('input', { type: 'checkbox', checked: r.value, 'aria-label': r.name }) : el('input', { type: 'number', step: r.kind === 'whole' ? 1 : 'any', min: r.min, max: r.max, value: r.value, 'aria-label': r.name }));
    const say = el('p', { className: 'mute', role: 'status' }), ins = d.edit ? d.rows.map((r) => [r, input(r)]) : [];
    const save = (std, msg) => async (e) => { e.target.disabled = true; try { S.standard = (await api('setup', { do: 'standard', standard: std() })).standard; draw(); box.querySelector('[role=status]').textContent = msg; } catch (er) { say.className = 'neg'; say.textContent = `Not saved: ${er.message}`; e.target.disabled = false; } };
    const read = () => Object.fromEntries(ins.map(([r, i]) => [r.id, r.kind === 'how' ? i.value : r.kind === 'yes' ? i.checked : i.value === '' ? null : Number(i.value)]));
    box.replaceChildren(el('div', {}, el('h1', { textContent: 'What a rule must do to pass' }), el('p', { className: 'lead', textContent: 'A rule has to clear every line below, after costs, on years that were not used to choose it. Making money is not enough.' }),
      d.error ? el('p', { className: 'warn', textContent: d.error }) : null, d.changed.length ? el('p', { className: 'warn', textContent: `You changed: ${d.changed.join(', ')}. Studies you run from now on say so.` }) : null,
      ...d.rows.map((r, i) => el('section', {}, el('h2', { textContent: r.name }), el('div', { className: 'row' }, d.edit ? ins[i][1] : el('b', { textContent: text(r, r.value, d.how) }), d.edit && r.value !== r.ours ? el('span', { className: 'mute', textContent: `Open Book uses: ${text(r, r.ours, d.how)}` }) : null), el('p', { className: 'mute', textContent: r.why }))),
      d.edit ? el('div', { className: 'row' }, el('button', { type: 'button', className: 'go', textContent: 'Save my standard', onclick: save(read, 'Saved. It counts for tests you run from now on; finished studies keep the standard they were judged by.') }), el('button', { type: 'button', textContent: 'Back to the Open Book standard', onclick: save(() => ({}), 'Back to the standard Open Book ships with.') })) : null, say,
      el('section', {}, el('h2', { textContent: 'What the words mean' }), el('p', { textContent: 'PASS: cleared every line once, on past prices. LEAD: cleared every line, but the version was made after those years had been seen, so it needs new days. FAIL: missed at least one line; the study says which. A rule can make money and still be a FAIL. Every study shows both: what it made, and what holding SPY made.' }), el('p', { className: 'mute', textContent: 'Even a PASS is not proof. Older studies here were judged by the rules written in the study itself.' }),
        WEB && REPO ? el('p', {}, el('a', { href: REPO, textContent: 'Use this standard on your own computer' }), el('span', { className: 'mute', textContent: ', or set your own there.' })) : null)));
  }
  draw(); return box;
}
