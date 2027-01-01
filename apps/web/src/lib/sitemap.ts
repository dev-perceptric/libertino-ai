import { SITE_URL } from './addresses';
import { livePosts } from './blog';
import { liveGuides, pathOf, sectionsWith } from './guides';

const PAGES = ['/', '/privacy', '/terms', '/rules', '/support', '/help/claude'];

/** Every address people can open right now. Posts and guides join at their own time. */
export const sitemap = (now: number): string => {
  const posts = livePosts(now), guides = liveGuides(now);
  const line = (address: string, changed?: string) => `<url><loc>${SITE_URL}${address}</loc>${changed ? `<lastmod>${changed}</lastmod>` : ''}</url>`;
  const lines = [
    ...PAGES.map((address) => line(address)),
    line('/blog', posts[0]?.published ?? undefined), ...posts.map((post) => line(`/blog/${post.slug}`, post.published!)),
    ...sectionsWith(guides).map((section) => line(`/${section}`)), ...guides.map((guide) => line(pathOf(guide), guide.published!)),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${lines.join('\n')}\n</urlset>\n`;
};
