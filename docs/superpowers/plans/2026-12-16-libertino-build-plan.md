# Libertino Build Plan

The order of work from today to a paid public launch and beyond. Each phase becomes its own detailed plan in this folder before work starts.

**Spec:** `docs/superpowers/specs/2026-12-16-libertino-design.md`

## Rules every phase keeps

- No server table, cache or log holds message text, reply text, prompts, pictures or audio.
- Provider requests carry no user ID, email, IP or `user` field.
- The crisis layer stays on for every plan and setting.
- The content rules in spec section 1 apply to chat, images and personas alike.
- Each phase ships with unit tests, browser tests, and a live check after release.

## Live now (16 Dec 2026)

| Area | What works |
|---|---|
| Sign-in | Clerk on libertino.chat, Google and email |
| Chat | Streaming replies, regenerate, edit, delete, markdown, stop |
| Models | 3 free (DeepSeek V4 Flash, GLM 5.3 Flash, GPT-OSS 120B), 3 Pro (DeepSeek V4 Pro, GLM 5.3, Kimi K3.1 Pro) |
| Voice input | Mic records, Whisper turns it into text in the message box |
| Uploads | Pictures to a vision model, PDFs and text files read in the browser |
| History | Encrypted in the browser, search, rename, export and import |
| Safety | Input and output checks, crisis card with hotlines |
| Limits | Daily quota and per-minute limits by plan |
| Hosting | OVH server, Traefik, deploy by pushing `deploy/release` |

## Phase 1: Launch blockers

Goal: the free product is safe to open to the public.

Status on 16 Dec 2026:

| Step | Status |
|---|---|
| 1. Picture safety check | Done. Llama Guard 4 accepts pictures and the vision model reads them (`deploy/check` run: 13 of 13 models pass). A busy model is retried once. |
| 2. Backups | Done on the server: nightly at 03:17 UTC, 7 daily and 4 weekly, each restore-tested. Off-server copies wait on OVH Object Storage keys. |
| 3. Uptime alerts | Done: a server check every minute emails down, still down (hourly), back up, and late backups. GitHub Actions is the outside check for a full outage. Emails start once the `ALERT_EMAIL` GitHub secret is set. |
| 4. Spec update | Done: models, voice, uploads, Clerk, hosting. |
| 5. Cleanup | Auth container removed. The two old `riselocale-app` branches (`claude/libertino-bootstrap`, `claude/server-inspect`) need deleting by hand on GitHub. |
| 6. Legal | Owner: file the DBA, then the lawyer review. |

Done when: a picture gets a real reply, a backup restores, and the lawyer signs off.

## Phase 2: Payments

Goal: people can buy Pro and the plan changes by itself.

- Stripe Checkout for monthly and yearly Pro, under Perceptric LLC.
- NOWPayments for crypto, with the same plan result.
- Webhook route in the gateway that sets `profiles.plan` and the renewal date. Signed, replay-safe, logs no card or email data.
- Stripe customer portal link in the account menu to cancel or change cards.
- The Get Pro dialog opens Checkout; the model list unlocks Pro models after payment.

Pro price, matched to Venice AI's Pro plan: **$18 a month or $180 a year.**

Decision needed: whether to offer a free trial.

Done when: a test card buys Pro, Pro models answer, and cancelling drops the plan at the period end.

Status on 17 Dec 2026: built and tested; waiting on keys.

| Part | Status |
|---|---|
| Tables for checkouts, Stripe customers, subscriptions and webhook events | Done |
| Gateway routes: plan status, card checkout, portal, crypto invoice | Done |
| Signed Stripe and NOWPayments webhooks, safe to receive twice | Done |
| Pro dialog: monthly or yearly, card or crypto, plan and renewal date, manage subscription | Done |
| Welcome back after paying; free accounts that pick a Pro model see the offer | Done |
| Terms and Privacy cover renewals, crypto, refunds and both payment companies | Done, needs the lawyer's review |
| Stripe and NOWPayments keys in GitHub, webhook endpoint, portal saved once | Waiting on you (steps in `infra/RUNBOOK.md`, Payments) |
| Live test with a real card and a real crypto payment | After the keys |

## Phase 3: Image generation

Goal: people can make pictures from a prompt inside a chat.

- DeepInfra for generation, with the same key and account as chat. Prices from DeepInfra's model list on 16 Dec 2026, per image unit:

  | Model | Who gets it | Price |
  |---|---|---|
  | `black-forest-labs/FLUX-1-schnell` | Free and Pro | 0.05 cents |
  | `black-forest-labs/FLUX-2-dev` | Pro | 1 cent |
  | `black-forest-labs/FLUX-2-pro` | Pro, premium | 1.5 cents |

