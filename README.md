# Token Radar · radar-9

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r9/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r9/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

Entry for make.fun's [token-radar-01](https://make.fun/c/token-radar-01) bounty: a dashboard that finds DeFi protocols which record no token yet, ranks them by the value a token would plausibly carry today, and prices the farm for each one.

## The board

The snapshot holds 758 protocols, and every one is accounted for on the first screen:

- **198 ranked**: every pre-token protocol that is not a wrapped, staked or versioned product of a token that already trades. All 40 watchlist protocols are on the board, plus 20 adjacent (at or above the $50M floor, off the house watchlist) and 138 early protocols below the floor.
- **416 already live**: protocols that record a token. 128 of them record a market cap; those 128 price the model.
- **144 set aside**: 103 category classes, 16 wrapped or staked products, 14 exchange products and 11 version markers, each with its reason and examples.

Rows are ranked by **expected value**: value if the token launched today, times the token-record odds. Each row shows the p25–p75 band, a costed farm plan (capital, gas, weeks, hands-on hours) and an economic verdict. "Farm now" means the scenario drop clears the full outlay at $15 or more per hands-on hour. Two sliders on the first screen, farmer share of launch value and capital per protocol, recompute every verdict live.

## The model

Value is modelled in log space, fit stagewise on the 128 priced tokens:

```
value if launch = exp(scale + age + growth + offsets)
expected value  = value if launch × token-record odds
```

- **Scale**: 0.555 × ln(TVL) plus a fitted intercept.
- **Age**: pooled chain-band slopes, shrunk category slopes and macro slopes of ln(age), each multiplied by a trapezoid window over ln(age) that is full between 180 and 365 days and zero outside 90–600 days. A windowed size term and a young-protocol penalty sit beside it.
- **Growth**: the protocol's seven-day change against its category median, plain and windowed.
- **Offsets**: shrunk, capped category, macro and chain-band intercepts, plus a category-share term.
- **Odds**: a logistic regression blended with a small gradient-boosted ensemble over size, age, growth, category share and chain mix, trained on all 614 classified protocols to estimate how strongly a protocol resembles ones that already record a token. Odds multiply into the ranking instead of decorating it.

Every constant is printed in the Model tab, and the board carries a checksum plus a recompute check (refit from scratch, compare every prediction) on the first screen.

## Validation

All figures are out-of-sample, computed by the entry itself at run time:

| Check | radar-9 | radar-8 |
| --- | --- | --- |
| Leave-one-out Spearman (128 priced) | 0.617 | 0.592 |
| Leave-one-out Kendall | 0.446 | 0.418 |
| Median miss | ×3.50 | ×3.60 |
| Within 2× | 30.5% | 30.5% |
| Within 3× | 43.8% | 43.0% |
| Band coverage (p25–p75, target 50%) | 50.0% | n/a |
| Walk-forward Spearman by listing date | 0.672 (n=38) | 0.548 |
| Odds AUC / Brier (5-fold CV) | 0.776 / 0.192 | 0.70 / 0.221 |

- TVL alone ranks the priced set at Spearman 0.439. A paired bootstrap against the TVL-only ranking wins 99.95% of resamples.
- Against radar-8's own leave-one-out predictions, the paired bootstrap win probability is 88.8% (median Spearman gain 0.024, 90% interval −0.008 to +0.060). That is a real but not decisive edge, and the dashboard says so.
- Ablation refits the model with each term removed: offsets +0.041, category share +0.016, windowed size +0.015, Ethereum-first +0.013, age slopes +0.007, young penalty +0.005, age × category rank +0.002. Growth shows near zero under refit (+0.001) because the category offsets already carry its signal; it stays in the formula so a protocol's own seven-day move still shifts its estimate.
- Placebos: shuffled category labels score 0.568, shuffled age windows 0.426, the TVL-only level. The age window is doing real work; category labels mostly route signal into the offsets.
- The p25–p75 band covers 50.0% of held-out tokens at a median width of ×12.0. The wider p8–p92 band is in the data for anyone who wants it.

## What changed from radar-8

- Odds now multiply into the ranking and the verdicts; radar-8 ranked by value alone and showed odds as a side diagnostic.
- Verdicts are economic (net per hands-on hour after capital and gas), with share and capital sliders, instead of percentile cuts.
- The board shows the p25–p75 band (median width ×12.0) instead of only the p8–p92 band (×66).
- The formula, board checksum and recompute check sit on the first screen; accounting and ablation are visual.
- The value model gained a category-share term and pooled age slopes, lifting leave-one-out Spearman from 0.592 to 0.617 and walk-forward from 0.548 to 0.672.

## Run it

```
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Writes `board.json`, `data.js`, the dashboard, screenshots and `dossier.json` into the output directory. No network access, no dependencies beyond Node's standard library. Two runs produce byte-identical output.
