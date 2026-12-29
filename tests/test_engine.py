import json
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import pytest

from engine import backtest, build, data, lock, opinion, scanner, strategy
from engine.sample import invent

SETTINGS = json.loads((Path(__file__).parent.parent / "config/settings.json").read_text())
RULES = SETTINGS["strategy"]
CAPITAL = SETTINGS["portfolio"]["starting_capital"]


def bars(closes, start="2024-01-01"):
    close = pd.Series(np.asarray(closes, float), index=pd.bdate_range(start, periods=len(closes)))
    return pd.DataFrame({"Open": close, "High": close * 1.01, "Low": close * 0.99, "Close": close})


def always(frame, value=True):
    return pd.Series(value, index=frame.index)


def test_signals_never_change_when_future_prices_arrive():
    prices = invent(["A", "INDEX"], days=900)
    up = strategy.market_is_up(prices["INDEX"], RULES)
    full = strategy.analyse(prices["A"], up, RULES)
    assert (full["signal"] == "BUY").any()
    for cut in (400, 555, 700, 850):
        index = prices["INDEX"].iloc[:cut]
        early = strategy.analyse(prices["A"].iloc[:cut], strategy.market_is_up(index, RULES), RULES)
        pd.testing.assert_frame_equal(early, full.iloc[:cut])


def test_rise_buys_then_fall_sells_and_stop_never_drops():
    frame = bars(np.concatenate([np.linspace(100, 200, 300), np.linspace(199, 120, 60)]))
    out = strategy.analyse(frame, always(frame), RULES)
    changes = [s for s in out["signal"] if s in ("BUY", "SELL")]
    assert changes == ["BUY", "SELL"]
    held = out[out["signal"].isin(["BUY", "HOLD", "SELL"])]
    assert held["stop"].is_monotonic_increasing
    sold = out[out["signal"] == "SELL"].iloc[0]
    assert sold["Close"] < sold["stop"]


def test_no_buys_while_the_market_is_weak():
    frame = bars(np.linspace(100, 200, 300))
    assert set(strategy.analyse(frame, always(frame, False), RULES)["signal"]) == {"WAIT"}


def analysed(opens, signals):
    frame = bars(opens)
    frame["signal"], frame["stop"], frame["momentum"] = signals, 90.0, 0.1
    return frame


def test_fills_at_next_open_with_costs():
    frame = analysed([100, 110, 120, 130, 140], ["BUY", "HOLD", "SELL", "WAIT", "WAIT"])
    curve, trades = backtest.run({"A": frame}, frame.index[0], SETTINGS)
    slip, costs = SETTINGS["costs"]["slippage_pct"] / 100, SETTINGS["costs"]
    entry, exit_ = 110 * (1 + slip), 130 * (1 - slip)
    shares = int(min(CAPITAL * 0.01 / 10, CAPITAL * 0.15 / entry))
    profit = shares * exit_ * (1 - costs["sell_pct"] / 100) - costs["sell_fixed"] - shares * entry * (1 + costs["buy_pct"] / 100)
    assert (trades[0]["entry_date"], trades[0]["exit_date"]) == (frame.index[1], frame.index[3])
    assert curve.iloc[-1] == pytest.approx(CAPITAL + profit)


def test_portfolio_respects_position_limit_and_never_borrows():
    frames = {f"S{i}": analysed([100] * 5, ["BUY", "HOLD", "HOLD", "SELL", "WAIT"]) for i in range(20)}
    curve, trades = backtest.run(frames, frames["S0"].index[0], SETTINGS)
    assert 0 < len(trades) <= SETTINGS["portfolio"]["max_positions"]
    assert (curve > 0).all()


def test_todays_bar_is_ignored_until_the_market_closes():
    frame = bars([100, 101, 102], start="2026-12-24")
    zone = ZoneInfo("Asia/Kolkata")
    during = datetime(2026, 12, 28, 11, 0, tzinfo=zone)
    after = datetime(2026, 12, 28, 16, 0, tzinfo=zone)
    assert len(data.drop_unfinished_session(frame, SETTINGS["market"], during)) == 2
    assert len(data.drop_unfinished_session(frame, SETTINGS["market"], after)) == 3


def test_steps_back_together_when_the_newest_close_is_incomplete():
    prices = {"^NSEI": bars([1, 2, 3]), "A.NS": bars([1, 2, 3]), "B.NS": bars([1, 2])}
    whole, behind = data.settle(prices, ["A.NS"], "^NSEI")
    assert (len(whole["A.NS"]), behind) == (3, False)
    cut, behind = data.settle(prices, ["A.NS", "B.NS"], "^NSEI")
    assert ({len(f) for f in cut.values()}, behind) == ({2}, True)


