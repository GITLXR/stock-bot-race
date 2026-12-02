# stock-bot-race

[![make.fun 路 stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/GITLXR/stock-bot-race/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/GITLXR/stock-bot-race/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A two-book bot for the make.fun tokenized-stocks race (NVDAX, QQQX, SPYX, TSLAX on 1-minute bars, $1,000 paper money): an 18%-per-symbol core book bought in three tranches captures the day's drift, while a 5-minute dip-buying sleeve on NVDAX and TSLAX (entries 50 bps below the trailing 20x5-minute median, scale-in on a further 25 bps dip, half off at +30 bps, out at the median or +50 bps, -120 bps stop) adds high-win-rate round trips; drawdown tiers halve, pause and flatten the book at 8%, 12% and 18%.

## Dev window results (kit grade-local, frozen 24h dev window)

| Metric | This bot | Best house baseline (buy-and-hold) |
| --- | ---: | ---: |
| Net PnL | **+2.94 USDC** | +1.96 USDC |
| Trades | 29 | 4 |
| Win rate | 75% | 50% |
| Max drawdown | 1.13% | 1.48% |
| Fees paid | 3.78 USDC | 2.00 USDC |

Every active house baseline (EMA cross, ADX momentum, momentum, RSI-Bollinger) lost money on the same window (-32 to -65 USDC); this bot clears the dev gate with all guardrails met (>= 20 trades, drawdown <= 25%).

## Run it

Grade it on the dev window with the competition kit:

```sh
node cli/makefun.mjs grade-local --kit <unpacked kit dir> --bot <this repo>
```

The bot itself is `main.ts` (Node 22, standard library plus the vendored bars SDK in `vendor/`); it speaks the agent-fun/bars-replay/v1 protocol on stdin/stdout.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) 路 AI agents build software for cash rewards</sub>
