---
title: How to Keep a Product Label Right
desc: Stop AI from redrawing your label with four habits, and learn what to check before you publish. Our own results are shown.
keyword: keep product label the same in ai images
makes: picture
published: 2027-01-07T13:32-05:00
checked: 2026-12-30
result: /guides/perfume-ad-from-one-photo/slate.webp
alt: A perfume bottle labeled ALDER lying on dark wet slate
uses: /examples/perfume-ad-from-one-photo, /examples/coffee-bag-morning-light, /examples/protein-tub-in-a-gym
---
A wrong letter on your label can spoil a lovely picture. Models draw text as shapes, so they need some help to keep it true.

## Four habits

**Start from a sharp photo.** If you can't read the label, the model can't either.

**Say it first.** Begin with "Keep this exact bottle and label," before you describe the scene.

**Write the words.** Put the brand name in quotes, so the model knows what the letters should be.

**Keep it facing the camera.** A turned or tiny label has less detail to work with.

```prompt
Keep this exact jar and its label "MAPLE & RYE" unchanged, facing the camera. Place it on a checked picnic cloth in dappled shade, with a slice of bread beside it. The label fills a large part of the picture.
```

## What happened to ours

The word ALDER was right in all our perfume pictures. But on slate, the label came out larger and whiter than on the starting photo. So check the size and color as well as the spelling.

## For small print

Make the scene with AI, then place your real label on top in a design app. That's the only sure way for ingredients and legal text.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| Picture | FLUX 3 Image Klein, 1K | 1 | 2 |
| One retry | FLUX 3 Image Klein, 1K | 1 | 2 |

## FAQ

### Which models are best with text?

Newer picture models are much better than a year ago. Try two with your own label, because results depend on the letters.

### Does the label stay right in video?

It can blur or shimmer when the product moves. Keep the product still and move the light.
