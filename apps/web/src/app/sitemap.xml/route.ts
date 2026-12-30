import { connection } from 'next/server';
import { sitemap } from '@/lib/sitemap';

export const GET = async (): Promise<Response> => {
  await connection();
  return new Response(sitemap(Date.now()), { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
};
