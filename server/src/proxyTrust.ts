import { BlockList, isIP } from 'node:net';
import { normalizeIP } from '@fastify/rate-limit';

/**
 * Which proxy hops to believe when working out who a request came from.
 *
 * req.ip decides every per-IP rate limit, the visitor hashing and the security
 * log, so it must never come from a value the caller wrote. Railway's edge
 * appends the address that connected to it as the LAST X-Forwarded-For entry,
 * and everything to the left of that is whatever the client sent.
 *
 *   TRUST_PROXY=0          never trust the header (the server is exposed directly)
 *   TRUST_PROXY=<n>        trust n hops: 1 = Railway alone
 *   TRUST_PROXY=cloudflare Railway, and Cloudflare in front of it
 *   unset                  1 in production, 0 in development and tests
 *
 * Why "cloudflare" and not just 2: Cloudflare does not stop anyone connecting
 * to the Railway origin directly. With a plain hop count of 2, a request that
 * skips Cloudflare gets to choose req.ip by writing "anything, <real ip>" into
 * X-Forwarded-For, and every per-IP limit is bypassable again. So the extra hop
 * is trusted only when the address that reached Railway really is one of
 * Cloudflare's published ranges.
 */
export type ProxyMode = { kind: 'none' } | { kind: 'hops'; hops: number } | { kind: 'cloudflare' };

export function proxyModeFrom(value: string | undefined, nodeEnv: string | undefined): ProxyMode {
  const v = value?.trim().toLowerCase();
  if (v === undefined || v === '') return nodeEnv === 'production' ? { kind: 'hops', hops: 1 } : { kind: 'none' };
  if (v === 'cloudflare') return { kind: 'cloudflare' };
  if (/^\d+$/.test(v)) {
    const hops = Math.min(Number(v), 10);
    return hops === 0 ? { kind: 'none' } : { kind: 'hops', hops };
  }
  // Anything else is a typo. One hop is the value that is right for Railway and
  // cannot be abused; failing open to "trust everything" is how this broke once.
  return { kind: 'hops', hops: 1 };
}

// Published at https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6
// (checked September 2026). They change rarely; when they do, update this list.
export const CLOUDFLARE_V4 = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];
export const CLOUDFLARE_V6 = [
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
  '2a06:98c0::/29', '2c0f:f248::/32',
];

const cloudflare = new BlockList();
for (const cidr of CLOUDFLARE_V4) {
  const [net, bits] = cidr.split('/');
  cloudflare.addSubnet(net, Number(bits), 'ipv4');
}
for (const cidr of CLOUDFLARE_V6) {
  const [net, bits] = cidr.split('/');
  cloudflare.addSubnet(net, Number(bits), 'ipv6');
}

/** Is this address inside one of Cloudflare's published ranges? */
export function isCloudflareAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  const a = addr.trim().replace(/^::ffff:/i, '');
  const family = isIP(a);
  if (family === 4) return cloudflare.check(a, 'ipv4');
  if (family === 6) return cloudflare.check(a, 'ipv6');
  return false;
}

/**
 * The value for Fastify's trustProxy option.
 *
 * Fastify calls the function for each address from the socket inward: hop 0 is
 * the socket (Railway's proxy), hop 1 the last X-Forwarded-For entry, and so on.
 * req.ip is the first address that is NOT trusted.
 */
export function trustProxyFor(mode: ProxyMode): false | ((addr: string, hop: number) => boolean) {
  if (mode.kind === 'none') return false;
  if (mode.kind === 'hops') {
    const hops = mode.hops;
    return (_addr, hop) => hop < hops;
  }
  return (addr, hop) => hop === 0 || (hop === 1 && isCloudflareAddress(addr));
}

/**
 * Did this request really arrive through Cloudflare?
 *
 * Only then are Cloudflare's own headers (CF-IPCountry, CF-Connecting-IP)
 * anything more than text the caller chose to send.
 */
export function viaCloudflare(mode: ProxyMode, xForwardedFor: string | string[] | undefined): boolean {
  if (mode.kind !== 'cloudflare') return false;
  const header = Array.isArray(xForwardedFor) ? xForwardedFor.join(',') : xForwardedFor ?? '';
  const last = header.split(',').map((s) => s.trim()).filter(Boolean).pop();
  return isCloudflareAddress(last);
}

/**
 * The visitor's address as Cloudflare states it (CF-Connecting-IP), or
 * undefined when the header is missing or is not exactly one address.
 *
 * ONLY for a request that carried the right ORIGIN_SECRET. The secret is added
 * by this site's own Cloudflare zone and known to nobody else, so it proves the
 * request came through Cloudflare, and Cloudflare writes CF-Connecting-IP
 * itself over anything the caller put there. On any other request the header is
 * text a stranger typed, and believing it would hand every caller a fresh
 * address, and a fresh set of sign-in attempts, per request.
 *
 * Why X-Forwarded-For is not enough (found December 2026): the last entry is
 * meant to be the address that connected to Railway, a Cloudflare one. Railway
 * now puts an address of its own network there. That is not Cloudflare's, so
 * the walk stopped at it and everybody arriving by the same Railway machine was
 * one client: one shared set of sign-in attempts, one "visitor". Trusting that
 * hop blindly instead would let a caller who finds a path with one hop fewer
 * choose its own address, so the proof is the secret and not a count of hops.
 */
export function cloudflareClient(connectingIp: string | string[] | undefined): string | undefined {
  if (typeof connectingIp !== 'string') return undefined;
  const a = connectingIp.trim();
  return isIP(a) ? a : undefined;
}

/**
 * The "one client" an address stands for, for every per-address count.
 *
 * An IPv6 connection does not come from one address but from a block of them:
 * a home line or a cheap server is handed a whole /64, 18 quintillion
 * addresses, and can send each request from a new one. Counted address by
 * address, that made every per-address limit unlimited: 199 of 200 sign-in
 * attempts from one /64 got past a limit of 10 a minute, and one address
 * written five ways (2001:db8::99, 2001:0db8:0:0::99, ...) counted as five
 * people (audit round five; CVE-2026-15144 in @fastify/rate-limit before
 * 11.2.0). So an IPv6 address counts as its /64, written one way, and an
 * IPv4 address mapped into IPv6 counts as the IPv4 address.
 *
 * The rate limiter applies exactly this since 11.2.0; the view and share
 * counters and the security log use it too, so all of them agree on who one
 * visitor is.
 */
export function clientKey(ip: string | undefined): string {
  if (!ip) return '';
  try {
    return normalizeIP(ip.trim());
  } catch {
    return ip;
  }
}
