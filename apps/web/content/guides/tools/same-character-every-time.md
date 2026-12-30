---
title: Same Character Every Time
desc: Keep one face across a whole story or campaign. See the portrait trick, the words to repeat and what still goes wrong.
keyword: ai consistent character generator
makes: picture
published: 2027-01-09T10:27-05:00
checked: 2026-12-30
result: /guides/same-character-in-new-scenes/result.webp
alt: A made-up woman with curly hair, round glasses and a yellow raincoat at a market
uses: /examples/same-character-in-new-scenes, /examples/bedtime-story
---
AI models have no memory of the person they drew a minute ago. If you want the same face again, you have to show it to them each time.

## The portrait trick

Make one clear picture of your character, facing the camera on a plain background. Save it, and add it as a reference to every new picture.

## Give them things to wear

Faces can drift, but a yellow raincoat and round copper glasses are easy to keep. Those details also help viewers recognize someone from far away.

```prompt
This exact man with the same grey beard, green knitted hat and tattoo of a small anchor on his left hand repairs a fishing net on a windy pier. Keep his face, beard, hat and tattoo the same. Photo, seen from the side.
```

## What still goes wrong

Our own test kept the face very well, but the smile stayed the same in each picture. Ask for a new pose, a feeling and a camera angle every time. Small marks such as tattoos may also switch sides.

## Two people in one picture

Add a portrait of each and say who stands where. Do it once you're happy with each of them alone, because it's harder.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| Portrait | FLUX 3 Image Klein, 1K | 1 | 2 |
| Five scenes | FLUX 3 Image Klein, 1K | 5 | 10 |

## FAQ

### Which model keeps faces best?

Several do it well. FLUX 3 Image Klein was good in our small test, and Nano Banana 3 takes up to 14 pictures as references.

### Does it work for video?

Yes. Make a first frame with your character and turn that into a clip. Shorter clips keep the face better.
