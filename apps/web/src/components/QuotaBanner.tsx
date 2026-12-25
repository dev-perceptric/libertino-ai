import type { Limited } from '@/lib/chatSession';

export type QuotaState = { remainingToday?: number; limited?: Limited };

const localTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function QuotaBanner({ quota }: { quota: QuotaState }) {
  if (quota.limited?.what === 'pictures') {
    const at = localTime(quota.limited.resetAt);
    const text = quota.limited.code === 'quota_exceeded' ? `You've used today's pictures. More at ${at}.` : `Slow down a little. You can make another picture at ${at}.`;
    return <p className="quota" data-out="true" role="status">{text}</p>;
  }
  if (quota.limited?.code === 'quota_exceeded') {
    return <p className="quota" data-out="true" role="status">You&apos;ve used today&apos;s messages. More at {localTime(quota.limited.resetAt)}.</p>;
  }
  if (quota.limited?.code === 'rate_limited') {
    return <p className="quota" data-out="true" role="status">Slow down a little. You can send again at {localTime(quota.limited.resetAt)}.</p>;
  }
  if (quota.remainingToday === undefined) return null;
  return <p className="quota">{quota.remainingToday} {quota.remainingToday === 1 ? 'message' : 'messages'} left today</p>;
}
