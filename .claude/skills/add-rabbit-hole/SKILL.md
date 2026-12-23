---
name: add-rabbit-hole
description: Add a new Rabbit Hole (long-read article) to Daily Dividend from an HTML file. Use when the user says they have a new article, Rabbit Hole, report or "decoded" piece to add, upload or put live, or names a new article HTML file.
---

# Add a new Rabbit Hole to Daily Dividend

You are adding one new article (a "Rabbit Hole") to the Daily Dividend app. The user gives you an article HTML file, and sometimes a cover photo. Your job is to put it live in the library, behind the paywall, with a correct cover card, and prove it works before you report back.

Work in the main repo folder (`DailyDividend`), on `main`. Do not touch the `.claude/worktrees/cloudflare-migration` copy.

Read the two background sections first (how an article is built, how the page works). The steps after them assume you know both.

## Words and voice

- In anything a reader sees, call it a **Rabbit Hole**. Never "report". (`RH`, `rbh-` and `/reports/` are internal names only.)
- Copy is plain English: short sentences, everyday words, no hype, no jargon a 16-year-old wouldn't know. Match the deks already in the `RH` list.

## Background 1: How an article is built

Every Rabbit Hole is one self-contained HTML file. The user makes these elsewhere; you don't write or redesign them. Fonts, logo, photos and charts are all embedded in the file (base64 `data:` URLs and inline SVG), so a file is often 0.5–3 MB and needs no other files to work.

From top to bottom, a file has:

