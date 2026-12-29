import { TRADING_DAYS, account, buyTotal, daysOld, findStock, goalCheck, holdingAdvice, positionSize, sellTotal, tightest, weekdaysBetween } from "./logic.js";
import { unlock } from "./unlock.js";

const main = document.getElementById("main");
const dialog = document.getElementById("detail");
const WORDS = { BUY: "Buy", SELL: "Sell", HOLD: "Hold", WAIT: "Wait" };
let data, money, whole, bySymbol, everyStock;
const view = { filter: "ALL", search: "", sort: "signal", down: false };

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

// Browsers can refuse storage (private windows), so the app must work without it.
const memory = { goal: 1500, capital: 100000, open: [], closed: [], started: null, lists: [{ name: "My watchlist", symbols: [] }], list: 0 };
try {
  Object.assign(memory, JSON.parse(localStorage.getItem("trade-signals") || "{}"));
} catch { /* start fresh */ }
function save() {
  try { localStorage.setItem("trade-signals", JSON.stringify(memory)); } catch { /* kept for this visit only */ }
}

const percent = (v, digits = 1) => (v == null ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(digits)}%`);
const day = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(data.market.locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const moved = (v, digits) => h("span", { class: v > 0 ? "up" : v < 0 ? "down" : null }, v > 0 ? "▲ " : v < 0 ? "▼ " : "", percent(v, digits));
const tag = (signal, label = WORDS[signal]) => h("span", { class: `tag ${signal}` }, label);
const pair = (name, value) => [h("dt", {}, name), h("dd", {}, value)];
const opener = (stock, text = stock.name) => h("button", { class: "link", type: "button", onclick: () => showStock(stock) }, text);

function svg(tag, props, text) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}

function niceTicks(low, high, count = 4) {
  const rough = (high - low) / count, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough);
  const ticks = [];
  for (let t = Math.ceil(low / step) * step; t <= high + step / 1e6; t += step) ticks.push(t);
  return ticks;
}

/** Line chart with a crosshair, a legend and the same numbers as a table. */
function lineChart(dates, series, format, title) {
  const W = Math.min(main.clientWidth - 32, 680) < 480 ? 360 : 680, H = 260;
  const left = 56, right = 8, top = 10, bottom = 26;
  const all = series.flatMap((s) => s.values).filter((v) => v != null);
  const pad = (Math.max(...all) - Math.min(...all)) * 0.05 || 1;
  const low = Math.min(...all) - pad, high = Math.max(...all) + pad;
  const x = (i) => left + (i / Math.max(dates.length - 1, 1)) * (W - left - right);
  const y = (v) => top + (1 - (v - low) / (high - low)) * (H - top - bottom);
  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": title });
  for (const t of niceTicks(low, high)) {
    root.append(svg("line", { x1: left, x2: W - right, y1: y(t), y2: y(t), stroke: "var(--grid)" }));
    root.append(svg("text", { x: left - 8, y: y(t) + 4, "text-anchor": "end" }, format(t)));
  }
  const long = dates.length > 1 && new Date(dates.at(-1)) - new Date(dates[0]) > 5e10;
  const marks = W < 480 ? 3 : 5;
  for (let k = 0; k < marks; k++) {
    const i = Math.round((k * (dates.length - 1)) / (marks - 1));
    const label = new Date(`${dates[i]}T00:00:00Z`).toLocaleDateString(data.market.locale, long ? { year: "numeric", month: "short", timeZone: "UTC" } : { day: "numeric", month: "short", timeZone: "UTC" });
    root.append(svg("text", { x: x(i), y: H - 6, "text-anchor": k === 0 ? "start" : k === marks - 1 ? "end" : "middle" }, label));
  }
  for (const s of series) {
    let path = "", pen = false;
    s.values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      path += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = true;
    });
    root.append(svg("path", { d: path, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
  }
  const cross = svg("line", { y1: top, y2: H - bottom, stroke: "var(--axis)", visibility: "hidden" });
  root.append(cross);
  const tip = h("div", { class: "tip", hidden: true });
  const box = h("div", { class: "chart", tabindex: "0", "aria-label": `${title}. Use the left and right arrow keys to read values.` }, root, tip);
  let at = dates.length - 1;
  const show = (i) => {
    at = Math.max(0, Math.min(dates.length - 1, i));
    cross.setAttribute("x1", x(at)); cross.setAttribute("x2", x(at)); cross.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.replaceChildren(h("strong", {}, day(dates[at])), ...series.filter((s) => s.values[at] != null).map((s) => h("div", {}, `${s.name}: ${format(s.values[at])}`)));
    const px = (x(at) / W) * box.clientWidth;
    tip.style.left = `${px > box.clientWidth / 2 ? Math.max(0, px - tip.offsetWidth - 10) : px + 10}px`;
  };
  const hide = () => { cross.setAttribute("visibility", "hidden"); tip.hidden = true; };
  const point = (e) => {
    const r = root.getBoundingClientRect();
    show(Math.round((((e.clientX - r.left) / r.width) * W - left) / (W - left - right) * (dates.length - 1)));
  };
  box.addEventListener("pointermove", point);
  box.addEventListener("pointerdown", point);
  box.addEventListener("pointerleave", hide);
  box.addEventListener("blur", hide);
  box.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    show(at + (e.key === "ArrowLeft" ? -1 : 1));
  });
  const table = h("details", {}, h("summary", {}, "Show these numbers as a table"));
  table.addEventListener("toggle", () => {
    if (table.children.length > 1) return;
    table.append(h("div", { class: "scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "Date"), series.map((s) => h("th", {}, s.name)))),
      h("tbody", {}, dates.map((d, i) => h("tr", {}, h("td", {}, day(d)), series.map((s) => h("td", {}, s.values[i] == null ? "–" : format(s.values[i]))))).reverse()))));
  });
  return h("div", {},
    h("div", { class: "legend" }, series.map((s) => h("span", {}, h("i", { style: `background:${s.color}` }), s.name))), box, table);
}

const balance = () => account(memory.capital || 0, memory.open, memory.closed, (s) => bySymbol.get(s)?.close, data.costs);
const sizeFor = (stock) => positionSize(memory.capital, stock.close, stock.stop, data.portfolio, balance().cash / (1 + data.costs.buy_pct / 100));

function buy(symbol, shares, price) {
  const stock = bySymbol.get(symbol);
  memory.open.push({ symbol, shares, price, date: data.as_of, why: `${WORDS[stock.signal]}: ${stock.reason}`, claude: stock.opinion?.verdict ?? null });
  memory.started ??= data.as_of;
  save(); drawToday(); drawAccount();
}

function sell(trade) {
  const price = bySymbol.get(trade.symbol).close;
  const profit = sellTotal(trade.shares, price, data.costs) - buyTotal(trade.shares, trade.price, data.costs);
  memory.closed.push({ ...trade, exit: price, sold: data.as_of, profit });
  memory.open.splice(memory.open.indexOf(trade), 1);
  save(); drawToday(); drawAccount();
}

function sizeRows(stock) {
  const size = sizeFor(stock);
  if (!size) return pair("How many to buy", "Set your capital below");
  if (!size.shares) return pair("How many to buy", "0, not enough cash or too risky");
  return [
    ...pair("How many to buy", `${size.shares} shares`),
    ...pair("Money needed", whole.format(size.cost)),
    ...pair("Lost if the stop is hit", `about ${whole.format(size.risk)}`),
  ];
}

function actionCard(stock) {
  const buying = stock.signal === "BUY";
  const owned = memory.open.find((t) => t.symbol === stock.symbol);
  const size = buying && !owned ? sizeFor(stock) : null;
  return h("article", { class: "card" },
    h("div", { class: "head" }, h("h3", {}, opener(stock)), tag(stock.signal)),
    h("p", { class: "small muted" }, stock.reason),
    h("dl", {},
      pair("When", buying ? "Next market open" : "Next market open, if you hold it"),
      pair("Last close", money.format(stock.close)),
      buying ? [pair("Sell if it closes below", money.format(stock.stop)), sizeRows(stock)]
        : [pair("Closed below its stop of", money.format(stock.stop)), pair("Since the buy signal", moved(stock.close / stock.since_price - 1))]),
    stock.opinion && h("p", { class: "small opinion" }, h("strong", {}, stock.opinion.verdict === "skip" ? "Claude would skip this: " : "Claude agrees: "), stock.opinion.reason),
    size?.shares > 0 && h("button", { class: "primary", type: "button", "aria-label": `Practice buying ${size.shares} shares of ${stock.name}`, onclick: () => buy(stock.symbol, size.shares, stock.close) }, `Practice buying ${size.shares}`),
    buying && owned && h("p", { class: "small muted" }, "Already in your practice account."),
    !buying && owned && h("button", { class: "primary", type: "button", onclick: () => sell(owned) }, `Practice selling ${owned.shares}`));
}

function goalSection() {
  const past = data.backtest.results.strategy.annual_return;
  const out = h("div", { class: "goal" });
  const verdict = h("p", { class: "small muted" });
  const draw = () => {
    const g = goalCheck(memory.goal || 0, memory.capital, past);
    out.replaceChildren(
      h("div", {}, h("strong", {}, whole.format(g.yearly)), h("span", { class: "small muted" }, `your goal over a year of ${TRADING_DAYS} trading days`)),
      h("div", {}, h("strong", {}, g.needed == null ? "Add money" : `${(g.needed * 100).toFixed(0)}% a year`), h("span", { class: "small muted" }, "return your money would have to earn")),
      h("div", {}, h("strong", {}, g.capitalNeeded == null ? "None" : whole.format(g.capitalNeeded)), h("span", { class: "small muted" }, "money that would have averaged the goal at the past return")));
    const average = g.pastDaily == null ? "" : ` On your money that averages ${whole.format(g.pastDaily)} a trading day.`;
    verdict.textContent = `In the past test these rules returned ${percent(past)} a year before income tax.${average} Profits come in lumps, with many losing days and weeks, so this is a yardstick and not a promise. The app never raises risk to chase the goal.`;
  };
  const field = (label, key) => h("label", {}, label, h("input", {
    type: "number", inputmode: "numeric", min: "0", value: memory[key] ?? "", placeholder: "e.g. 100000",
    oninput: (e) => { memory[key] = e.target.value === "" ? null : Math.max(0, Number(e.target.value)); save(); draw(); drawToday(); drawAccount(); },
  }));
  draw();
  return h("section", { id: "goal" }, h("h2", {}, "Your goal"),
    h("div", { class: "card" }, h("div", { class: "fields" }, field("Practice money (₹)", "capital"), field("Daily goal (₹)", "goal")), out, h("div", { style: "height:12px" }), verdict));
}

const today = h("section", { id: "today" });
function drawToday() {
  const act = (signal) => data.stocks.filter((s) => s.signal === signal).sort((a, b) => b.momentum - a.momentum);
  const buys = act("BUY"), sells = act("SELL");
  today.replaceChildren(...[
    h("h2", {}, "What to do today"),
    h("p", { class: "muted" }, data.market_up
      ? `${data.market.name} is above its ${data.rules.slow_ma}-day average, so new buys are allowed.`
      : `${data.market.name} is below its ${data.rules.slow_ma}-day average, so new buys are paused.`),
    buys.length + sells.length
      ? h("div", { class: "grid" }, sells.map(actionCard), buys.map(actionCard))
      : h("div", { class: "card" }, h("h3", {}, "Nothing to buy or sell today"), h("p", { class: "muted" }, "No stock met the rules at the last close. Waiting is a normal result: these rules usually act a few times a month.")),
    buys.length > 1 && h("p", { class: "small muted", style: "margin-top:12px" }, `Strongest first. The rules hold at most ${data.portfolio.max_positions} stocks at a time, so skip buys once you are full or out of cash.`),
  ].filter(Boolean));
}

/** Finished trades, what they add up to, and room to write what was learned. */
function journal() {
  const done = memory.closed;
  if (!done.length) return h("p", { class: "small muted" }, "Your trading journal starts when you sell your first trade.");
  const total = done.reduce((sum, t) => sum + t.profit, 0);
  const charges = done.reduce((sum, t) => sum + (t.exit - t.price) * t.shares - t.profit, 0);
  const won = done.filter((t) => t.profit > 0).length;
  return h("details", { open: true }, h("summary", {}, `Trading journal (${done.length} finished)`),
    h("p", { class: "muted" }, `${won} of ${done.length} made money. Total result ${whole.format(total)}, after ${whole.format(charges)} of trading charges.${done.length < 30 ? " Too few trades to judge the rules yet: wait for about 30." : ""}`),
    h("div", { class: "grid" }, [...done].reverse().map((t) => h("article", { class: "card" },
      h("div", { class: "head" }, h("h3", {}, bySymbol.get(t.symbol)?.name ?? t.symbol), h("span", { class: t.profit > 0 ? "up" : "down" }, whole.format(t.profit))),
      h("p", { class: "small muted" }, `${t.shares} shares, ${money.format(t.price)} on ${day(t.date)} to ${money.format(t.exit)} on ${day(t.sold)}`),
      t.why && h("p", { class: "small" }, `Bought on ${t.why}${t.claude ? ` Claude said ${t.claude}.` : ""}`),
      h("label", {}, "What I learned", h("textarea", { rows: "2", oninput: (e) => { t.note = e.target.value; save(); } }, t.note || ""))))));
}

const mine = h("section", { id: "account" });
function drawAccount() {
  const now = balance();
  const days = memory.started ? weekdaysBetween(memory.started, data.as_of) : 0;
  const perDay = days ? now.profit / days : null;
  const stat = (value, label) => h("div", {}, h("strong", {}, value), h("span", { class: "small muted" }, label));
  const select = h("select", { required: true }, h("option", { value: "" }, "Choose a stock"), [...data.stocks].sort((a, b) => a.name.localeCompare(b.name)).map((s) => h("option", { value: s.symbol }, s.name)));
  const shares = h("input", { type: "number", min: "1", step: "1", required: true, inputmode: "numeric" });
  const price = h("input", { type: "number", min: "0.01", step: "0.01", required: true, inputmode: "decimal" });
  const problem = h("p", { class: "small down", role: "alert" });
  const form = h("form", { class: "fields", onsubmit: (e) => {
    e.preventDefault();
    if (buyTotal(+shares.value, +price.value, data.costs) > now.cash) {
      problem.textContent = `That costs more than the ${whole.format(now.cash)} of cash left. Buy fewer shares, or raise the practice money above.`;
      return;
    }
    buy(select.value, +shares.value, +price.value);
  } }, h("label", {}, "Stock", select), h("label", {}, "Shares", shares), h("label", {}, "Price paid (₹)", price), h("button", {}, "Add trade"));
  mine.replaceChildren(...[
    h("h2", {}, "Practice account"),
    h("p", { class: "muted" }, "Pretend money, so you can see if the rules suit you before risking any of your own. Practice trades use the last closing price and include trading charges."),
    h("div", { class: "card goal" },
      stat(whole.format(now.value), "worth now"),
      stat(h("span", {}, whole.format(now.profit)), "profit or loss so far"),
      stat(whole.format(now.cash), "cash left"),
      stat(perDay == null ? "–" : whole.format(perDay), `average a weekday, against your goal of ${whole.format(memory.goal || 0)}`)),
    memory.open.length ? h("div", { class: "grid" }, memory.open.map((trade) => {
      const stock = bySymbol.get(trade.symbol), advice = holdingAdvice(stock);
      return h("article", { class: "card" },
        h("div", { class: "head" }, h("h3", {}, stock ? opener(stock) : trade.symbol), tag(advice.signal, advice.label)),
        h("p", { class: "small muted" }, advice.text),
        stock && h("dl", {},
          pair("You own", `${trade.shares} at ${money.format(trade.price)}`),
          pair("Last close", money.format(stock.close)),
          pair("Change since you bought", h("span", {}, `${whole.format((stock.close - trade.price) * trade.shares)} `, moved(stock.close / trade.price - 1))),
          stock.stop != null && pair("Sell if it closes below", money.format(stock.stop))),
        h("div", { class: "filters" },
          stock && h("button", { type: "button", "aria-label": `Sell ${stock.name}`, onclick: () => sell(trade) }, "Sell"),
          h("button", { type: "button", "aria-label": `Delete ${stock ? stock.name : trade.symbol}, added by mistake`, onclick: () => { memory.open.splice(memory.open.indexOf(trade), 1); save(); drawToday(); drawAccount(); } }, "Added by mistake")));
    })) : h("p", { class: "muted", style: "margin-top:12px" }, "No trades yet. When a Buy appears above, press its practice button."),
    journal(),
    h("details", {}, h("summary", {}, "Add a trade yourself"), form, problem),
  ].filter(Boolean));
}

const list = h("section", { id: "stocks" });
const ORDER = { SELL: 0, BUY: 1, HOLD: 2, WAIT: 3 };
function drawRows(body, count) {
  const keys = { name: (s) => s.name, signal: (s) => ORDER[s.signal], close: (s) => s.close, change: (s) => s.change, momentum: (s) => s.momentum, level: (s) => s.stop ?? s.buy_above };
  const key = keys[view.sort], text = view.search.trim().toLowerCase();
  const rows = data.stocks
    .filter((s) => (view.filter === "ALL" || s.signal === view.filter) && `${s.name} ${s.symbol} ${s.sector}`.toLowerCase().includes(text))
    .sort((a, b) => {
      const p = key(a), q = key(b);
      const order = typeof p === "string" ? p.localeCompare(q) : (p ?? -Infinity) - (q ?? -Infinity);
      return (view.down ? -order : order) || a.name.localeCompare(b.name);
    });
  count.textContent = `${rows.length} of ${data.stocks.length} stocks`;
  body.replaceChildren(...rows.map((s) => h("tr", {},
    h("td", {}, opener(s), s.stale && h("span", { class: "small muted" }, " (old price)")),
    h("td", {}, tag(s.signal)),
    h("td", {}, money.format(s.close)),
    h("td", { class: "wide" }, moved(s.change)),
    h("td", { class: "wide" }, moved(s.momentum)),
    h("td", { class: "wide" }, s.signal === "WAIT" ? (s.buy_above == null ? "–" : `Above ${money.format(s.buy_above)}`) : `Stop ${money.format(s.stop)}`))));
  if (!rows.length) body.append(h("tr", {}, h("td", { colspan: "6" }, "No stock matches. Clear the search or choose All.")));
}
function drawList() {
  const body = h("tbody"), count = h("p", { class: "small muted", role: "status" });
  const refresh = () => drawRows(body, count);
  const filters = ["ALL", "BUY", "SELL", "HOLD", "WAIT"].map((f) => h("button", {
    type: "button", "aria-pressed": String(view.filter === f),
    onclick: (e) => { view.filter = f; filters.forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget))); refresh(); },
  }, f === "ALL" ? "All" : `${WORDS[f]} ${data.stocks.filter((s) => s.signal === f).length}`));
  const heads = [["name", "Stock"], ["signal", "Signal"], ["close", "Last close"], ["change", "Day", 1], ["momentum", "6 months", 1], ["level", "Level to watch", 1]].map(([key, label, wide]) => {
    const th = h("th", { class: wide && "wide", scope: "col" }, h("button", { type: "button", onclick: () => {
      view.down = view.sort === key ? !view.down : false; view.sort = key;
      heads.forEach((other) => other.removeAttribute("aria-sort"));
      th.setAttribute("aria-sort", view.down ? "descending" : "ascending");
      refresh();
    } }, label));
    return th;
  });
  list.replaceChildren(h("h2", {}, `${data.market.name} stocks`), h("p", { class: "muted" }, "Tap a stock for its chart and levels."),
    h("div", { class: "filters" }, filters, h("input", { type: "search", placeholder: "Search name or sector", "aria-label": "Search stocks", oninput: (e) => { view.search = e.target.value; refresh(); } })),
    count, h("div", { class: "card scroll", style: "padding:4px 8px" }, h("table", {}, h("thead", {}, h("tr", {}, heads)), body)));
  refresh();
}

function listButton(stock) {
  const current = currentList(), button = h("button", { type: "button", onclick: () => {
    const at = current.symbols.indexOf(stock.symbol);
    if (at < 0) current.symbols.push(stock.symbol); else current.symbols.splice(at, 1);
    save(); drawWatch(); label();
  } });
  const label = () => { button.textContent = current.symbols.includes(stock.symbol) ? `Remove from ${current.name}` : `Add to ${current.name}`; };
  label();
  return button;
}

function showStock(stock) {
  const c = stock.chart, close = () => dialog.close();
  dialog.replaceChildren(
    h("div", { class: "head" }, h("div", {}, h("h2", { id: "detail-title" }, stock.name), h("p", { class: "muted small" }, `${stock.symbol} · ${stock.sector} · close on ${day(stock.date)}`)), h("button", { type: "button", onclick: close }, "Close")),
    h("p", {}, badge(stock), " ", stock.reason ?? `The Buy and Sell rules are only tested on ${data.market.name} stocks, so there is no suggestion here.`),
    h("dl", {},
      pair("Last close", h("span", {}, `${money.format(stock.close)} `, moved(stock.change))),
      stock.narrow && pair("Day's range", `${narrowText(stock)} narrower than usual`),
      stock.stop != null && pair("Stop", money.format(stock.stop)),
      stock.buy_above != null && pair(`${data.rules.breakout_days}-day high to beat`, money.format(stock.buy_above)),
      stock.since && pair("Buy signal", `${day(stock.since)} at ${money.format(stock.since_price)}`),
      stock.signal === "BUY" && sizeRows(stock)),
    listButton(stock),
    lineChart(c.dates ?? data.watched_dates, [
      { name: "Close", values: c.close, color: "var(--s1)" },
      ...(c.stop ? [{ name: "Stop", values: c.stop, color: "var(--s2)" }] : []),
      ...(c.average.some((v) => v != null) ? [{ name: `${data.rules.slow_ma}-day average`, values: c.average, color: "var(--s3)" }] : []),
    ], (v) => v.toLocaleString(data.market.locale, { maximumFractionDigits: 0 }), `${stock.name} price history`));
  dialog.showModal();
}
dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });

/** Signal for tested stocks. The others only ever say that they are for watching. */
const badge = (stock) => (stock.signal ? tag(stock.signal) : tag("WATCH", "Watch only"));
const narrowText = (stock) => (stock.narrow ? `${Math.round(stock.narrow.tighter * 100)}%` : "–");

function stockTable(stocks, last) {
  return h("div", { class: "card scroll", style: "padding:4px 8px" }, h("table", {},
    h("thead", {}, h("tr", {}, ["Stock", "Last close", "Day"].map((t) => h("th", { scope: "col" }, t)), h("th", { scope: "col", class: "wide" }, "6 months"), h("th", { scope: "col" }, last ? "" : "Narrower by"))),
    h("tbody", {}, stocks.map((s) => h("tr", {},
      h("td", {}, opener(s), s.stale && h("span", { class: "small muted" }, " (old price)")),
      h("td", {}, money.format(s.close)), h("td", {}, moved(s.change)), h("td", { class: "wide" }, moved(s.momentum)),
      h("td", {}, last ? last(s) : narrowText(s)))))));
}

const watch = h("section", { id: "watch" });
function currentList() {
  if (!memory.lists.length) memory.lists.push({ name: "My watchlist", symbols: [] });
  memory.list = Math.min(memory.list, memory.lists.length - 1);
  return memory.lists[memory.list];
}
function drawWatch(message = "") {
  const current = currentList();
  const again = (text) => { save(); drawWatch(text); };
  const stocks = current.symbols.map((s) => everyStock.get(s)).filter(Boolean);
  const gone = current.symbols.filter((s) => !everyStock.has(s));
  const remove = (symbol, name) => h("button", { type: "button", "aria-label": `Remove ${name} from ${current.name}`, onclick: () => { current.symbols.splice(current.symbols.indexOf(symbol), 1); again(`${name} removed.`); } }, "Remove");
  const pick = h("input", { list: "every-stock", required: true, autocomplete: "off", placeholder: "Name or symbol" });
  const title = h("input", { required: true, maxlength: "30", placeholder: "e.g. Banks" });
  watch.replaceChildren(...[
    h("h2", {}, "Your watchlists"),
    h("p", { class: "muted" }, `Stocks you want to keep an eye on. They are saved only on this device. You can choose from ${everyStock.size} stocks.`),
    h("div", { class: "filters", role: "group", "aria-label": "Watchlists" }, memory.lists.map((l, i) => h("button", { type: "button", "aria-pressed": String(i === memory.list), onclick: () => { memory.list = i; again(); } }, `${l.name} (${l.symbols.length})`))),
    h("form", { class: "fields", onsubmit: (e) => {
      e.preventDefault();
      const stock = findStock(pick.value, [...everyStock.values()]);
      if (!stock) return drawWatch(`No single match for “${pick.value}”. Pick one from the suggestions. If it is not there, the app does not have its prices yet.`);
      if (current.symbols.includes(stock.symbol)) return drawWatch(`${stock.name} is already in this list.`);
      current.symbols.push(stock.symbol);
      again(`${stock.name} added.`);
    } }, h("label", {}, `Add a stock to ${current.name}`, pick), h("button", { class: "primary" }, "Add")),
    h("datalist", { id: "every-stock" }, [...everyStock.values()].map((s) => h("option", { value: `${s.name} (${s.symbol})` }))),
    h("p", { class: "small", role: "status" }, message),
    stocks.length ? stockTable(stocks, (s) => remove(s.symbol, s.name)) : h("p", { class: "muted" }, "This list is empty."),
    gone.map((s) => h("p", { class: "small muted" }, `No prices today for ${s}. `, remove(s, s))),
    h("details", {}, h("summary", {}, "Add or delete a watchlist"),
      h("form", { class: "fields", onsubmit: (e) => {
        e.preventDefault();
        const name = title.value.trim();
        if (!name) return;
        memory.list = memory.lists.push({ name, symbols: [] }) - 1;
        again(`${name} created.`);
      } }, h("label", {}, "New watchlist name", title), h("button", {}, "Create")),
      memory.lists.length > 1 && (current.symbols.length
        ? h("p", { class: "small muted" }, `To delete ${current.name}, remove its stocks first.`)
        : h("button", { type: "button", onclick: () => { memory.lists.splice(memory.list, 1); memory.list = 0; again(`${current.name} deleted.`); } }, `Delete ${current.name}`))),
  ].flat().filter(Boolean));
}

function scannerSection() {
  const { test, shown, tighter_by } = data.scanner, all = [...everyStock.values()];
  const count = all.filter((s) => s.narrow).length, rows = tightest(all, shown), week = test.horizons[0];
  return h("section", { id: "scanner" }, h("h2", {}, "Narrowing range scanner"),
    h("p", { class: "muted" }, "Stocks that moved much less than usual on the last day."),
    h("p", { class: "notice" }, h("strong", {}, "A list to look at, not a reason to buy. "),
      `On past prices, listed stocks averaged ${percent(week.listed.gain, 2)} over the next ${week.days} trading days, against ${percent(week.usual, 2)} for all stocks. The gap is far smaller than the roughly ${(test.round_trip_cost * 100).toFixed(1)}% it costs to buy and sell.`),
    rows.length ? stockTable(rows) : h("p", { class: "muted" }, "No stock narrowed enough on the last day."),
    h("p", { class: "small muted", style: "margin-top:12px" }, `The ${rows.length} narrowest of ${count} that qualified, out of ${all.length} stocks.`),
    h("details", {}, h("summary", {}, "How the scanner was tested"),
      h("p", {}, `A stock qualifies when its high-to-low range for the day is more than ${tighter_by * 100}% smaller than its average over the nine days before. The test covers ${test.stocks} stocks from ${day(test.from)} to ${day(test.to)}. Each listed stock is bought at the next day's opening price and compared with all the stocks on the same day, before charges.`),
      h("div", { class: "scroll" }, h("table", {},
        h("thead", {}, h("tr", {}, ["Trading days held", "All stocks", "Listed", `Narrowest ${shown}`, "Moves vs usual"].map((t) => h("th", { scope: "col" }, t)))),
        h("tbody", {}, test.horizons.map((r) => h("tr", {}, h("td", {}, `${r.days}`), h("td", {}, percent(r.usual, 2)), h("td", {}, percent(r.listed.gain, 2)), h("td", {}, percent(r.top.gain, 2)), h("td", {}, `${Math.round(r.move_size * 100)}%`)))))),
      h("p", { style: "margin-top:12px" }, `The idea behind this scanner is that a quiet stock is about to make a big move. The last column shows that did not happen: the moves that followed were about the usual size. The rule also picks ${Math.round(test.share_listed * 100)}% of stocks on a normal day, so being listed is common.`)));
}

