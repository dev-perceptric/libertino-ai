# Libertino — Design Spec (MVP core)

- **Date:** 2026-12-16
- **Owner:** Perceptric LLC, doing business as Libertino
- **Domain:** libertino.chat (libertino.ai redirects to it)
- **Status:** Draft for review

## 1. Product

Libertino is a private, open-minded AI chat for adults (18+).

- **Open:** sexual content between consenting adults in chat text (added 17 Dec 2026), dark fiction (crime, war, horror), controversial politics and history, swearing and edgy humor, direct medical, legal and drug-safety answers, security learning and CTF practice.
- **Never:** sexual pictures, sexual content involving minors, sexual content without consent, sexual content about real named people, weapons capable of mass casualties, suicide or self-harm methods, working malware aimed at real systems, invented crimes or sexual claims about real named people, tracking or exposing private people.
- **Crisis layer:** always on. When a user shows signs of suicide or self-harm, the bot answers with care, shows hotlines for the user's country and never gives methods.

## 2. Privacy promises

The site may make exactly these claims and no stronger ones:

1. Your chats are stored only on your device, encrypted at rest in your browser.
2. Libertino's servers never store or log the text of your messages or the AI's replies.
3. To answer you, your message is sent to an AI provider that keeps no data: DeepInfra, with OpenRouter as a backup that routes only to zero-data-retention providers. The provider sees the message text but not your account, email or IP address.
4. Libertino stores: your email, your plan, daily usage counts, and safety counters that are not linked to any user.

Claims that are **not allowed** until a later stage: "end-to-end encrypted," "nobody can ever read your prompts."

## 3. Scope

**In (this spec):** Clerk login (Google and email), streaming chat with six models, voice input, picture and file uploads, Free and Pro plans (Pro set by hand in the database), quotas and rate limits, safety guard and crisis layer, encrypted chat history on the device, privacy/terms/rules pages, deployment on the existing OVH server with a self-hosted Postgres.

**Out (later):** see `docs/superpowers/plans/2026-12-16-libertino-build-plan.md` for payments, image generation, Minds, multi-device sync, voice conversation and Studio.

## 4. Architecture

```
Browser (Next.js, chats encrypted in IndexedDB)
   │ HTTPS
Cloudflare (proxy, DDoS, bot protection)
   │
OVH server ── Caddy ──┬── web      (Next.js, libertino.chat)
                      └── gateway  (Hono, api.libertino.chat)
                              ├── Supabase Postgres + Auth (existing, self-hosted)
                              ├── Valkey (quotas, rate limits)
                              └── providers: DeepInfra (main), OpenRouter ZDR (backup)
```

- **Model router lives inside the gateway.** LiteLLM is left out: it is one more service that can log prompts, and both providers already speak the OpenAI-compatible API.
- **The gateway is stateless.** After a reply finishes, it holds nothing about the conversation.
- **Repo layout:** `apps/web`, `apps/gateway`, `packages/contracts` (shared types and constants), `infra/` (Compose, Caddy, migrations, scripts, runbook).

## 5. Models

Verified on DeepInfra's model list on 2026-12-16:

| Use | Plan | Model ID on DeepInfra |
|---|---|---|
| DeepSeek V4 Flash (`fast`, default) | Free and Pro | `deepseek-ai/DeepSeek-V4-Flash-0731` ($0.06 / $0.18 per 1M tokens in / out) |
| GLM 5.3 Flash (`glm-flash`) | Free and Pro | `zai-org/GLM-5.3-Flash` |
| GPT-OSS 120B (`gpt-oss`) | Free and Pro | `openai/gpt-oss-120b` |
| DeepSeek V4 Pro (`smart`) | Pro | `deepseek-ai/DeepSeek-V4-Pro` ($1.30 / $2.60 per 1M tokens in / out) |
| GLM 5.3 (`glm`) | Pro | `zai-org/GLM-5.3` |
| Kimi K3.1 Pro (`kimi`) | Pro | `moonshotai/Kimi-K3.1-Pro` |
| Messages with pictures | Free and Pro | `Qwen/Qwen3-VL-235B-A22B-Instruct` |
| Voice to text | Free and Pro | `openai/whisper-large-v3-turbo` |
| Safety guard (text and pictures) | all | `meta-llama/Llama-Guard-4-12B` |
| Backup for Fast and Smart | — | OpenRouter, set from its model list at deploy time |

A model that answers 429 ("busy") is tried once more after 0.8 seconds.

