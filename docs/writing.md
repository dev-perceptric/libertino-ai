# Libertino writing guide

The topics are in [content/bofu-topics.csv](content/bofu-topics.csv), 200 of them, sorted by what to write first.

## Publishing

A post is one file, `apps/web/content/blog/<address>.md`, with its details at the top. `published:` is the moment it appears, with the time zone: `2027-01-04T09:12-05:00`. A later time hides the post everywhere (the list, the sitemap, links from other posts) until then, so one release can carry weeks of posts and nobody has to press anything. Without a time, a post never shows.

Its picture is `apps/web/public/blog/covers/<address>.webp`, 1200 by 630. `src/blog.test.ts` checks the links, the pictures and the pace: 3 to 5 posts a day at random times, at least half an hour apart, with at least one in each third of the day (midnight to 8, 8 to 16, 16 to midnight, UTC-5). Lists go out before the other kinds.

A list (`best` or `alternatives`) has 12 to 15 tools, and its title says how many.

When Libertino's prices change, search the posts for the old number.

## Style

These articles are the style for Libertino articles. Read them before you write, and emulate how they're written, never their sentences. It's the same list that MagpieReply uses.

- [How to Build a Test Automation Tech Stack](https://katalon.com/resources-center/blog/how-to-build-a-test-automation-techstack)
- [What Is Retesting?](https://katalon.com/resources-center/blog/what-is-retesting)
- [What Is TDD?](https://katalon.com/resources-center/blog/what-is-tdd)
- [How Does Review Reply Rate Impact Your Restaurant Revenue?](https://www.momos.com/blog/from-review-to-revenue)
- [The SEO/GEO Program That Generated $500K Pipeline for a B2B SaaS Company](https://perceptric.com/blog/seo-geo-program-500k-pipeline-b2b-saas/)
- [What is automation testing?](https://katalon.com/resources-center/blog/what-is-automation-testing)
- [What Is a Software Factory?](https://katalon.com/resources-center/blog/what-is-a-software-factory)
- [Autonomous Testing: Are We There Yet?](https://katalon.com/resources-center/blog/autonomous-testing-are-we-there-yet)
- [SEO for Window & Door Companies](https://www.saltwaterdigital.com/window-doors-local-organic-seo/)

## Facts

- Check every price, plan and feature on the company's own page on the day of writing, and put that date in the article.
- Take Libertino's own prices from the live models, because they change.
- Say plainly that Libertino is ours, and what it can't do.
- Only say we tested something if we did. Many topics ask for a side-by-side test. Tests with paid models need the owner's yes first.
- The number in a title is a plan. Change it if fewer tools are worth listing.

## Guide pages

Examples, jobs, tools, how-to guides, model tests and new models are guide pages. A page is one file, `apps/web/content/guides/<section>/<address>.md`, where the section is `examples`, `for`, `tools`, `how-to`, `tests` or `models`. `published:` works as it does for a post, and a section's list appears with its first page.

- The top lines are `title`, `desc`, `keyword`, `makes` (`picture`, `video` or `sound`), `published`, `checked`, `before`, `result` and `alt`. `result:` can be another page's file, such as `/guides/sneaker-ad/ad.mp4`, and `uses:` names the examples to show. A job with `uses:` can leave out `result`.
- A block that starts with three backticks and `prompt` gets a copy button. `## Cost` is a table with Part, Model, Tries and Credits, and the page adds up the total. `## FAQ` works as in a post.
- Shrink media with `node scripts/guide-media.mjs <file> <address> <name>`, run in `apps/web`. It goes to `public/guides/<address>/`, and a video gets a poster.
- Show real results only, count every try, and say what you'd fix. Say when a brand or a starting photo was made up. Use models Libertino has, and take the credits from its live prices.
- The menus are in `homepage/menus.mjs`. A guide named there shows up by itself when it goes live, and every guide is in its section's list either way. Run `node homepage/build.mjs` after a change.
- Each page needs something of its own, such as another prompt, result or answer. Reusing a picture is fine, and saves money. About 8 new pages a day is a good pace.
- A minute of speech is 900 characters. Work out voice prices from that.
