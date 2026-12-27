# KKBlue design rules

How KKBlue looks, reads and moves. Read this before changing anything in `app/ui/`, whether you are a person
or an AI coding agent. The look is settled: refine it, do not restructure it. Last refresh: 2026-12-28 (blue-tinted
palette, hero card, nav icons, underlined tabs, plan cards).

## 1. What the screen is for

The main screen answers one question: **which pair do I check first for a weekly reversal this week?**
Everything else (chart, plan, news, evidence) supports that decision. The trader decides and trades by hand;
the app never says buy or sell.

Pragmatic before pretty. A trading tool must be fast, calm and exact. Nothing moves, glows or pops unless
something changed that the trader should notice.

## 2. Colour

Minimalist dark with a faint blue tint: the app is called KKBlue. Colour carries meaning; it is never decoration.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0e1116` | page, chart background, input fields inside cards |
| nav | `#0b0e12` | the sidebar, one step darker than the page |
| `--panel` | `#151a21` | cards (hero, plan cards, news brief), hover |
| `--raise` | `#1e2530` | pressed buttons, selected rows, chips |
| `--line` | `#262e3b` | every border and divider (1 px) |
| `--hover` | `#3a4556` | borders on hover |
| `--ink` | `#e8edf3` | main text |
| `--soft` | `#8d99a8` | secondary text, labels, what is not (yet) good enough |
| `--blue` | `#338ced` | the app's own accent: focus ring, average line, strong currency |
| `--orange` | `#e76624` | weak currency in the strength bars |
| `--up` / `--down` | `#089981` / `#f23645` | candles, target and stop lines |
| up text / down text | `#2bb89f` / `#ff6b76` | rising or falling numbers, ↑ 利多 / ↓ 利空, price flash |
| warning | `#fbb315` | warnings, event risk, medium impact |
| rule tag | `#1d5fa8` on `#fff` | "meets the rule", "in use" |
| high impact | `#f23645` filled, white text | high-impact headlines and events |
| drawings | `#d9a441` | the trader's own lines on the chart |

Rules:
- **White means "this one is good"**, grey means "shown, but no edge". A probability is white only when it beats
  chance by 3 points or more; the news marker is white only when it agrees with the suggested direction.
- Green/red always mean up/down for a price or a currency, never good/bad in general.
- Borders on hover go to `--hover`; menus and toasts use `#334055` with a soft shadow.
- The chart follows the page: background `#0e1116`, grid `#161c25`, axis text `--soft`. The candle colours stay exactly
  `#089981` / `#f23645` (the window test counts them).

## 3. Type

System fonts: `-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`,
14 px / 1.5.

| Size | Weight | Use |
|---|---|---|
| 24 px | 600 | page title (h1) |
| 19 px | 600 | headline over the list ("本周先看 …") |
| 22 px | 600 | lot size |
| 17 px | 600 | pair name above the chart, "meets the rule" group title |
| 18 px | 600 | pair name and price above the chart (price in `--mono`) |
| 16 px | 600 | the three figures in the hero card |
| 15 px | 600 | section titles (h2), pair names in the list, probabilities |
| 14 px | 400 | body |
| 13 px | 400 | labels, secondary lines, tags, tables headers |
| 12 px | 400 | impact tags, the "AI's judgement" note, chart axis |

- Every number uses `font-variant-numeric: tabular-nums` (class `num`), so columns line up.
- The live price and the lot size use the monospace stack `--mono` (`ui-monospace, "SF Mono", Menlo, Consolas`).
  Input boxes do not: a monospace price would not fit the narrowest box.
- List group titles ("符合规则", "MEETS THE RULE") are 13 px, soft, upper case in English.
- Prices keep the pair's own decimals (`dp()` in `app.js`): 5 for most, 3 for JPY pairs, 2 above 1000.
- Text wraps balanced in titles (`text-wrap: balance`); paragraphs stay under about 72 characters wide.

## 4. Space and shape

- Radius: 6 px for buttons, inputs, list rows and segmented controls; 8 px for cards, menus and toasts;
  10 px for the hero card; 7 px for the logo; 4–5 px for tags and chips.
- Page padding 24 px × 28 px. Sections 20–36 px apart. Inside a card 8–12 px.
- One-pixel lines separate things; there are no shadows except on floating menus.

## 5. Layout

```
nav 184 px | list 296 px | chart (fills)          | plan / news 320 px  (when the work area is ≥ 1080 px)
                         | chart over plan / news                       (narrower: three columns under the chart)
```

- Below 1060 px wide: nav 152 px, list 244 px, the reward-to-risk part of list rows and the Up/Down word hide,
  and so does the fixed pair count (113) in the nav.
