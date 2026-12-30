# Guide Pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build five page templates and publish 30 pages with real results made in Libertino: 10 examples, 12 jobs, 5 tools, 2 model tests and the first model launch page.

**Architecture:** Each page is one Markdown file in `apps/web/content/guides/<section>/<slug>.md`, published at its `published:` time like a blog post. One module reads and renders all five sections, using the page shell the blog has today. Finished media is kept in `apps/web/public/guides/`, because studio files are deleted after 30 days.

**Tech Stack:** Next.js 16 route handlers, `marked`, vitest, Playwright, ffmpeg. No new dependencies.

**Spec:** No separate spec. "Page list" and "Global Constraints" below are the requirements.

## Global Constraints

- A page is published only with a real result made in Libertino. No stand-ins and no borrowed media.
- Brands and people are made up, and the page says so. No real logos or real people.
- Every try counts in the price shown, including the ones that weren't used. 1 credit = 1 US cent.
- Say a test was done only if it was, with its date. Publish poor results too.
- Pages say plainly that Libertino is ours, and follow `docs/writing.md` and the warm tone rules. Warm-tone comes last.
- One page covers both Claude and ChatGPT. No near-copies.
- Pictures: WebP, 1600 px wide at most, 300 KB at most. Videos: H.264 MP4 with fast start, 1080 px on the short side at most, 4 MB at most, with a poster. All guide media together: 120 MB at most.
- Video never plays with sound on its own.
- Nothing is generated until the owner agrees to that batch's credit total. Stop and ask at 115% of it.

## Review Focus

1. A job page links to an example that isn't live yet: the link shows as plain words (Task 1).
2. The credit lines on a page don't add up to its total: the build fails (Task 2).
3. A phone on a slow connection opens the examples list: only posters load, never the videos (Task 2).
4. A prompt with quotes, `<` or line breaks is copied: the clipboard gets it exactly (Task 2).
5. A model has left the price list: the calculator leaves it out and never shows 0 credits (Task 4).

## Files

| File | Job |
|---|---|
| `apps/web/src/lib/sitePage.ts` | Shell, head tags, Markdown writer, JSON-LD; moved out of `blog.ts` |
| `apps/web/src/lib/guides.ts` | Reads, checks and renders guides |
| `apps/web/src/lib/sitemap.ts` | One sitemap for the site, the blog and guides |
| `apps/web/src/app/{examples,for,tools,tests,models}/route.ts` and `[slug]/route.ts` | Addresses |
| `apps/web/homepage/guides.css`, `apps/web/public/guides.js` | Look, copy button, before and after slider, calculator |
| `apps/web/content/prices.json` | Dated prices, written by `apps/gateway/scripts/prices.ts` |
| `apps/web/scripts/guide-media.mjs` | Shrinks media to the limits and makes posters |

## Page list

Costs are for today's prices from Libertino's own pricing code (December 30, 2026): Nano Banana 3 at 2K 10, Gemini Omni 1.2 Flash 5 s at 1080p 94, Kling 4.0 212, Seedance 2.6 Flash 186, HappyWan 180, Grok Imagine 1.5 Lite 720p 29, Avatar 6 for 15 s 270, Eleven v4 for 40 words 3, Lyria 4 18, Lyria 3 Clip 8, captions about 2. Plans allow 2 tries for a picture, and 2 or 3 for a clip.

| Batch | Address | Plan | Credits |
|---|---|---|---|
| 1 | `/examples/coffee-bag-morning-light` | 6 pictures | 60 |
| 1 | `/examples/perfume-ad-from-one-photo` | 8 pictures, 9 clips, voice, music, captions | 953 |
| 1 | `/examples/sneaker-ad` | 6 pictures, 6 clips, voice, music, captions | 651 |
| 1 | `/examples/layered-burger` | 2 pictures, 3 clips each on Omni and Kling | 938 |
| 1 | `/examples/coffee-shop-reel` | 4 pictures, 6 clips, music, captions | 622 |
| 2 | `/examples/unboxing-video` | 4 pictures, 6 clips, voice, captions | 615 |
| 2 | `/examples/furnished-room` | 6 pictures | 60 |
| 2 | `/examples/shop-launch-post` | 6 pictures in three shapes | 60 |
| 2 | `/examples/travel-vlog` | 8 pictures, 8 clips, music, captions | 850 |
| 2 | `/examples/song-from-a-few-details` | 3 songs, 2 covers | 74 |
| 2 | `/for/restaurants` | 10 pictures; reuses burger and reel | 100 |
| 2 | `/for/shopify` | 6 pictures; reuses perfume and sneaker | 60 |
| 2 | `/for/etsy` | 6 pictures, 2 clips | 248 |
| 2 | `/for/tiktok` | Reuses sneaker and perfume | 0 |
| 3 | `/for/amazon-listings` | 10 pictures | 100 |
| 3 | `/for/home-listings` | 8 pictures, 8 clips, music; reuses furnished room | 848 |
| 3 | `/for/book-trailers` | 6 pictures, 9 clips, voice, music, captions | 933 |
| 3 | `/for/album-covers-and-spotify-canvas` | 4 pictures, 2 clips | 228 |
| 3 | `/for/lyric-videos` | 8 pictures, captions; reuses song | 82 |
| 3 | `/for/youtube` | 6 pictures; reuses vlog | 60 |
| 3 | `/for/presenter-ads` | 2 pictures, 3 voices, 2 presenter videos | 569 |
| 3 | `/for/short-dramas` | 12 pictures, 12 clips, 6 voices, music, captions | 1,284 |
| 4 | `/tools/video-cost-calculator` | No media | 0 |
| 4 | `/tools/image-to-video` | 2 pictures, one clip on each of 5 models | 721 |
| 4 | `/tools/add-captions` | Captions; reuses reel | 2 |
| 4 | `/tools/reels-maker` | Reuses reel | 0 |
| 4 | `/tools/music-maker` | 3 songs on each of 2 models | 78 |
| 4 | `/tests/product-label-in-video` | 4 models, 3 runs each, 2 pictures | 2,036 |
| 4 | `/tests/same-face-in-pictures` | 4 models, 5 scenes, 2 runs each, 2 portraits | 860 |
| 4 | `/models/<newest model that week>` | About 3 clips | 282 |

