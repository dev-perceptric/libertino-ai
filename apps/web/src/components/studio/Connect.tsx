'use client';
import { useState, type ReactNode } from 'react';
import { Pixel } from '@/components/Pixel';
import { useStudioState } from '@/hooks/studioContext';

const COPIED_MS = 2000;

function Copy({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <span className="studio-copy">
      <code>{text}</code>
      <button type="button" onClick={() => void copy()} aria-label={label}><Pixel name={copied ? 'check' : 'copy'} />{copied ? 'Copied' : 'Copy'}</button>
    </span>
  );
}

type App = { id: string; name: string; logo: string; note?: string; steps: (url: string) => ReactNode[] };

const APPS: App[] = [
  {
    id: 'claude', name: 'Claude', logo: 'claude',
    note: 'This works on every Claude plan. Free accounts can have one connector at a time.',
    steps: () => [<span key="open">Open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Connectors in Claude</a>, press Add, and choose “Add custom connector”.</span>, 'Paste the address above and name it Libertino.', 'Press Connect, and sign in with your Libertino account.'],
  },
  {
    id: 'chatgpt', name: 'ChatGPT', logo: 'openai',
    note: 'ChatGPT allows this on Business, Enterprise and Edu plans for now. If you have a personal plan, Claude is the easiest place to start.',
    steps: () => [<span key="open">Open <a href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer">Plugins in ChatGPT</a> on the web, press the plus button, and choose “Add custom MCP server”.</span>, 'Name it Libertino, paste the address above and choose OAuth.', 'Create it as a plugin, and sign in with your Libertino account.'],
  },
  {
    id: 'grok', name: 'Grok Bot', logo: 'grok',
    steps: () => ['Open a chat with your Grok Bot.', 'Ask it to add a remote MCP server called Libertino, and paste the address above.', 'Sign in with your Libertino account when it sends you the link.'],
  },
  {
    id: 'codex', name: 'Codex', logo: 'openai',
    steps: (url) => [<Copy key="add" text={`codex mcp add libertino --url ${url}`} label="Copy the first command" />, <Copy key="login" text="codex mcp login libertino" label="Copy the second command" />, 'Sign in with your Libertino account in the browser window that opens.'],
  },
];

export function Connect() {
  const url = useStudioState().studio?.connectUrl;
  const [picked, setPicked] = useState(APPS[0]!);
  return (
    <div className="studio-page studio-connect">
      <div className="studio-head"><div>
        <h1>Connect your chat</h1>
        <p>Connect Libertino once, and then just say what you want. For example: “Make a <span className="nowrap">6-second video</span> of my coffee shop at sunrise, with soft music.”</p>
      </div></div>
      <section className="card" aria-label="How to connect">
      {url ? <Copy text={url} label="Copy the address" /> : <span className="studio-copy" />}
      <div className="studio-apps" role="tablist" aria-label="Where you chat">
        {APPS.map((app) => (
          <button key={app.id} type="button" role="tab" id={`app-${app.id}`} aria-controls="app-steps" aria-selected={app === picked} onClick={() => setPicked(app)}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a small local SVG */}
            <img src={`/logos/${app.logo}.svg`} alt="" width={20} height={20} />
            {app.name}
          </button>
        ))}
      </div>
      <ol id="app-steps" role="tabpanel" aria-labelledby={`app-${picked.id}`}>
        {picked.steps(url ?? '').map((step, i) => <li key={`${picked.id}${i}`}>{step}</li>)}
      </ol>
      {picked.note ? <p className="studio-note">{picked.note}</p> : null}
      </section>
    </div>
  );
}
