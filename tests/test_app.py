"""The rules: dates, prices, ratings, the trade journal and what the window asks the server.

    python3 -m unittest discover tests          (no internet, nothing to install)"""
import datetime as dt, json, random, unittest

from common import call
import chart, drawings, engine, journal, market, paths, scanner

UTC = dt.timezone.utc


def ts(*a):
    return int(dt.datetime(*a, tzinfo=UTC).timestamp())


def reply(rows):
    return {"timestamp": [r[0] for r in rows], "indicators": {"quote": [
        {k: [r[i + 1] for r in rows] for i, k in enumerate(("open", "high", "low", "close"))}]}}


def walk(n=200, seed=1):
    rnd, price, out = random.Random(seed), 1.1, []
    day = dt.date(2020, 1, 6)
    for i in range(n):
        o, c = price, price * (1 + rnd.gauss(0, .01))
        out.append({"week": (day + dt.timedelta(weeks=i)).isoformat(), "o": o, "c": c,
                    "h": max(o, c) * 1.004, "l": min(o, c) * .996})
        price = c
    return out


class Calendar(unittest.TestCase):
    def test_week_closes_friday_evening_not_monday(self):
        before = dt.datetime(2026, 12, 25, 21, 59, tzinfo=UTC)
        self.assertEqual(market.last_closed_week(before).isoformat(), "2026-12-14")
        self.assertEqual(market.last_closed_week(before + dt.timedelta(minutes=1)).isoformat(), "2026-12-21")

    def test_scan_is_due_after_a_new_close(self):
        snap = {"schema": scanner.SCHEMA, "generated": ts(2026, 12, 25, 21)}
        self.assertTrue(scanner.is_due(snap, dt.datetime(2026, 12, 26, 9, tzinfo=UTC)))
        snap["generated"] = ts(2026, 12, 25, 23)
        self.assertFalse(scanner.is_due(snap, dt.datetime(2026, 12, 26, 9, tzinfo=UTC)))
        self.assertTrue(scanner.is_due(None, dt.datetime(2026, 12, 26, 9, tzinfo=UTC)))

    def test_a_scan_right_after_the_close_is_repeated_once_the_last_prices_are_in(self):
        snap = {"schema": scanner.SCHEMA, "generated": ts(2026, 12, 18, 22, 1)}
        self.assertFalse(scanner.is_due(snap, dt.datetime(2026, 12, 18, 22, 9, tzinfo=UTC)))
        self.assertTrue(scanner.is_due(snap, dt.datetime(2026, 12, 18, 22, 10, tzinfo=UTC)))
        snap["generated"] = ts(2026, 12, 18, 22, 10)
        self.assertFalse(scanner.is_due(snap, dt.datetime(2026, 12, 18, 22, 30, tzinfo=UTC)))

    def test_days_turn_at_the_new_york_close_all_year(self):
        for month, day, hour in ((12, 21, 22), (7, 6, 21), (3, 9, 21), (11, 2, 22)):      # the last two: just after the clocks change
            close = ts(2026, month, day, hour)
            self.assertEqual(market.day_key(close - 1), f"2026-{month:02}-{day:02}")
            self.assertEqual(market.day_key(close), f"2026-{month:02}-{day + 1:02}")
            self.assertEqual(market._slot(close + 5), close)

    def test_market_hours(self):
        for args, want in (((2026, 12, 18, 21, 59), True), ((2026, 12, 18, 22), False), ((2026, 12, 20, 21, 59), False), ((2026, 12, 20, 22), True),
                           ((2026, 7, 10, 20, 59), True), ((2026, 7, 10, 21), False), ((2026, 4, 3, 12), True)):      # summer time, and Good Friday trades
            self.assertEqual(market.trades(ts(*args)), want, args)

    def test_no_trade_on_christmas_and_new_years_day(self):
        for start, end in (((2025, 12, 24, 22), (2025, 12, 25, 22)), ((2025, 12, 31, 22), (2026, 1, 1, 22))):
            self.assertEqual([market.trades(ts(*start) - 1), market.trades(ts(*start)), market.trades(ts(*end) - 1), market.trades(ts(*end))], [True, False, False, True])


