import { connection } from 'next/server';
import { blogPage } from '@/lib/blog';
import { htmlResponse } from '@/lib/htmlResponse';

export const GET = async (): Promise<Response> => {
  await connection();
  return htmlResponse(blogPage(null, Date.now()));
};
