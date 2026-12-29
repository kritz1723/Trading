"""Claude's second opinion on each new Buy.

Claude can only agree or say skip. It cannot add a stock, change a stop or pick a
size: those stay with the tested rules. Its opinions are not part of the backtest,
because Claude may already know how past prices turned out.
"""
from __future__ import annotations

import json

MODEL = "claude-opus-5-6"

SYSTEM = """You review buy signals from a trend-following system for large Indian stocks, held for days to weeks.
For each stock, decide whether the evidence supports the signal ("agree") or gives a concrete reason to pass ("skip").
Look for stretched moves, a stop so close that normal swings would hit it, choppy price action, and several signals that are really one bet on the same sector.
Use only the numbers provided. You have no news, so do not claim any. Do not predict returns.
Write each reason for a beginner: one or two short sentences, plain words, citing the numbers you relied on."""

SCHEMA = {
    "type": "object",
    "properties": {
        "opinions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "symbol": {"type": "string"},
                    "verdict": {"type": "string", "enum": ["agree", "skip"]},
                    "reason": {"type": "string"},
                },
                "required": ["symbol", "verdict", "reason"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["opinions"],
    "additionalProperties": False,
}


def evidence(stocks: list[dict]) -> list[dict]:
    return [
        {
            "symbol": s["symbol"],
            "name": s["name"],
            "sector": s["sector"],
            "close": s["close"],
            "stop": s["stop"],
            "stop_distance_pct": round((1 - s["stop"] / s["close"]) * 100, 1),
            "six_month_change_pct": None if s["momentum"] is None else round(s["momentum"] * 100, 1),
            "average_200_day": s["chart"]["average"][-1],
            "last_60_closes": s["chart"]["close"][-60:],
        }
        for s in stocks
    ]


def add_opinions(stocks: list[dict], client=None) -> str:
    """Attach an `opinion` to each Buy. Returns a short status for the build log.

    A failure here never stops the build: the rules' suggestions stand alone.
    """
    buys = [s for s in stocks if s["signal"] == "BUY"]
    if not buys:
        return "no new buys to review"
    import anthropic

    try:
        response = (client or anthropic.Anthropic()).beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            system=SYSTEM,
            output_config={"effort": "medium", "format": {"type": "json_schema", "schema": SCHEMA}},
            messages=[{"role": "user", "content": json.dumps(evidence(buys))}],
        )
        if response.stop_reason != "end_turn":
            return f"unavailable ({response.stop_reason})"
        text = "".join(block.text for block in response.content if block.type == "text")
        found = {o["symbol"]: {"verdict": o["verdict"], "reason": o["reason"]} for o in json.loads(text)["opinions"]}
    except (anthropic.APIError, ValueError, KeyError, TypeError) as error:
        return f"unavailable ({type(error).__name__})"
    for stock in buys:
        stock["opinion"] = found.get(stock["symbol"])
    return f"reviewed {sum(s['opinion'] is not None for s in buys)} of {len(buys)}"