class Data(unittest.TestCase):
    def test_split_forming_week_is_merged_and_dst_stamps_align(self):
        bars = market.to_weekly(reply([
            (ts(2026, 6, 7, 23), 1.0, 1.2, .9, 1.1),            # Sunday 23:00 = Monday in London
            (ts(2026, 12, 21), 1.1, 1.15, 1.05, 1.12), (ts(2026, 12, 25, 6), 1.12, 1.3, 1.1, 1.2)]))
        self.assertEqual([b["week"] for b in bars], ["2026-06-08", "2026-12-21"])
        self.assertEqual(bars[1], {"week": "2026-12-21", "o": 1.1, "h": 1.3, "l": 1.05, "c": 1.2})

    def test_saturday_weeks_are_refused(self):
        with self.assertRaises(ValueError):
            market.to_weekly(reply([(ts(2026, 12, 5) + i * 604800, 1, 1, 1, 1) for i in range(3)]))

    def test_history_request_starts_on_a_monday(self):
        start = int(market.FULL_HISTORY.split("period1=")[1].split("&")[0])
        self.assertEqual(dt.datetime.fromtimestamp(start, UTC).weekday(), 0)

    def test_bad_ticks_are_removed(self):
        bars = walk(20)
        bars[10] = dict(bars[10], c=bars[10]["c"] * 100)
        bars[12] = dict(bars[12], h=bars[12]["l"])
        out, fixed = market.clean(bars)
        self.assertEqual(len(out), 19)
        self.assertEqual(len(fixed), 2)
        self.assertTrue(all(b["l"] <= min(b["o"], b["c"]) and b["h"] >= max(b["o"], b["c"]) for b in out))


    def test_every_pair_is_moved_to_the_middle_price(self):
        rows = [(ts(2026, 12, 14), 1.00035, 1.00035, 1.00035, 1.00035)]
        for step, want in ((35, 1.0), (0, 1.00035)):
            self.assertAlmostEqual(next(market._rows({**reply(rows), "step": step}))[4], want)
        self.assertTrue(all(len(k) == 6 and market.group_of(k) != "exotic" and abs(v) < 50 for k, v in market.STEPS.items()))

    def test_hourly_faults_are_undone(self):
        rows, start = [], ts(2026, 12, 14)
        for i in range(120):
            o, c = (1.0, 1.001) if i % 2 else (1.001, 1.0)
            rows.append([start + i * 3600, o, 1.002, .999 - .0007, c])         # every low 7 pips too low
        for hour in (23, 0, 1):                                                # false wicks around the rollover
            next(r for r in rows if market.broker(r[0]).hour == hour)[2:4] = 1.03, .97
        out, (skew, dip) = market.to_hours(reply(rows))
        self.assertAlmostEqual(skew, .0007)
        self.assertAlmostEqual(dip, .0017)                                     # from the usual 1.0 to .9983, whatever one night did
        self.assertTrue(all(abs(r[3] - .999) < 1e-9 and abs(r[2] - 1.002) < 1e-9 for r in out))
        few, known = market.to_hours(reply(rows[-30:]), [.0007, .0017])        # a few days are judged by what two years have shown
        self.assertEqual((known, len(few)), ([.0007, .0017], 28))              # two of the 30 came after Friday's close
        self.assertTrue(all(abs(x - y) < 1e-9 for a, b in zip(few, out[-28:]) for x, y in zip(a, b)))

    def test_made_up_holiday_prices_are_left_out(self):
        rows = [[ts(2026, 12, 24) + i * 3600, 1.0, 1.0, 1.0, 1.0 if i < 22 else 1.05] for i in range(44)]        # Christmas begins at 22:00 UTC
        out = market.to_hours(reply(rows))[0]
        self.assertEqual((len(out), out[-1][4]), (22, 1.0))
        week = market.by_week(market.group(out, market._slot))                 # and the two years do not begin with half a week
        self.assertEqual(week, {})

    def test_a_week_is_built_from_the_most_exact_source(self):
        bar = lambda week, o, h, l, c: {"week": week, "o": o, "h": h, "l": l, "c": c}
        weeks = [bar("2026-12-07", 1.0, 1.02, .90, .95), bar("2026-12-14", 1.01, 1.02, 1.0, 1.01)]     # low and close are wrong
        def week(daily=(1.02, .99), hourly=(1.02, .99), evening=(0, 9)):
            """One Wednesday differs; a normal week is 300 pips"""
            days = {"2026-12-07": [(i, 1.0, *(daily if i == 2 else (1.02, .99))) for i in range(5)]}
            four = {i: [*(hourly if i == 2 else (1.01, 1.0)), *(evening if i == 2 else (0, 9))] for i in (0, 1, 2, 3)}
            four[4] = [1.02, .99, 0, 9]
            b = market.repair(weeks, days, {"2026-12-07": [four, 1.011]}, .0005)[0]
            return b["o"], b["h"], b["l"], b["c"]
        self.assertEqual(week(), (.9995, 1.02, .99, 1.011))                    # opens a dip lower, closes with the last hour
        self.assertEqual(week(daily=(1.021, .989)), (.9995, 1.02, .99, 1.011))                      # 10 pips apart: the hours are more exact
        self.assertEqual(week(daily=(1.0221, .9879)), (.9995, 1.0221, .9879, 1.011))                # 21 pips: the hours have missed something
        self.assertEqual(week(daily=(1.05, .96)), (.9995, 1.02, .99, 1.011))                        # 300 pips: one of the daily spikes
        self.assertEqual(week(hourly=(1.05, .96)), (.9995, 1.02, .99, 1.011))                       # or one of the hourly ones
        self.assertEqual(week(evening=(1.025, .985)), (.9995, 1.025, .985, 1.011))                  # what daily candles leave out
        days = {"2026-12-07": [(i, 1.0, 1.02, .99) for i in range(5)]}
        old = market.repair([dict(weeks[0], c=1.0), weeks[1]], days, {})[0]    # before there are hours: Friday's open posing as the close
        self.assertEqual((old["o"], old["l"], old["c"]), (1.0, .99, 1.01))