- Below 820 px: one column, nav on top.
- The chart area uses container queries (`.work`, `.plot`), not the window width: 830, 736 and 640 px.
- **List rows are always exactly two lines.** Line 1: rank, pair, arrow (and the word when wide), probability.
  Line 2: news marker, run of weeks, then reward to risk (or distance from the average). Line 2 never wraps; it is cut with "…" at the end,
  so put what must stay visible first.
- The panel under or beside the chart has a maximum height and scrolls. Its rows are `max-content`
  (`grid-auto-rows`), so nothing in it can be squeezed and slide under its neighbour.
- In windows 760 px tall or less (a laptop at 150% scaling, GitHub's test machines) the plan cards turn back into
  flat sections and the panel gets 276 px, so "Save plan" is visible without scrolling. Check every layout change
  at 1024 × 720.

## 6. Components

| Component | Class | Notes |
|---|---|---|
| Nav item | `#tabs button` | 16 px line icon, label, count; the open page gets `--raise` and a 3 px blue bar at the left edge |
| Hero card | `hero` | top of the list: "本周先看", the pair and direction, then three figures (probability with chance, R/R, news lean), each white only when it speaks for the trade |
| Button | `btn`, `btn main`, `btn icon`, `link` | main = filled white, one per area at most |
| Segmented control | `seg` with `aria-pressed` | timeframe, buy/sell, filters |
| Tabs | `dtabs` | plan / news: underlined, the open one with a 2 px blue line |
| List row | `pair` | button, `aria-pressed` when selected: `--raise` and a 3 px blue bar inside the left edge |
| Price change | `chg` | beside the price: change against the last close of the timeframe, green or red on `--raise` |
| Plan cards | `.dock > section` | each part of the plan in its own `--panel` card |
| Risk/reward bar | `rrbar` | red part = risk (1), green part = reward (R/R), so 0.5 looks like what it is |
| Tag | `tag`, `tag rule`, `tag far` | the signal in one word |
| Impact tag | `imp high/medium/low/holiday` | 高 / 中 / 低 / 假期 |
| Reasons | `why` with `li.yes` | ✓ in white when it speaks for the trade, – in grey when not |
| Card | `bcard` (news brief), `chan` (AI channel), `count` (event countdown) | |
| Headline | `stream li` (page), `nlist li` (pair tab) | time · impact · title (link) · moves · why · source |
| Warning | `warn` | yellow text, no box |
| Table | plain `table` | right-aligned numbers, `l` for left-aligned columns |

Accessibility: every control is a real `button`, `a` or `input`; toggles use `aria-pressed`; focus shows a 2 px blue
outline; charts carry `role="img"` with a label.

## 7. Motion

Motion is allowed only to show that something changed, and it stays short. All of it is CSS (and the Web
Animations API for the list); no animation library.

| What changed | Motion | Time |
|---|---|---|
| A headline came in | background flashes blue (red for high impact), then fades | 2.4 s |
| The live price moved | price turns green or red with a soft glow, then back | 0.9 s |
| Plan ⇄ News tab | content fades in from 3 px below | 0.16 s |
| The AI is writing a brief | shimmering placeholder lines; an old brief stays greyed with a moving blue line | while writing |
| A new scan reordered the list | rows slide from their old place to the new one; new rows fade in | 0.38 s |

Anyone who set "reduce motion" in their system gets none of it.

## 8. Words

- Every visible string lives in `app/ui/i18n.js` as `[English, 中文]`. No text in the markup.
- **Chinese is written as a Chinese trader talks**, never translated word by word: 连跌 / 连涨, 反转机会, 美元直盘,
  交叉盘, 止盈, 止损, 做多, 做空, 盈亏比, 利多, 利空, 消息面, 简报.
- Say what a number means for the trade ("to break even you need to win 67%"), not how it was computed.
- A probability or score is shown only after it was tested on past prices; the page says how it did.
  The AI's readings are labelled "the AI's judgement, not tested" every time.
- Never "buy now", "sell", "recommended": the app shortlists, the trader decides.

## 9. Code rules that keep the look intact

These come from real mistakes:

- **Class names are unique across the whole stylesheet.** Check `app.css` before naming one (`.brief` was already
  the short "TV" label and turned it into a box).
- **Top-level names in the page scripts are shared** (`i18n.js`, `drawings.js`, `pricechart.js`, `charts.js`, `app.js`
  run in one scope). Check all of them before adding a `const` or `function` (`ticks` already existed and the
  page stayed blank).
- Grid or flex children that scroll or clip need a real minimum size, or they collapse to nothing.
- The page loads nothing from elsewhere (strict CSP): no web fonts, no CDN, no inline scripts or `on…=` handlers.
  Links out are plain `<a target="_blank" rel="noopener">`.
- Re-render only what changed (`write()`, `paneNews()`): a button renewed between press and release loses the click,
  and a plan being typed must not be overwritten.
- New screens get a case in `tests/window_test.py` ("nothing that rarely happens stops the page") in both languages.
