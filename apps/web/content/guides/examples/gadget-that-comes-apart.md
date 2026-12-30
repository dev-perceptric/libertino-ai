---
title: Headphones That Come Apart
desc: Parts drift away in midair in this 3-second clip. It looks impressive, until you count the ear cups.
keyword: ai exploded view video
makes: video
published: 2027-01-22T19:08-05:00
checked: 2026-12-30
result: /guides/gadget-that-comes-apart/result.mp4
alt: Coral headphones coming apart into floating parts
uses: /examples/headphones-on-color
---
Engineers call this an exploded view, a picture where every part floats a little apart so you can see how things fit. We tried it with a single prompt.

## The clip

It starts from our [coral headphones](/examples/headphones-on-color).

```prompt
The coral headphones slowly come apart in the air: the ear cushions, the ear cups and the headband drift away from each other and stay floating. Plain coral background. The camera stays still. Soft mechanical clicks. No music.
```

## Count the parts

The headband lifts off nicely, and the clean background keeps it easy to follow. Then you notice there are three ear cups. The model doesn't know what's inside headphones, so it made up a likely answer.

## When it's fine, and when it isn't

For a playful post, a clip like this gets attention. For a product page or a repair guide, it would mislead people. In that case, ask whoever designed the product for the 3D file, and have someone make a correct version.

## A better chance

Photograph the real parts laid out, and use that picture as the last frame. A model that accepts a first and a last frame then knows where to end up.

We made this with the same model Libertino uses, running it directly. The price is what the same work costs in Libertino.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| First picture | FLUX 3 Image Klein, 1K | 1 | 2 |
| Clip | Grok Imagine 1.5 Lite, 3 seconds at 720p | 1 | 18 |

## FAQ

### What else could come apart?

Burgers, sandwiches and layered cakes do well, because nobody expects them to be exact. Our [layered burger](/examples/layered-burger) is one.

### Can the parts fly back together?

Try it as a separate clip, starting from the last frame of this one. Saving a frame is free.
