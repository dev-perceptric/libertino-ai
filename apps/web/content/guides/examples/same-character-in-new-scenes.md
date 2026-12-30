---
title: One Character in New Scenes
desc: Keep the same face, glasses and coat from one picture to the next. See three pictures of one made-up person, with every prompt.
keyword: ai consistent character example
makes: picture
published: 2026-12-31T15:44-05:00
checked: 2026-12-30
before: before.webp
result: /guides/same-character-in-new-scenes/result.webp
alt: A made-up woman with curly hair, round glasses and a yellow raincoat at a market
---
Stories fall apart when the hero looks different in each picture. The fix is to make one clear portrait first and use it every time.

Mara is made up. She exists only in these three pictures, and the first one is at the top of this page.

## Step 1: make a portrait

```prompt
Portrait of a made-up woman in her thirties with short curly black hair, round copper glasses and a mustard yellow raincoat, facing the camera with a slight smile. Plain light grey background, soft even light. Photo, head and shoulders.
```

A plain background and even light help here, because the model can see the face without anything in the way.

## Step 2: put her somewhere

```prompt
This exact woman with the same short curly black hair, round copper glasses and mustard yellow raincoat choosing oranges at a busy outdoor market on a rainy morning. Keep her face, hair, glasses and coat the same. Photo, waist up.
```

Add the portrait as a reference. Then repeat the details you care about, so the model knows what must stay.

## Step 3: change the light

```prompt
This exact woman with the same short curly black hair, round copper glasses and mustard yellow raincoat reading a letter by the window of an old train at night, warm lamp light on her face. Keep her face, hair, glasses and coat the same. Photo, waist up.
```

![Mara with a letter, in the second scene](train.webp)

## What worked and what didn't

Her hair, glasses and coat stayed the same in both scenes. Her pose and smile barely changed either, and we'd like more variety. The second scene should be inside a train, but it looks more like a platform or a doorway. Next time we'd ask for "sitting on a train seat, seen from the side, looking down."

We made this with the same model Libertino uses, running it directly. The price is what the same work costs in Libertino.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| Portrait | FLUX 3 Image Klein, 1K | 1 | 2 |
| Two scenes | FLUX 3 Image Klein, 1K | 2 | 4 |

## FAQ

### How many scenes can I make?

As many as you like. Use the original portrait each time. If you copy a copy, small changes add up and the face starts to drift.

### Can I do this with a photo of a real person?

Use your own photo, or one from someone who has agreed. Please don't put a person into scenes without asking them.
