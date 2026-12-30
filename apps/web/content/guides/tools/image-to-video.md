---
title: Image to Video
desc: Bring a photo to life, starting from the exact picture you choose. See three prompts that work and one mistake to avoid.
keyword: ai image to video
makes: video
published: 2027-01-01T11:45-05:00
checked: 2026-12-30
result: /guides/sneaker-ad/ad.mp4
alt: An off-white sneaker in an alley, then floating in orange powder
uses: /examples/sneaker-ad, /examples/perfume-ad-from-one-photo, /examples/layered-burger
---
Starting from a picture gives you the most control, because you already know what the first moment looks like. Everything on this site that moves began as a still.

## Say what moves and what doesn't

Your picture already shows the subject, so use your words for the movement:

```prompt
Steam rises slowly from the cup. A hand comes in from the right and lifts the spoon. The camera stays still. The cup and table don't change.
```

It's easy to describe the whole picture again, and that can make the model redraw it. Keep the prompt about change.

## Movements that usually work

- Slow moves closer or away
- Water, smoke, steam, powder and fabric
- Light passing over a surface

## Movements that are harder

Fast hands, people walking past each other and turning a product all the way around are risky. The model has to invent the back of your product, and it will guess.

## Start and end

Some models, such as Veo 3.1 Lite and Seedance 2.6 Flash, can take both a first and a last picture. That's handy for a before and after.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| First picture | FLUX 3 Image Klein, 1K | 1 | 2 |
| Clip | Grok Imagine 1.5 Lite, 3 seconds at 720p | 1 | 18 |

## FAQ

### What kind of photo works best?

A sharp one with space around the subject. If the photo is cropped tightly, the model has no room to move.

### Can I use a photo of a person?

Use your own, or one from someone who agreed. Libertino's rules don't allow videos of people without permission.
