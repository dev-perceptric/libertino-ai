---
title: How to Keep the Same Face
desc: Use one portrait, a few fixed details and fresh poses. See why copying a copy goes wrong and how to rescue a drifting face.
keyword: how to keep the same face in ai images
makes: picture
published: 2027-01-11T12:20-05:00
checked: 2026-12-30
result: /guides/same-character-in-new-scenes/train.webp
alt: A made-up woman with curly hair and a yellow raincoat holding a letter at night
uses: /examples/same-character-in-new-scenes
---
You make a great character, ask for a second picture and get their cousin. It happens to everyone at first, and it's easy to fix.

## Always go back to the first portrait

It's tempting to use your latest picture as the next reference. Each step changes the face a little, though, and after five steps it's a new person. Use the original every time.

## Write a short description and keep it

```prompt
Lena: a woman in her sixties, short silver hair, a small gap between her front teeth, green eyes, a red wool scarf. Same face and scarf in every picture.
```

Paste it into each prompt along with the portrait.

## Change the rest

Ask for a new pose, feeling and angle, or you'll get the same smile again and again. That's what happened in our own test.

## If the face drifts

Bring the camera back. In a wide shot the face is small, and little differences don't show. You can also add two portraits, one from the front and one from the side.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| Two portraits | FLUX 3 Image Klein, 1K | 2 | 4 |
| Four scenes | FLUX 3 Image Klein, 1K | 4 | 8 |

## FAQ

### Can I use a celebrity's face?

No. Libertino's rules don't allow it, and the models usually refuse. Make up someone new.

### Does this work with cartoon characters?

Yes, and it's often easier. Simple shapes and strong colors are simple for a model to repeat.
