import { connection } from 'next/server';
import { homepage } from '@/lib/homepage';
import { htmlResponse } from '@/lib/htmlResponse';

export const GET = async (): Promise<Response> => {
  await connection();
  return htmlResponse(homepage());
};