class Chart(unittest.TestCase):
    now = dt.datetime(2026, 12, 23, 12, tzinfo=UTC)

    @classmethod
    def setUpClass(cls):
        monday, bars = dt.date(2026, 12, 14), walk(150)
        cls.weeks = [dict(b, week=(monday - dt.timedelta(weeks=149 - i)).isoformat()) for i, b in enumerate(bars)]
        last = cls.weeks[-1]
        cls.four = [[ts(2026, 12, 13, 22) + i * 14400, last["o"], last["h"] * 1.1, last["l"], last["c"]] for i in range(30)] \
            + [[ts(2026, 12, 20, 22) + i * 14400, 1.0, 1.0 + i / 1000, .99, 1.0] for i in range(16)]
        paths.write_json(market._path(paths.CACHE_DIR, "EURGBP=X"), {"v": market.CACHE, "full_at": 0, "bars": cls.weeks})
        paths.write_json(market._path(paths.INTRADAY_DIR, "EURGBP=X"), {"v": market.CACHE, "at": 0, "full_at": 0, "faults": [0, 0], "bars": cls.four})

    def get(self, frame):
        return chart.candles("EURGBP=X", frame, now=self.now)

    def test_this_week_is_added_from_4_hour_candles(self):
        r = self.get("W")
        self.assertEqual(r["bars"][-1][:5], ["2026-12-21", 1.0, 1.015, .99, 1.0])
        self.assertEqual((len(r["bars"]), r["price"]), (151, 1.0))

    def test_the_last_week_of_an_exotic_ends_at_the_hourly_price(self):
        saturday, end = dt.datetime(2026, 12, 19, 9, tzinfo=UTC), self.weeks[-1]["c"]
        for symbol, want in (("EURNOK=X", end * 1.002), ("EURCHF=X", end)):    # the scan has already done so for the others
            paths.write_json(market._path(paths.CACHE_DIR, symbol), {"v": market.CACHE, "full_at": 0, "bars": self.weeks})
            paths.write_json(market._path(paths.INTRADAY_DIR, symbol), {"v": market.CACHE, "at": 0, "full_at": 0, "faults": [0, 0], "bars": [b[:4] + [end * 1.002] for b in self.four[:30]]})
            bars = chart.candles(symbol, "W", now=saturday)["bars"]
            self.assertAlmostEqual(bars[-1][4], want, 5)
            self.assertEqual(len(bars), 150)

    def test_no_candle_leaves_its_week(self):
        top = self.weeks[-1]["h"]
        self.assertAlmostEqual(max(b[2] for b in self.get("4H")["bars"][:30]), top, 5)
        self.assertAlmostEqual(self.get("D")["bars"][0][2], top, 5)

    def test_average_is_the_one_known_at_the_time(self):
        feats = engine.features(self.weeks)
        for frame in ("D", "4H"):
            bars = self.get(frame)["bars"]
            self.assertAlmostEqual(bars[0][5], feats[-2]["ema"], 5)
            self.assertAlmostEqual(bars[-1][5], feats[-1]["ema"], 5)

    def test_it_says_whether_the_market_is_open(self):
        self.assertTrue(self.get("W")["open"])
        self.assertFalse(chart.candles("EURGBP=X", "W", now=dt.datetime(2026, 12, 27, 12, tzinfo=UTC))["open"])

    def test_levels_sit_on_the_right_side_of_the_price(self):
        for price in (.9, 1.0, 1.05, 1.1, 1.3):
            low, high = engine.swing_levels(self.weeks, price)
            self.assertTrue((low is None or low < price) and (high is None or high > price))


