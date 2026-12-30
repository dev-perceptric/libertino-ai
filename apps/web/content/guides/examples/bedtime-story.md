---
title: Bedtime Story With a Voice and Captions
desc: One illustration, a gentle voice, soft piano and captions make a 16-second story. The whole thing costs 12 credits in Libertino.
keyword: ai bedtime story video
makes: video
published: 2026-12-30T10:00-05:00
checked: 2026-12-30
result: /guides/bedtime-story/result.mp4
alt: A drawing of a fox with a lantern, with a voice reading a story and captions on screen
---
You don't need a video model to make a story video. This one is a single picture with a voice, music and captions placed over it.

## The parts

The picture:

```prompt
A picture book illustration of a small fox in a blue scarf holding a lantern at the edge of a snowy forest at night. Soft watercolor and pencil, warm lantern light on the snow, gentle and friendly.
```

The words, read by a voice called Rachel:

```prompt
On the first night of snow, a small fox named Pip carried a lantern to the edge of the forest. "If anyone is lost," he said, "they will need a little light." So he waited, while the snow fell softly, and the lantern never went out.
```

The music is our [cafe piano piece](/examples/cafe-piano-music), turned down low.

## Put it together

Ask Libertino to show the picture while the voice plays, with the music at about 0.2 and captions on screen. The picture holds until the voice ends, so you don't have to work out the timing.

## Why this works

A still picture is calm, and that suits bedtime. The money goes into the voice, which carries the story. Captions help when the sound is off, and they're useful for children learning to read.

## What we'd change

Sixteen seconds on one picture is about the limit. For a longer story, plan a new picture for each scene and use the fox as a reference, so Pip looks the same all the way through.

We made the picture, voice and music with the same models Libertino offers, running them directly. Then we joined them with Libertino's own editor.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| Illustration | FLUX 3 Image Klein, 1K | 1 | 2 |
| Voice, 16 seconds | Eleven v4 Turbo | 1 | 2 |
| Music, 30 seconds | Lyria 3 Clip Preview | 1 | 8 |
| Joining, with our own caption lines | Libertino editor | 1 | 0 |

## FAQ

### Can I use my own voice?

Yes. Record the story on your phone, add the file in the studio and use it as the voiceover.

### How long can a story be?

One edit can hold up to 20 clips or pictures and run for 10 minutes.

### Who writes the captions?

You can give the lines yourself for free, as we did. Libertino can also listen and write them for about 1 credit a minute.
