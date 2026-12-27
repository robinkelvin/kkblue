# What was tested, and how exact the prices are

The rule comes from the trader this app was built for: three or more closed weekly candles in one
direction, then a trade back to the 0.236 Fibonacci level of that run. This page shows what the rule did on
past prices, what else was tried, and how far the app's prices can be trusted.

## How it was tested

- **Pairs and years:** 7 USD majors and 21 crosses, January 2000 to December 2026, with the price corrections
  described at the end. The first signals date from 2001, for most pairs from around 2005.
- **Costs**, as a share of the price for a round trip: 0.02% for USD majors, 0.035% for crosses, 0.15% for
  exotics.
- **t-value:** treats all pairs in the same week as one observation and allows for overlapping weeks. A result
  is unlikely to be luck when it is well above 2.

## The rule

| | |
|---|---|
| Signal | 3+ closed weeks one way. A week whose body is under 10% of its range is flat and ends the run. |
| Entry | The next weekly open, against the run |
| Target | The 0.236 level, measured from wick to wick over the run |
| Stop | 0.5 ATR beyond the end of the run. ATR is the average weekly range of the last 14 weeks. |
| Exit | Target, stop, or the close four weeks after the signal. If one day touched both, the stop counts. |

1R is what a trade loses at its stop. Results are after costs.

| Reward to risk at the close | Trades | Won | Needed to break even | Average | t |
|---|--:|--:|--:|--:|--:|
| 0.75 or more | 1,600 | 52.7% | 46.9% | +0.080R | 2.1 |
| Less than 0.75 | 3,397 | 71.5% | 73.3% | −0.026R | −1.7 |
| All | 4,997 | 65.5% | 64.8% | +0.008R | 0.4 |

| Years | 0.75 or more | Less than 0.75 |
|---|--:|--:|
| 2001 to 2007 | +0.13R | −0.06R |
| 2008 to 2013 | +0.07R | 0.00R |
| 2014 to 2019 | +0.04R | −0.05R |
| 2020 to 2026 | +0.10R | −0.01R |

So the rule alone breaks even. Price usually does come back to 0.236, but the level is so close that one loss
cancels almost two wins.

**The limit of 0.75 was chosen after seeing these results**, which makes the upper group look better than it is.
Even more room was not reliably better: +0.05R from 0.75 to 0.9, +0.07R up to 1.1, +0.13R up to 1.4 and +0.09R
above, with t-values from 0.9 to 1.8. The order inside the list is a convenience, not a finding.

### What else was tried

Each line changes one thing. These runs leave out trades with next to no room to the target, so the unchanged
rule has 4,563 trades here and makes +0.010R (t 0.5).

| Change | Average | t |
|---|--:|--:|
| Target 0.382 | +0.015R | 0.6 |
| Target 0.5 | +0.008R | 0.3 |
| Stop 0.25 ATR | −0.009R | −0.3 |
| Stop 1 ATR | +0.010R | 0.6 |
| Only runs of 3 weeks | −0.010R | −0.4 |
| Only runs of 4 weeks | +0.017R | 0.5 |
| Only runs of 5 weeks or more | +0.049R | 1.1 |
| Only runs that end 2.5+ ATR from the 20-week average (570 trades) | +0.141R | 2.3 |
| Every candle counts, none is flat | +0.008R | 0.4 |

**Weekly candles are too coarse for this test.** They cannot tell whether the stop or the target came first.
Counting the stop whenever one week touched both turns +0.008R into −0.060R. The figures above follow each
trade day by day, which is too much for every scan, so the app shows them as fixed numbers.

## How likely the target is

Every open signal in the list shows how likely price is to touch its target within four weeks of the weekly
close. The number under it is luck: a target just as far away, in any week, betting either way. A probability says
little without it, because a near target is nearly always reached. One 0.2 ATR away was touched in 87% of ordinary
weeks, one 1 ATR away in 41%.

| | Cases | Touched the target | By luck | t of the difference |
|---|--:|--:|--:|--:|
| The rule, reward to risk 0.75 or more | 1,603 | 67.9% | 58.5% | 5.4 |
| The rule, less than 0.75 | 3,483 | 82.4% | 81.9% | 0.5 |
| Crosses far from their average, halfway back | 1,542 | 42.8% | 32.5% | 4.2 |

