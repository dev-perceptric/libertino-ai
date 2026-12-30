import { connection } from 'next/server';
import { guidePage } from '@/lib/guides';
import { htmlResponse } from '@/lib/htmlResponse';

export const GET = async (_request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> => {
  await connection();
  return htmlResponse(guidePage('examples', (await params).slug, Date.now()));
};
