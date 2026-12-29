# Open Book

Bring a trading idea. Your own coding agent tests it, and you see every trade on a chart, pass or fail.

- **Say it in plain words.** "Buy QQQ after three red days, sell the first green close." Claude Code, Codex or another coding agent writes the test and runs it on years of prices.
- **Click any trade and talk back.** "Why did it buy here?" "Try a wider stop." The agent answers in that spot, or tests the change and adds it to the study.
- **Nothing hidden.** Every buy, sell and stop is on the chart, with the rule behind it and that day's numbers. Failed versions are counted and shown.
- **Free and yours.** Open source, on your own computer, made for US stocks and ETFs. No account with us, no paid tier, no live trading. You only need your own coding agent.

![A losing QQQ trade on the chart, a note asking why it was not sold the next day, and the answer with that day's prices](docs/screenshot.png)

See it in use at [six7alpha.com/studies](https://www.six7alpha.com/studies), where you can also send us an idea to test.

## A look around

**Every rule that was tried, side by side.** Pass or fail, with its return, largest drop and trades next to buy and hold.

![The rules of one study in a table, with verdict, yearly return, largest drop, Sharpe and trades](docs/rules.png)

**Growth of $1 next to SPY and QQQ.** With the falls from the high and the result of each year, so one lucky year cannot hide. Light or dark.

![A rule's growth of one dollar next to SPY and QQQ, its falls from the high and a bar for each year, in the dark theme](docs/growth-dark.png)

**A map of every rule against SPY or QQQ.** Up: made more. Right: fell less. Below it are the rules worth a closer look, with the catch of each one, and similar rules counted as one idea. Pick up to four rules, also from different studies, to see them on one chart. Three of our studies come with the download.

![Every rule as a dot on a map against SPY, and cards with small growth charts of the rules worth a closer look](docs/studies.png)

## How it works

1. You write an idea in plain words.
2. Your coding agent turns it into a small Python study and runs it on years of prices. The later years are kept apart for one final test.
3. The page shows every trade on the chart and every version that was tried, next to holding SPY over the same days.
4. You leave notes on trades. The agent answers there or tests the change.
5. A rule worth watching can go on as a paper test, on days nobody has seen.

## What our own tests found

We tested 565 rules in 21 studies. **82 made more a year than holding SPY, and 0 of the 159 that took the full test passed it.** 457 rules could be compared with SPY. 66 of the 82 never took the full test: many were picked on the same years they are measured on. Making more is not the same as passing.

| Study | Rules | Made more than SPY | Took the full test | Passed |
|---|---:|---:|---:|---:|
| [Buying the bounce during the day, on 10-minute bars](https://www.six7alpha.com/studies#/bb_reclaim_10m) | 106 | 0 | 0 | 0 |
| [Extreme drops below the 10 and 20 EMA in the most traded stocks](https://www.six7alpha.com/studies#/extreme_stretch) | 7 | 0 | 4 | 0 |
| [Own once-or-twice-a-year extremes below the 5, 10 and 20 EMA in the 30 most traded stocks](https://www.six7alpha.com/studies#/extreme_touch_liquid) | 7 | 0 | 4 | 0 |
| [Weekly base breakout after a run-up](https://www.six7alpha.com/studies#/weekly_base_breakout) | 3 | 0 | 3 | 0 |
| [EMA rides with and without a market filter](https://www.six7alpha.com/studies#/ema_ride_filters) | 27 | 0 | 3 | 0 |
| [First stocks to a new high after a market correction](https://www.six7alpha.com/studies#/first_to_new_high) | 2 | 0 | 2 | 0 |
| [Where should a VIX dip-buying account keep its idle cash?](https://www.six7alpha.com/studies#/idle_cash_ladder) | 4 | 0 | 4 | 0 |
| [Oliver Kell step by step: leaders, hourly buys, tight stops](https://www.six7alpha.com/studies#/kell_faithful) | 4 | 0 | 3 | 0 |
| [Martin Luk's pullback system, written down as rules](https://www.six7alpha.com/studies#/luk_pullback) | 8 | 0 | 5 | 0 |
| [Follow-through day and power trend on the indexes](https://www.six7alpha.com/studies#/market_state_filters) | 2 | 0 | 2 | 0 |
| [Power trend, only stocks from a hot sector](https://www.six7alpha.com/studies#/power_trend_hot_sector) | 9 | 0 | 6 | 0 |
| [QQQ strategies published on the web, tested again](https://www.six7alpha.com/studies#/qqq_web_strategies) | 14 | 6 | 14 | 0 |
| [Do hot themes stay hot?](https://www.six7alpha.com/studies#/theme_persistence) | 2 | 0 | 2 | 0 |
| [Dip buy sold at the 10 EMA: close or first touch?](https://www.six7alpha.com/studies#/ema10_sale_etfs) | 2 | 0 | 0 | 0 |
| [QQQ trend following with the 5, 10 and 20 EMA](https://www.six7alpha.com/studies#/qqq_ema_trend) | 16 | 0 | 16 | 0 |
| [Nasdaq-100: buy more when fear is high](https://www.six7alpha.com/studies#/qqq_fear_core) | 5 | 5 | 4 | 0 |
| [QQQ support and resistance: buy the pullback, sell the ceiling](https://www.six7alpha.com/studies#/qqq_levels) | 15 | 0 | 15 | 0 |
| [QQQ stretch from its 5 / 10 / 20 EMA](https://www.six7alpha.com/studies#/qqq_ema_stretch) | 273 | 70 | 15 | 0 |
| [Flat Bollinger squeeze on TSLA, NVDA, AMD](https://www.six7alpha.com/studies#/tsla_flat_squeeze) | 51 | 1 | 51 | 0 |
| [Oliver Kell style: Wedge Pop, EMA Crossback, Base n Break](https://www.six7alpha.com/studies#/kell_backtest) | 5 | 0 | 3 | 0 |
| [VIX support and resistance reversals](https://www.six7alpha.com/studies#/vix_sr_reversal) | 3 | 0 | 3 | 0 |

Every rule and trade: [six7alpha.com/studies](https://www.six7alpha.com/studies). Three of these studies are in this repository.

## Start

You need [Python 3.10 or newer](https://www.python.org/downloads/) and, for the testing, a coding agent such as [Claude Code](https://claude.com/claude-code) or [Codex](https://developers.openai.com/codex/cli/) that you are signed in to.

1. Download this repository: the green **Code** button, then **Download ZIP**, and unpack it. Or `git clone https://github.com/tekram/open-book`.
2. Start it:
   - **Windows:** double-click `start.bat`
   - **Mac:** double-click `start.command`. If macOS blocks it, open Terminal in the folder and run `sh start.sh`
   - **Linux:** `sh start.sh`
3. Your browser opens the **Set up** page. It walks you through three steps, each with a test button: where prices come from, which agent does the testing, and an example study.

The first start installs what it needs into a `.venv` folder here, which takes a minute or two.

## Use it

- **Add an idea.** Say which stocks, when to buy, when to sell and where the stop goes. The page shows when it is being tested, when the agent has a question, and when the study is ready.
- **Swing or intraday.** Daily bars or minute bars (5 minutes to 1 hour), on the same page. Say "on 10-minute bars" in your idea. Free minute prices go back about 60 days, hourly ones two years; your own files can hold more.
- **Leave a note.** Click a trade or a day on the chart. The answer appears in the same place.
- **Paper test a rule.** Leave the note "start a paper test of this" on a rule. The agent freezes it with a start day in the future, and the **Paper tests** page follows it from there: account against SPY, trades won, average trade and how many trades it still needs. `python -m study_review paper` adds the new days; run it once a day after the close.
- **Follow paper tests from elsewhere.** The Set up page takes the address of a list of tests. Ours: `https://www.six7alpha.com/api/lab/paper-tests`.
- **Our studies are included.** Three finished studies come with it, with every rule and trade (most of them failed), so there is something to look at right away.
- **Start from scratch.** The button at the bottom of the Set up page clears every study, note and idea in one go and keeps your settings. The old files move to `data/old`, so a mistake can be undone.
- **Automatic or by hand.** On the Set up page you can let the agent start by itself when you leave a note. If you would rather start it yourself, the same page gives you one line to paste into your agent.

## Prices

| Source | What you need | Tested by us |
|---|---|---|
| Yahoo Finance (default) | Nothing | Yes |
| Your own CSV files | One file per stock: date, open, high, low, close, volume | Yes |
| Public.com | An account and an API secret key | **Not yet**, written from its documentation |
| Aries | A developer account | **Not yet** with this program |

Yahoo is reached through the unofficial [yfinance](https://github.com/ranaroussi/yfinance) library and is meant for personal use. Aries does not allow storing its prices, so they stay in memory. If Public.com or Aries does not work for you, please open an issue with the message you see. Leave your keys out of it.

## Coding agents

| Agent | Tested by us |
|---|---|
| Claude Code | Yes: ideas, and notes on single trades |
| Codex | **Not a full run yet.** The command is in place; please tell us how it goes |
| Any other command | It must read its instructions from standard input |

## How a rule is judged

- A signal uses the day's close. The trade happens at the next day's open, after costs.
- Every rule is checked for peeking on a sample of days, up to 24 a stock: it is run again with the later prices removed, and the study stops if a past signal changes.
- The days are split in two. Rules are chosen on the early part and judged once on the later part.
- **Making money is not enough.** PASS needs at least 30 trades, a Sharpe ratio of 0.7, a better Sharpe than holding SPY and than holding the same stocks, and timing that beats the same holding pattern moved to random dates.
- Every version you save is counted in the study's `tries.json`, and each one raises that last bar. A version made after the later years had been seen can be a LEAD, not a PASS.
- **Your own standard:** open "What a rule must do to pass" on the first page to change any of these bars. Your studies then say which ones you changed. The defaults are in `study_review/standard.py`.

Most ideas fail. That is the point of testing them. A PASS means a rule met these bars once, on past prices. It is not proof that it will make money. Lists of today's stocks leave out the companies that disappeared, which makes stock-picking tests look better than they were.

## Your data and safety

- Everything you write is in the `data` folder here: notes, settings and keys. It is never committed. Keys sit in `data/config.json` as plain text, so keep that file to yourself.
- The page only answers to your own computer.
- Your agent sends what it reads to its own provider, as it always does.
- The agent writes and runs small Python programs. We limit it (Claude Code may only write in `studies` and run scripts from there; Codex runs in its own sandbox), but these are guard rails, not a locked room. Only give it ideas you wrote or read yourself.
- This program places no orders.

## For coding agents and contributors

`study_review/AGENTS.md` is the guide the agent follows: how to answer notes, test an idea and build the page for a new study. The export format is described there too, so a study made with any other tool can be shown.

```
study_review/   the program
starter/        our finished studies, copied into studies/ on the first start
studies/        your studies, one folder each
data/           your notes and settings
```

Commands: `python -m study_review --help`. Tests: `pip install pytest` and `python -m pytest`.

This repository is published from the code behind six7alpha.com. Issues and pull requests are welcome; accepted changes are copied into that code first and come back with the next update.

## License and disclaimer

[MIT](LICENSE). Not investment advice. Backtests are hypothetical: no real money was traded, and past results do not predict future ones.