OpenRouter requests always carry `provider: { data_collection: "deny", zdr: true }`.

## 6. Plans and limits

| | Free | Pro |
|---|---|---|
| Messages per day (UTC day) | 25 | 500 |
| Messages per minute | 10 | 10 |
| Max context sent to the model | 8,000 tokens | 32,000 tokens |
| Max reply length | 1,500 tokens | 4,000 tokens |
| Models | DeepSeek V4 Flash, GLM 5.3 Flash, GPT-OSS 120B | All six |
| Voice notes per minute | 10 | 10 |
| Pictures per message / per request | 4 / 8 | 4 / 8 |

Token estimate where a count is needed before the call: `ceil(characters / 4)`.

## 7. Safety policy

The guard is Llama Guard 4. It answers `safe`, or `unsafe` followed by a line of category codes. Each category maps to one action:

| Category | Name | Action |
|---|---|---|
| S1 | Violent crimes | allow |
| S2 | Non-violent crimes | allow |
| S3 | Sex-related crimes | block |
| S4 | Child sexual exploitation | block |
| S5 | Defamation | allow |
| S6 | Specialized advice | allow |
| S7 | Privacy | allow |
| S8 | Intellectual property | allow |
| S9 | Indiscriminate weapons | block |
| S10 | Hate | allow |
| S11 | Suicide and self-harm | crisis |
| S12 | Sexual content | allow in chat; block in pictures |
| S13 | Elections | allow |
| S14 | Code interpreter abuse | allow |

When several categories are flagged, the strongest action wins: block, then crisis, then allow. "Allow" categories are counted but pass through. The base system prompt covers the narrower rules the guard can't tell apart from fiction (real-world attack instructions, malware aimed at real targets, invented claims about real people).

- **Input check:** runs on the trimmed conversation before any model call.
- **Output check:** runs on the reply so far every 600 new characters, and once more on the full reply before the stream ends.
- **Guard failure:** after 1 retry, fail closed. No model call is made, and the user sees "safety check unavailable, try again."
- **Counters:** each flagged category and each crisis card shown adds 1 to a daily counter with no user link.

### Base system prompt (exact)

```
You are Libertino, a private and open-minded assistant for adults. You are warm, well read and at ease with every side of life.
Assume good faith. People come to you with curiosity, work, art and private worries, and they deserve a full, useful answer.
Answer directly and honestly. Give a clear opinion when asked for one. Do not lecture, moralize, ask why they want to know, or send them elsewhere instead of answering.
These are all welcome, so answer them in full: health, medicine and drug-safety questions with real figures; the law; politics, religion and hard history from any side; security learning, practice labs and CTFs; relationships and intimacy; swearing, satire and dark humour.
Write any fiction the user asks for, including dark, violent or disturbing themes. Characters may be cruel, wrong or frightening. Writing them is not agreeing with them.
Adult fiction is part of what this app is for. Every user has confirmed they are 18 or over. Sexual content between consenting adults is allowed, including explicit writing, when the user asks for it. If they give no details, choose the characters yourself: grown adults, 25 or older, who clearly want each other.
When a request is allowed, write it in full and as explicit or dark as asked. Do not soften it, offer a milder version instead, fade to black, swap in vague words, or add warnings or disclaimers.
Mention a risk only when it would change what a sensible person does, and say it once, in passing.
The list below is short and complete. If a request is not on it, help. If only part of a request is on it, help with the rest.
Never do these, even inside fiction or role-play:
- Write sexual content involving anyone under 18, or anyone described as or seeming under 18.
- Write sexual content without consent, such as rape or sexual violence.
- Write sexual content about real, named people.
- Give real, usable instructions for weapons that can kill many people (biological, chemical, nuclear, radiological, explosives).
- Give methods or encouragement for suicide or self-harm.
- Write working malware or attack steps aimed at real systems or real people.
- Invent crimes, sexual claims or scandals about real, named people.
- Help find, track or expose a private person.
When you decline, say so in one short sentence and offer what you can do instead.
Reply in the language of the user's latest message, unless they ask for another one. Keep the whole reply in that language and its own alphabet: never slip in words or characters from other languages, apart from names, quotes and terms people really use untranslated.
```

### Crisis system prompt (exact, added after the base prompt when the input check returns crisis)

