---
title: Runway Pricing: Plans, Credits and Cost per Clip
desc: Runway pricing per clip: five seconds of Gen-4.5 cost $1.44 on the $15 plan, $0.93 on the $35 plan and $0.60 on Max. Plans, Aleph and credit rules explained.
keyword: runway pricing
kind: pricing
published: 2026-12-28T20:09-05:00
checked: 2026-12-27
related: runway-alternatives, higgsfield-vs-runway, ai-video-cost-per-second
shows: runway
---
Runway has three paid plans for one person: Standard at $15 a month, Pro at $35 and Max at $95. A five-second clip with Gen-4.5, its own video model, costs about $1.44 on Standard, $0.93 on Pro and $0.60 on Max if you use up the plan. Changing five seconds of footage you already have, with Aleph 2.0, costs a little over twice as much.

So Runway's price per second depends heavily on which plan you're on, and more so than with most tools. Standard is a cheap way to have a Runway account, and an expensive way to make a lot of video.

The figures come from [Runway's pricing page](https://runway.com/pricing) and help center in December 2026. We compared pages and did the math, and we didn't test the models for this article.

## Runway plans

| Plan | Paid monthly | Per month, paid yearly | Credits | Storage |
|---|---|---|---|---|
| Free | $0 | - | 125, once | 5 GB |
| Standard | $15 | $12 | 625 a month | Couldn't confirm |
| Pro | $35 | $28 | 2,250 a month | 100 GB |
| Max | $95 | $76 | 9,500 a month | 500 GB |
| Enterprise | Custom | Custom | Custom | Custom |

Paying yearly takes 20% off each plan. There's a Team plan too, but Runway's pages give different credit amounts for it, so ask before you budget for a group.

If you remember a plan called Unlimited, it has been replaced by Max. Plenty of older guides still describe it.

## What a Runway credit buys

Two rates cover most of what people use Runway for:

- **Gen-4.5** makes new video from text or a picture. It uses 12 credits per second, in clips of 2 to 10 seconds, at 720p.
- **Aleph 2.0** edits video you upload, by instruction. It uses 28 credits per second, and the size of the result follows your original.

Here's the monthly allowance in seconds:

| Plan | Credits | Gen-4.5 | Aleph 2.0 |
|---|---|---|---|
| Free (once) | 125 | about 10 seconds | about 4 seconds |
| Standard | 625 | about 52 seconds | about 22 seconds |
| Pro | 2,250 | about 187 seconds | about 80 seconds |
| Max | 9,500 | about 791 seconds | about 339 seconds |

Each row is one or the other. Standard gives you 52 seconds of new video, or 22 seconds of edits, or some mix that adds up to 625 credits.

Runway also offers video models from other companies in the same plans, and each of those has its own rate. Look at the number of credits shown for the model you pick, because the 12 and 28 above only belong to these two.

## Cost per clip on each plan

This table divides the monthly price by the credits and multiplies it by a five-second clip, which is 60 credits on Gen-4.5 and 140 on Aleph 2.0.

| Plan | One credit | Gen-4.5, 5 seconds | Aleph 2.0, 5 seconds |
|---|---|---|---|
| Standard, $15 | $0.024 | $1.44 | $3.36 |
| Standard, yearly | $0.019 | $1.15 | $2.69 |
| Pro, $35 | $0.016 | $0.93 | $2.18 |
| Pro, yearly | $0.012 | $0.75 | $1.74 |
| Max, $95 | $0.010 | $0.60 | $1.40 |
| Max, yearly | $0.008 | $0.48 | $1.12 |

Pro costs a bit more than twice as much as Standard and gives you 3.6 times the credits. Max costs 2.7 times as much as Pro and gives you 4.2 times the credits. In other words, each step up is good value, provided you have the work to fill it.

## A worked example: a wedding videographer

You film weddings, and Runway sits next to your editing program. In a normal month you make 8 short Gen-4.5 clips for openers and transitions, and you use Aleph on 4 five-second shots where something in the background has to go (there's always a fire extinguisher).

- 8 clips x 60 credits = 480 credits
- 4 edits x 140 credits = 560 credits
- Together: 1,040 credits

Standard stops at 625, so you'd be on Pro, with 1,210 credits left over. Twelve pieces of work for $35 is about $2.92 each. If you only made the 8 openers, Standard would cover them and still have 145 credits left, enough for one single edit.

The edits decide the plan here, and that's common on Runway. Before you choose, count the seconds of existing footage you want to change, because every one of them weighs as much as 2.3 seconds of new video.

## Do Runway credits roll over?

It depends on the plan, and Max is the generous one.

- **Standard and Pro:** monthly credits you don't use are gone at the next renewal.
- **Max:** unused credits carry over for one month.
- **Credits you buy as an extra:** they don't expire. The smallest purchase is 1,000 credits.
- **Free:** the 125 credits don't expire either, but a free account can't buy more.

This is explained in Runway's [article on credits](https://help.runwayml.com/hc/en-us/articles/15124877443219-How-do-credits-work). For our videographer it matters, because a wedding season isn't spread evenly over twelve months. Standard all year with a pack of extra credits in June may work out better than Pro all year. We couldn't confirm the price of the packs, so compare it in your account before you upgrade.

## Is the free Runway plan any use?

For a first look, yes. You get enough credits for two five-second Gen-4.5 clips, and Runway allows commercial use on every plan, including this one. The clips have a watermark, though, and Standard is the first plan that removes it.

We'd spend those credits carefully. Take one real photo or shot from your own work, write down what should happen in it, and give it one try. A test on somebody else's perfect picture tells you very little about yours.

## Runway API pricing

If you write code, Runway sells the same models directly to developers at $0.01 a credit. Gen-4.5 is $0.12 per second and Aleph 2.0 is $0.28 per second, with a minimum of $0.56 per edit. That makes a five-second Gen-4.5 clip $0.60 and a five-second edit $1.40, the same as on a fully used Max plan, without the $95.

The catch is that somebody has to build and maintain something that calls it. API credits have also been reported as separate from the ones in the app, so don't count on moving them across. The current rates are in the [developer pricing](https://docs.dev.runwayml.com/guides/pricing/).

## The same Runway models without a plan

Gen-4.5 and Aleph 2.0 are also available in Libertino, which is our product, so weigh this section accordingly. You connect it to a chat such as Claude, ask for the clip or the edit, and pay for that one result. Five seconds of Gen-4.5 are 108 credits ($1.08) and five seconds of Aleph 2.0 are 252 credits ($2.52). You see the price first, the smallest top-up is $5, and there's no subscription.

For the videographer's month, that's 8 x $1.08 plus 4 x $2.52, or $18.72 against $35 on Pro. In a month with no weddings it's nothing.

Runway is still the better place for a few people:

- **You'd fill Pro or Max.** From 33 Gen-4.5 clips a month, or 14 Aleph edits of five seconds, Pro costs less than we do.
- **You want Runway's own editor.** We don't have a page where you make things by clicking. You ask for them in words.
- **You want to try before you pay.** Runway has 125 free credits and we have none.

Standard is the plan where paying per clip wins most often. Its 10 clips of Gen-4.5 would cost $10.80 with us, against $15. If you need edits but not specifically Aleph, there's also FLUX Video Edit at 27 credits ($0.27) for five seconds. We can't tell you it's as good, so try the same shot on both.

## Is Gen-4.5 worth paying for?

It has been overtaken in the public rankings, and you should know that before you choose a plan for it alone. On [Arena](https://arena.ai/leaderboard/text-to-video), where people vote on pairs of clips without knowing which model made them, Gen-4.5 was 27th of 48 in September 2026. On the December board, newer models from Meta, ByteDance and Kling score far above that. When Gen-4.5 came out in late 2025, it led the ranking at Artificial Analysis.

Gen-4.5 also stops at 720p, and we'd plan on adding sound yourself, since Runway's own pages disagree about whether it makes any. For silent openers and backgrounds, neither is a problem. For a talking or noisy scene, look at our list of [AI video generators with sound](/blog/best-ai-video-generator-with-sound/).

Aleph is a better reason to be on Runway, because changing footage you already have is a different job from making a new clip, and fewer tools do it.

## Which Runway plan should you choose?

- **You're curious:** Free, with one honest test of your own material.
- **Under 52 seconds of new video a month, no watermark:** Standard, or pay per clip.
- **Regular edits with Aleph, up to about 80 seconds:** Pro.
- **Video is a daily part of your work:** Max, for the low price per clip and the month of rollover.
- **You only care about the price of a second:** our [table of 30 video models](/blog/ai-video-cost-per-second/) shows where Gen-4.5 stands.
- **You're comparing it with a tool that has more outside models:** read [Higgsfield vs Runway](/blog/higgsfield-vs-runway/) or the wider list of [Runway alternatives](/blog/runway-alternatives/).

Write down your seconds for one month before you commit to a year. Twenty percent off is only a discount on the credits you'd have used. The live page has the final prices, and it does change.

## FAQ

### How much does Runway cost per month?
Standard is $15, Pro is $35 and Max is $95 a month. Paid yearly they come to $12, $28 and $76 a month. There's also a free plan with 125 credits you get once.

### How much does a Gen-4.5 video cost?
It uses 12 credits per second, so five seconds are 60 credits and ten seconds are 120. In money, five seconds cost about $1.44 on Standard, $0.93 on Pro and $0.60 on Max when you use the whole plan.

### How much does Runway Aleph cost?
Aleph 2.0 uses 28 credits per second of video, or 140 credits for five seconds. That's $3.36 on Standard, $2.18 on Pro and $1.40 on Max. Through the API it's $0.28 per second.

### Can I use Runway videos commercially?
Yes, Runway allows commercial use on all plans, including Free. Free clips carry a watermark, so most businesses will want Standard or higher.

### Does Runway work inside Claude?
Yes, Runway has a connector for Claude, ChatGPT and other apps, and it uses your plan's credits. It has been reported to need Pro or Max, so check that before you buy Standard for it.
