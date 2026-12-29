"""Daily price download. The rest of the engine only sees plain DataFrames, so
another data source can replace this file without touching the strategy."""
from __future__ import annotations

import time
from datetime import datetime, time as clock
from zoneinfo import ZoneInfo

import pandas as pd

COLUMNS = ["Open", "High", "Low", "Close"]


class DataError(RuntimeError):
    """Not enough trustworthy prices to publish suggestions."""


def clean(frame: pd.DataFrame) -> pd.DataFrame:
    """Keep complete, sane bars only, oldest first."""
    frame = frame[COLUMNS].dropna()
    frame = frame[(frame > 0).all(axis=1)]
    frame = frame[~frame.index.duplicated(keep="last")].sort_index()
    frame.index = pd.DatetimeIndex(frame.index).tz_localize(None).normalize()
    return frame


def drop_unfinished_session(frame: pd.DataFrame, market: dict, now: datetime | None = None) -> pd.DataFrame:
    """Drop today's bar while the market is still open: its close is not final."""
    zone = ZoneInfo(market["timezone"])
    now = (now or datetime.now(zone)).astimezone(zone)
    hour, minute = map(int, market["session_close"].split(":"))
    if now.time() < clock(hour, minute):
        return frame[frame.index.date < now.date()]
    return frame


def download(symbols: list[str], market: dict, attempts: int = 4) -> dict[str, pd.DataFrame]:
    """Fetch split- and dividend-adjusted daily bars, retrying what is missing."""
    import yfinance as yf

    found: dict[str, pd.DataFrame] = {}
    for attempt in range(attempts):
        missing = [s for s in symbols if s not in found]
        if not missing:
            break
        if attempt:
            time.sleep(15 * attempt)
        raw = yf.download(
            missing,
            period=f"{market['history_years']}y",
            interval="1d",
            auto_adjust=True,
            group_by="ticker",
            threads=4,
            progress=False,
        )
        if raw is None or raw.empty:
            continue
        for symbol in missing:
            if symbol in raw.columns.get_level_values(0):
                frame = drop_unfinished_session(clean(raw[symbol]), market)
                if not frame.empty:
                    found[symbol] = frame
    return found


def check(prices: dict[str, pd.DataFrame], symbols: list[str], benchmark: str, minimum: float = 0.9) -> None:
    """Refuse to publish on thin data. The last good version stays live instead."""
    if benchmark not in prices:
        raise DataError(f"No prices for the benchmark {benchmark}")
    latest = prices[benchmark].index[-1]
    fresh = [s for s in symbols if s in prices and prices[s].index[-1] == latest]
    if len(fresh) < minimum * len(symbols):
        raise DataError(f"Only {len(fresh)} of {len(symbols)} stocks have prices for {latest:%Y-%m-%d}")
