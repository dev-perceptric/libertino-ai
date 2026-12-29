---
title: Lyria 4 Pricing: What a Full Song Costs
desc: Lyria 4 costs $0.10 per song through Google's API, whatever the length up to 5 minutes. See the bill for 5, 20 and 100 songs a month next to a Suno plan.
keyword: lyria 4 pricing
kind: pricing
published: 2027-01-12T15:09-05:00
checked: 2026-12-27
related: suno-vs-lyria, suno-pricing, ai-music-generator-pricing
shows: google-lyria-4
---
Lyria 4 costs $0.10 per song when you order it through an API, and the price is the same for a 45-second song and a five-minute one. There is no monthly plan attached to that price and no free amount on the API. Every new version you ask for is another song on the bill, and that detail decides whether Lyria is cheaper than a music subscription for you.

Lyria 4 is Google's music model, released in the middle of December 2026. It writes full songs from a description, with singing or as an instrumental. The $0.10 comes from [OpenRouter's Lyria 4 page](https://openrouter.ai/google/lyria-4), which sells it at Google's rate, and we checked it in December 2026 along with the reports that came out around the launch.

## Lyria 4 price per song

| Model | What you get | Price by API |
|---|---|---|
| Lyria 4 | A full song, about 45 seconds to 5 minutes | $0.10 a song |
| Lyria 3.5 | A song, the older version | Reported at $0.08 a song |
| Lyria 3 Clip | A 30-second clip | Reported at $0.04 a clip |

Because the price is per song, longer songs are better value. A five-minute track comes to $0.02 a minute, and a 45-second one to about $0.13 a minute. ElevenLabs, which charges $0.15 for each minute of music by API, would ask $0.75 for those same five minutes.

## What counts as another song?

Two things add to the bill more often than people plan for.

- **A new attempt.** You asked for a cheerful ukulele tune, and it arrived sounding like a funeral on a beach. The second try is another $0.10.
- **An edit.** Lyria 4 can change one section of a song and leave the rest alone, which is one of the better things about it. Each edit is reported to be charged as one more $0.10 request.

A useful way to plan is to count three requests for each song you keep: a first version, a second one, and a small fix. That's an assumption for our examples, so replace it with your own number after your first few songs.

## Cost of 5, 20 and 100 songs a month

Take a small audio agency that writes jingles for local shops. In a slow month it delivers 5 jingles, in a normal month 20, and before the holidays it might be 100. Here is the bill for each, first with every song accepted as it comes, and then with three requests for each one that's kept.

| Songs kept | Lyria 4 by API, 1 request each | Lyria 4 by API, 3 requests each | Smallest Suno plan with enough downloads |
|---|---|---|---|
| 5 | $0.50 | $1.50 | Pro, $10 |
| 20 | $2.00 | $6.00 | Pro, $10 |
| 100 | $10.00 | $30.00 | Platinum, $120 |

Suno's prices are as reported in November and December 2026, and the caps are 20 song downloads a month on Pro, 60 on Premier ($30) and 120 on Platinum. Premier also includes Suno Studio, where downloads reportedly aren't capped, so the agency should check that before paying for Platinum.

At this rate Lyria wins every row on price. It stops winning when you're hard to please. If you need five requests for each jingle, 20 jingles cost $10, which is exactly Suno Pro. Beyond that, Suno is cheaper, because its plan counts the songs you download and lets you make about 500 a month to choose from.

## How do you buy Lyria 4?

There are a few ways in, depending on how much setting up you can stand.

- **Google's Gemini API.** You need a developer or some confidence with code. This is the $0.10 price, and there's no free tier on it.
- **OpenRouter.** Another API at the same $0.10, with a fee on top when you add credit. It's useful if you already have an account there.
- **Google Flow Music.** Google's own app, where Lyria 4 is free to try. It's the best place to find out if you like the sound before you spend anything.
- **Libertino.** That's our product, and the next section is about it.

## Lyria 4 in Libertino: 18 credits a song

Libertino lets you order songs by asking for them in a chat such as Claude. Lyria 4 is 18 credits ($0.18) a song. Lyria 3 Pro Preview is 15 credits, and a 30-second clip from Lyria 3 Clip Preview is 8. Credits are a cent each, the smallest top-up is $5, and they don't expire.

For the jingle agency, that looks like this:

| Songs kept | 1 request each | 3 requests each |
|---|---|---|
| 5 | $0.90 | $2.70 |
| 20 | $3.60 | $10.80 |
| 100 | $18.00 | $54.00 |

So the API is cheaper for anyone who can use it, and at 20 jingles with three requests each, Suno Pro's $10 is slightly cheaper than us too. What you'd be paying us for is that nobody has to write code, and that the same chat can put the song under a video, add a voiceover and burn in captions. If you only want songs, and lots of them, we aren't the cheapest way to get them.

There are no free credits, so try Flow Music first if you're curious. A song you don't like still costs its 18 credits, although one that fails to come out at all is refunded.

## Can you use Lyria 4 songs commercially?

Google's terms don't spell it out. The company reportedly says it doesn't claim ownership of the music, but we couldn't find a sentence that clearly gives you commercial rights, and in [Google's developer forum](https://discuss.ai.google.dev/t/commercial-monetized-use-of-lyria-4-generated-audio-gemini-api-paid-tier/215106) a moderator answered the question by pointing to the API terms.

Compare that with Suno, whose [help pages](https://help.suno.com/en/articles/2416769) say plainly that songs made on a paid plan can be used commercially. If a client asks you for a license document, that difference can be worth more than the price of a hundred songs.

Two more facts belong here:

- **Every song is marked.** Lyria tracks carry an inaudible watermark called SynthID, so they can be recognized as AI later. You won't hear it.
- **Some requests are refused.** Prompts that name certain artists or songs, or that paste in lyrics that already exist, are reported to be blocked. "In the style of" plus a famous name isn't going to work, so describe the instruments, the tempo and the mood.

## Is Lyria 4 good value next to other tools?

| Way to get one three-minute song | Price |
|---|---|
| Lyria 4 by API | $0.10 |
| Lyria 4 in Libertino | $0.18 |
| ElevenLabs Music by API | $0.45 |
| Suno Pro, all 20 downloads used | $0.50 |
| A songwriter on Fiverr | About $37 to $350 a project |

It's the lowest price we found for buying one song without a plan. (Stable Audio's $12 plan is reported to cover about 165 mixes, which is less per song if you'd really use them.) What the table can't tell you is whether you'll like the result. Write one description, make it in Flow Music and on Suno's free plan, and play both to someone who has to live with the jingle. Our [Suno and Lyria comparison](/blog/suno-vs-lyria/) goes through the other differences, and the list of [AI song generators](/blog/best-ai-song-generator/) has more to try.

If you're scoring a whole video, look at [what an AI music video costs](/blog/ai-music-video-cost/) before you start, since the pictures will be most of the budget.

## Conclusion

At $0.10 a song, Lyria 4 suits people who make a handful of songs at a time and don't want another subscription. It gets less attractive with each retry, and the question about commercial use deserves a proper look before a big campaign. For five jingles a month, pay per song. For twenty with a fussy client, open Suno Pro. For a hundred, get a developer to set up the API and send them a fruit basket.

## FAQ

### How much does Lyria 4 cost?
It costs $0.10 per song through the API, for songs of about 45 seconds to 5 minutes. In Libertino it's 18 credits, or $0.18, without any code.

### Is Lyria 4 free?
You can try it for free in Google Flow Music. The API has no free tier, so each song made there is charged.

### Does Lyria 4 charge by the minute?
No, it charges by the song. A five-minute song costs the same as a one-minute song, so it's worth asking for the full length if you might need it.

### Is Lyria 4 cheaper than Suno?
For a few songs a month, yes. Suno Pro is $10 for up to 20 downloads, and Lyria 4 reaches $10 only after 100 requests by API. If you make many attempts for each song, Suno can come out cheaper.

### Can I edit a song made with Lyria 4?
Yes, it can change one section and keep the rest. Each edit is reported to cost another $0.10, so gather your changes and ask for them together where you can.