| Batch | Pages | Credits | At studio prices |
|---|---|---|---|
| 1 | 5 | 3,224 | $32.24 |
| 2 | 9 | 2,067 | $20.67 |
| 3 | 8 | 4,104 | $41.04 |
| 4 | 8 | 3,979 | $39.79 |
| **All** | **30** | **13,374** | **$133.74** |

Libertino's own bill is about $74 of that, since studio prices are 1.8 times the models' cost.

---

### Task 1: Read guides and publish them on time

**Files:** Create `lib/sitePage.ts`, `lib/guides.ts`, `lib/sitemap.ts`, `src/guides.test.ts`, the ten route files. Modify `lib/blog.ts`, `app/sitemap.xml/route.ts`, `src/blog.test.ts`, `next.config.ts`.

**Interfaces — Produces:**
- `sitePage.ts`: `page(head, main)`, `headFor(title, description, address, image, extra)`, `json(data)`, `esc(text)`, `plain(text)`, `writer(isLive: (path: string) => boolean): (text: string) => string`
- `guides.ts`: `SECTIONS = { examples, for, tools, tests, models }` (address to display name); `type Section = keyof typeof SECTIONS`
- `type Guide = { section: Section; slug: string; title: string; description: string; time: number; published: string | null; checked: string; body: string; prompt: string | null; costs: CostLine[]; credits: number; media: { before: string | null; result: string | null }; uses: string[]; questions: [string, string][] }`
- `type CostLine = { part: string; model: string; tries: number; credits: number }`
- `parseGuide(section, slug, source): Guide`, `allGuides(): Guide[]`, `guidePage(section, slug | null, now): string | undefined`
- `sitemap(now: number): string` moves to `sitemap.ts`

File format: details between `---` lines (`title`, `desc`, `keyword`, `checked`, `published`, `before`, `result`, `uses`), then the body. `## Prompt` and `## Cost` (a table: Part, Model, Tries, Credits) become `prompt` and `costs`. `## FAQ` works as in posts. `credits` is the sum of `costs`.

- [ ] Move the shared helpers out of `blog.ts` with no change in output. Run `pnpm --filter @libertino/web test`; expect all blog tests to pass.
- [ ] Write failing tests: a guide is undefined one millisecond before `published` and shown at it; the sitemap follows the same rule; a guide without `published` never shows; a missing `title` throws with the file's name; a link to a guide or post that isn't live renders as plain words; the app address redirects `/examples/x` to the site.
- [ ] Build the module and routes. A section's list is a 404, and stays out of the sitemap, until one of its guides is live.
- [ ] Run the tests; expect PASS. Commit `Add guide pages`.

### Task 2: Example template and media

**Files:** Create `homepage/guides.css`, `public/guides.js`, `scripts/guide-media.mjs`, `e2e/guides.spec.ts`. Modify `lib/guides.ts`, `homepage/build.mjs`.

**Interfaces — Consumes:** `Guide`. **Produces:** `node scripts/guide-media.mjs <file> <slug> <name>`; media at `/guides/<slug>/<name>.webp|mp4|mp3`, a poster at `<name>-poster.webp`; `exampleCard(guide): string`.

Order on the page: title and one-line answer, result, starting photo, prompt with "Copy prompt", numbered steps, cost table with total, "What didn't work", jobs that use it, connect link, FAQ. The list has filters for picture, video and sound.