class Engine(unittest.TestCase):
    def test_features_never_see_the_future(self):
        bars = walk()
        full = engine.features(bars)
        for t in (80, 130, 199):
            self.assertEqual(engine.features(bars[:t + 1])[-1], full[t])

    def test_run_counts_and_doji_breaks(self):
        b = lambda o, c: {"o": o, "c": c, "h": max(o, c) + .1, "l": min(o, c) - .1}
        f = engine.features([b(1, 2), b(2, 3), b(3, 3.01), b(3, 2), b(2, 1)])
        self.assertEqual([(x["dir"], x["run"]) for x in f], [(1, 1), (1, 2), (0, 0), (-1, 1), (-1, 2)])

    def test_the_rule(self):
        week = lambda h, l, c: {"h": h, "l": l, "c": c}
        bars = [week(9, 1, 5), week(1.10, 1.08, 1.085), week(1.09, 1.05, 1.06), week(1.07, 1.00, 1.01)]      # three falling weeks: 1.10 to 1.00
        f = {"run": 3, "dir": -1, "atr": .04}
        s = engine.setup(bars, f)
        self.assertEqual((s["side"], s["edge"], s["over"]), (1, 1.0, None))
        self.assertAlmostEqual(s["goal"], 1.0236)
        self.assertAlmostEqual(s["ratio"], .0136 / .03)                        # the stop is half an ATR below, at .98
        self.assertIsNone(engine.setup(bars, dict(f, run=2)))
        for forming, want in ((week(1.02, .99, 1.0), None), (week(1.0237, 1.0, 1.01), "goal"), (week(1.02, .979, 1.0), "stop"), (week(1.03, .97, 1.0), "goal")):
            self.assertEqual(engine.setup(bars, f, forming)["over"], want, forming)
        self.assertEqual(engine.setup(bars[:3] + [week(1.07, 1.0, 1.03)], f)["over"], "goal")                # it closed beyond the level
        up = engine.setup([week(1 / b["l"], 1 / b["h"], 1 / b["c"]) for b in bars], dict(f, dir=1))
        self.assertEqual((up["side"], up["edge"]), (-1, 1.0))
        self.assertTrue(up["goal"] < 1 / 1.01 < up["edge"] and up["ratio"] > 0)

    def test_far_from_the_average_counts_for_crosses_only(self):
        self.assertEqual([engine.far(*x) for x in (("cross", -2.0), ("cross", 2.4), ("cross", 1.99), ("major", -4), ("exotic", 5))], [True, True, False, False, False])

    def test_the_list_begins_with_the_most_room_to_the_target(self):
        p = lambda name, list, **k: {"name": name, "list": list, "stretch": 0, **k}
        want = [p("a", "rule", ratio=.9, over=None), p("b", "rule", ratio=.4, over=None), p("c", "rule", ratio=.1, over=None), p("d", "rule", ratio=2, over="stop"),
                p("e", "far", stretch=-3), p("f", "far", stretch=2.1), p("g", "quiet", stretch=4), p("h", "quiet", stretch=-1), p("i", "exotic", stretch=9)]
        self.assertEqual("".join(x["name"] for x in sorted(reversed(want), key=scanner.order)), "abcdefghi")

    def test_the_probability(self):
        x = engine.odds(.3, .5, 0)
        self.assertEqual(x["odds"], x["luck"])                                 # little room and near the average: no better than luck
        self.assertAlmostEqual(x["luck"], .8, delta=.01)                       # what 26,666 ordinary weeks did
        self.assertLess(x["won"], 1 / 1.5)                                     # and not enough to break even
        near, room, out, both = (engine.odds(.6, *a) for a in ((.5, 1), (1.2, 1), (.5, 2.7), (1.2, 2.7)))
        self.assertTrue(near["odds"] < room["odds"] < out["odds"] < both["odds"])
        self.assertEqual(len({y["luck"] for y in (near, room, out, both)}), 1)               # it depends on the distance alone
        self.assertGreater(room["won"], 1 / 2.2)
        for d in (0, .01, 1, 3, 20):
            for ratio in (0, .1, 1, 40):
                for out in (-5, 0, 2, 9):
                    y = engine.odds(d, ratio, out)
                    self.assertTrue(0 <= y["luck"] <= y["odds"] <= 1 and 0 <= y["won"] <= 1, (d, ratio, out, y))

    def test_halfway_back_is_the_plan_of_the_page(self):
        week = lambda h, l, c: {"h": h, "l": l, "c": c}
        bars = [week(9, .1, 5), week(1.10, 1.02, 1.03), week(1.05, 1.00, 1.04), week(1.05, 1.01, 1.02)]
        for f, side in (({"stretch": -2.4, "atr": .04}, 1), ({"stretch": 2.4, "atr": .04}, -1)):
            rows = bars if side > 0 else [week(2 - b["l"], 2 - b["h"], 2 - b["c"]) for b in bars]
            d, ratio, done = engine.halfway(rows, f)                           # to 1.068, with the stop at .98
            self.assertAlmostEqual(d, 1.2)
            self.assertAlmostEqual(ratio, .048 / .04)
            self.assertFalse(done)
            for best, want in ((1.06, False), (1.07, True)):                   # this week's candle has been there, or not yet
                now = week(best, 1.0, 1.03) if side > 0 else week(1.0, 2 - best, .97)
                self.assertEqual(engine.halfway(rows, f, now)[2], want)

    def test_the_probability_was_exact_in_years_it_did_not_know(self):
        for kind, a, b, said, was, luck, n in engine.CHECK:
            self.assertTrue(a <= said <= b and abs(said - was) < .04 and luck < said + .01, (kind, a, b))
        self.assertEqual([sum(r[-1] for r in engine.CHECK if r[0] == k) for k in scanner.LISTS[:2]], [5086, 1542])

    def test_the_backtest_numbers_fit_together(self):
        room, tight = engine.RULE["room"], engine.RULE["tight"]
        self.assertGreater(room["hit"] - room["luck"], .05)
        self.assertLess(tight["hit"] - tight["luck"], .01)
        for r in (room, tight):
            self.assertEqual((len(r["eras"]), len(r["sum"])), (len(engine.ERAS), 26))                        # 2001 to 2026
            self.assertAlmostEqual(r["n"] * r["mean"], r["sum"][-1], delta=2)
            self.assertEqual(r["win"] > r["need"], r["mean"] > 0)

    def test_evidence_counts_every_case_once(self):
        evs = {g: [e for s in seeds for b in [walk(500, s)] for e in engine.events(g, b, engine.features(b), streaks=g == "exotic")]
               for g, seeds in (("major", (1, 2)), ("cross", (3, 4, 5)), ("exotic", (6,)))}
        x = engine.build_evidence(evs)
        self.assertEqual(sum(b["n"] for b in x["buckets"]), sum(e.hold is not None for g in ("major", "cross") for e in evs[g]))
        self.assertEqual(x["rows"]["streak_exotic"]["n"], sum(e.hold is not None for e in evs["exotic"]))
        self.assertTrue(all(e.run >= 3 for e in evs["exotic"]))
        self.assertIs(x["rule"], engine.RULE)

    def test_random_prices_show_no_edge(self):
        evs = [e for s in range(12) for b in [walk(900, s)] for e in engine.events("cross", b, engine.features(b))]
        self.assertNotEqual(engine.summarise([e for e in evs if e.size >= 2])["n"], 0)
        self.assertEqual(engine.verdict(engine.summarise([e for e in evs if e.size >= 2])), "none")

    def test_same_bet_twice_is_one_bet(self):
        r = {f"w{i}": random.Random(i).gauss(0, 1) for i in range(60)}
        flip = {k: -v for k, v in r.items()}
        th = engine.concentration([{"symbol": "EURUSD=X", "side": 1}, {"symbol": "USDCHF=X", "side": -1}],
                                  {"EURUSD=X": r, "USDCHF=X": flip})
        self.assertEqual((th["ccy"], th["side"], th["count"], th["bets"]), ("USD", "sell", 2, 1.0))


