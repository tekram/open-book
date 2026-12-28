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

**Growth of $1 against simply holding.** Light or dark.

![A rule's growth of one dollar from 2000 to 2026 against buying and holding QQQ, in the dark theme](docs/growth-dark.png)

**Your studies in one list.** These three come with the download.

![The list of studies with date, verdict, number of rules and trades](docs/studies.png)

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
