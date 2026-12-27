import { connection } from 'next/server';
import { blogPage } from '@/lib/blog';
import { htmlResponse } from '@/lib/htmlResponse';

export const GET = async (_request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> => {
  await connection();
  return htmlResponse(blogPage((await params).slug, Date.now()));
};
