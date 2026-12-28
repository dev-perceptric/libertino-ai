---
title: Gemini TTS Pricing: Cost per Minute of Speech
desc: Gemini TTS pricing in dollars per minute: Gemini 3.8 Flash costs about $0.0135 until December 31, 2026 and $0.027 from January 1. All five models compared.
keyword: gemini tts pricing
kind: pricing
published: 2027-01-11T12:07-05:00
checked: 2026-12-27
related: ai-voiceover-cost, elevenlabs-pricing, elevenlabs-alternatives
shows: google-gemini-tts
---
A minute of speech from Gemini TTS costs between one and three cents, depending on the model. Gemini 3.8 Flash TTS, the one most people should look at first, is about $0.0135 a minute until December 31, 2026, and about $0.027 from January 1, 2027, when Google doubles its price. Gemini 3.8 Flash-Lite TTS goes from about $0.009 to $0.018 on the same day.

Google sells its voices by the token, a small unit of data, which tells you very little if you have a script and a deadline. The conversion is easy once you know that one second of audio is 25 tokens. A minute is therefore 1,500 tokens, and everything below is built on that.

The token prices are from [Google's Gemini API price page](https://ai.google.dev/gemini-api/docs/pricing) and the model pages on [OpenRouter](https://openrouter.ai/google/gemini-3.8-flash-tts), as they stood in December 2026. The dollars per minute are our own arithmetic.

## Gemini TTS price per minute

| Model | Audio price per 1M tokens | One minute | Ten minutes | One hour |
|---|---|---|---|---|
| 3.8 Flash-Lite TTS, until Dec 31, 2026 | $6 | $0.009 | $0.09 | $0.54 |
| 3.8 Flash-Lite TTS, from Jan 1, 2027 | $12 | $0.018 | $0.18 | $1.08 |
| 3.8 Flash TTS, until Dec 31, 2026 | $9 | $0.0135 | $0.135 | $0.81 |
| 3.8 Flash TTS, from Jan 1, 2027 | $18 | $0.027 | $0.27 | $1.62 |
| 2.5 Flash TTS (preview) | $10 | $0.015 | $0.15 | $0.90 |
| 2.5 Pro TTS (preview) | $20 | $0.03 | $0.30 | $1.80 |
| 3.1 Flash TTS (preview) | $20 | $0.03 | $0.30 | $1.80 |

To check a row yourself, multiply 1,500 tokens by the price and divide by a million. For 3.8 Flash in 2027: 1,500 × $18 ÷ 1,000,000 = $0.027.

## Does the script cost anything?

Yes, but so little that you can ignore it for budgeting. Google also charges for the text you send in: on both 3.8 models it's $0.50 per million tokens until the end of 2026 and $1.00 from January 1. Even a long script of 10,000 tokens would add one cent at the new price.

Instructions count as text too. If you write three paragraphs about how the narrator should sound tired but hopeful, you're paying for them, just not in any amount you'll notice.

## What changes on January 1, 2027?

Three things follow from the doubling, and the third one is easy to miss.

1. **3.8 Flash is no longer far below the older premium models.** At $18 per million it's 10% under the $20 that Google charges for 3.1 Flash and 2.5 Pro. Before the change it was less than half.
2. **3.8 Flash-Lite stays the cheapest of the new pair.** It costs a third less than 3.8 Flash on either side of the date.
3. **The older 2.5 Flash becomes the cheapest Gemini voice on the list.** At $10 per million it's below Flash-Lite's $12. It is a preview model, though, and preview models can be withdrawn at shorter notice than you'd like.

Batch jobs are the way to soften this. On the 3.8 models Google sells them at half price, which brings 3.8 Flash back to about $0.0135 a minute in 2027. A batch job means you hand over a pile of work and collect it later, so it's good for a course or an audiobook and useless for anything live.

## Example: 40 audio guides for a walking tour

Picture a small tour company with 40 stops around an old town. Each stop has a six-minute audio guide, so the whole set is 240 minutes, or 360,000 audio tokens.

| Option | Whole set, 240 minutes |
|---|---|
| Gemini 3.8 Flash-Lite TTS, from Jan 1 | $4.32 |
| Gemini 3.8 Flash TTS, from Jan 1 | $6.48 |
| Gemini 3.8 Flash TTS, batch, from Jan 1 | $3.24 |
| Gemini 2.5 Flash TTS (preview) | $3.60 |
| Gemini 3.1 Flash TTS (preview) | $7.20 |
| ElevenLabs Eleven v4, by API | About $17.28 |
| Voice actor, narration at $30 to $55 a minute | $7,200 to $13,200 |

On 3.8 Flash-Lite and 3.8 Flash, a job finished by December 31, 2026 costs half of what's shown.

What the table shows best is how little the choice between Gemini models matters at this size. The entire tour costs under ten dollars on any of them, and the difference between the cheapest and the dearest is less than one ticket. Choose by the voice and by how well it says the street names.

The company will certainly redo some stops, too. If half of them need a second take, 3.8 Flash comes to $9.72 instead of $6.48.

## Which Gemini TTS model should you choose?

- **Gemini 3.8 Flash TTS** is the current model for finished work. It follows directions and emotional cues written into the text, so you can ask for a calmer or a more excited reading.
- **Gemini 3.8 Flash-Lite TTS** is for volume: notifications, long documents, drafts that only your team will hear.
- **Gemini 2.5 Flash TTS** is worth a look if price is everything and you don't mind depending on a preview.
- **Gemini 2.5 Pro TTS** and **3.1 Flash TTS** cost $20 per million, so for a new project it's hard to see why you'd start there. One tracking site also reported that the 3.1 preview was being retired in November 2026, although it was still listed for sale when we checked.

There's no free tier on 2.5 Pro TTS.

## Gemini TTS compared with other voice prices

| Service, by API | About a minute (900 characters) |
|---|---|
| Fish Audio S2 Pro | $0.0135 in English |
| Gemini 3.8 Flash-Lite TTS, from Jan 1 | $0.018 |
| Gemini 3.8 Flash TTS, from Jan 1 | $0.027 |
| Resemble AI | Reported at $0.03 |
| ElevenLabs v4 Turbo | $0.036 |
| ElevenLabs v4 | $0.072 |

Gemini is still one of the cheaper choices after the increase, though it isn't the cheapest anymore. ElevenLabs costs more, and its plans come with extras around the voice, such as cloning your own from $6 a month. The [ElevenLabs price guide](/blog/elevenlabs-pricing/) explains its two ways of counting, and [our table of 20 voices](/blog/ai-voiceover-cost/) puts more makers next to each other. If you're still looking for a tool and not only a price, start with the [ElevenLabs alternatives](/blog/elevenlabs-alternatives/).

## Do you need to write code?

For these prices, yes. Gemini TTS is sold to developers through an API, which means a program sends the script and receives the audio. A freelancer can set up something simple, but then you own a small piece of software, with everything that implies when it stops working on a Sunday.

If you'd like to avoid that, you need an app that has the Gemini voices inside it. Ours is one. In Libertino you ask for the voiceover from a chat such as Claude, and the file comes back there, ready to put on a video. (Other apps do this for video too, and we list them under [voice generators for videos](/blog/best-ai-voice-generator-for-videos/).)

| Gemini voice in Libertino | About a minute | Ten minutes |
|---|---|---|
| Gemini 2.5 Flash TTS | 5 credits ($0.05) | 48 credits ($0.48) |
| Gemini 2.5 Pro TTS | 10 credits ($0.10) | 96 credits ($0.96) |
| Gemini 3.1 Flash TTS Preview | 10 credits ($0.10) | 96 credits ($0.96) |

The two 3.8 models are available as well. Since their prices are changing around the time you read this, look at the amount shown in your chat before you say yes; it always appears first.

It costs more per minute than going to Google yourself, so a team with a developer and a lot of audio should use the API. You also need to add at least $5 to begin, and there's no free trial. For the 40 audio guides, 2.5 Flash would come to about 1,160 credits, or $11.60 (29 credits a guide), plus whatever you redo.

## How to estimate your own Gemini TTS bill

1. Count the characters in your script, spaces included.
2. Divide by 900. That's roughly your minutes.
3. Multiply by the price per minute from the first table, using the row for the right side of January 1.
4. Add half again for second takes.

For a 27,000-character course module, that's 30 minutes, which is $0.81 on 3.8 Flash at the 2027 price, or about $1.22 with retakes. Speaking pace varies, so read a page aloud with a timer if you need to be exact. Languages differ as well, and it's the length of the audio that Google bills, so a slow, dramatic narrator costs more than a brisk one.

## Conclusion

The new year makes Gemini's newest voices twice as expensive, and they're still cheap: a full hour of 3.8 Flash is $1.62. If you have code and no hurry, batch jobs cut that in half. If you have a preference for buttons or plain requests, pick an app that carries the voice, and accept paying a few cents more per minute. In both cases, spend your effort on the script, because a retake costs less than the coffee you'll drink while waiting for it.

## FAQ

### How much does Gemini TTS cost per minute?
From January 1, 2027, about $0.027 on Gemini 3.8 Flash TTS and $0.018 on Flash-Lite. Until December 31, 2026 it's half that. The models at $20 per million tokens cost about $0.03 a minute.

### How many tokens is a minute of Gemini speech?
It's 1,500 audio tokens, because Google counts 25 tokens for each second. An hour is 90,000 tokens.

### Is Gemini TTS free?
Gemini 2.5 Pro TTS has no free tier. For the other models we couldn't confirm what's free, so check Google's price page before you count on it.

### Is Gemini TTS cheaper than ElevenLabs?
Yes, by API. At the 2027 price, a minute on Gemini 3.8 Flash TTS is about $0.027, against roughly $0.072 for Eleven v4 and $0.036 for v4 Turbo. ElevenLabs plans also come with extras such as voice cloning, from $6 a month.

### Can I use Gemini TTS without coding?
Yes, through an app that includes it. In Libertino you can ask for a Gemini voice in your chat, and you see the price before it's made.
