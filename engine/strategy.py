"""The trading rules, in one place.

Every decision uses only prices up to that day's close, and is acted on at the
next day's open. Nothing here looks ahead.

BUY   the close breaks above the highest close of the last `breakout_days`,
      the stock is in a long-term uptrend (close > slow average and fast average
      > slow average), and the benchmark is above its own slow average.
SELL  the close falls below the trailing stop: the highest close since entry
      minus `stop_atr` times the average daily range. The stop only moves up.
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def average_true_range(frame: pd.DataFrame, days: int) -> pd.Series:
    previous = frame["Close"].shift()
    true_range = pd.concat(
        [frame["High"] - frame["Low"], (frame["High"] - previous).abs(), (frame["Low"] - previous).abs()],
        axis=1,
    ).max(axis=1)
    return true_range.rolling(days).mean()


def market_is_up(benchmark: pd.DataFrame, rules: dict) -> pd.Series:
    close = benchmark["Close"]
    return close > close.rolling(rules["slow_ma"]).mean()


def analyse(frame: pd.DataFrame, market_up: pd.Series, rules: dict) -> pd.DataFrame:
    """Add indicators and the day-by-day position state for one stock.

    `signal` is BUY or SELL on the day the rule fires, otherwise HOLD (the trade is
    open) or WAIT. `stop` is the level that applies after that day's close.
    """
    out = frame.copy()
    close = out["Close"]
    out["fast"] = close.rolling(rules["fast_ma"]).mean()
    out["slow"] = close.rolling(rules["slow_ma"]).mean()
    out["atr"] = average_true_range(out, rules["atr_days"])
    out["breakout"] = close.shift().rolling(rules["breakout_days"]).max()
    out["momentum"] = close / close.shift(rules["momentum_days"]) - 1
    out["market_up"] = market_up.reindex(out.index).ffill().eq(True)
    out["uptrend"] = (close > out["slow"]) & (out["fast"] > out["slow"])
    entry = (out["uptrend"] & (close > out["breakout"]) & out["market_up"] & out["atr"].notna()).to_numpy()

    closes, atr = close.to_numpy(), out["atr"].to_numpy()
    signal = np.full(len(out), "WAIT", dtype=object)
    stops = np.full(len(out), np.nan)
    stop = None
    for i in range(len(out)):
        if stop is None:
            if entry[i]:
                stop = closes[i] - rules["stop_atr"] * atr[i]
                signal[i], stops[i] = "BUY", stop
        elif closes[i] < stop:
            signal[i], stops[i] = "SELL", stop
            stop = None
        else:
            # The highest close since entry sets the stop on the day it is made.
            stop = max(stop, closes[i] - rules["stop_atr"] * atr[i])
            signal[i], stops[i] = "HOLD", stop
    out["signal"], out["stop"] = signal, stops
    return out
