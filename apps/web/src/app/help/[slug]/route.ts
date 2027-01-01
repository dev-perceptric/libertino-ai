import { connection } from 'next/server';
import { helpPage } from '@/lib/help';
import { htmlResponse } from '@/lib/htmlResponse';

export const GET = async (_request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> => {
  await connection();
  return htmlResponse(helpPage((await params).slug));
};
