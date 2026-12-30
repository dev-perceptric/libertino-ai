import { withMenus } from './menus';

const MISSING = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page not found | Libertino</title><link rel="stylesheet" href="/blog.css"><div class="blog-top"><h1>We couldn’t find that page</h1><p>It may have moved. You’ll find everything we’ve written <a href="/blog" style="text-decoration:underline">on our blog</a>.</p></div></html>';

// Five minutes, so a new post shows up soon after its time.
export const htmlResponse = (html: string | undefined): Response =>
  new Response(html ? withMenus(html, Date.now()) : MISSING, { status: html ? 200 : 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': html ? 'public, max-age=300' : 'no-store' } });
