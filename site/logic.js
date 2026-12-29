// The sums behind the screen, kept apart from the page so they can be tested.

export const TRADING_DAYS = 250;

/** Shares to buy so that hitting the stop loses about `risk_per_trade` of capital. */
export function positionSize(capital, price, stop, portfolio, cash = Infinity) {
  if (!(capital > 0) || !(price > stop)) return null;
  const byRisk = (capital * portfolio.risk_per_trade) / (price - stop);
  const byWeight = (capital * portfolio.max_position_weight) / price;
  const shares = Math.max(0, Math.floor(Math.min(byRisk, byWeight, cash / price)));
  return { shares, cost: shares * price, risk: shares * (price - stop) };
}

/** What a daily goal demands, set against what the rules did in the past. */
export function goalCheck(goal, capital, pastReturn) {
  const yearly = goal * TRADING_DAYS;
  return {
    yearly,
    needed: capital > 0 ? yearly / capital : null,
    pastDaily: capital > 0 ? (capital * pastReturn) / TRADING_DAYS : null,
    capitalNeeded: pastReturn > 0 ? yearly / pastReturn : null,
  };
}

/** What to do with a share the person already owns. */
export function holdingAdvice(stock) {
  if (!stock) return { signal: "WAIT", label: "No data", text: "This stock is not in today's list." };
  if (stock.signal === "SELL") return { signal: "SELL", label: "Sell", text: stock.reason };
  if (stock.signal === "WAIT") {
    return {
      signal: "WAIT",
      label: "Review",
      text: "The rules have no open trade here. If you bought on a suggestion from this app, its sell has already come.",
    };
  }
  return { signal: "HOLD", label: "Hold", text: "Keep it while the daily close stays above the stop." };
}

/** The stocks whose daily range narrowed the most, tightest first. */
export function tightest(stocks, count) {
  return stocks.filter((s) => s.narrow).sort((a, b) => b.narrow.tighter - a.narrow.tighter || a.name.localeCompare(b.name)).slice(0, count);
}

/** The stock a typed or picked text means: its exact symbol or name, or the only one that contains it. */
export function findStock(text, stocks) {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return null;
  const exact = stocks.find((s) => [s.symbol, s.name, `${s.name} (${s.symbol})`].some((t) => t.toLowerCase() === wanted));
  if (exact) return exact;
  const near = stocks.filter((s) => `${s.name} ${s.symbol}`.toLowerCase().includes(wanted));
  return near.length === 1 ? near[0] : null;
}

/** Whole days between the last price date and now. */
export function daysOld(asOf, now = new Date()) {
  return Math.floor((now - new Date(`${asOf}T00:00:00Z`)) / 86400000);
}

export const buyTotal = (shares, price, costs) => shares * price * (1 + costs.buy_pct / 100);
export const sellTotal = (shares, price, costs) => shares * price * (1 - costs.sell_pct / 100) - costs.sell_fixed;

/** Cash and profit for the account, trading charges included. */
export function account(capital, open, closed, priceOf, costs) {
  const paid = open.reduce((sum, t) => sum + buyTotal(t.shares, t.price, costs), 0);
  const worth = open.reduce((sum, t) => sum + t.shares * (priceOf(t.symbol) ?? t.price), 0);
  const banked = closed.reduce((sum, t) => sum + t.profit, 0);
  const cash = capital + banked - paid;
  return { cash, value: cash + worth, profit: cash + worth - capital };
}

/** Weekdays after `from`, up to and including `to` (both YYYY-MM-DD). */
export function weekdaysBetween(from, to) {
  let count = 0;
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = Date.parse(`${from}T00:00:00Z`) + 86400000; t <= end; t += 86400000) {
    const d = new Date(t).getUTCDay();
    if (d !== 0 && d !== 6) count++;
  }
  return count;
}
