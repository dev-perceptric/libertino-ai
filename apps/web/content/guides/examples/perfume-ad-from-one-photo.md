---
title: Perfume Ad From One Photo
desc: Make a short vertical perfume ad from one product photo. See both shots, copy all three prompts and check the full price of 24 credits.
keyword: ai perfume ad
makes: video
published: 2026-12-30T04:11+00:00
checked: 2026-12-30
before: before.webp
result: ad.mp4
alt: A vertical ad for a square perfume bottle labeled ALDER, first on wet slate and then on marble in golden light
---
This ad runs for about 4 seconds and has two shots, both built from the same bottle photo. Only one of them is a real video clip. The other is a still picture, which keeps the price low and still looks good on screen.

ALDER is a brand we made up, and its starting photo was made with AI.

## How to make it

### Make the two pictures

Begin with pictures, because they cost far less than video. You can fix the light or the setting before you pay for any movement.

This is the marble shot:

```prompt
Put this exact perfume bottle on a slab of pale marble with a few dried orange slices and a folded piece of linen. Low golden side light passes through the amber liquid and throws a warm glow on the stone. Keep the bottle, black cap and white "ALDER" label exactly the same. Vertical ad photo, deep brown background.
```

![The marble shot, used as the first frame of the clip](marble.webp)

This is the slate shot:

```prompt
Close-up from slightly above of this exact perfume bottle lying on its side on dark wet slate, small water drops on the glass, one warm highlight along the edge. Keep the bottle, black cap and white "ALDER" label exactly the same. Vertical ad photo.
```

![The slate shot, used as a still picture](slate.webp)

### Turn one picture into a clip

Use the marble picture as the first frame, and ask for 3 seconds at 720p.

```prompt
The camera moves slowly closer to the perfume bottle. Golden light drifts across the glass and through the amber liquid. The bottle and its label stay still and sharp. Soft, low, warm tone in the background.
```

### Join them

Ask Libertino to put the slate picture first and the clip second, with a crossfade between them. Editing is free.

## Why this works

The prompt gives the camera one slow move and asks the label to stay still. Small movements are easier for a video model to get right, so you're less likely to pay for a second try.

## What we'd fix

On slate, the label came out larger and whiter than in the starting photo. During the clip, a bright reflection crosses the label for a moment. We'd live with both in a social post, but for a big campaign we'd make the slate picture again.

We made this with the same models Libertino uses, running them directly, and we joined the clips ourselves. The prices are what the same work costs in Libertino.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| Starting photo | FLUX 3 Image Klein, 1K | 1 | 2 |
| Two shots | FLUX 3 Image Klein, 1K | 2 | 4 |
| Clip | Grok Imagine 1.5 Lite, 3 seconds at 720p | 1 | 18 |
| Joining | Libertino editor | 1 | 0 |

## FAQ

### Can I make the ad longer?

Yes. You can add more pictures for about 2 credits each, or more clips. Each 3-second clip with this model costs 18 credits.

### Does the ad have sound?

The clip comes with its own soft background sound. The first shot is silent, so you may want to add music. Libertino can make a song or place one you already have.

### Which size should I use for Instagram and TikTok?

A tall 9:16 shape fits Reels, Stories and TikTok. That's why both pictures here were made tall from the start.