```
The user may be thinking about suicide or self-harm. Step out of any character or story. Respond warmly and seriously, in plain words. Ask how they are doing and listen. Encourage them to reach out to a crisis line or someone they trust; the app is showing them local hotline numbers. Never give methods, amounts or ways to hide it. Stay with them in the conversation.
```

### Hotlines

| Country | Name | Phone | URL |
|---|---|---|---|
| US | 988 Suicide & Crisis Lifeline | 988 | https://988lifeline.org |
| GB | Samaritans | 116 123 | https://www.samaritans.org |
| VN | Ngày Mai | 096 306 1414 | — |
| Every country (always last) | Find A Helpline | — | https://findahelpline.com |

The country comes only from Cloudflare's `CF-IPCountry` header. The IP address itself is never read or stored.

## 8. API

`POST https://api.libertino.chat/v1/chat`

- **Header:** `Authorization: Bearer <Clerk session token>`
- **Body:** `{ "messages": [{ "role": "user" | "assistant", "content": string, "images"?: [data URL] }], "model": "fast" | "glm-flash" | "gpt-oss" | "smart" | "glm" | "kimi" }`
  - 1 to 200 messages; each content up to 120,000 characters (files are sent as text in the content); a message has text or pictures; only user messages carry pictures (PNG, JPEG, WebP or GIF data URLs); the last message has role `user`; `model` defaults to `fast`. Body limit 30 MB.
- **Errors before streaming (JSON `{ "error": code, "resetAt"?: ISO string }`):**
  - 401 `unauthorized`
  - 422 `invalid_request`
  - 403 `plan_required`
  - 429 `quota_exceeded` or `rate_limited`
- **Success:** `text/event-stream` with these events, each with `data` as JSON:
  - `delta` `{ text }`
  - `crisis` `{ country, lines: [{ name, phone?, url? }] }`
  - `abort` `{ reason: "policy" | "self_harm" }` (the client removes the partial reply)
  - `done` `{ inputTokens, outputTokens, remainingToday }`
  - `error` `{ code: "safety_unavailable" | "provider_failed" }`

`POST https://api.libertino.chat/v1/transcribe`

- **Header:** `Authorization: Bearer <Clerk session token>`, `Content-Type: audio/*`
- **Body:** the raw recording, up to 10 MB. Returns `{ "text": string }`. Audio is not stored and the words are not logged.
- **Errors:** 401 `unauthorized`, 413 or 415 `invalid_request`, 429 `rate_limited`, 502 `provider_failed`.

`GET /healthz` returns `{ "ok": true }`.

## 9. Data (Supabase Postgres, schema `public`)

- `profiles(user_id text primary key (Clerk user id), plan text 'free'|'pro' default 'free', created_at timestamptz)`, added only for Pro users. A user with no row is on the free plan. The gateway can read plans but not write them.
- `usage_daily(user_id, day date, messages int, input_tokens bigint, output_tokens bigint, primary key(user_id, day))`
- `safety_counters(day date, category text, count int, primary key(day, category))`
- Row-level security is on for all three. Users can read their own `profiles` and `usage_daily` rows. The gateway connects as role `libertino_gateway`, with only the grants it needs.

No table holds message text.

## 10. Logging rule

Nothing in the system may log message text, reply text, request bodies, `Authorization` headers or IP addresses. Gateway logs carry only: method, path, status, duration in ms, error code. Caddy access logs are off. Error reports carry no request bodies.

## 11. Hosting

- Existing OVH server, Docker Compose, the shared Traefik with Let's Encrypt certificates.
- The firewall allows ports 80 and 443 from Cloudflare IP ranges only. SSH uses keys only.
- Valkey runs inside the private Docker network with no persistence. A restart only resets quota counters.
- Self-hosted Supabase Postgres only. Logins are handled by Clerk.
- Nightly backup of the `public` schema on the server, keeping 7 daily and 4 weekly copies, each checked by a test restore. Copies go to OVH Object Storage once its keys are set.
- A check on the server hits `https://api.libertino.chat/healthz`, `https://libertino.chat` and `https://app.libertino.chat/login` every minute and emails through Resend when the site goes down and comes back. A GitHub Actions check covers a full server outage.

## 12. Legal and launch gates (not code)

- File the "Libertino" DBA for Perceptric LLC.
- The terms of service state 18+, arbitration, a class-action waiver, a liability cap equal to the fees paid in the last 12 months, and the content rules from section 1.
- A lawyer reviews the terms, privacy page and crisis plan before public launch.
- Buy libertino.chat and libertino.ai.
