"""Replays the rules on past prices as one portfolio, with real trading costs."""
from __future__ import annotations

import numpy as np
import pandas as pd


def run(analysed: dict[str, pd.DataFrame], start: pd.Timestamp, settings: dict) -> tuple[pd.Series, list[dict]]:
    """Signals fire at a close and fill at the stock's next open, plus slippage.

    When more stocks signal than there are free slots, the strongest six-month
    momentum goes first. Returns the daily account value and the closed trades.
    """
    plan, costs = settings["portfolio"], settings["costs"]
    slip = costs["slippage_pct"] / 100
    buy_cost, sell_cost = costs["buy_pct"] / 100, costs["sell_pct"] / 100
    days = sorted(set().union(*(f.index for f in analysed.values())))
    days = [d for d in days if d >= start]
    rows = {s: f.to_dict("index") for s, f in analysed.items()}

    cash = float(plan["starting_capital"])
    held: dict[str, dict] = {}
    selling: set[str] = set()
    buying: list[tuple[str, float]] = []
    last: dict[str, float] = {}
    curve, trades = [], []

    for day in days:
        today = {s: r[day] for s, r in rows.items() if day in r}
        for symbol in [s for s in selling if s in today]:
            position = held.pop(symbol)
            price = today[symbol]["Open"] * (1 - slip)
            proceeds = position["shares"] * price * (1 - sell_cost) - costs["sell_fixed"]
            cash += proceeds
            trades.append({
                "symbol": symbol,
                "entry_date": position["date"],
                "exit_date": day,
                "entry": position["price"],
                "exit": price,
                "return": proceeds / position["paid"] - 1,
            })
            selling.discard(symbol)

        equity = cash + sum(p["shares"] * last[s] for s, p in held.items())
        for symbol, risk in buying:
            if symbol not in today or symbol in held or len(held) >= plan["max_positions"]:
                continue
            price = today[symbol]["Open"] * (1 + slip)
            budget = min(equity * plan["max_position_weight"], cash / (1 + buy_cost))
            shares = int(min(equity * plan["risk_per_trade"] / risk, budget / price))
            if shares > 0:
                paid = shares * price * (1 + buy_cost)
                cash -= paid
                held[symbol] = {"shares": shares, "price": price, "paid": paid, "date": day}

        for symbol, row in today.items():
            last[symbol] = row["Close"]
        curve.append(cash + sum(p["shares"] * last[s] for s, p in held.items()))

        selling |= {s for s in held if s in today and today[s]["signal"] == "SELL"}
        signals = [(s, r) for s, r in today.items() if r["signal"] == "BUY"]
        signals.sort(key=lambda item: -np.nan_to_num(item[1]["momentum"], nan=-9))
        buying = [(s, r["Close"] - r["stop"]) for s, r in signals]

    return pd.Series(curve, index=pd.DatetimeIndex(days)), trades


def hold_everything(prices: dict[str, pd.DataFrame], days: pd.DatetimeIndex) -> pd.Series:
    """Buy equal amounts of every stock at the start and never trade again.

    Uses the same present-day stock list as the strategy, so it carries the same
    hindsight advantage. That makes it the fair yardstick. Money for a stock that
    listed later waits in cash until its first day.
    """
    parts = []
    for frame in prices.values():
        close = frame["Close"].reindex(days).ffill()
        if close.notna().any():
            parts.append((close / close.dropna().iloc[0]).fillna(1.0))
    return pd.concat(parts, axis=1).mean(axis=1)


def summarise(curve: pd.Series) -> dict:
    years = (curve.index[-1] - curve.index[0]).days / 365.25
    daily = curve.pct_change().dropna()
    return {
        "annual_return": float((curve.iloc[-1] / curve.iloc[0]) ** (1 / years) - 1),
        "worst_fall": float((curve / curve.cummax() - 1).min()),
        "volatility": float(daily.std() * np.sqrt(252)),
    }


def summarise_trades(trades: list[dict]) -> dict:
    if not trades:
        return {"count": 0}
    returns = np.array([t["return"] for t in trades])
    wins, losses = returns[returns > 0], returns[returns <= 0]
    return {
        "count": len(trades),
        "win_rate": float((returns > 0).mean()),
        "average_win": float(wins.mean()) if len(wins) else None,
        "average_loss": float(losses.mean()) if len(losses) else None,
        "median_days": float(np.median([(t["exit_date"] - t["entry_date"]).days for t in trades])),
    }
