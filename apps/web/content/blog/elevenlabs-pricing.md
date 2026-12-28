---
title: ElevenLabs Pricing: Credits Turned Into Minutes
desc: ElevenLabs pricing in plain minutes: $6 a month buys about 30 minutes of speech and $22 about 121. See when to upgrade and when paying per use is cheaper.
keyword: elevenlabs pricing
kind: pricing
published: 2027-01-06T18:20-05:00
checked: 2026-12-27
related: ai-voiceover-cost, elevenlabs-alternatives, best-ai-voice-generator-for-videos
shows: elevenlabs
---
ElevenLabs costs $6 a month for about 30 minutes of speech, $22 for about 121 minutes and $99 for about 600. There's a free plan with roughly 10 minutes a month, but you can't use what you make on it for business. Once you've used up a paid plan, another minute costs between $0.17 and $0.20.

The plans are sold in credits, which is where most people get lost. For speech in the app you can read 1,000 credits as about one minute, and then most of the price page starts to make sense. The rest of it is a second counter for developers, and we'll keep that one in its own section because the two don't mix.

All prices here come from [ElevenLabs' pricing page](https://elevenlabs.io/pricing) and its [API price page](https://elevenlabs.io/pricing/api), read in December 2026.

## ElevenLabs plans and minutes

| Plan | Monthly | Per month, paid yearly | Credits a month | Speech, about | Extra minute, about |
|---|---|---|---|---|---|
| Free | $0 | - | 10,000 | 10 min | Not clear on Free |
| Starter | $6 ($1 the first month) | $5 | 30,000 | 30 min | $0.20 |
| Creator | $22 ($11 the first month) | $18.33 | 121,000 | 121 min | $0.18 |
| Pro | $99 | $82.50 | 600,000 | 600 min | $0.17 |
| Scale | $299 | $249.17 | 1.8 million | 1,800 min | $0.17 |
| Business | $990 | $825 | 6 million | 6,000 min | $0.17 |

Paying for a year works out to two months free on every plan. Enterprise has a custom price.

The minutes are ElevenLabs' own estimates. The page doesn't show how they change from one voice model to another, so treat them as a good guide and not as a promise.

## What does one minute cost on each plan?

If you use every credit, the price of a minute falls less than you'd expect as the plans grow:

- **Starter:** $6 for 30 minutes is $0.20 a minute.
- **Creator:** $22 for 121 minutes is about $0.18.
- **Pro:** $99 for 600 minutes is about $0.17.
- **Scale and Business:** also about $0.17.

So a bigger plan isn't really a volume discount after Pro. What you're buying is a larger monthly allowance and some extras, and the extras are often the better reason to move up.

## What each ElevenLabs plan adds

- **Free** has no commercial license and no voice cloning. It's there so you can hear the voices.
- **Starter** adds the commercial license and instant voice cloning, which makes a copy of a voice from a short recording.
- **Creator** adds one Professional voice clone, the more careful kind. It's also the first plan where music you make can go on streaming services.
- **Pro** keeps one Professional clone and adds lossless WAV files for music.
- **Scale** includes 3 Professional clones, and **Business** includes 10.

If you want your own voice reading your own scripts, the choice is mostly made for you. A quick copy starts at $6, and the careful one starts at $22.

## A worked example: 80 minutes of lessons a month

Say you teach Spanish online and you publish eight audio lessons a month, ten minutes each. That's 80 minutes.

Starter covers 30 of them. The other 50 cost about $0.20 each, which is $10, so your month comes to $16. Creator would cost $22 and leave you 41 minutes you didn't need.

It's tempting to upgrade at this point, because running out feels like a sign that the plan is too small. The math says to wait:

| You're on | Stay until about | Because |
|---|---|---|
| Starter ($6) | 110 minutes a month | 80 extra minutes at $0.20 bring you to $22, the price of Creator |
| Creator ($22) | 550 minutes a month | About 428 extra minutes at $0.18 bring you to $99, the price of Pro |
| Pro ($99) | 1,775 minutes a month | About 1,176 extra minutes at $0.17 bring you to $299, the price of Scale |

These crossover points only look at speech. If you need the Professional clone or the right to release songs, Creator is worth $22 from the first minute.

## Do ElevenLabs credits expire?

On paid plans, unused credits roll over for up to two months, and your balance can't grow past three times your monthly amount. If you downgrade or cancel, the rollover stops. Free credits don't roll over at all.

For the Spanish teacher, that means a quiet August isn't wasted, provided September and October are busy. It also means you can't save up credits over a winter and then cancel. ElevenLabs explains the details in its [pay-as-you-go help page](https://elevenlabs.io/docs/overview/administration/pay-as-you-go), which also covers buying credit without a plan: $5 is the smallest top-up, and that credit lasts 12 months.

## ElevenLabs API pricing

The API is the way for software to order speech directly, and it's counted in characters. This is the second counter. A plan's app credits and its API characters are listed on different pages with different numbers, so please don't add them together.

| Model | Per 1,000 characters | About a minute (900 characters) |
|---|---|---|
| Eleven v4 | $0.08 | $0.072 |
| Eleven v4 Turbo | $0.04 | $0.036 |
| Eleven v3 | $0.08 | $0.072 |
| Eleven v3 Conversational | $0.04 | $0.036 |
| Multilingual v2 | $0.08 | $0.072 |
| Flash and Turbo | $0.04 | $0.036 |

We use 900 characters as one minute of calm reading. A fast ad reads more, and a bedtime story reads less.

On this counter, the teacher's 80 minutes are about 72,000 characters. That's $5.76 on v4 or $2.88 on v4 Turbo, which is much less than the $16 in the app. The saving is real, but somebody has to write and look after the code. If you have that person, use the API.

The same page prices sound effects at $0.12 a minute, music at $0.15 a minute, and turning speech into text at $0.20 an hour.

## Which model should you choose?

The models differ in language count and in how long a script they accept, according to the [model documentation](https://elevenlabs.io/docs/overview/models).

| Model | Languages | Longest script in one go |
|---|---|---|
| Eleven v4 | 90+ | 100,000 characters |
| Eleven v3 | 70+ | 5,000 characters |
| Multilingual v2 | 29 | 10,000 characters |
| Flash v2.5 | 32 | 40,000 characters |

A ten-minute lesson is around 9,000 characters. It fits in one piece on v4, and on v3 you'd have to cut it in two. That's a small nuisance once and a large one eight times a month.

## Music on ElevenLabs plans

Speech and music share your plan, but music has monthly limits of its own. Starter lets you generate 17 minutes of music and download up to 30, Creator 62 and 250, and Pro 304 and 500. The Free plan doesn't permit downloads.

The [music terms](https://elevenlabs.io/music-terms) also leave out film, TV, radio and studio games on every plan below Enterprise Music, so read them before you put a track in a radio ad. We compare it with the other song makers in our [AI music price guide](/blog/ai-music-generator-pricing/).

## Paying per voiceover in Libertino

Libertino is our product, so read this section with that in mind. It's a studio you use from inside a chat such as Claude: you connect it once, paste your script and ask for a voiceover. The ElevenLabs voice models are there, with 21 voices each, next to models from other makers.

One minute on Eleven v4 is 13 credits ($0.13), and ten minutes are 130 credits ($1.30). The teacher's eight lessons come to 1,040 credits, or $10.40. On Eleven v4 Turbo they're 520 credits, or $5.20. There's no monthly plan, the smallest top-up is $5, and the credits never expire.

It isn't the right choice for everyone:

- **Your own cloned voice:** get that at ElevenLabs, where it's part of the plan.
- **A full 30 minutes every month:** Starter costs $6, and v4 on Libertino would be $3.90, so the gap is too small to matter if you like the ElevenLabs app.
- **A page with buttons:** we don't have one for making things. You ask in your chat.

There's no free trial either. For the price of a minute on other voices, see our [table of 20 voices](/blog/ai-voiceover-cost/).

## Which ElevenLabs plan should you get?

- **You only want to hear it:** Free. Don't publish the results in anything commercial.
- **Up to about 110 minutes a month:** Starter, with extra minutes when you need them.
- **You want a Professional clone, or your songs on streaming services:** Creator.
- **A few busy months a year:** Starter all year, and pay for the extra minutes in those months.
- **Several voices for several people or brands:** Scale, for its 3 Professional clones.

If you're choosing between this and other tools, the [ElevenLabs alternatives list](/blog/elevenlabs-alternatives/) sorts them by the price of a minute, and the [voice generators for videos](/blog/best-ai-voice-generator-for-videos/) list looks at how each one gets a voice onto your clip.

## Conclusion

Count your minutes before you look at the plans. If you need less than an hour a month, the $6 Starter plan with a few extra minutes is hard to beat. The $22 Creator plan makes sense when you want its voice clone or its music rights, and paying per use makes sense when your months are uneven or you have a developer. Look at the live page before you pay, since these prices move.

## FAQ

### How much is ElevenLabs per month?
Paid plans are $6, $22, $99, $299 and $990 a month. Paid yearly, they work out to $5, $18.33, $82.50, $249.17 and $825 a month. Starter and Creator also have a cheaper first month, at $1 and $11.

### How many minutes is 10,000 credits on ElevenLabs?
About 10 minutes of speech, by ElevenLabs' own figures. That's the monthly amount on the Free plan, and it doesn't roll over.

### Can I use the free ElevenLabs plan for YouTube?
Only for something non-commercial. The Free plan has no commercial license, so a channel that earns money or promotes a business needs at least Starter.

### Is the ElevenLabs API cheaper than the app?
Per minute, usually yes. At about 900 characters a minute, Eleven v4 costs around $0.07 through the API, against $0.17 to $0.20 for an extra minute in the app. You need to be able to write code to use it.

### Does ElevenLabs work inside Claude?
Yes, there's an official connector for speech, voices and transcription, and it uses your normal plan credits. Images, video and music need the custom connector address from its documentation. You sign in with your account, without an API key.
