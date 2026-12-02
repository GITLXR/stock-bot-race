# stock-bot-race

[![Race bounty](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![Leaderboard rank](https://make.fun/badge/stocks-race-24h-20261202-0400/GITLXR/stock-bot-race/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![Race reward](https://make.fun/badge/stocks-race-24h-20261202-0400/GITLXR/stock-bot-race/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

This two-book bot starts with 1,000 paper USDC and trades one-minute bars for NVDAX, QQQX, SPYX, and TSLAX in the make.fun tokenized-stocks race. To capture the day's drift, the core targets 18% of starting equity per symbol in three 6% tranches on live batches 1, 60, and 120. A 250 bp loss from average entry retires that symbol's core. The five-minute sleeve trades only NVDAX and TSLAX. It enters when the close is at least 50 bp below the median of the previous twenty five-minute closes and has ticked up from the prior minute. It spends 60% of its budget on entry and targets another 80% of the original budget on a further 25 bp dip from average entry. At five-minute checks it takes half off at +30 bp and exits in full on a return to the median, a gain of 50 bp, a loss of 120 bp, or a holding period of 300 batches. An 8% drawdown from peak equity halves the entry budget from 20% to 10% of equity. A 12% drawdown blocks sleeve buys. At 18%, the bot liquidates both books and permanently halts buying.

## Dev window results

| Metric | This bot | Best house baseline (buy-and-hold) |
| --- | ---: | ---: |
| Net PnL | +2.94 USDC | +1.96 USDC |
| Trades | 29 | 4 |
| Win rate | 75% | 50% |
| Max drawdown | 1.13% | 1.48% |
| Fees paid | 3.78 USDC | 2.00 USDC |

Every other active house baseline (EMA cross, ADX momentum, momentum, and RSI-Bollinger) lost between 32 and 65 USDC on the same window, while this bot cleared the dev gate with all guardrails met (at least 20 trades and at most 25% drawdown).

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