There are a few more cases than trades above, because a trade needs a Monday that opens short of the target.

- **Formula:** for a target d ATR away, luck is exp(−d(0.72 + 0.17d)). That is within 1 point of what 26,666 weeks
  without a signal did. Two things raise it: reward to risk, by 0.28 in log-odds at 1 or more, and distance from the
  average, by 0.52 at 3 ATR or more. Below 0.6 and 2 ATR they add nothing, and in between they grow evenly.
- **White or grey:** the app prints a probability in white if it beats luck by 3 points or more. Such signals of the
  rule touched 0.236 in 69% of cases, against 60% by luck. The grey ones did in 82%, and so did luck.
- **Other checks:** on 36 exotic pairs, which played no part in choosing the limit of 0.75, the upper group touched
  0.236 in 72% of cases against 60% by luck. In made-up histories, where a coin decided whether each day's
  move went up or down, it beat luck by only 0.9 points. So the method does not produce the difference by itself.

**How exact it is.** Each of the four periods above was judged by a formula learned from the other three:

| | Probability given | Happened | By luck | Cases |
|---|--:|--:|--:|--:|
| The rule | 54.5% | 56.9% | 43.2% | 260 |
| | 66.1% | 66.6% | 58.8% | 869 |
| | 74.8% | 74.1% | 71.7% | 1,933 |
| | 84.8% | 86.4% | 84.1% | 1,274 |
| | 94.4% | 93.2% | 94.2% | 750 |
| Far from average | 35.8% | 39.2% | 24.4% | 283 |
| | 42.8% | 41.8% | 32.0% | 685 |
| | 46.9% | 45.8% | 36.6% | 574 |

It was off by 1.1 points on average for the rule and by 1.5 for the far list. On the exotic pairs it was 3 points too
low for the rule and 2 too high for the far list. Its form was picked from 15 that did about equally well.

**It is not a win rate.** The target also has to come before the stop, and a near target pays little. That is why
the signal check adds how many such signals reached the target first, and how many it takes to break even.

**The list is not sorted by it.** In 896 weeks with two or more signals, the one with the highest probability did no
better than luck (+0.2 points) and made −0.002R. The one with the best reward to risk beat luck by 3.7 points (t 2.0)
and made +0.035R (t 1.0).

**The pullback comes early.** Take the upper group and ask which came first, a move back to 0.236 or a move just as
far the other way. Luck would be 50%:

| Entry | Back first | 95% range |
|---|--:|--:|
| Monday's open | 56.3% | 52.8 to 59.8% |
| Tuesday's open | 54.5% | 50.8 to 58.2% |
| Wednesday's open | 52.3% | 48.6 to 56.0% |

With less than 0.75 it was 50.6% at Monday's open, no better than a coin.

## Distance from the 20-week average

For every closed week: bet against the distance at the next weekly open and close four weeks later. Results
are in ATR. The app recalculates this table on every scan, so its figures drift a little.

| | Cases | Turned back after 4 weeks | After costs | t |
|---|--:|--:|--:|--:|
| Crosses 2+ ATR out, 3+ weeks in a row | 921 | 59.8% | +0.30 | 3.1 |
| Crosses 2+ ATR out, fewer weeks | 1,526 | 56.4% | +0.16 | 2.1 |
| USD majors 2+ ATR out, fewer weeks | 590 | 52.0% | 0.00 | 0.1 |
| Exotics, 3+ weeks in a row | 16,701 | 48.2% | −0.14 | −2.3 |
| Ordinary weeks, under 1 ATR out | 19,028 | 50.1% | −0.02 | −0.1 |

The second line is not reliable in every market: 58% turned back from 2001 to 2007, 48% from 2008 to 2013,
65% from 2014 to 2019 and 58% since.

It is not a product of bad prices. For version 3.0 every cross was rebuilt from its two dollar pairs, and crosses
2+ ATR out made +0.20 ATR before costs, against +0.21 with their own prices.

## Indicator settings

The 20-week average (EMA), ATR 14 and RSI 14 follow the same definitions as on TradingView.

