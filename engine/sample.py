"""Invented prices for trying the app and the tests without a network."""
from __future__ import annotations

import numpy as np
import pandas as pd


def invent(symbols: list[str], days: int = 1500, seed: int = 7) -> dict[str, pd.DataFrame]:
    random = np.random.default_rng(seed)
    dates = pd.bdate_range(end="2026-12-28", periods=days)
    common = random.normal(0.0003, 0.007, days)
    prices = {}
    for symbol in symbols:
        close = random.uniform(200, 4000) * np.exp(np.cumsum(common + random.normal(0.0001, 0.012, days)))
        open_ = close * np.exp(random.normal(0, 0.004, days))
        spread = np.abs(random.normal(0, 0.006, days))
        prices[symbol] = pd.DataFrame(
            {
                "Open": open_,
                "High": np.maximum(open_, close) * (1 + spread),
                "Low": np.minimum(open_, close) * (1 - spread),
                "Close": close,
            },
            index=dates,
        )
    return prices
