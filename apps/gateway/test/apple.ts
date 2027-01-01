import { execFileSync } from 'node:child_process';
import { createPrivateKey, X509Certificate, type KeyObject } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SignJWT } from 'jose';

// A made-up Apple: a root, a middle and a signing certificate with the two marks Apple puts in its own.

const MIDDLE_MARK = '1.2.840.113635.100.6.2.1';
const SIGNER_MARK = '1.2.840.113635.100.6.11.1';

export const makeApple = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'libertino-apple-'));
  const at = (name: string) => path.join(dir, name);
  const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'pipe' });
  const key = (name: string) => openssl('genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:P-256', '-out', at(`${name}.key`));
  const cert = (name: string, by: string, lines: string) => {
    key(name);
    writeFileSync(at(`${name}.ext`), lines);
    openssl('req', '-new', '-key', at(`${name}.key`), '-subj', `/CN=Test ${name}`, '-out', at(`${name}.csr`));
    openssl('x509', '-req', '-in', at(`${name}.csr`), '-CA', at(`${by}.pem`), '-CAkey', at(`${by}.key`), '-set_serial', String(name.length), '-days', '30', '-extfile', at(`${name}.ext`), '-out', at(`${name}.pem`));
  };
  key('root');
  openssl('req', '-x509', '-new', '-key', at('root.key'), '-subj', '/CN=Test root', '-days', '30', '-out', at('root.pem'));
  cert('middle', 'root', `basicConstraints=critical,CA:TRUE\n${MIDDLE_MARK}=DER:0500\n`);
  cert('signer', 'middle', `basicConstraints=CA:FALSE\n${SIGNER_MARK}=DER:0500\n`);
  const der = (name: string) => new X509Certificate(readFileSync(at(`${name}.pem`))).raw;
  const [root, chain] = [der('root'), ['signer', 'middle', 'root'].map((name) => der(name).toString('base64'))];
  const signer: KeyObject = createPrivateKey(readFileSync(at('signer.key')));
  rmSync(dir, { recursive: true });
  const sign = (payload: Record<string, unknown>) => new SignJWT({ signedDate: Date.now(), ...payload }).setProtectedHeader({ alg: 'ES256', x5c: chain }).sign(signer);
  return { root, sign };
};
