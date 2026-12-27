"""The model. Pure functions on weekly bars: no network, no files, no clock.

Two things are looked for. The trader's rule: three or more closed weeks one way, then a trade
back to the 0.236 Fibonacci level of that run. And crosses far from their 20-week average, in
units of a normal week's range (ATR); we call that distance "stretch". docs/RESEARCH.md has the
tests, also of the settings below.
"""

import collections
import math
import sys

EMA_WEEKS, ATR_WEEKS, RSI_WEEKS = 20, 14, 14
WARMUP = 60                 # weeks before indicators are trusted
STREAK = 3                  # weeks in a row
FIB = 0.236                 # the trader's target
PAD = 0.5                   # the stop, in ATR beyond the end of the run
ROOM = 0.75                 # reward to risk that leaves enough room to the target
FAR, CALM = 2.0, 1.0        # ATR from the average
ERAS = (("2001", "2008"), ("2008", "2014"), ("2014", "2020"), ("2020", "9999"))
HOLD = 4                    # weeks
BUCKETS = ((0, 1), (1, 1.5), (1.5, 2), (2, 2.5), (2.5, 99))
COST = {"major": 0.0002, "cross": 0.00035, "exotic": 0.0015}   # round trip, fraction of price


# ---------------------------------------------------------------- features

def candle_dir(bar, doji_pct):
    body, rng = bar["c"] - bar["o"], bar["h"] - bar["l"]
    if rng <= 0 or body == 0 or abs(body) / rng < doji_pct:
        return 0
    return 1 if body > 0 else -1


def features(bars, doji_pct=0.1):
    """One dict per bar, each using only bars up to and including itself."""
    out = []
    ema = bars[0]["c"] if bars else 0
    atr = gain = loss = None
    trs, gains, losses = [], [], []
    run, prev_dir = 0, 0
    for i, b in enumerate(bars):
        c = b["c"]
        if i:
            pc = bars[i - 1]["c"]
            ema += (c - ema) * 2 / (EMA_WEEKS + 1)
            tr = max(b["h"] - b["l"], abs(b["h"] - pc), abs(b["l"] - pc))
            up, dn = max(c - pc, 0), max(pc - c, 0)
            if atr is None:
                trs.append(tr), gains.append(up), losses.append(dn)
                if len(trs) == ATR_WEEKS:
                    atr, gain, loss = (sum(x) / ATR_WEEKS for x in (trs, gains, losses))
            else:
                n = ATR_WEEKS
                atr = (atr * (n - 1) + tr) / n
                gain = (gain * (n - 1) + up) / n
                loss = (loss * (n - 1) + dn) / n
        d = candle_dir(b, doji_pct)
        run = run + 1 if d and d == prev_dir else (1 if d else 0)
        prev_dir = d
        out.append({
            "ema": ema, "atr": atr, "dir": d, "run": run,
            "rsi": None if gain is None else (100.0 if loss == 0 else 100 - 100 / (1 + gain / loss)),
            "stretch": (c - ema) / atr if atr and i >= WARMUP else None,
        })
    return out


def swing_levels(bars, price, width=2):
    """Support and resistance: the nearest swing low below and swing high above price."""
    below, above = [], []
    for i in range(width, len(bars) - width):
        win = bars[i - width:i + width + 1]
        if bars[i]["l"] == min(x["l"] for x in win) and bars[i]["l"] < price:
            below.append(bars[i]["l"])
        if bars[i]["h"] == max(x["h"] for x in win) and bars[i]["h"] > price:
            above.append(bars[i]["h"])
    return max(below, default=None), min(above, default=None)


def setup(bars, f, forming=None):
    """The trader's rule at the last close, or None without a run. goal is the 0.236 level of the
    run, wick to wick, and edge the end of it. ratio is reward to risk from the close to the goal
    with the stop PAD beyond the edge; the list is sorted by it. over: price has reached the "goal"
    or the "stop" by now, forming being this week's candle. Nothing is left of such a signal."""
    if f["run"] < STREAK:
        return None
    leg, side, price = bars[-f["run"]:], -f["dir"], bars[-1]["c"]
    hi, lo = max(b["h"] for b in leg), min(b["l"] for b in leg)
    edge, goal = (lo, lo + (hi - lo) * FIB) if side > 0 else (hi, hi - (hi - lo) * FIB)
    stop, over = edge - side * PAD * f["atr"], None
    best, worst = ((forming["h"], forming["l"]) if side > 0 else (forming["l"], forming["h"])) if forming else (price, price)
    if side * (price - goal) >= 0 or side * (best - goal) >= 0:
        over = "goal"
    elif side * (worst - stop) <= 0:
        over = "stop"
    return {"side": side, "edge": edge, "goal": goal, "over": over, "ratio": side * (goal - price) / (side * (price - stop))}


