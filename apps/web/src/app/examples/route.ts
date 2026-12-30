import { connection } from 'next/server';
import { guidePage } from '@/lib/guides';
import { htmlResponse } from '@/lib/htmlResponse';

export const GET = async (): Promise<Response> => {
  await connection();
  return htmlResponse(guidePage('examples', null, Date.now()));
};
