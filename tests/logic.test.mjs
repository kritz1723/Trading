import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import { account, buyTotal, daysOld, findStock, goalCheck, holdingAdvice, positionSize, sellTotal, tightest, weekdaysBetween } from "../site/logic.js";
import { unlock } from "../site/unlock.js";

const portfolio = { risk_per_trade: 0.01, max_position_weight: 0.15 };

test("position size obeys the risk limit, then the weight limit", () => {
  assert.deepEqual(positionSize(100000, 100, 80, portfolio), { shares: 50, cost: 5000, risk: 1000 });
  assert.equal(positionSize(100000, 100, 99, portfolio).shares, 150);
  assert.equal(positionSize(null, 100, 80, portfolio), null);
});

test("goal check does the sums and never invents a capital for a losing record", () => {
  const g = goalCheck(1500, 500000, 0.15);
  assert.equal(g.yearly, 375000);
  assert.equal(g.needed, 0.75);
  assert.equal(g.pastDaily, 300);
  assert.equal(g.capitalNeeded, 2500000);
  assert.equal(goalCheck(1500, null, -0.02).capitalNeeded, null);
});

test("a holding whose trade has ended is flagged, not shown as safe", () => {
  assert.equal(holdingAdvice({ signal: "WAIT" }).label, "Review");
  assert.equal(holdingAdvice({ signal: "SELL", reason: "x" }).label, "Sell");
  assert.equal(holdingAdvice({ signal: "BUY" }).label, "Hold");
  assert.equal(holdingAdvice(undefined).label, "No data");
});

test("price age counts whole days", () => {
  assert.equal(daysOld("2026-12-28", new Date("2026-12-29T10:00:00Z")), 1);
});

test("account adds up cash, open trades and finished trades after charges", () => {
  const costs = { buy_pct: 0.1, sell_pct: 0.1, sell_fixed: 16 };
  const profit = sellTotal(10, 120, costs) - buyTotal(10, 100, costs);
  assert.ok(Math.abs(profit - 181.8) < 1e-9);
  const a = account(100000, [{ symbol: "A", shares: 5, price: 200 }], [{ profit }], () => 210, costs);
  assert.ok(Math.abs(a.cash - (100000 + 181.8 - 1001)) < 1e-9);
  assert.ok(Math.abs(a.profit - (181.8 + 1050 - 1001)) < 1e-9);
  assert.equal(positionSize(100000, 100, 80, portfolio, 250).shares, 2);
});

test("weekdays skip Saturday and Sunday", () => {
  assert.equal(weekdaysBetween("2026-12-24", "2026-12-29"), 3);
  assert.equal(weekdaysBetween("2026-12-29", "2026-12-29"), 0);
});

test("the browser opens what the engine locked, and only with the right passphrase", async () => {
  const code = 'import json; from engine.lock import lock; print(json.dumps(lock(json.dumps({"price": "₹100"}), "correct horse battery")))';
  const box = JSON.parse(execFileSync("python3", ["-c", code], { encoding: "utf8" }));
  assert.ok(!JSON.stringify(box).includes("price"));
  assert.deepEqual(await unlock(box, "correct horse battery"), { price: "₹100" });
  await assert.rejects(unlock(box, "wrong horse battery"));
});

test("a typed stock is matched only when it is clear which one is meant", () => {
  const stocks = [{ symbol: "PNB", name: "Punjab National Bank" }, { symbol: "PNBHOUSING", name: "PNB Housing Finance" }, { symbol: "TCS", name: "TCS" }];
  assert.equal(findStock("pnb", stocks).symbol, "PNB");
  assert.equal(findStock("PNB Housing Finance (PNBHOUSING)", stocks).symbol, "PNBHOUSING");
  assert.equal(findStock("punjab", stocks).symbol, "PNB");
  assert.equal(findStock("n", stocks), null);
  assert.equal(findStock("  ", stocks), null);
});

test("the scanner shows the tightest stocks first", () => {
  const stock = (name, tighter) => ({ name, narrow: tighter && { tighter } });
  assert.deepEqual(tightest([stock("a", 0.2), stock("b", null), stock("c", 0.6), stock("d", 0.4)], 2).map((s) => s.name), ["c", "d"]);
});
