export type QuotaState = { remainingToday?: number; limited?: { code: 'quota_exceeded' | 'rate_limited'; resetAt: string } };

const localTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function QuotaBanner({ quota }: { quota: QuotaState }) {
  if (quota.limited?.code === 'quota_exceeded') {
    return <p className="quota" data-out="true" role="status">You&apos;ve used today&apos;s messages. More at {localTime(quota.limited.resetAt)}.</p>;
  }
  if (quota.limited?.code === 'rate_limited') {
    return <p className="quota" data-out="true" role="status">Slow down a little. You can send again at {localTime(quota.limited.resetAt)}.</p>;
  }
  if (quota.remainingToday === undefined) return null;
  return <p className="quota">{quota.remainingToday} {quota.remainingToday === 1 ? 'message' : 'messages'} left today</p>;
}