def far(group, stretch):
    """Crosses this far from their average have turned back more often than not, dollar pairs have not."""
    return group == "cross" and abs(stretch) >= FAR


def halfway(bars, f, forming=None):
    """The page's plan for a pair that is only far out: halfway back to the average, with the stop PAD beyond
    the last three weeks. Distance to that target in ATR, reward to risk, and whether price has been there by now."""
    side, d, leg, price = -1 if f["stretch"] > 0 else 1, abs(f["stretch"]) / 2, bars[-STREAK:], bars[-1]["c"]
    edge = min(b["l"] for b in leg) if side > 0 else max(b["h"] for b in leg)
    best = price if not forming else forming["h"] if side > 0 else forming["l"]
    return d, d / (side * (price - edge) / f["atr"] + PAD), side * (best - price) >= d * f["atr"]


def _ramp(x, a, b):
    return min(max((x - a) / (b - a), 0), 1)


def _shift(p, by):
    """p with its log-odds moved by this much"""
    return p / (p + (1 - p) * math.exp(-by))


def odds(d, ratio, out):
    """How likely price is to touch a target d ATR away within HOLD weeks of the weekly close. luck: at random, in any
    week and either way, which depends on the distance alone. odds: after a signal. It beats luck when there is room to
    the target, or when price is far out: out is the distance from the average, in ATR, in the direction of the run.
    won: the target comes before the stop. The numbers were fitted to the signals up to 2026, see docs/RESEARCH.md."""
    luck, room = math.exp(-d * (.72 + .17 * d)), _ramp(ratio, .6, 1)
    return {"odds": round(_shift(luck, .28 * room + .52 * _ramp(out, FAR, FAR + 1)), 3), "luck": round(luck, 3),
            "won": round(_shift(1 / (1 + ratio), .22 * room - .05), 3)}


# What the rule did on 28 pairs up to November 2026, from docs/RESEARCH.md, split at a ratio of ROOM: share that touched
# 0.236 within HOLD weeks, the same at random, share of winners, the share needed to break even, average result per
# trade after costs in R (once the money at risk), its t-value, that average in each of the ERAS, and all trades added
# up at the end of each year since 2001. Not worked out on every scan like the rest: that needs daily candles, because
# weekly ones cannot tell whether the target or the stop came first.
RULE = {
    "limit": ROOM,
    "room": {"hit": .679, "luck": .584, "n": 1600, "win": .527, "need": .469, "mean": .080, "t": 2.1, "eras": (.13, .07, .04, .10),
             "sum": (1, 2, 2, 13, 19, 22, 36, 18, 53, 54, 73, 66, 67, 71, 68, 65, 81, 74, 84, 81, 86, 76, 101, 106, 106, 128)},
    "tight": {"hit": .824, "luck": .819, "n": 3397, "win": .715, "need": .733, "mean": -.026, "t": -1.7, "eras": (-.06, .00, -.05, -.01),
              "sum": (1, 2, 4, 4, 8, 2, -30, -35, -33, -15, -8, -31, -30, -29, -46, -48, -57, -63, -79, -77, -86, -102, -92, -101, -81, -89)},
}

# How exact odds() is. Every one of the ERAS was judged by a formula learned from the other three: list, probabilities
# from and to, average probability given, share that touched the target, share at random, past cases.
CHECK = (("rule", 0, .6, .545, .569, .432, 260), ("rule", .6, .7, .661, .666, .588, 869), ("rule", .7, .8, .748, .741, .717, 1933),
         ("rule", .8, .9, .848, .864, .841, 1274), ("rule", .9, 1, .944, .932, .942, 750),
         ("far", 0, .4, .358, .392, .244, 283), ("far", .4, .45, .428, .418, .320, 685), ("far", .45, 1, .469, .458, .366, 574))


# ---------------------------------------------------------------- evidence

Event = collections.namedtuple("Event", "week size run outward side hold cost")


def events(group, bars, feats, streaks=False):
    """What happened after every past week, or only after those that ended a streak. outward: the last
    candle led away from the average. hold is the profit, in ATR, of buying at the next open and selling
    HOLD weeks later (None: not there yet). side is the bet against the streak if streaks, otherwise
    against the stretch: 1 buys, -1 sells."""
    out, n = [], len(bars)
    for t in range(WARMUP, n - 1):
        f = feats[t]
        if (f["run"] < STREAK) if streaks else not f["stretch"]:
            continue
        entry = bars[t + 1]["o"]
        out.append(Event(sys.intern(bars[t]["week"]), abs(f["stretch"]), f["run"], f["dir"] * f["stretch"] > 0,
                         -f["dir"] if streaks else -1 if f["stretch"] > 0 else 1,
                         (bars[t + HOLD]["c"] - entry) / f["atr"] if t + HOLD < n else None, COST[group] * entry / f["atr"]))
    return out