- **For the rule**, 43 candidates were checked for whether they tell good signals from bad ones: averages of 10
  to 50 weeks, ATR of 10 to 26, RSI of 7 to 21, Bollinger bands, and the length, size and speed of the run. The
  best reached a t-value of 2.2. The best of 43 worthless candidates does as well in 10% of cases, and the
  winner of the years before 2015 came 39th in the years since.
- **For crosses far from their average**, 21 combinations of average and ATR made between +0.22 and +0.34 ATR.
  The app's made +0.30.

No other setting is reliably better, so the usual ones stay. What does make the indicators more exact is better
prices.

## What was dropped

- **The reversal score of version 2**, 0 to 100, did not rank setups. Its rank correlation with the result was
  about 0.02.
- **High, Medium and Low**, the ratings of version 3.0, looked at distance only and put most signals of the rule
  last.
- **Predicting where price stands four weeks later**, learned from past years and tested on the next one, 2008 to
  2026: the top pick each week turned back 53 to 54% of the time, no better than other pairs far from their average.
  The probability in the list answers a simpler question: does price touch the target at all?
- **MACD, divergence, support and resistance, reversal candles, long wicks, RSI extremes and 52-week extremes**
  did not reliably help.

## Reasons to distrust these results

- The limits of 0.75 and 2 ATR were picked after looking at this same history. There is no untouched sample
  behind them.
- Overnight swap and slippage are not included. Swap can erase the gain on high-yield currencies.
- Several signals in one week are often the same bet, so losses come together.

## How exact the prices are

Yahoo's prices are free, but they are not a broker's. For the 28 main pairs the app corrects what is wrong:

| Fault | Correction |
|---|---|
| More than one weekly close in four is 15+ pips off, often because it is Friday's opening price. | The close is the last hourly price of the week. |
| Daily candles stop four hours before the New York close. | Hourly candles fill in the evening. |
| Every pair sits a steady step beside the middle price: EUR/USD 4 pips too high, most crosses 1 or 2 too low. | The step was measured against the European Central Bank's reference rates on 710 days and is taken out. |
| Some highs and lows are false, a few by hundreds of pips. | Each day's hourly and daily candles are checked against each other. |
| The rollover at 17:00 New York leaves false wicks of up to 84 pips. On some crosses every hourly low is a few pips too low. | Those hours only reach as far as the hours around them, and the lows are put right. |
| Prices are made up on Christmas Day and New Year's Day, up to 55 pips from the last real ones. | Both days are left out. |
| The week starts two hours late. | The open is lowered by the pair's usual nightly dip, which helps a little. |

Hourly prices only go back two years. Before that, highs and lows come from daily candles, and a close that
disagrees with both Friday's range and Monday's open is replaced. Exotics use Yahoo's weekly candles as they come.

**Compared with a broker's candles on TradingView**, 60 weekly candles of 9 pairs, in pips:

| | 3.0.1: typical | average | worst | Now: typical | average | worst |
|---|--:|--:|--:|--:|--:|--:|
| Open | 14.8 | 18.2 | 87.4 | 10.1 | 14.1 | 79.5 |
| High | 1.5 | 2.5 | 18.5 | 1.0 | 1.4 | 10.1 |
| Low | 1.9 | 3.7 | 26.4 | 0.8 | 3.1 | 23.2 |
| Close | 5.4 | 11.8 | 97.2 | 2.9 | 4.3 | 16.4 |

Fifty of these candles also helped to find the faults. On the other ten, opens, highs and lows improved as well,
but closes did not (typically 5.3 pips before, 5.7 now).

**All 28 pairs compared with each other** over two years, because EUR/JPY has to equal EUR/USD times USD/JPY:
weekly closes were 5.6 pips off on average and are 3.9 now, the worst 113 and 41. Highs and lows 15 or more pips
beyond what is possible fell from 1.0% to 0.3%.

**Indicators**, compared with the same calculation on the broker's latest candles, 6 pairs: RSI is typically 0.05
points off (0.53 in 3.0.1), the 20-week average 0.8 pips (1.8) and a week's range 0.9% (2.3%).

**What cannot be corrected:** Yahoo has no prices for the first two hours of the week, so weekly opens stay about
10 pips off. A candle that closes almost where it opened can therefore count as flat here and not on your chart,
or the other way round. That was the case for 4 of 50 candles.
