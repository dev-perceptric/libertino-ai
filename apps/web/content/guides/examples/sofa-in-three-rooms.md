---
title: One Sofa in Three Rooms
desc: Show how a sofa fits a flat, a loft and a cabin, using still pictures and soft music. The whole video costs 14 credits.
keyword: ai furniture video
makes: video
published: 2027-01-21T09:48-05:00
checked: 2026-12-30
result: /guides/sofa-in-three-rooms/result.mp4
alt: The same cream sofa in a white room, a brick loft and a wooden cabin
uses: /examples/empty-room-furnished, /examples/living-room-in-three-styles
---
You don't need a video model for every video. This one is three pictures, two crossfades and a piano.

## Step 1: the first room

We started with the sofa from our [furnished room](/examples/empty-room-furnished).

## Step 2: move the sofa

```prompt
Place this exact cream sofa in a brick loft with tall black windows and a concrete floor, evening light. Keep the sofa, its size and the camera angle the same.
```

```prompt
Place this exact cream sofa in a wooden cabin with a lit stone fireplace and snow outside the window. Keep the sofa, its size and the camera angle the same.
```

## Step 3: join them

```prompt
Join these three pictures into a square video, three seconds each, with crossfades. Add the piano piece and keep it soft.
```

## Why it feels smooth

The sofa stays in nearly the same spot, so only the room seems to change around it. That's why we wrote "keep the camera angle the same" both times. The table and lamp came along too, and that helps.

## Good to know

Sizes are a guess. A real sofa could look bigger or smaller in a real loft, so give the measurements in your text.

We made this with the same model Libertino uses, running it directly. The price is what the same work costs in Libertino.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| First room | FLUX 3 Image Klein, 1K | 1 | 2 |
| Two new rooms | FLUX 3 Image Klein, 1K | 2 | 4 |
| Piano | Lyria 3 Clip Preview | 1 | 8 |
| Joining | Libertino editor | 1 | 0 |

## FAQ

### Can I do this with my own sofa?

Yes. Take a photo from the front in daylight and use it as the reference for each room.

### How many rooms should I show?

Three or four. After that, people have understood the idea.
