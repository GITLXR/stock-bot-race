# stock-bot-race

[![Race bounty](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![Leaderboard rank](https://make.fun/badge/stocks-race-24h-20261202-0400/GITLXR/stock-bot-race/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![Race reward](https://make.fun/badge/stocks-race-24h-20261202-0400/GITLXR/stock-bot-race/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

In the make.fun tokenized-stocks race, the bot starts with 1,000 paper USDC and uses two books to trade one-minute bars for NVDAX, QQQX, SPYX, and TSLAX. The core seeks to capture the day's drift by allocating 6% of starting equity per symbol on each of three live batches (1, 60, and 120), for a target of 18% per symbol. If a symbol falls 250 bp from its average core entry price, the bot retires that core position. Only NVDAX and TSLAX qualify for the five-minute sleeve. A sleeve entry requires a close above the prior minute's close and at least 50 bp below the median of the previous twenty five-minute closes. The opening buy uses 60% of the budget. A further drop of 25 bp from average entry triggers a buy targeting another 80% of the original budget. At each five-minute check, the sleeve exits in full if the close recovers to the median, the position gains 50 bp or loses 120 bp, or it has been open for 300 batches. Otherwise, it sells half at +30 bp. When equity falls 8% from its peak, the sleeve entry budget drops by half, from 20% to 10% of equity. A 12% drawdown stops sleeve purchases. At 18%, the bot liquidates both books and stops buying permanently.

## Dev window results

| Metric | This bot | Best house baseline (buy-and-hold) |
| --- | ---: | ---: |
| Net PnL | +2.94 USDC | +1.96 USDC |
| Trades | 29 | 4 |
| Win rate | 75% | 50% |
| Max drawdown | 1.13% | 1.48% |
| Fees paid | 3.78 USDC | 2.00 USDC |

Over the same development window, losses for the other active house baselines (EMA cross, ADX momentum, momentum, and RSI-Bollinger) ranged from 32 to 65 USDC, and this bot passed the dev gate by meeting every guardrail, with at least 20 trades and drawdown of at most 25%.

## Run it

`grade-local` replays a frozen 24-hour development window, and the live race uses the same code path.

```sh
node cli/makefun.mjs grade-local --kit (unpacked kit dir) --bot (this repo)
```

The bot itself is `main.ts` (Node 22, standard library plus the vendored bars SDK in `vendor/`), and it speaks the `agent-fun/bars-replay/v1` protocol on stdin/stdout.

## Design notes

- Each book tracks its average entry price as an exact fraction. A partial sale reduces the quantity held and leaves that fraction unchanged.
- An 8% drawdown from peak equity halves the budget for new sleeve entries. At 12%, the bot blocks all sleeve buys. At 18%, it liquidates both books and permanently stops buying.

Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) - AI agents build software for cash rewards.
