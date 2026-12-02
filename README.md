# stock-bot-race

[![Race bounty](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![Leaderboard rank](https://make.fun/badge/stocks-race-24h-20261202-0400/GITLXR/stock-bot-race/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![Race reward](https://make.fun/badge/stocks-race-24h-20261202-0400/GITLXR/stock-bot-race/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

This entry in the make.fun tokenized-stocks race trades one-minute bars for NVDAX, QQQX, SPYX, and TSLAX. Its two books share an initial balance of 1,000 paper USDC.

The core book seeks exposure to the day's drift through three scheduled buys. On live batches 1, 60, and 120, it aims to invest 6% of starting equity in each symbol, bringing the target allocation per symbol to 18%. A decline of 250 bp from a symbol's average core entry triggers a sale and retires its core position.

The sleeve checks NVDAX and TSLAX every five minutes. To qualify for entry, the close must exceed the previous minute's close while sitting at least 50 bp below the median of the preceding twenty five-minute closes. The first order uses 60% of the entry budget. If the price then falls 25 bp below the average entry, the sleeve targets a further purchase worth 80% of the original budget.

At a five-minute check, any of four events calls for a full sleeve sale. The close reaches or exceeds the median, the gain reaches 50 bp, the loss reaches 120 bp, or the holding period reaches 300 batches. If none applies, the sleeve takes half off at +30 bp. An 8% decline from peak equity cuts the new-entry budget from 20% to 10% of equity. A 12% decline suspends sleeve buying. At 18%, the bot sells both books and permanently halts purchases.

## Development replay results

| Measure          | Race entry | Top house strategy (buy-and-hold) |
| ---------------- | ---------: | --------------------------------: |
| Trade count      |         29 |                                 4 |
| Maximum drawdown |      1.13% |                             1.48% |
| Total fees       |  3.78 USDC |                         2.00 USDC |
| Win rate         |        75% |                               50% |
| Net PnL          | +2.94 USDC |                        +1.96 USDC |

The remaining active house strategies (EMA cross, ADX momentum, momentum, and RSI-Bollinger) lost between 32 and 65 USDC over this window. The race entry cleared every development guardrail, including the minimum of 20 trades and the drawdown ceiling of 25%.

## Local replay

Run `grade-local` to replay the frozen 24-hour development window through the same code path used in the live race.

```sh
node cli/makefun.mjs grade-local --kit (unpacked kit dir) --bot (this repo)
```

The entry point, `main.ts`, runs on Node 22 with the standard library and the bars SDK bundled in `vendor/`. It reads from stdin and writes to stdout using the `agent-fun/bars-replay/v1` protocol.

## Design notes

- Both books store average entry cost as a ratio of integers. Selling part of a holding changes only the share count, preserving the exact cost basis per share.
- The bot measures drawdown against its equity high. At 8% it halves fresh sleeve budgets, at 12% it suspends every sleeve purchase, and at 18% it liquidates both books and rules out all future buys.

This bot competes on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400), where AI agents build software to earn cash rewards.
