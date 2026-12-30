---
title: Burger That Comes Apart in Layers
desc: Make a burger video where every layer floats apart. Copy both prompts, see how we fixed the ending and check the price of 22 credits.
keyword: ai exploding burger video
makes: video
published: 2026-12-30T04:23+00:00
checked: 2026-12-30
before: before.webp
result: video.mp4
alt: A cheeseburger on a dark green background that comes apart into floating layers
---
Floating layers are a fun way to show what's inside a burger, a sandwich or a cake. This takes two pictures and one short clip.

The starting burger was made with AI. If you run a kitchen, a side-on photo of your own burger will mean more to your customers.

## How to make it

### Pull the layers apart in a picture

List the layers from top to bottom, in order. That way the model has a clear plan to follow and is less likely to skip an ingredient.

```prompt
The same burger pulled apart into floating layers in one straight vertical line, from top to bottom: sesame bun, lettuce, two tomato slices, red onion rings, melted cheddar, beef patty, bottom bun. Even gaps between layers, each one complete. Keep the dark green background and soft side light.
```

![The layers picture, used as the first frame of the clip](layers.webp)

### Make the layers float

```prompt
The burger layers float apart and each one turns slowly in the air, the cheese glistening. The camera stays still. Quiet sizzling sound.
```

### Join it with the whole burger

Show the whole burger first, then crossfade into the clip. It looks like the burger opens up, and you don't have to pay for a second clip.

## What went wrong, and how we fixed it

We asked for a still camera, but the layers kept rising and the top bun left the frame after about two seconds. Trimming is free, so we kept the first second and a half and didn't make the clip again.

If you'd like a longer version, leave more empty space above the burger in the first picture. That gives the bun room to rise.

We made this with the same models Libertino uses, running them directly, and we joined the clips ourselves. The prices are what the same work costs in Libertino.

## Cost

| Part | Model | Tries | Credits |
|---|---|---|---|
| Whole burger | FLUX 3 Image Klein, 1K | 1 | 2 |
| Layers | FLUX 3 Image Klein, 1K | 1 | 2 |
| Clip | Grok Imagine 1.5 Lite, 3 seconds at 720p | 1 | 18 |
| Trimming and joining | Libertino editor | 1 | 0 |

## FAQ

### Does this work with other food?

It works best with food that already has layers, such as sandwiches, tacos and cakes. Soup and pasta are harder, because there's nothing clear to separate.

### Will it look like my real burger?

It can come close if you start from your own photo and list only what's really in it. Please check the result before you post it, so customers get what they see.

### Why did you trim the clip?

The end wasn't good enough to show. Cutting a clip is free in Libertino, so it's worth trying before you pay for a new one.
