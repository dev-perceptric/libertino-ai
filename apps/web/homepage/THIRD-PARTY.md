# What the homepage is built from

- **Hairline** (`kernel.js`), the engine that draws the line figures. MIT, see `HAIRLINE-LICENSE`. The figures in `figures/` are Libertino's own.
- **Host Grotesk** and **Inter**, in `public/fonts/` with their licences.
- The pixel art (`pixels.mjs`), the scenes (`scenes.js`), the squares (`squares.js`) and the fireworks (`fireworks.js`) are Libertino's own. The layout takes after mistral.ai; none of its files, fonts, pictures, logos or text are used.
- The model list (`models.json`) comes from OpenRouter's public list of models. Run `node homepage/models.mjs` to fetch it again.
- The picture on the sign-in page (`public/img/drive.webp`) is one of the scenes.
