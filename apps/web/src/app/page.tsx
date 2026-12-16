'use client';
import dynamic from 'next/dynamic';

// The chat needs the browser (IndexedDB, Web Crypto, localStorage), so it never renders on the server.
const ChatView = dynamic(() => import('@/components/ChatView').then((m) => m.ChatView), { ssr: false });

export default function Home() {
  return <ChatView />;
}