- [ ] Write failing tests: a cost table totals its lines, and a non-number throws; every named media file exists and is inside the limits; all guide media is under 120 MB; videos have `preload="none"`, `playsinline`, `controls` and a poster; pictures have width, height and alt text; every live page has `VideoObject` or `ImageObject` JSON-LD.
- [ ] Write a failing browser test: "Copy prompt" on `Say "hi" <now>` with two lines gives exactly that text; the examples list requests no `.mp4`; no sideways scroll at 390 px.
- [ ] Build it. Run unit tests and `npx playwright test guides --trace off`; expect PASS. Commit `Add the example template`.

### Task 3: Job template

**Files:** Modify `lib/guides.ts`, `src/guides.test.ts`, `homepage/guides.css`.

**Interfaces — Consumes:** `exampleCard`, `uses` (paths such as `/examples/sneaker-ad`).

Order: who it's for and what they'll have at the end, example cards, one prompt for the whole job, steps, total cost, the scheduled post with its caption and time, limits, FAQ.

- [ ] Write failing tests: a job needs at least one live example or its own `result`; `uses` naming an unknown page throws; an example lists the live jobs that use it.
- [ ] Build it, run the tests, expect PASS. Commit `Add the job template`.

### Task 4: Prices and the calculator

**Files:** Create `apps/gateway/scripts/prices.ts`, `apps/web/content/prices.json`, `src/calculator.test.ts`. Modify `lib/guides.ts`, `public/guides.js`, `apps/gateway/package.json` (script `prices`).

**Interfaces — Produces:** `prices.json`: `{ checked: string; video: { id: string; name: string; maker: string; seconds: number[]; credits: Record<string, Record<string, number>> }[] }`, where `credits[resolution][seconds]` comes from `createCatalog(fetch, Date.now, FAL_MODELS)` and `creditsFor`.

The homepage's `models.json` has names and facts only, so this file is needed. A guide with `widget: calculator` shows it: length, size and tries in, a sorted table of credits and dollars out. It works as a plain table without JavaScript.

- [ ] Write failing tests: Gemini Omni 1.2 Flash, 1080p, 5 s gives 94 and Kling 4.0 gives 212 when the test's fixed prices are used; a model with no price is left out; no price is 0; the page shows the `checked` date.
- [ ] Build it, run gateway and web tests, expect PASS. Commit `Add the video cost calculator`.

### Task 5: Tool, test and launch templates

**Files:** Modify `lib/guides.ts`, `src/guides.test.ts`, `homepage/guides.css`.

- Tool: what it does, live sample, steps, prices, limits, FAQ.
- Test: question and short answer, method, one prompt, a grid with every run, scores, cost, date.
- Launch: what's new, our sample with its price, settings from the live model list, when to pick something else.

- [ ] Write failing tests: a test page's grid has models × scenes × runs items, and a missing one fails; a test or launch page without `checked` throws.
- [ ] Build it, run the tests, expect PASS. Commit `Add the last templates`.

### Task 6: Links and handover

**Files:** Modify `homepage/page.mjs` (header and footer: Examples), `docs/writing.md`, `lib/blog.ts`.

- [ ] Add "Examples" to the homepage and footer, only once Batch 1 is live. Rebuild with `node homepage/build.mjs`.
- [ ] Let a post name up to two guides in `related:`, tested like posts.
- [ ] Add a "Guide pages" part to `docs/writing.md`: a blank file for each template, the media command and the credit rule.
- [ ] Run typecheck, lint, all tests and the browser tests. Commit `Link the guide pages` and open a pull request.

### Tasks 7 to 10: Batches 1 to 4

**One batch each, in the order of the page list.** Each needs Tasks 1 to 3; Batch 4 also needs Tasks 4 and 5.

- [ ] Price the batch again with `check_price`, and get the owner's yes for the total.
- [ ] Write the prompts and shot lists. Make the pictures first, choose one, then make clips from it.
- [ ] Keep a line for every try: model, settings, credits, used or not.
- [ ] Look at every result at full size. Check labels, hands, faces and spelling. If nothing is good enough after the planned tries, ask before spending more.
- [ ] Shrink the files with `guide-media.mjs`, then write the pages. Read the brand voice first and run warm-tone last.
- [ ] For job pages, schedule one real post and show it. Ask the owner before anything goes public.
- [ ] Give each page its own `published:` time, one or two a day.
- [ ] Run all tests, look at each page on a phone and a computer size, and open a pull request.

**Pause after Batch 2.** Wait about four weeks, then read views and clicks in Search Console. If jobs do better than examples, move jobs forward in the next set, or the other way round. Batches 3 and 4 still go ahead unless the owner changes them.

## Needed from the owner

- Libertino connected to the session that makes the media, and enough credits on that account. This depends on the Clerk sign-in setting.
- A yes for each batch's credits.
- One social account that may show scheduled posts.
