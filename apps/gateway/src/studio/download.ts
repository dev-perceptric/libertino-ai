import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { Readable } from 'node:stream';

// Fetches a file someone points at, such as a product photo on their shop. Only public https addresses: the address is
// checked at the moment of connecting, so a name can't point somewhere public first and at our own network after.

export class DownloadError extends Error {}

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');
// Of IPv6, only 2000::/3 is the public internet. 6to4 and Teredo can wrap a private IPv4 address.
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]] as const) blocked.addSubnet(net, bits, 'ipv6');

export const isPublicAddress = (address: string): boolean => {
  const version = isIP(address);
  if (version === 4) return !blocked.check(address, 'ipv4');
  return version === 6 && publicV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
};

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 60_000;
const REDIRECTS = [301, 302, 303, 307, 308];

type Lookup = NonNullable<Parameters<typeof request>[1]>['lookup'];
const publicLookup: Lookup = (host, options, callback) => {
  dnsLookup(host, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
    const bad = error ?? (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address)) ? new DownloadError('not a public address') : null);
    if (bad) return callback(bad, '', 0);
    if (options.all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
};

export type Download = (url: string) => Promise<Readable>;

const once = (url: URL): Promise<{ redirect: string } | { body: Readable }> =>
  new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    // A bare IP address skips the lookup, so it is checked here.
    if (url.protocol !== 'https:' || (url.port && url.port !== '443') || url.username || (isIP(host) && !isPublicAddress(host))) {
      reject(new DownloadError('only public https links work'));
      return;
    }
    const req = request(url, { lookup: publicLookup, headers: { Accept: 'image/*,video/*,audio/*', 'User-Agent': 'media-fetch' }, timeout: TIMEOUT_MS, agent: false }, (res) => {
      const status = res.statusCode ?? 0;
      if (REDIRECTS.includes(status) && res.headers.location) {
        res.destroy();
        resolve({ redirect: res.headers.location });
      } else if (status === 200) resolve({ body: res });
      else {
        res.destroy();
        reject(new DownloadError(`the link answered ${status}`));
      }
    });
    req.on('timeout', () => req.destroy(new DownloadError('the link took too long')));
    req.on('error', reject);
    req.end();
  });

export const downloadPublic: Download = async (link) => {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new DownloadError('not a link');
  }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const answer = await once(url);
    if ('body' in answer) return answer.body;
    url = new URL(answer.redirect, url);
  }
  throw new DownloadError('too many redirects');
};
