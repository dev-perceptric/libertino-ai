---
title: How to Write a Good Video Prompt
desc: Describe one action, one camera and one sound. See how that saves you from paying for clips you can't use.
keyword: how to write an ai video prompt
makes: video
published: 2027-01-09T11:34-05:00
checked: 2026-12-30
result: /guides/coffee-shop-reel/reel.mp4
alt: A coffee bag on a counter, then coffee being poured into a white mug
uses: /examples/coffee-shop-reel, /examples/sneaker-ad, /examples/layered-burger
---
A video prompt has one extra job. A picture prompt says what's there, while this one has to say what happens.

## Keep it to one action

Three seconds is about as long as pouring a cup of coffee. If you ask for pouring, drinking and smiling, the model rushes or skips. Give each action its own clip.

## Say what the camera does

If you don't, it may drift. "The camera stays still" is a perfectly good choice, and "moves slowly closer" is the next safest.

## Ask for sound

Many models make sound with the picture. Name one or two sounds, and add "no music" if you'll put your own on later.

```prompt
An old man opens a small wooden box on his lap, and warm light from inside falls on his face. The camera moves slowly closer. His hands stay steady. The creak of the lid, then silence. No music.
```

## Say what must not change

For a product, finish with "the label and shape don't change." In our tests that helped, though it doesn't always work.

## Test it short

Make 3 seconds first. If the movement is right, you can order the longer one.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| Test clip | Grok Imagine 1.5 Lite, 3 seconds at 720p | 1 | 18 |

## FAQ

### Should I describe the first picture again?

A few words are enough when you start from a picture. Use the rest for the movement.

### Why did my clip add something strange?

Empty space invites the model to fill it. Say "nobody else in the room" or "nothing new appears."