1. **`<head>`**: `<title>` (e.g. `The cinema behind India (PVR INOX) · Daily Dividend`), viewport meta, then one big `<style>` with the embedded fonts and all the CSS.
2. **Top bar, outside the deck**: progress segments (`#segs`), the masthead (`.mast`, with the DD logo and the article's own save/share buttons), a toast, and on wider screens a side rail (`nav.rail`, "In this story") that lists the pages.
3. **The deck: `<main class="deck" id="deck">`**. This holds the pages, and nothing else should be in it. **Each page is one `<section>`**, side by side, never nested. Page 1 is the cover; the last page usually holds the takeaway and a "Start again" button (`#restart`).
4. **After the deck**: bottom navigation (`nav.bnav` with prev/next), pop-up sheets (`<div class="sheet" id="sheet-x">`, opened by a button with `data-sheet="x"`), then the article's own `<script>` (swiping, progress, chart toggles, pop-ups, and in the slide format a `fit()` that shrinks visuals to fit the screen).
5. **Last line before `</body>`**: the paywall script, `<script src="/reports/dd-rabbit-paywall.js?v=N"></script>`. The user's source file doesn't have this; you add it. Besides the paywall, this script makes the **DD logo a link to the home page**: it looks for `.mast .logo` (page format), `.brand .dd` (slide format) or `p.brand` (card format, on the cover). In the app it posts `dd:go-home` and index.html (`goHomeFromRabbitHole`) closes the reader and shows the main page, unfiltered and scrolled to the top; opened on its own it goes to `/`.

There are three page formats in use. All of them work, as long as the deck rule above holds:

| Format | Section looks like | Examples | Notes |
|---|---|---|---|
| **Page** (newest, use as the reference) | `<section class="page" data-t="How does PVR INOX make money?">` | pvr-inox-decoded, gozero-kwality-walls, oyo-ipo, adani-airline-spicejet | Swipes sideways on phones, stacks as one long read on laptops. `data-t` is the page title shown in the rail. Inside: `.col.head` on the cover (kicker, `h1`, dek, byline, `.hero ... cov` photo, TL;DR box), `.col.sec` on the rest (`.num` "01 The business", `h2` question, `.vis` chart figure with a source line, `.txt` bullet points). The last page has `.take` ("The DD take"). |
| **Slide** | `<section class="slide" data-tint="#hex,#hex,#hex">` with `.inner` and a visual `.v` inside | marico, nykaa, lenskart, reliance, jio, nvidia, anthropic, ramayana, mens-grooming, ananya-birla, buffett, spacex, did-ai-break | `data-tint` sets the page's background glow. Has a `fit()` function that shrinks `.v` on short screens (see step 2 for the slow old version). |
| **Card** (oldest) | `<section class="card" data-layer="surface" data-depth="Surface" data-title="Cover">` | solar-panels-on-water, temasek, top-10-ipos, trump-june-trades | "Depth" layers: Surface → deeper. |

Why the deck rule matters: the server (`redactReportHtml` in `server.js`) finds `<main ... id="deck">`, counts its `<section>`s, and swaps every page the reader may not see for an empty `.dd-locked` placeholder with the same tag and classes, so the page count and layout stay the same. It also empties pop-up sheets that only locked pages link to. A guest gets page 1, a signed-in free user gets page 1 (or every page of their one free read for the day), Pro gets everything. If the deck or sections can't be found, the route returns **404** on purpose, so a broken file never leaks locked pages. The paywall script then fills each placeholder with a lock card explaining why it's locked and what to tap.

## Background 2: How the Rabbit Holes page works, and what a new article changes

The library's Rabbit Holes view is built from the `RH` list in `index.html` by `rhFrontPageHtml` (both shells share it). Order comes from `rhSorted()`: **newest `date` first**. The one exception is `pin:1`, `pin:2`… which puts a story first regardless of date (`pinPhone` does the same on phones only). Nothing is pinned today; if something ever is, a new article will sit below it.

**Laptop / desktop (900px and wider): a newspaper front page.**

```
[ category nav: All | Entertainment | Made in India | …        1 free read today ]
┌──────────────┬─────────────────────────┬──────────────┐
│ LEAD (1st)   │ CENTRE (2nd)            │ SIDE (3rd)   │
│ kicker       │ big picture             │ small picture│
│ big headline │ kicker, headline, dek   │ headline     │
│ dek, "Today" │                         ├──────────────┤
│ photo below  │                         │ SIDE (4th)   │
└──────────────┴─────────────────────────┴──────────────┘
Top stories
[ 5th ][ 6th ][ 7th ][ 8th ]      ← rows of 4 (2 per row at 900–1099px)
[ 9th ][10th ][11th ][12th ]
[13th ][ gap ][ gap ][ gap ]      ← short last row padded with empty slots
```

- **The hero is exactly 4 stories.** The lead is mostly text (category kicker in its colour, big headline, dek, "Today"/"Yesterday"/date) with its photo underneath. The centre story gets the biggest picture. The side column has two smaller picture stories; their deks are hidden on desktop so the columns end level.
- **"Top stories" grid** (`rhGridHtml`): rows of 4 cards, each card = picture, kicker, headline, date. Pictures are never cropped: every card grows in width by its photo's shape (`--ar`, set by `rhFitPhoto`, clamped 0.7–2.4), so all pictures in a row share one height. A short last row is padded with `.fp-card-gap`.
- **Category view** (tap a category in the nav): just the grid, filtered to that label, newest first. A category only gets a button if at least one Rabbit Hole uses it (`rhCatsPresent`).
- Picture slots show the photo (`img`) on top of a coloured panel (`bg`) with an illustration (`art`, or the `emoji`). If the photo fails to load it removes itself and the illustration shows. Small tags show the first two `cats` and `mins`. Today's free read gets a "✓ Free today" tag.

**Phone (under 900px): a single list.** Lead first with its photo *above* the headline, then every other story as a row with a fixed 4:3 thumbnail (photo shown whole, not cropped). Photos must never sit next to each other on phones; text always separates them.

**What adding one article does:** everything moves one place along.

- The **new article becomes the lead**, so its headline and dek are the biggest text on the page and its photo sits under the lead text.
- The **old lead moves to the centre**, so its photo is now shown **at the largest size on the page**. A photo that looked fine small may look blurry or awkward big. Check it.
- The old centre moves to side 1, side 1 to side 2, and **side 2 drops into the first slot of "Top stories"**.
- **Every grid card shifts one slot** (right, then down to the next row). Each row's look depends on the mix of photo shapes in it, so **every row can change**, not just the top one. The last row gains a card or starts a new row of one with three gaps.
- The new article's `cats` add it to those category views (at the top), and may add a new category button if no other Rabbit Hole used that label.
- Today's date makes the meta line read "Today".

The user notices every gap, odd row or bad crop, so the whole page has to be looked at after each addition, not just the new card.

## Inputs to collect

1. **The article file.** If the user says they "added" it, look in the project root first, then `~/Downloads` (it has been there before). Pick the newest matching `.html`. If two files could be it, ask which one.
2. **The cover photo.** Use the one the user supplies. If none, extract the hero image embedded in the article (see step 3). Only ask if neither exists.
3. Anything else (title, category, date) you work out yourself from the article and propose in your final report. Ask before starting only if the article's subject is unclear.

## Step 1: Pick the slug

- Lowercase, hyphenated, short, from the article's subject: `pvr-inox-decoded`, `oyo-ipo`, `gozero-kwality-walls`.
- Check it is not already used: no `public/reports/<slug>.html`, no `k:"<slug>"` in `index.html`.
- The slug is the filename, the `k` value, the image name and the `/rabbit-holes/<slug>` link. They must all match (`rhSlug` reads it from the `url`).

## Step 2: Check and copy the article HTML

Copy the source file to `public/reports/<slug>.html`. Leave the source file where it was.

Then check it against Background 1:

- Exactly one `<main ... id="deck">`.
- Every page is a `<section>` directly inside it. No `<section>` inside another `<section>`, and no other pages outside it.
- Count the sections. That number is the "swipes" count used in the dek.
- Pop-ups use `data-sheet="x"` → `id="sheet-x"` (or `data-s="x"` in the page script). Leave these as they are.
- The DD logo at the top uses one of the three known shapes: `.mast .logo`, `.brand .dd` or `p.brand`. If the article marks its logo some other way, don't change the article: add its selector to the logo block at the top of `public/reports/dd-rabbit-paywall.js`. Then bump `?v=` in every report, because browsers cache the script.

Add the paywall script as the last thing before `</body>`, using the **same `?v=` number every other report uses** (check one, e.g. `grep -o "dd-rabbit-paywall.js?v=[0-9]*" public/reports/pvr-inox-decoded.html`):

```html
<script src="/reports/dd-rabbit-paywall.js?v=13"></script>
```

Also fix these known problems in the article's own script:

- **Slow `fit()` loop** (slide format). If the file contains the old loop (`while(inn.scrollHeight>inn.clientHeight+1&&n<16)`), replace that whole `function fit(){...}` with the faster version from a report that has it (search `public/reports/` for `fit.k=key`). The old loop froze phones for seconds on load.
- **Links or scripts pointing at local files** (`C:\...`, `file://`): fix or remove.

Don't restyle or rewrite the article's content. If you see a factual or typo problem, mention it in your report instead of changing it.

## Step 3: Cover photo

Save it as `public/images/stories/<slug>.jpg`.

- If the user gave a photo, convert/copy it to JPG.
- If not, extract the article's hero image: the first `<img src="data:image/jpeg;base64,...">` inside the cover page (in the page format it's inside `.hero ... cov`). Skip the masthead logo. A Node one-off in the scratchpad works:
  ```js
  const fs=require('fs');const html=fs.readFileSync(process.argv[2],'utf8');
  const m=[...html.matchAll(/<img[^>]+src="data:image\/(jpeg|png|webp);base64,([^"]+)"/g)];
  m.forEach((x,i)=>console.log(i,x[1],Math.round(x[2].length*0.75/1024)+'KB',html.slice(Math.max(0,x.index-120),x.index).replace(/\s+/g,' ')));
  // then write the chosen one: fs.writeFileSync(out, Buffer.from(m[N][2],'base64'))
  ```
  Look at the image you picked (Read it) to confirm it's the cover photo, not a logo or chart.
