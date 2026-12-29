"""Downloads prices, applies the rules, and writes the data file the app reads.

    python -m engine.build --out build/site            (needs APP_PASSPHRASE)
    python -m engine.build --out build/site --sample   (invented prices, not locked)
    python -m engine.build --check                     (real prices, writes nothing)

Real prices and suggestions are only ever written locked, because the page is public.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from . import backtest, data, lock, opinion, strategy

ROOT = Path(__file__).resolve().parent.parent
CHART_DAYS = 180


def number(value, digits: int = 2):
    return None if value is None or pd.isna(value) else round(float(value), digits)


def reason(row: pd.Series, rules: dict) -> str:
    """One plain sentence for why the stock has the suggestion it has."""
    signal = row["signal"]
    if signal == "BUY":
        return f"Closed at its highest in {rules['breakout_days']} trading days, in a long-term uptrend, while the wider market is also rising."
    if signal == "SELL":
        return "Closed below its trailing stop, so the uptrend that justified the trade has broken."
    if signal == "HOLD":
        return "The trade is still working. Keep it while the daily close stays above the stop."
    if pd.isna(row["slow"]):
        return "Too little price history to judge yet."
    if not row["uptrend"]:
        return "Not in a long-term uptrend, so there is no reason to buy."
    if not row["market_up"]:
        return "In an uptrend, but the wider market is weak, so new buys are paused."
    return f"In an uptrend. It becomes a buy if it closes above its {rules['breakout_days']}-day high."


def describe(info: dict, frame: pd.DataFrame, latest: pd.Timestamp, rules: dict) -> dict:
    row = frame.iloc[-1]
    state = row["signal"]
    tail = frame.tail(CHART_DAYS)
    item = {
        "symbol": info["symbol"],
        "name": info["name"],
        "sector": info["sector"],
        "signal": state,
        "reason": reason(row, rules),
        "date": f"{frame.index[-1]:%Y-%m-%d}",
        "stale": bool(frame.index[-1] < latest),
        "close": number(row["Close"]),
        "change": number(row["Close"] / frame["Close"].iloc[-2] - 1, 4) if len(frame) > 1 else None,
        "momentum": number(row["momentum"], 4),
        "stop": number(row["stop"]),
        "buy_above": number(frame["Close"].tail(rules["breakout_days"]).max()) if state == "WAIT" else None,
        "since": None,
        "since_price": None,
        "chart": {
            "dates": [f"{d:%Y-%m-%d}" for d in tail.index],
            "close": [number(v) for v in tail["Close"]],
            "stop": [number(v) for v in tail["stop"]],
            "average": [number(v) for v in tail["slow"]],
        },
    }
    if state in ("HOLD", "SELL"):
        opened = frame.index[frame["signal"] == "BUY"][-1]
        item["since"] = f"{opened:%Y-%m-%d}"
        item["since_price"] = number(frame.loc[opened, "Close"])
    return item


def assemble(prices: dict[str, pd.DataFrame], universe: list[dict], settings: dict, sample: bool = False) -> dict:
    market, rules = settings["market"], settings["strategy"]
    index = prices[market["benchmark"]]
    market_up = strategy.market_is_up(index, rules)
    latest = index.index[-1]
    analysed, stocks, missing = {}, [], []
    for info in universe:
        frame = prices.get(info["symbol"] + market["symbol_suffix"])
        if frame is None or len(frame) < 2:
            missing.append(info["name"])
            continue
        analysed[info["symbol"]] = strategy.analyse(frame, market_up, rules)
        stocks.append(describe(info, analysed[info["symbol"]], latest, rules))

    # Start once the slowest average exists, so no result comes from a half-formed rule.
    start = index.index[rules["slow_ma"]]
    curve, trades = backtest.run(analysed, start, settings)
    everything = backtest.hold_everything(analysed, curve.index)
    benchmark = index["Close"].reindex(curve.index).ffill().bfill()
    lines = {"strategy": curve, "hold_all": everything, "index": benchmark}
    middle = curve.index[len(curve) // 2]
    # The final point is always kept, so the chart ends where the figures do.
    weekly = curve.groupby(curve.index.to_period("W")).tail(1).index

    return {
        "sample": sample,
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "as_of": f"{latest:%Y-%m-%d}",
        "market": {k: market[k] for k in ("name", "currency", "locale", "timezone")},
        "market_up": bool(market_up.iloc[-1]),
        "index_close": number(index["Close"].iloc[-1]),
        "index_average": number(index["Close"].tail(rules["slow_ma"]).mean()),
        "rules": rules,
        "portfolio": settings["portfolio"],
        "costs": settings["costs"],
        "missing": missing,
        "stocks": stocks,
        "backtest": {
            "from": f"{curve.index[0]:%Y-%m-%d}",
            "to": f"{curve.index[-1]:%Y-%m-%d}",
            "middle": f"{middle:%Y-%m-%d}",
            "results": {
                name: {
                    **backtest.summarise(line),
                    "first_half": backtest.summarise(line[:middle])["annual_return"],
                    "second_half": backtest.summarise(line[middle:])["annual_return"],
                }
                for name, line in lines.items()
            },
            "trades": backtest.summarise_trades(trades),
            "curve": {
                "dates": [f"{d:%Y-%m-%d}" for d in weekly],
                **{name: [number(v, 1) for v in (line / line.iloc[0] * 100).loc[weekly]] for name, line in lines.items()},
            },
        },
    }


def summary(result: dict) -> str:
    counts = {s: sum(x["signal"] == s for x in result["stocks"]) for s in ("BUY", "SELL", "HOLD", "WAIT")}
    test = result["backtest"]
    parts = [f"as of {result['as_of']}{' (a newer close is incomplete)' if result.get('behind') else ''}", f"{len(result['stocks'])} stocks {counts}", f"backtest {test['from']} to {test['to']}"]
    for name, r in test["results"].items():
        parts.append(
            f"{name}: {r['annual_return']:.1%}/yr, worst fall {r['worst_fall']:.1%}, "
            f"halves {r['first_half']:.1%} / {r['second_half']:.1%}"
        )
    parts.append(f"trades {test['trades']}")
    if result["missing"]:
        parts.append(f"missing {result['missing']}")
    return " | ".join(parts)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--sample", action="store_true", help="use invented prices")
    parser.add_argument("--check", action="store_true", help="only print a summary")
    args = parser.parse_args()
    passphrase = os.environ.get("APP_PASSPHRASE", "")
    if not args.check:
        if not args.out:
            parser.error("give --out or --check")
        if not args.sample and not passphrase:
            raise SystemExit("::error::Add a repository secret named APP_PASSPHRASE first. See 'Turn it on' in README.md.")

    settings = json.loads((ROOT / "config/settings.json").read_text())
    market = settings["market"]
    universe = pd.read_csv(ROOT / market["universe_file"], keep_default_na=False).to_dict("records")
    symbols = [u["symbol"] + market["symbol_suffix"] for u in universe]
    if args.sample:
        from .sample import invent

        prices, behind = invent([*symbols, market["benchmark"]]), False
    else:
        prices = data.download([*symbols, market["benchmark"]], market)
        prices, behind = data.settle(prices, symbols, market["benchmark"])

    result = assemble(prices, universe, settings, args.sample)
    result["behind"] = behind
    note = ""
    if not args.check:
        if os.environ.get("ANTHROPIC_API_KEY"):
            note = f" | Claude: {opinion.add_opinions(result['stocks'])}"
        text = json.dumps(result, separators=(",", ":"), allow_nan=False)
        shutil.copytree(ROOT / "site", args.out, dirs_exist_ok=True)
        (args.out / "data.json").write_text(text if args.sample else json.dumps(lock.lock(text, passphrase)))
    print(f"::notice title=Trading build::{summary(result)}{note}")


if __name__ == "__main__":
    main()