function recordSection() {
  const t = data.backtest, r = t.results, names = { strategy: "These rules", hold_all: "Holding every stock", index: `${data.market.name} index` };
  const won = r.strategy.annual_return > r.hold_all.annual_return;
  const calmer = r.strategy.worst_fall > r.hold_all.worst_fall;
  const plain = `${won ? "The rules earned more than" : "The rules earned less than"} simply holding the same stocks, ${won === calmer ? "and" : "but"} their worst fall was ${calmer ? "smaller" : "bigger"}.`;
  const row = (label, key) => h("tr", {}, h("td", {}, label), Object.keys(names).map((n) => h("td", {}, percent(r[n][key]))));
  return h("section", { id: "record" }, h("h2", {}, "Track record on past prices"),
    h("p", { class: "muted" }, `${plain} Tested from ${day(t.from)} to ${day(t.to)}, after trading charges and before income tax.`),
    h("div", { class: "card" },
      h("div", { class: "scroll" }, h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, ""), Object.values(names).map((n) => h("th", { scope: "col" }, n)))),
        h("tbody", {}, row("Return per year", "annual_return"), row("Worst fall", "worst_fall"), row(`Per year to ${day(t.middle)}`, "first_half"), row("Per year since then", "second_half")))),
      t.trades.count > 0 && h("p", { class: "small muted", style: "margin-top:12px" }, `${t.trades.count} finished trades. ${(t.trades.win_rate * 100).toFixed(0)}% made money. Average winner ${percent(t.trades.average_win)}, average loser ${percent(t.trades.average_loss)}. A typical trade lasted ${Math.round(t.trades.median_days)} calendar days.`),
      h("h3", { style: "margin-top:20px" }, "Growth of 100, at the end of each week"),
      lineChart(t.curve.dates, Object.keys(names).map((n, i) => ({ name: names[n], values: t.curve[n], color: `var(--s${i + 1})` })), (v) => v.toFixed(0), "Growth of 100 for the rules, holding every stock and the index")),
    h("details", {}, h("summary", {}, "How the rules and the test work"),
      h("p", {}, `Buy when a stock closes above its highest close of the last ${data.rules.breakout_days} trading days, sits above its ${data.rules.slow_ma}-day average with the ${data.rules.fast_ma}-day average higher still, and the ${data.market.name} is above its own ${data.rules.slow_ma}-day average. Sell when it closes below a stop set ${data.rules.stop_atr} average daily ranges under the highest close since the buy. The stop only moves up.`),
      h("p", {}, `Each buy risks about ${data.portfolio.risk_per_trade * 100}% of capital, takes at most ${data.portfolio.max_position_weight * 100}% of it, and at most ${data.portfolio.max_positions} stocks are held. The test buys and sells at the next day's opening price.`),
      h("p", {}, "When Claude's second opinion is switched on, it can only agree or say skip. It is not part of this test, so treat it as a comment and not as proven."),
      h("p", {}, "The test has a known flaw: it uses today's index members, which are today's winners. That flatters both the rules and holding every stock, so compare those two with each other. The index line leaves out dividends, so it understates what an index fund would have earned.")));
}