- Daily limits, set the way Venice AI sets theirs (Free 15 image prompts a day, Pro 1,000 a day, top models paid with credits on every plan, reset daily at UTC midnight):

  | | Free | Pro |
  |---|---|---|
  | Image prompts per day | 15 | 1,000 |
  | Models | FLUX-1-schnell | FLUX-1-schnell, FLUX-2-dev |
  | Premium model (FLUX-2-pro) | No | With credits, once credits ship |
  | Reset | UTC midnight | UTC midnight |

  Most it can cost per day: a Free user 0.75 cents; a Pro user $10 at the 1,000 cap on FLUX-2-dev, or 50 cents on FLUX-1-schnell.

- A "Create image" mode in the message box, with size choices.
- Every prompt goes through the same safety check as chat before generation. Every result goes through a picture safety check before it is shown.
- Images are returned to the browser and stored only in the encrypted chat history.
- Daily image quota by plan, counted in the existing quota store, separate from the message quota.
- Later: Pro extras Venice offers, such as upscale, background removal and variants.

Content rules: pictures never show sexual content. Since 17 Dec 2026, chat text allows sexual content between consenting adults; Stripe's rules ban AI-made sexual content, so card payments need an adult-friendly processor. Paid plans get more images and larger sizes.

Done when: a Free and a Pro user each make images up to their limit, and a blocked prompt shows a clear reason.

Status on 17 Dec 2026: built and tested; not released yet.

| Part | Status |
|---|---|
| Gateway `/v1/images`: prompt check, FLUX on DeepInfra, picture check, own daily and per-minute counters | Done |
| Plans: Free 15 a day (Flux Fast, three sizes); Pro 1,000 a day (adds Flux Detail, Tall and Wide) | Done |
| `usage_daily.images` column, counts only | Done |
| Create image mode in the message box, model and size menus, picture in the chat, download, remake | Done |
| Pictures saved only in the encrypted chat history and in chat exports | Done |
| Unit and browser tests | Done |
| Live check after release | Waiting |

Note: DeepInfra says FLUX-1-schnell will be retired on 31 Jan 2027. Swap Flux Fast to another model before then.

## Phase 4: Minds (AI personas)

Goal: a library of characters and helpers people can chat with.

- A `Mind` record: name, short bio, avatar, opening line, persona prompt, tags.
- 100 Minds at launch across groups such as writers, tutors, coaches, game masters, historical voices and debate partners. Each one passes a review against the content rules.
- A Minds page with search and tags; starting a chat with a Mind adds its persona prompt after the base prompt. The base prompt and crisis layer always come first.
- Avatars made once with the Phase 3 image models and served as static files.
- Later: people make their own private Minds, stored in their encrypted vault.

Decision needed: the first 10 groups of Minds.

Done when: 100 Minds are live, each opens a chat in its own voice, and safety tests pass for every persona prompt.

## Phase 5: Multi-device sync

Goal: the same chats on phone and laptop without the server reading them.

- A key made from a passphrase the person chooses, never sent to the server.
- Chats encrypted in the browser and stored as ciphertext in object storage.
- Optional passphrase lock on the app.

Done when: a chat started on one device opens on another after the passphrase, and the server copy is unreadable.

## Phase 6: Voice conversation

Goal: talk and hear replies, hands free.

- Text-to-speech for replies with a play button on each reply.
- A voice mode that records, sends, and reads the reply aloud in a loop.
- Voice choice per Mind once Phase 4 is live.

Done when: a full spoken back-and-forth works on phone and desktop.

## Phase 7: Studio

Goal: a workspace for longer creative projects.

- Projects that group chats, files and images.
- A media library of everything made in Libertino, stored encrypted on the device.
- Later: video and music generation, depending on provider rules and cost.

## Ongoing

- OpenRouter backup with zero-data-retention routing once an OpenRouter key is added.
- Monthly check of DeepInfra model IDs and prices.
- Cost watch: provider spend per active user against Pro revenue.

## Order and size

| Phase | Depends on | Rough size |
|---|---|---|
| 1 Launch blockers | none | 2 to 3 days plus lawyer time |
| 2 Payments | 1 | 3 to 4 days |
| 3 Images | 1, 2 for paid limits | 3 days |
| 4 Minds | 1, 3 for avatars | 4 to 5 days |
| 5 Sync | 1 | 4 days |
| 6 Voice conversation | 1 | 2 to 3 days |
| 7 Studio | 3, 5 | 1 to 2 weeks |
