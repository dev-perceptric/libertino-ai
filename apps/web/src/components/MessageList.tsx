import type { HotlineLine } from '@libertino/contracts';
import { AbortNotice } from './AbortNotice';
import { CrisisCard } from './CrisisCard';

export type UiMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'done' | 'streaming' | 'cut_off' | 'removed';
  abortReason?: 'policy' | 'self_harm';
  crisis?: HotlineLine[];
};

export function MessageList({ messages }: { messages: UiMessage[] }) {
  return (
    <div className="thread-inner" aria-live="polite">
      {messages.map((m) =>
        m.role === 'user' ? (
          <div key={m.id} className="msg msg-user">{m.content}</div>
        ) : (
          <div key={m.id} className="msg-assistant">
            {m.crisis ? <CrisisCard lines={m.crisis} /> : null}
            {m.status === 'removed' && m.abortReason ? (
              <AbortNotice reason={m.abortReason} />
            ) : (
              <div className="msg">
                {m.content || (m.status === 'streaming' ? <span className="typing">Thinking…</span> : null)}
                {m.status === 'cut_off' ? <span className="msg-tag">Reply cut off — try again.</span> : null}
              </div>
            )}
          </div>
        ),
      )}
    </div>
  );
}