class Journal(unittest.TestCase):
    row = dict(side=1, entry=1.10, stop=1.09, target=1.13, opened="2026-01-05", status="open")

    def test_settlement(self):
        for days, want in (
            ([("2026-01-05", 1.2, 1.0), ("2026-01-06", 1.14, 1.10)], ("target", 3.0)),   # entry day ignored
            ([("2026-01-06", 1.14, 1.08)], ("stopped", -1.0)),                            # both hit: assume stop
            ([("2026-01-06", 1.12, 1.095)], ("open", None))):
            r = dict(self.row, r=None)
            journal.settle(r, days)
            self.assertEqual((r["status"], r["r"]), want)

    def test_impossible_plan_is_refused(self):
        with self.assertRaises(ValueError):
            journal.add(dict(symbol="EURUSD=X", name="EUR/USD", side=1, entry=1.1, stop=1.2, target=1.3))


class Api(unittest.TestCase):
    def ask(self, *args):
        code, _, body = call(*args)
        self.assertEqual(code, 200, body)
        return json.loads(body)

    def test_bars_only_for_known_pairs_and_frames(self):
        for q, want in (("symbol=EURUSD%3DX&frame=W", 200), ("symbol=EURUSD%3DX&frame=1m", 404), ("symbol=EURUSD%3DX", 404),
                        ("symbol=..%2F..%2Fsettings&frame=W", 404), ("symbol=AAPL&frame=W&live=1", 404), ("", 404)):
            self.assertEqual(call("GET", "/api/bars?" + q)[0], want, q)

    def test_journal_round_trip(self):
        plan = dict(action="add", symbol="EURUSD=X", name="EUR/USD", side=1, entry=1.1, stop=1.09, target=1.12, lots=.1)
        row = self.ask("POST", "/api/journal", plan)[0]
        self.assertEqual(self.ask("POST", "/api/journal", {"action": "close", "id": row["id"], "price": 1.115})[0]["r"], 1.5)
        self.assertEqual(self.ask("POST", "/api/journal", {"action": "delete", "id": row["id"]}), [])
        for wrong in (dict(stop=2), dict(entry="nan"), dict(target="inf"), dict(side=0), dict(stop=-1), dict(entry=None)):
            self.assertEqual(call("POST", "/api/journal", {**plan, **wrong})[0], 400, wrong)
        self.assertEqual(call("POST", "/api/journal", dict(plan, symbol="AAPL"))[0], 404)
        self.assertEqual(self.ask("GET", "/api/journal"), [])

    def test_settings_take_over_only_what_makes_sense(self):
        s = self.ask("POST", "/api/settings", {"lang": "zh", "risk": .5, "balance": -5, "currency": "<b>", "magnet": 0, "other": 1})
        self.assertEqual(s, {"lang": "zh", "risk": .5, "balance": 10000, "currency": "USD", "magnet": True})
        self.assertEqual(self.ask("GET", "/api/settings"), s)

    def test_drawings_are_kept_per_pair(self):
        fib = {"kind": "fib", "at": [[1700000000, 1.2], [1710000000, 1.1]]}
        for symbol in ("EURUSD=X", "GBPJPY=X"):
            self.ask("POST", "/api/drawings", {"symbol": symbol, "items": [fib, {"kind": "level", "at": [[1700000000, 1.15]]}]})
        self.ask("POST", "/api/drawings", {"symbol": "GBPJPY=X", "items": []})
        self.assertEqual({k: [d["kind"] for d in v] for k, v in self.ask("GET", "/api/drawings").items()}, {"EURUSD=X": ["fib", "level"]})
        for items in ([{"kind": "circle", "at": fib["at"]}], [{"kind": "fib", "at": fib["at"][:1]}], [{"kind": "level", "at": [[0, -1]]}],
                      [{"kind": "level", "at": [["now", 1]]}], [fib] * (drawings.MOST + 1), "fib", None, 5):
            self.assertEqual(call("POST", "/api/drawings", {"symbol": "EURUSD=X", "items": items})[0], 400, items)
        self.assertEqual(len(drawings.load()["EURUSD=X"]), 2)


if __name__ == "__main__":
    unittest.main()
