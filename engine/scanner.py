"""Finds stocks whose daily price range has narrowed, and tests whether that helps.

The rule comes from the Stock Analysis Desk app: a day counts as narrow when its
high-to-low range is more than 10% smaller than the average of the nine days before.

    python -m engine.scanner      (replays it on past prices, rewrites config/scanner_test.json)
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

DAYS_BEFORE = 9
TIGHTER_BY = 0.10
SHOWN = 10
HORIZONS = (5, 10, 20)
RESULT = Path(__file__).resolve().parent.parent / "config/scanner_test.json"


def narrowing(frame: pd.DataFrame) -> pd.DataFrame:
    """`tighter` is the share by which each day's range is below its recent average.
    `quiet_days` counts the days in a row, ending that day, below that average."""
    size = frame["High"] - frame["Low"]
    average = size.shift().rolling(DAYS_BEFORE).mean()
    average = average.where(average > 0)
    out = pd.DataFrame({"tighter": 1 - size / average, "quiet_days": 0}, index=frame.index)
    if len(size) > DAYS_BEFORE and pd.notna(average.iloc[-1]) and size.iloc[-1] < average.iloc[-1]:
        calm = (size.tail(DAYS_BEFORE + 1) < average.iloc[-1]).to_numpy()[::-1]
        out.iloc[-1, 1] = int(len(calm) if calm.all() else calm.argmin())
    return out


def latest(frame: pd.DataFrame) -> dict | None:
    """Today's entry for the list, or None when the range is not narrow enough."""
    row = narrowing(frame).iloc[-1]
    if not row["tighter"] > TIGHTER_BY:
        return None
    return {"tighter": round(float(row["tighter"]), 4), "quiet_days": int(row["quiet_days"])}


def replay(prices: dict[str, pd.DataFrame], round_trip: float) -> dict:
    """Compare listed stocks with all the stocks on the same day.

    A stock is bought at the next day's open and sold at the close `n` days after
    the listing. Comparing within the day removes the market's own rise and fall,
    and both sides share the hindsight of using today's stock list.
    """
    wide = lambda column: pd.DataFrame({s: f[column] for s, f in prices.items()})
    opens, closes = wide("Open"), wide("Close")
    tighter = pd.DataFrame({s: narrowing(f)["tighter"] for s, f in prices.items()}).reindex(closes.index)
    listed = tighter > TIGHTER_BY
    top = listed & (tighter.rank(axis=1, ascending=False, method="first") <= SHOWN)
    out = {"stocks": len(prices), "round_trip_cost": round_trip, "horizons": []}
    for days in HORIZONS:
        # Each stock's own trading days, so one stock's missing day moves no other.
        gain = pd.DataFrame({s: f["Close"].shift(-days) / f["Open"].shift(-1) - 1 for s, f in prices.items()}).reindex(closes.index)
        gain = gain.where(tighter.notna())
        gain = gain[gain.notna().sum(axis=1) >= 30]
        usual = gain.mean(axis=1)
        entry = {"days": days, "usual": float(usual.mean())}
        for name, mask in (("listed", listed), ("top", top)):
            chosen = gain.where(mask.reindex(gain.index)).mean(axis=1)
            extra = (chosen - usual).dropna()
            # Neighbouring days share most of their holding period, so average in blocks.
            blocks = extra.groupby(np.arange(len(extra)) // days).mean()
            half = len(extra) // 2
            entry[name] = {
                "gain": float(chosen.mean()),
                "extra": float(extra.mean()),
                "t": float(blocks.mean() / (blocks.std() / np.sqrt(len(blocks)))),
                "first_half": float(extra.iloc[:half].mean()),
                "second_half": float(extra.iloc[half:].mean()),
            }
        # Does a big move follow? Size of the move either way, against the usual.
        moves = gain.abs()
        entry["move_size"] = float((moves.where(listed.reindex(gain.index)).mean(axis=1) / moves.mean(axis=1)).mean())
        out["horizons"].append(entry)
        out["from"], out["to"] = f"{gain.index[0]:%Y-%m-%d}", f"{gain.index[-1]:%Y-%m-%d}"
    out["listings"] = int(listed.sum().sum())
    out["share_listed"] = float(listed.sum().sum() / tighter.notna().sum().sum())
    return out


def main() -> None:
    from . import build, data

    settings = build.load_settings()
    market, costs = settings["market"], settings["costs"]
    symbols = [u["symbol"] + market["symbol_suffix"] for u in build.load_universe(market, watch=True)]
    prices = data.download([*symbols, market["benchmark"]], market)
    prices, _ = data.settle(prices, symbols, market["benchmark"])
    prices.pop(market["benchmark"])
    round_trip = (costs["buy_pct"] + costs["sell_pct"] + 2 * costs["slippage_pct"]) / 100
    result = json.loads(json.dumps(replay(prices, round_trip)), parse_float=lambda text: round(float(text), 6))
    RESULT.write_text(json.dumps(result, indent=1) + "\n")
    print(json.dumps(result, indent=1))


if __name__ == "__main__":
    main()
