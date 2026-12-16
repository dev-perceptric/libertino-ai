import { createSseParser, type ChatRequest, type ErrorCode, type SseEvent } from '@libertino/contracts';

const KNOWN_CODES: ErrorCode[] = ['unauthorized', 'invalid_request', 'plan_required', 'quota_exceeded', 'rate_limited', 'safety_unavailable', 'provider_failed'];

const readError = async (res: Response): Promise<{ code: ErrorCode; resetAt?: string }> => {
  try {
    const body = (await res.json()) as { error?: string; resetAt?: string };
    const code = KNOWN_CODES.find((c) => c === body.error) ?? 'provider_failed';
    return body.resetAt ? { code, resetAt: body.resetAt } : { code };
  } catch {
    return { code: 'provider_failed' };
  }
};

// Rejects as soon as the signal aborts, whether or not the underlying request notices.
const untilAborted = (signal: AbortSignal): Promise<never> =>
  new Promise((_, reject) => {
    const fail = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) fail();
    else signal.addEventListener('abort', fail, { once: true });
  });

export const streamChat = async (
  req: ChatRequest,
  accessToken: string,
  onEvent: (e: SseEvent) => void,
  signal: AbortSignal,
  // Called when the gateway refuses the login, before the page goes to /login.
  signOut: () => Promise<void> = async () => {},
): Promise<void> => {
  const aborted = untilAborted(signal);
  aborted.catch(() => {});
  const res = await Promise.race([aborted, fetch(`${process.env.NEXT_PUBLIC_GATEWAY_URL}/v1/chat`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  })]);

  if (res.status === 401) {
    await signOut();
    // A full page load drops all in-memory chat state after sign-out, on purpose.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    location.assign('/login');
    return;
  }
  if (res.status !== 200 || !res.body) {
    onEvent({ type: 'error', ...(await readError(res)) });
    return;
  }

  const parser = createSseParser(onEvent);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  signal.addEventListener('abort', () => void reader.cancel().catch(() => {}), { once: true });
  for (;;) {
    const { value, done } = await Promise.race([aborted, reader.read()]);
    if (done) break;
    parser.push(value);
  }
};
