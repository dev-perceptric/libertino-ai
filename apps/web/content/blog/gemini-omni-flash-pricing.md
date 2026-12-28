---
title: Gemini Omni Flash Pricing: What a Clip Costs
desc: Gemini Omni Flash pricing for versions 1.1 and 1.2. A 10-second 720p clip is $0.70 at Google's API rate and about $0.75 in Flow. See when Veo is cheaper.
keyword: gemini omni flash pricing
kind: pricing
published: 2027-01-21T13:01-05:00
checked: 2026-12-27
related: veo-3-1-pricing, ai-video-cost-per-second, cheapest-ai-video-generator
shows: google-flow
---
A 10-second Gemini Omni 1.2 Flash clip at 720p costs $0.70 at Google's developer price, about $0.75 in Google's Flow app on the $4.99 plan, and $1.26 on Libertino, where you pay per clip. The previous version, Omni 1.1 Flash, is listed by Google at a higher price and is being switched off, so 1.2 is the one to look at.

Gemini Omni Flash is Google's current AI video model. It makes clips of 3 to 15 seconds with sound, starts from words or pictures, and can also change a video you already have when you describe the change. Google recommends it as the replacement for Veo 3.1, its older and better-known video model.

We put this together from Google's pricing and help pages, a developer marketplace and public rankings in December 2026. We haven't run the models against each other. Libertino is our own product, and we'll come to it after Google's own prices.

## Gemini Omni 1.2 Flash price per second

Google charges developers by the second, and the size decides the rate.

| Size | Per second | 5 seconds | 10 seconds | 15 seconds |
|---|---|---|---|---|
| 360p | $0.023 | $0.12 | $0.23 | $0.35 |
| 720p | $0.07 | $0.35 | $0.70 | $1.05 |
| 1080p | $0.104 | $0.52 | $1.04 | $1.56 |
| 4K | $0.209 | $1.05 | $2.09 | $3.14 |

