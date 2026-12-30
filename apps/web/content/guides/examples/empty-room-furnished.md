---
title: Empty Room, Furnished
desc: Turn a photo of an empty room into a furnished one, with the same walls and window. See the before and after, and copy the prompt.
keyword: ai virtual staging example
makes: picture
published: 2027-01-02T20:21-05:00
checked: 2026-12-30
before: before.webp
result: /guides/empty-room-furnished/result.webp
alt: A living room with a cream sofa, a round table and a green rug
---
Empty rooms look smaller than they are, and it's hard to guess where a sofa would go. Adding furniture to a photo is called virtual staging, and it costs far less than moving real chairs around.

Both pictures here were made with AI. You'd start with a photo of a real room.

## The prompt

```prompt
Furnish this exact room as a calm living room: a cream sofa, a round oak table, a tall plant by the window, a soft green rug and one floor lamp. Keep the walls, window, floor and camera angle exactly the same. Natural daylight. Real estate photo.
```

## How to make it

1. **Take the photo from a corner.** Hold the camera at chest height, so the floor and two walls are easy to see.
2. **Clear the room first if you can.** Leftover boxes often confuse the model.
3. **List the furniture.** Five or six pieces is plenty, since a crowded room feels small again.

## Why this works

The last part of the prompt matters most. It asks for the walls, window, floor and camera angle to stay the same, so buyers see the room they'll visit.

## What we'd fix

Look closely at the window and the edges of the floor in any staged photo. In ours they stayed close to the original. If something moved, make it again before you use it.

We made this with the same model Libertino uses, running it directly. The price is what the same work costs in Libertino.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| Empty room | FLUX 3 Image Klein, 1K | 1 | 2 |
| Furnished room | FLUX 3 Image Klein, 1K | 1 | 2 |

## FAQ

### Do I have to say a photo is staged?

Please do. Many property sites and local rules ask for it, and a short "virtually staged" note keeps things honest. It's also kind to show the empty photo beside it.

### Can I remove old furniture as well?

You can ask for it. The model then has to guess what's behind each piece, so check the result against the real room.
