/** Requests to addresses people type in. They must never reach our own network. */
import { ProviderError } from '@pentacrm/connector-sdk';
import { lookup } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const closed = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  closed.addSubnet(net, bits, 'ipv4');
// Addresses that carry an IPv4 address inside, and those kept for documentation.
for (const [net, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  closed.addSubnet(net, bits, 'ipv6');
const open = new BlockList();
open.addSubnet('2000::', 3, 'ipv6');

export const isPublicAddress = (address: string): boolean =>
  isIP(address) === 4
    ? !closed.check(address, 'ipv4')
    : isIP(address) === 6 && open.check(address, 'ipv6') && !closed.check(address, 'ipv6');

/** For a form: catches what is certainly wrong. Names are checked again when they are looked up. */
export function isPublicHttps(address: string): boolean {
  const url = URL.canParse(address) ? new URL(address) : null;
  if (url?.protocol !== 'https:' || url.username || url.password) return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return isIP(host) ? isPublicAddress(host) : host.includes('.');
}

/** The connection uses the very address that was checked, so a name cannot change in between. */
const publicLookup: LookupFunction = (hostname, options, done) =>
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    const [first] = addresses ?? [];
    if (error || !first) return done(error ?? new Error('not found'), '', 0);
    if (!addresses.every((a) => isPublicAddress(a.address))) return done(new Error('PRIVATE'), '', 0);
    if (options.all) return done(null, addresses);
    done(null, first.address, first.family);
  });

export type PostPublic = (url: string, body: unknown, headers: Record<string, string>) => Promise<number>;

/** Sends JSON and returns the status. The answer itself is not read, and a redirect is not followed. */
export const postPublic: PostPublic = async (url, body, headers) => {
  if (!isPublicHttps(url)) throw new ProviderError('rejected', 'The address must be a public https:// address');
  const { hostname } = new URL(url);
  const status = await new Promise<number>((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'POST',
        lookup: publicLookup,
        signal: AbortSignal.timeout(10_000),
        headers: { ...headers, 'content-type': 'application/json', 'user-agent': 'PentaCRM' },
      },
      (res) => {
        resolve(res.statusCode ?? 0);
        res.destroy();
      },
    );
    req.on('error', (error) =>
      reject(
        error.message === 'PRIVATE'
          ? new ProviderError('rejected', `${hostname} is not a public address`)
          : new ProviderError('temporary', `${hostname} could not be reached`),
      ),
    );
    req.end(JSON.stringify(body));
  });
  if (status >= 200 && status < 300) return status;
  const again = status === 408 || status === 429 || status >= 500;
  throw new ProviderError(again ? 'temporary' : 'rejected', `${hostname} answered with status ${status}`, { status });
};
