import { livePosts } from './blog';
import { liveGuides, pathOf, sectionsWith, shotOf, type Guide } from './guides';
import { esc } from './sitePage';

// Finishes the links that homepage/menus.mjs and homepage/page.mjs leave open, because guides go live one at a time.

// The newest examples that have a picture.
const shots = (live: Guide[], count: number): string => live.filter((guide) => guide.section === 'examples').flatMap((guide) => {
  const still = shotOf(guide);
  return still ? [`<a class="shot-card" href="${pathOf(guide)}"><img src="${still.src}" alt="" width="${still.width}" height="${still.height}" loading="lazy"><span>${esc(guide.title)}</span></a>`] : [];
}).slice(0, count).join('');

export const withMenus = (html: string, now: number): string => {
  const live = liveGuides(now);
  const pages = new Set([...live.map(pathOf), ...sectionsWith(live).map((section) => `/${section}`)]);
  return html
    .replace(/<!--shots:(\d+)-->/g, (_, count: string) => shots(live, Number(count)))
    .replace(/<!--posts:(\d+)-->/g, (_, count: string) => livePosts(now).slice(0, Number(count)).map((post) => `<a href="/blog/${post.slug}">${esc(post.title)}</a>`).join(''))
    .replace(/<a href="([^"]+)"([^>]*?) data-live="([^"]*)">([\s\S]*?)<\/a>/g, (_, to: string, rest: string, instead: string, words: string) => {
      const address = pages.has(to) ? to : instead;
      return address ? `<a href="${address}"${rest}>${words}</a>` : '';
    })
    .replace(/<div class="col"><b>[^<]*<\/b><\/div>/g, '')
    .replace(/<p class="(?:more|guide)"><\/p>/g, '')
    .replace(/<details name="menu" data-menu="\w+" data-else="([^"]+)"><summary>([^<]*)[\s\S]*?<\/summary>([\s\S]*?)<\/details>/g, (menu, instead: string, words: string, inside: string) =>
      inside.includes('<a ') ? menu.replace(/ data-else="[^"]+"/, '') : `<a href="${instead}">${words}</a>`);
};
