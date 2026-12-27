# What the homepage is built from

- **Hairline** (`kernel.js`), the engine that draws the line figures. MIT, see `HAIRLINE-LICENSE`. The figures in `figures/` are Libertino's own.
- **Host Grotesk** and **Inter**, in `public/fonts/` with their licences.
- The pixel art (`pixels.mjs`), the scenes (`scenes.js`), the squares (`squares.js`) and the fireworks (`fireworks.js`) are Libertino's own. The layout takes after mistral.ai; none of its files, fonts, pictures, logos or text are used.
- The model list (`models.json`) comes from OpenRouter's public list of models, with three more from fal. Run `node homepage/models.mjs` to fetch it again.
- The picture on the sign-in page (`public/img/drive.webp`) is one of the scenes.
- The logos in `public/logos/` belong to the companies they stand for, and are only used to name their models and the networks people can post to. Most files come from [LobeHub Icons](https://github.com/lobehub/lobe-icons) (MIT), some from openrouter.ai, Inworld's from breezeblue-ai/breeze-tts and Resemble AI's from its GitHub page. The nine social networks' logos come from [Simple Icons](https://github.com/simple-icons/simple-icons) (CC0). A new maker on the list needs a logo here; a test checks this.