function render() {
  const old = daysOld(data.as_of);
  document.getElementById("asof").textContent = `${data.market.name} stocks, prices at the close on ${day(data.as_of)}`;
  bySymbol = new Map(data.stocks.map((s) => [s.symbol, s]));
  everyStock = new Map([...data.stocks, ...data.watched].sort((a, b) => a.name.localeCompare(b.name)).map((s) => [s.symbol, s]));
  drawToday(); drawAccount(); drawList(); drawWatch();
  main.replaceChildren(...[
    data.sample && h("p", { class: "notice bad" }, h("strong", {}, "Sample data. "), "These prices are invented to show how the app works. Do not trade on them."),
    old > 5 && !data.sample && h("p", { class: "notice bad" }, h("strong", {}, "Old prices. "), `The last update was ${old} days ago, so do not act on these suggestions until it refreshes.`),
    data.behind && old <= 5 && h("p", { class: "notice" }, h("strong", {}, "Not the latest close. "), `The latest closing prices were not complete yet, so this uses ${day(data.as_of)}. Check again after the next update before acting.`),
    today, watch, scannerSection(), goalSection(), mine, list, recordSection(),
    data.missing.length > 0 && h("p", { class: "small muted" }, `No prices today for: ${data.missing.join(", ")}.`),
  ].filter(Boolean));
  main.append(h("details", {}, h("summary", {}, "Words used here"), h("dl", { class: "words" },
    [["Close", "The last price of the day, at 3:30 pm."],
      ["Stop", "The price that tells you to get out. If a stock closes below it, sell the next morning."],
      ["Uptrend", `The price is above its average of the last ${data.rules.slow_ma} trading days.`],
      ["Risk", "What you would lose if the stop is hit. A sudden overnight fall can make the real loss bigger."]].map(([a, b]) => [h("dt", {}, a), h("dd", {}, b)]))));
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

const KEY = "trade-signals-passphrase";
const remembered = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

function askPassphrase(box, wrong) {
  document.getElementById("asof").textContent = "Locked";
  const input = h("input", { type: "password", autocomplete: "current-password", required: true });
  const keep = h("input", { type: "checkbox", checked: true });
  const button = h("button", { class: "primary" }, "Open");
  const problem = h("p", { class: "small down", role: "alert" }, wrong ? "That passphrase did not open it. Try again." : "");
  main.replaceChildren(h("form", { class: "card lock", onsubmit: async (e) => {
    e.preventDefault();
    button.disabled = true;
    try {
      data = await unlock(box, input.value);
    } catch {
      button.disabled = false;
      problem.textContent = "That passphrase did not open it. Try again.";
      return;
    }
    try { if (keep.checked) localStorage.setItem(KEY, input.value); } catch { /* ask again next time */ }
    start();
  } }, h("h2", {}, "Enter your passphrase"), h("p", { class: "muted" }, "This page is public, so your suggestions are locked."),
    h("label", {}, "Passphrase", input), h("label", { class: "check" }, keep, "Remember on this device"), button, problem));
}

function start() {
  const currency = { style: "currency", currency: data.market.currency };
  money = new Intl.NumberFormat(data.market.locale, { ...currency, minimumFractionDigits: 2 });
  whole = new Intl.NumberFormat(data.market.locale, { ...currency, maximumFractionDigits: 0 });
  render();
}

async function load() {
  let file;
  try {
    const response = await fetch("data.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(response.status);
    file = await response.json();
  } catch {
    document.getElementById("asof").textContent = "Prices could not be loaded";
    main.replaceChildren(h("div", { class: "card" }, h("p", {}, "The latest suggestions could not be loaded. Check your connection and try again."), h("button", { type: "button", onclick: load }, "Try again")));
    return;
  }
  if (file.locked) {
    const saved = remembered();
    if (!saved) return askPassphrase(file);
    try { data = await unlock(file, saved); } catch { return askPassphrase(file, true); }
  } else data = file;
  start();
}
load();
