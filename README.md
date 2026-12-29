# Trade signals

A small app that suggests which Nifty 50 stocks to buy, hold or sell, at what price to get out, and how many shares fit a set risk limit. It also has your own watchlists, a scanner for stocks whose daily range is narrowing, and a practice account with pretend money. It never places orders.

## How it works

1. After each market close, GitHub Actions downloads daily prices from Yahoo Finance.
2. `engine/strategy.py` applies the rules and `engine/backtest.py` replays them on past prices, with trading charges.
3. The result is saved as `data.json` next to the web page in `site/` and deployed to GitHub Pages.

If too few prices arrive, the build stops and the last good version stays online.

The flow follows the video this was built from: prices, then Python rules, then Claude's opinion, then risk limits, then a practice trade and a journal.

## Turn it on (once)

1. **Settings → Secrets and variables → Actions → New repository secret.** Name it `APP_PASSPHRASE` and choose a passphrase. You type the same one to open the app. A short one is fine for a quick test, but anyone can download the locked file and guess, so use at least 16 characters, such as five random words, for real use.
2. **Settings → Pages.** Set **Source** to **GitHub Actions**.
3. Merge to `main`, or run the workflow from the **Actions** tab.

Optional: add a second secret, `ANTHROPIC_API_KEY`, to get Claude's second opinion on new buys. It is billed per use to your Anthropic account, and only on days with a new buy.

## Change it

`config/settings.json` holds the rules, risk limits, charges and market. `config/universe.csv` lists the stocks that get Buy and Sell suggestions. `config/watch.csv` lists about 220 more that can only be scanned and put on a watchlist: add a line with the NSE symbol, name and sector to include another. For another market, change both. Charges are entered as percentages of trade value.

The Nifty 50 changes twice a year, at the end of March and September, so update the list then.

## The narrowing range scanner

It lists stocks whose high-to-low range for the day is more than 10% below the average of the nine days before. It is a list to look at, not a reason to buy. On past prices since January 2017, listed stocks did about as well as all the others, and the moves that followed were no bigger than usual. `python -m engine.scanner` repeats the test and rewrites `config/scanner_test.json`, which the app shows.

## Run it yourself

```
pip install -r requirements.txt pytest
python -m pytest -q && node --test tests/logic.test.mjs
python -m engine.build --out build/site --sample   # invented prices
python -m engine.build --check                     # real prices, summary only
python -m http.server -d build/site
```

## Good to know

- This repository and the page are public, so real prices and suggestions are only published locked with your passphrase. Your money, goal, trades and watchlists stay in your own browser. Never commit passwords or broker keys.
- Keep the passphrase to yourself. In India, giving the public stock suggestions needs SEBI registration, and [SEBI says](https://www.sebi.gov.in/sebi_data/attachdocs/nov-2024/1730717924773.pdf) offering paper trading on listed companies' prices to the public breaks its rules. This app is for your own use.
- Suggestions are rule-based, not advice, and can lose money. The backtest uses today's index members, which flatters its results.
- GitHub pauses scheduled runs after 60 days without repository activity. The Actions tab has a button to turn them back on.