- Aim for under ~300 KB, and wide enough (~1200px+) to look sharp later in the big centre slot. Any shape is fine: slots take the photo's shape.
- If the only usable image is a logo, keep it and set `imgFit:"contain",imgBg:"<the logo's background colour>"` on the entry. If it's artwork that may be cropped to the slot's standard shape, `imgFit:"cover"`.
- Add a row for it to `public/images/stories/README.md`. (That README's line "Cards crop to fill" is out of date: cards no longer crop.)
- Only use images the user supplied or that came inside their article.

## Step 4: Add the entry to `RH` in `index.html`

Find `const RH=[` (just below `DD_CATS`). Add the new entry at the **top** of the list, in exactly the shape of the entries already there:

```js
{k:"<slug>",img:"/images/stories/<slug>.jpg",title:"<title>",
 dek:"<dek>",
 cats:["<DD_CATS label>","<DD_CATS label>"],mins:<n>,date:"<YYYY-MM-DD>",
 bg:"<hex>",art:"<art key>",emoji:"<emoji>",url:"/reports/<slug>.html"},
```

Field rules:

- **title**: the hook, not a label. Under ~60 characters (it's the biggest headline on the page while it's the lead). A question or a surprising fact works best ("OYO is finally going public. But is it still OYO?", "PVR INOX: the cinema behind India"). Use the article's own headline if it's good.
- **dek**: 1–2 sentences, about 150–200 characters. Lead with the most surprising number or fact from the article, then what the reader gets, ending with **"in N swipes."** where N = number of sections.
- **cats**: 1–2 labels copied exactly from `DD_CATS` (e.g. `"Made in India"`, `"Entertainment"`, `"Healthy Food"`, `"Travel & Flights"`). The first one is the kicker above the headline and sets its colour, so put the most fitting one first. Don't invent a category. If none fits, ask the user; adding one means editing `DD_CATS` in `index.html` and the category `<select>` in `public/admin.html` (the same two places the "healthy food category" commit changed).
- **mins**: reading time, roughly sections ÷ 2.5, rounded (11 sections → 4, 12 → 5). Use the article's own byline figure if it has one.
- **date**: today's date, unless the user says otherwise. It decides the order (Background 2), so a wrong date puts the article in the wrong place.
- **bg**: a deep colour from the article's own palette (its main brand/theme colour, darkened if needed so white text reads on it). It shows behind the photo and as the fallback panel.
- **art**: a key from `rhArtHtml` in `index.html` (`signal`, `filing`, `ipo`, `portfolio`, `solar`, `marico`, `film`, `brands`, `lock`, `spark`, `nvidia`, `nykaa`, `lenskart`, `reliance`). Pick the closest theme; `spark` is the general fallback. It only shows if the photo fails to load.
- **emoji**: one emoji for the subject.
- Don't add `pin` unless the user asks.

Only edit `index.html` at the root. `public/index.html` does not exist and the root file is the served app.

## Step 5: Verify (required, before you report)

The user's own `node server.js` often runs on port 3000 and may be serving the Cloudflare worktree. **Don't kill it.** Start your own server from the main folder on a free port (e.g. 3997). `index.html` force-redirects `localhost`/`127.0.0.1` on any port other than 3000, so open it through `http://127.0.0.2:<port>` or a made-up host with Chrome's `--host-resolver-rules="MAP ddtest.local 127.0.0.1"`. Stop your server when done.

Check all of these:

1. **The route cuts the article correctly.** As a guest, `GET /reports/<slug>.html` returns 200 (not 404), contains `DD_REPORT_ACCESS`, and every section after the first is a `.dd-locked` placeholder. A 404 means the deck/section structure is wrong: go back to step 2.
2. **The whole page, not just the new card.** Using puppeteer-core with the installed Chrome (install `puppeteer-core@23` fresh in the scratchpad; it is not in the repo), open the app, switch the library to Rabbit Holes, and take full-page screenshots at **1440×900**, **1000×800** (the 2-per-row tier) and **390×844** (phone). Read each one and check, against Background 2:
   - The new article is the lead, with its photo under the lead text (above the headline on phone).
   - The previous lead's photo looks good at its new, biggest size in the centre.
   - The hero columns end roughly level.
   - Every "Top stories" row: pictures share one height, nothing cropped or blank, no unexpected gaps (the only allowed gaps are the padding slots in the last row).
   - Phone: one list, thumbnails never side by side.
3. **The article opens.** Click the new card; the reader overlay opens the article, page 1 shows, and page 2 shows a lock card for a guest. On phone size, check the first 2–3 pages don't overflow or need scrolling. Then click the DD logo inside the article (a real click, e.g. `frame.click(...)`, not a scripted `dispatchEvent`, so anything covering it is caught): the reader must close and the app must be on the main page with the URL `/`.
4. **Category views**: for each of its `cats`, the category view shows the new article first.
5. Browser console has no new errors from the page or the article.

If something fails, fix it and re-run the checks. Don't report success on checks you didn't run; say which ones you skipped and why.

## Step 6: Report back

Keep it short:

- Link the changed files: `public/reports/<slug>.html`, `public/images/stories/<slug>.jpg`, `index.html` (the RH entry line), the images README.
- Show the title, dek, cats, date and mins you chose, so the user can change them in one reply.
- Say what you verified and give the screenshots' full paths. Call out anything that changed elsewhere on the page because of the shift (e.g. a photo that now looks weak in the centre, a row that changed shape).
- Mention anything in the article you noticed but didn't change (typos, odd numbers, broken pop-ups).

**Don't commit or push unless the user asks.** Pushing to `main` redeploys the live site on Render. If they ask you to commit, stage only this article's files (the report, the image, `index.html`, the README); don't sweep in unrelated changes such as `data/daily-dividend-db.json` (a price mirror that changes on its own) or other reports.