These come from [Google's price page](https://ai.google.dev/gemini-api/docs/pricing) and match what [OpenRouter](https://openrouter.ai/models?output_modalities=video) lists. Paying them means writing code.

The 360p row is unusual, and handy. It's too small for most finished posts, but at two cents a second you can check whether the camera moves the right way before you pay for a proper size. Google also says the 4K version is enlarged from a smaller picture, so don't expect twice the detail for twice the price of 1080p.

## Omni 1.1 Flash or 1.2 Flash?

| | Omni 1.1 Flash | Omni 1.2 Flash |
|---|---|---|
| Released | Earlier | November 5, 2026 |
| Google's price at 720p | $0.10 a second | $0.07 a second |
| Longest single clip | 10 seconds | 15 seconds |
| In Flow | Retired December 5, 2026 | Available |
| Google's end date | January 28, 2027 | None announced that we found |
| On Libertino, 10 s at 720p | $1.26 | $1.26 |

There isn't much of a contest. The newer version is cheaper at Google, makes longer clips, and has a future. If you have an app or a workflow built on 1.1, January 28, 2027 is Google's date for switching it off, so move it before then. The version numbers look alike in menus, and it's worth a second look before you click.

## Gemini Omni Flash in Flow

Flow is Google's video app, and most people who don't write code will meet Omni there. You pay in monthly credits. At 360p, Google's help page gives 1 credit a second for the first ten seconds and 2 for each second after that. The 720p rate, 3 credits a second, comes from two outside guides from December 2026 that agree.

| Google plan | Monthly price | Credits | 10-second clips at 720p | Per clip |
|---|---|---|---|---|
| Plus | $4.99 | 200 a month | 6 | About $0.75 |
| Pro | $19.99 | 1,000 a month | 33 | About $0.60 |
| Ultra 5x | $99.99 | 10,000 a month | 333 | About $0.30 |
| Ultra 20x | $199.99 | 25,000 a month | 833 | About $0.24 |

Making a finished clip larger, to 1080p, uses no credits on paid plans. That's a real advantage, because at the developer rate the step from 720p to 1080p costs about half as much again.

Without a plan you get 50 credits a day. Google's page ties Omni 1.2 to the paid plans, while outside guides say free users can make clips of up to 10 seconds with it. If the second is true for your account, that's one 720p clip a day. Open Flow and look before you plan around it.

Credits you don't use disappear at the end of the month, and only Pro and Ultra members can buy more. The [Flow help page](https://support.google.com/flow/answer/16526234) has the current rules.

## Gemini Omni Flash price on Libertino

Libertino is the studio we make. You add it to a chat such as Claude and ask for what you want, and it tells you the price before it starts. Both Omni versions cost the same with us:

| Size | 5 seconds | 10 seconds | 15 seconds (1.2 only) |
|---|---|---|---|
| 360p | 21 credits ($0.21) | $0.42 | $0.63 |
| 720p | 63 credits ($0.63) | $1.26 | $1.88 |
| 1080p | $0.94 | $1.88 | $2.82 |
| 4K | $1.88 | $3.76 | $5.63 |

This is more than Google's developer rate, and more than Flow if you use up your Flow credits. What you get for it is no monthly plan, credits that don't expire, and the clip in the same chat where you can add a voiceover from another maker or join it to a Kling clip. There are no free credits to try it with, and the smallest top-up is $5.

## A worked example: eight clips a month for a garden center

A garden center wants two short clips a week: tulips opening, a greenhouse in the rain, that kind of thing. Eight clips a month, ten seconds each, at 720p.

- **Google's API:** 80 seconds at $0.07 is $5.60, plus the time of someone who can code.
- **Flow on Plus:** 8 clips at 30 credits need 240, and the plan has 200. It covers six, so the center either makes its clips shorter or moves to Pro at $19.99.
- **Libertino:** 8 times $1.26 is $10.08.

There's a neat way to stay on the $4.99 plan. Make the clips seven or eight seconds long instead of ten. Eight clips of eight seconds need 192 credits, which just fits, with nothing left for a second try. Few people have ever complained that a clip of tulips was too short.

In winter, when the garden center sells mostly bird food and patience, the difference changes. Two clips in a month cost $2.52 in total with us, and the Flow plan is still $4.99.

## When is Veo 3.1 the better buy?

Google's older model isn't always more expensive. The Lite version is the exception, and here is one 8-second clip with sound at each price:

| 8 seconds with sound | Developer rate | Flow credits | Libertino |
|---|---|---|---|
| Omni 1.2 Flash, 720p | $0.56 | 24 | $1.01 |
| Veo 3.1 Lite, 720p | $0.40 | 10 | $0.72 |
| Veo 3.1 Fast, 720p | $0.80 | Retired | $1.44 |
| Veo 3.1, 720p | $3.20 | Retired | $5.76 |
| Omni 1.2 Flash, 1080p | $0.83 | - | $1.51 |
| Veo 3.1 Lite, 1080p | $0.64 | - | $1.16 |

**Choose Veo 3.1 Lite** when you want many short clips for the least money. In Flow a Lite clip of 4, 6 or 8 seconds always takes 10 credits, so the garden center's eight clips would use 80 of its 200 and leave plenty for retries. It would then have to live with 8 seconds as the maximum.

**Choose Omni 1.2 Flash** for anything longer than 8 seconds, for changing a clip you already have, or for 4K. In 4K, eight seconds are $3.01 on Libertino with Omni, against $4.32 with Veo 3.1 Fast and $8.64 with standard Veo.

We don't see a good reason to pay for standard Veo 3.1 over Omni on the public numbers. On [Arena's text-to-video board](https://arena.ai/leaderboard/video/text-to-video) in December 2026, Omni 1.2 Flash scored 1539 and Veo 3.1 scored 1364, and on Artificial Analysis they were 13th and 36th. These come from people picking the better of two unlabelled clips. Our [Veo 3.1 price guide](/blog/veo-3-1-pricing/) goes through all three versions and where they're still sold.

## How does Omni compare with other makers?

Among the models on our own list, Omni 1.2 Flash is in the cheaper third. Ten seconds at 720p are $1.26, against $1.44 for Meta's Muse Video 2, $1.80 for Alibaba's Wan 3.0 and $2.83 for Kling 4.0. Muse Video 2 ranked first on Arena on December 21, so for 18 cents more it's a sensible second candidate. The full [cost per second table](/blog/ai-video-cost-per-second/) has 30 models in order, and the [cheapest video generators](/blog/cheapest-ai-video-generator/) list covers the apps around them. If speech and sound effects matter most, look at the [generators with sound](/blog/best-ai-video-generator-with-sound/).

## Conclusion

For a steady handful of clips each month, start with the $4.99 Google plan and use Flow, choosing Omni when you need more than 8 seconds and Veo 3.1 Lite when you don't. Developers should go straight to the API at $0.07 a second. If your clips come in bursts, or you want to mix Google's model with others in one conversation, pay per clip. Leave version 1.1 alone in every case, and look at Google's live page before paying, because it has changed these prices and models several times this autumn.

## FAQ

### How much does Gemini Omni 1.2 Flash cost?
Google's developer price is $0.023 a second at 360p, $0.07 at 720p, $0.104 at 1080p and $0.209 in 4K, with sound. In Flow it's paid with plan credits, at a reported 3 credits a second for 720p.

### Is Gemini Omni Flash free?
Possibly, in small amounts. Flow gives everyone 50 credits a day, but Google's page connects Omni 1.2 with paid plans while other guides say free users can use it. Veo 3.1 Lite is the safer thing to expect on a free account.

### How long can a Gemini Omni Flash video be?
Version 1.2 makes 3 to 15 seconds in one go, and Google says a clip can be extended up to 30 seconds in total. Version 1.1 stops at 10 seconds.

### Is Gemini Omni replacing Veo?
Yes, that's Google's direction. It shut down the Veo 3.1 models in the Gemini API in October 2026 and names Omni 1.2 Flash as the replacement. Veo 3.1 Lite is still in Flow, and Google Cloud still runs Veo 3.1 and Fast.

### Can Gemini Omni Flash edit my own video?
Yes, by describing the change. Through the API, editing uploaded video isn't available in the EEA, Switzerland and the UK. The maximum size and length depend on where you use it, so check the help page for your app.
