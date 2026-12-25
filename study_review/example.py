"""The example study: QQQ stretched below its 10 EMA. Made on this computer with the chosen price source, because prices may not be shared."""
from __future__ import annotations

from .backtest import Study, adr, ema, sma


def stretch(b):
    """How far the close is from the 10 EMA, in average daily ranges."""
    return (b.close / ema(b.close, 10) - 1) / adr(b)


def build() -> None:
    s = Study("example_qqq_dip", "Example: buy QQQ when it is stretched below its 10 EMA", symbols=["QQQ"], start="2003-01-01", judge_from="2016-01-01",
              idea="QQQ only gets so far from its 10 EMA before it snaps back. Buy the stretch down, sell the way back.", chart_lines=["EMA10", "SMA200"], adr_days=20)
    show = {"Stretch from 10 EMA (ADR)": stretch, "200-day average ($)": lambda b: sma(b.close, 200)}
    s.rule("R1", "Dip, sell at the EMA", buy_text="close 1.6 ADR or more below the 10 EMA", sell_text="close back at the 10 EMA",
           buy=lambda b: stretch(b) <= -1.6, sell=lambda b: b.close >= ema(b.close, 10), values=show, levels={"buy": [[10, -1.6]], "sell": [[10, 0]]})
    s.rule("R2", "Dip in an uptrend, sell the stretch up", buy_text="close 1.6 ADR or more below the 10 EMA, above the 200-day average", sell_text="close 1.7 ADR or more above the 10 EMA",
           stop_text="5% below the signal day's close", buy=lambda b: (stretch(b) <= -1.6) & (b.close > sma(b.close, 200)), sell=lambda b: stretch(b) >= 1.7,
           stop=lambda b: b.close * 0.95, values=show, levels={"buy": [[10, -1.6]], "sell": [[10, 1.7]]})
    s.save()


if __name__ == "__main__":
    build()
