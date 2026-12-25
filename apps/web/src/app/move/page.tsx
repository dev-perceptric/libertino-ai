'use client';
import { useEffect } from 'react';
import { hostOldChats } from '@/lib/oldChatsHost';

// Shows nothing. The chat opens this page in a hidden frame to collect chats saved before it moved (see lib/oldChats.ts).
export default function MovePage() {
  useEffect(hostOldChats, []);
  return null;
}
