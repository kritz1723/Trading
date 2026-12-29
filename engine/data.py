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


def download(symbols: list[str], market: dict, attempts: int = 4, years: int | None = None) -> dict[str, pd.DataFrame]:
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
            period=f"{years or market['history_years']}y",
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


def settle(prices: dict[str, pd.DataFrame], symbols: list[str], benchmark: str,
           minimum: float = 0.9, sessions_back: int = 2) -> tuple[dict[str, pd.DataFrame], bool]:
    """Cut every series at the newest close that nearly all stocks have.

    Yahoo can be late with a day's close for some stocks. Judging those on older
    prices than the rest would mix two days, so all of them step back together.
    Returns the prices and whether a newer session was left out. Raises when even
    the older sessions are thin, so the last good version stays online instead.
    """
    if benchmark not in prices:
        raise DataError(f"No prices for the benchmark {benchmark}")
    sessions = prices[benchmark].index[::-1][: sessions_back + 1]
    counts = {day: sum(s in prices and day in prices[s].index for s in symbols) for day in sessions}
    print("Closes per session:", {f"{day:%Y-%m-%d}": f"{n} of {len(symbols)}" for day, n in counts.items()})
    for day, count in counts.items():
        if count >= minimum * len(symbols):
            return {s: f[:day] for s, f in prices.items() if len(f[:day])}, day != sessions[0]
    raise DataError(f"Too few closes to publish: {max(counts.values())} of {len(symbols)} stocks at best")