def test_refuses_to_publish_on_thin_data():
    with pytest.raises(data.DataError):
        data.settle({"^NSEI": bars([1, 2, 3]), "A.NS": bars([1, 2, 3])}, ["A.NS", "B.NS"], "^NSEI")
    with pytest.raises(data.DataError):
        data.settle({"A.NS": bars([1])}, ["A.NS"], "^NSEI")


def test_output_is_complete_valid_json():
    universe = [{"symbol": s, "name": s, "sector": "X"} for s in ("A", "B", "GONE")]
    result = build.assemble(invent(["A.NS", "B.NS", "^NSEI"]), universe, SETTINGS)
    json.dumps(result, allow_nan=False)
    assert result["missing"] == ["GONE"]
    assert result["backtest"]["curve"]["dates"][-1] == result["as_of"]
    for stock in result["stocks"]:
        assert stock["reason"]
        assert (stock["stop"] is not None) == (stock["signal"] != "WAIT")


def buy_stock():
    return {"symbol": "A", "name": "A", "sector": "X", "signal": "BUY", "close": 100.0, "stop": 90.0, "momentum": 0.2,
            "chart": {"average": [80.0], "close": [99.0, 100.0]}}


def fake_claude(text, stop_reason="end_turn"):
    reply = SimpleNamespace(stop_reason=stop_reason, content=[SimpleNamespace(type="text", text=text)])
    return SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=lambda **_: reply)))


def test_claude_can_comment_but_not_change_the_trade():
    stock = buy_stock()
    text = json.dumps({"opinions": [{"symbol": "A", "verdict": "skip", "reason": "r", "stop": 1}, {"symbol": "NEW", "verdict": "agree", "reason": "r"}]})
    assert opinion.add_opinions([stock], fake_claude(text)) == "reviewed 1 of 1"
    assert stock.pop("opinion") == {"verdict": "skip", "reason": "r"}
    assert stock == buy_stock()


@pytest.mark.parametrize("client", [fake_claude("not json"), fake_claude("{}"), fake_claude("", "refusal")])
def test_a_bad_reply_from_claude_leaves_the_suggestions_alone(client):
    stock = buy_stock()
    assert opinion.add_opinions([stock], client).startswith("unavailable")
    assert stock == buy_stock()


def test_an_empty_passphrase_is_refused():
    with pytest.raises(ValueError):
        lock.lock("{}", "")


def test_real_prices_are_never_written_unlocked(tmp_path, monkeypatch):
    monkeypatch.delenv("APP_PASSPHRASE", raising=False)
    monkeypatch.setattr("sys.argv", ["build", "--out", str(tmp_path / "site")])
    with pytest.raises(SystemExit):
        build.main()
    assert not (tmp_path / "site").exists()


def ranges(sizes):
    index = pd.bdate_range("2024-01-01", periods=len(sizes))
    size = np.asarray(sizes, float)
    return pd.DataFrame({"Open": 100.0, "High": 100 + size / 2, "Low": 100 - size / 2, "Close": 100.0}, index=index)


def test_scanner_lists_only_a_clearly_narrower_day():
    assert scanner.latest(ranges([10] * 9 + [5])) == {"tighter": 0.5, "quiet_days": 1}
    assert scanner.latest(ranges([10] * 7 + [5, 5, 5]))["quiet_days"] == 3
    assert scanner.latest(ranges([10] * 9 + [9.5])) is None
    assert scanner.latest(ranges([10] * 8 + [5])) is None  # too little history
    assert scanner.latest(ranges([0] * 10)) is None


def test_scanner_replay_finds_an_edge_only_when_there_is_one():
    prices = invent([f"S{i}" for i in range(40)], days=700)
    plain = scanner.replay(prices, 0.004)["horizons"][0]["listed"]
    assert abs(plain["t"]) < 3
    # Plant a jump two days after each narrow day: the replay has to notice it.
    for frame in prices.values():
        narrow = (scanner.narrowing(frame)["tighter"] > scanner.TIGHTER_BY).shift(2, fill_value=False)
        frame[["Open", "High", "Low", "Close"]] = frame.mul((1 + 0.01 * narrow).cumprod(), axis=0)
    assert scanner.replay(prices, 0.004)["horizons"][0]["listed"]["t"] > 10


def test_watched_stocks_get_facts_but_no_signal():
    prices = invent(["A.NS", "W.NS", "^NSEI"])
    info = lambda s: {"symbol": s, "name": s, "sector": "Test"}
    result = build.assemble(prices, [info("A")], SETTINGS, watched=[info("W"), info("GONE")])
    assert [w["symbol"] for w in result["watched"]] == ["W"]
    assert not {"signal", "stop", "buy_above"} & set(result["watched"][0])
    assert len(result["watched"][0]["chart"]["close"]) == len(result["watched_dates"])
    json.dumps(result, allow_nan=False)


def test_stock_lists_do_not_overlap():
    both = [u["symbol"] for u in build.load_universe(SETTINGS["market"], watch=True)]
    assert len(both) == len(set(both)) > 200
