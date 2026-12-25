import { SEALED_CHECK_HEADER, SEALED_VOICE_MODEL, type SealedStatus } from '@libertino/contracts';
import type { RouterHTTPClient } from 'tinfoil';

// The seal. Before anything is sent, Tinfoil's kit checks cryptographic proof that the machine on the other end is a
// sealed enclave running the published code. Then every body is encrypted to that enclave's key, here in the browser.
// Requests travel through Libertino's gateway, which adds the API key and cannot open them.

const gateway = () => process.env.NEXT_PUBLIC_GATEWAY_URL ?? '';

// Browser tests have no enclave to talk to, so they send plain requests. Production builds never set this flag.
const FAKE_SEAL = process.env.NEXT_PUBLIC_E2E_FAKE_SEAL === '1';

export class SealFailedError extends Error {
  constructor(cause?: unknown) {
    super('the sealed hardware could not be verified', { cause });
    this.name = 'SealFailedError';
  }
}

type SealedClient = Pick<RouterHTTPClient, 'fetch' | 'baseURL'>;

const connect = async (): Promise<SealedClient> => {
  const base = `${gateway()}/sealed`;
  if (FAKE_SEAL) return { baseURL: `${base}/`, fetch: (input, init) => fetch(input, init) };
  const { RouterHTTPClient, attestationRelay, routerAttestationRelay } = await import('tinfoil');
  return RouterHTTPClient.create({
    transport: { kind: 'ehbp', proxyURL: base },
    fetchAttestation: attestationRelay(base),
    fetchRouterAttestation: routerAttestationRelay(base),
  });
};

let current: Promise<SealedClient> | null = null;

// One verified connection for the page. A failed one is dropped, so the next message tries again.
export const sealedClient = (): Promise<SealedClient> => {
  if (!current) {
    const attempt = connect().catch((error: unknown) => {
      if (current === attempt) current = null;
      throw new SealFailedError(error);
    });
    current = attempt;
  }
  return current;
};

const isAttestationError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { category?: unknown }).category === 'attestation';

const UNKNOWN_ENCLAVE = 403;

export type SealedCall = {
  path: 'v1/chat/completions' | 'v1/audio/transcriptions';
  model: string;
  body: BodyInit;
  json?: boolean;
  check?: boolean;
  accessToken: string;
  signal?: AbortSignal;
};

export const sealedFetch = async ({ path, model, body, json = true, check = false, accessToken, signal }: SealedCall): Promise<Response> => {
  const client = await sealedClient();
  try {
    const res = await client.fetch(new URL(path, client.baseURL).toString(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'X-Tinfoil-Model': model,
        ...(json ? { 'Content-Type': 'application/json' } : {}),
        ...(check ? { [SEALED_CHECK_HEADER]: '1' } : {}),
      },
      body,
      signal,
    });
    // The gateway no longer knows this router (they are replaced now and then), so find a new one next time.
    if (res.status === UNKNOWN_ENCLAVE && (await res.clone().text()).includes('unknown_enclave')) {
      current = null;
      throw new SealFailedError();
    }
    return res;
  } catch (error) {
    if (!isAttestationError(error)) throw error;
    current = null;
    throw new SealFailedError(error);
  }
};

// Throws when the gateway doesn't answer. Guessing "not sealed" here would send a sealed chat in the open.
export const sealedStatus = async (): Promise<SealedStatus> => {
  const res = await fetch(`${gateway()}/sealed/status`);
  if (!res.ok) throw new Error(`status ${res.status}`);
  return (await res.json()) as SealedStatus;
};

export const voiceForm = (audio: Blob): FormData => {
  const extension = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' }[audio.type.split(';')[0]];
  const form = new FormData();
  form.append('file', audio, `voice.${extension ?? 'webm'}`);
  form.append('model', SEALED_VOICE_MODEL);
  return form;
};