def summarise(evs):
    """Mean result with a t-statistic that is honest about overlap: pairs in the
    same week are one cluster, and neighbouring weeks share holding periods."""
    weeks, total, wins, n, cost = {}, 0.0, 0, 0, 0.0
    for e in evs:
        if e.hold is not None:
            v = e.hold * e.side
            s = weeks.setdefault(e.week, [0.0, 0])
            s[0] += v
            s[1] += 1
            total, wins, n, cost = total + v, wins + (v > 0), n + 1, cost + e.cost
    if n < 30:
        return {"n": n, "mean": None, "win": None, "t": None, "net": None}
    mean = total / n
    u = [s - mean * k for _, (s, k) in sorted(weeks.items())]
    var = sum(x * x for x in u)
    for lag in range(1, HOLD):
        var += 2 * (1 - lag / HOLD) * sum(a * b for a, b in zip(u[lag:], u))
    t = total / math.sqrt(var) if var > 0 else 0.0
    return {"n": n, "mean": round(mean, 4), "win": round(wins / n, 4), "t": round(t, 2),
            "net": round(mean - cost / n, 4)}


def verdict(stat):
    """edge: profitable after costs and unlikely to be luck. Anything else is not."""
    if stat["mean"] is None:
        return "unknown"
    if stat["net"] > 0 and stat["t"] * stat["net"] / stat["mean"] >= 2:   # t after costs
        return "edge"
    if stat["net"] < 0 and stat["t"] <= -2:
        return "loses"
    return "none"


def build_evidence(evs):
    """evs: {group: events}, those of the exotics only after streaks"""
    main = evs["major"] + evs["cross"]
    out = [e for e in evs["cross"] if e.size >= FAR]
    lone = [e for e in out if e.run < STREAK]
    rows = {
        "both": summarise([e for e in out if e.outward and e.run >= STREAK]),
        "far": summarise(lone),
        "far_major": summarise([e for e in evs["major"] if e.size >= FAR and e.run < STREAK]),
        "streak_exotic": summarise(evs["exotic"]),
        "baseline": summarise([e for e in main if e.size < CALM]),
    }
    for r in rows.values():
        r["verdict"] = verdict(r)
    return {
        "from": min((e.week for e in main), default=None),
        "rule": RULE,
        "check": CHECK,
        "rows": rows,
        "eras": [{"from": a, "to": b, "far": summarise([e for e in lone if a <= e.week < b])["win"]} for a, b in ERAS],
        "buckets": [dict(summarise([e for e in main if a <= e.size < b]), lo=a, hi=b) for a, b in BUCKETS],
    }


# ---------------------------------------------------------------- across pairs

def currency_strength(pairs):
    """Average stretch of each major currency against the other seven."""
    tot = {}
    for p in pairs:
        if p["group"] != "exotic" and p["stretch"] is not None:
            for ccy, s in ((p["symbol"][:3], 1), (p["symbol"][3:6], -1)):
                tot.setdefault(ccy, []).append(s * p["stretch"])
    out = [{"ccy": c, "score": round(sum(v) / len(v), 2)} for c, v in tot.items()]
    return sorted(out, key=lambda x: -x["score"])


def concentration(setups, returns):
    """Are these setups really different bets? Returns the currency they share and
    the number of independent bets, from two years of weekly return correlation."""
    n = len(setups)
    if not n:
        return None
    net = {}
    for p in setups:
        for ccy, s in ((p["symbol"][:3], p["side"]), (p["symbol"][3:6], -p["side"])):
            net.setdefault(ccy, [0, 0])
            net[ccy][0 if s > 0 else 1] += 1
    ccy, (buys, sells) = max(net.items(), key=lambda kv: (max(kv[1]), kv[0]))
    series = [{w: r * p["side"] for w, r in returns[p["symbol"]].items()} for p in setups]
    total = 0.0
    for a in series:
        for b in series:
            total += _corr(a, b)
    return {"ccy": ccy, "side": "buy" if buys >= sells else "sell", "count": max(buys, sells),
            "of": n, "bets": round(min(n, max(1.0, n * n / max(total, 1e-9))), 1)}


def _corr(a, b):
    ks = a.keys() & b.keys()
    if len(ks) < 20:
        return 0.0
    x, y = [a[k] for k in ks], [b[k] for k in ks]
    mx, my = sum(x) / len(x), sum(y) / len(y)
    cov = sum((p - mx) * (q - my) for p, q in zip(x, y))
    den = math.sqrt(sum((p - mx) ** 2 for p in x) * sum((q - my) ** 2 for q in y))
    return cov / den if den else 0.0
