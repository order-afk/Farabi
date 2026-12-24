import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/**
 * GET requests to a few known HTTPS hosts, for data that comes from the internet. Everything that
 * leaves the server on behalf of a user goes through here, so that no input can make the server
 * talk to the school network or to a host nobody chose.
 */

export type OutboundFailure =
  /** The address, a redirect or the resolved IP is not allowed. */
  | "blocked"
  /** No connection, no DNS or no time left. */
  | "network"
  | "too_large";

export class OutboundRequestError extends Error {
  constructor(readonly reason: OutboundFailure) {
    super(`Outbound request failed: ${reason}`);
    this.name = "OutboundRequestError";
  }
}

export interface TransportResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: AsyncIterable<Uint8Array>;
  /** Closes the connection without reading the rest. */
  discard: () => void;
}

/** Sends one request, without following redirects. Tests replace it. */
export type HttpTransport = (
  url: URL,
  options: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<TransportResponse>;

export interface SafeGetOptions {
  isAllowedHost: (hostname: string) => boolean;
  headers: Record<string, string>;
  maxBytes: number;
  /** Limits the whole exchange: DNS, redirects and the body. */
  signal: AbortSignal;
  /** Redirects are refused unless this says how many may be followed; each target is checked. */
  maxRedirects?: number;
}

export interface SafeResponse {
  status: number;
  contentType: string;
  body: Buffer;
}

const privateIpv4 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  privateIpv4.addSubnet(network, prefix, "ipv4");
}

// Public IPv6 addresses all lie in 2000::/3; ::1, fc00::/7, fe80::/10 and mapped IPv4 do not.
const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");
// Documentation, and tunnels that carry an IPv4 address inside.
const specialIpv6 = new BlockList();
specialIpv6.addSubnet("2001:db8::", 32, "ipv6");
specialIpv6.addSubnet("2001::", 32, "ipv6");
specialIpv6.addSubnet("2002::", 16, "ipv6");

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !privateIpv4.check(address, "ipv4");
    case 6:
      return (
        globalIpv6.check(address, "ipv6") && !specialIpv6.check(address, "ipv6")
      );
    default:
      return false;
  }
}

type ResolveAll = (
  hostname: string,
  callback: (err: Error | null, addresses: LookupAddress[]) => void,
) => void;

const resolveAll: ResolveAll = (hostname, callback) => {
  dnsLookup(hostname, { all: true }, callback);
};

/**
 * Name resolution that refuses private addresses. The connection uses the very addresses checked
 * here, so a name cannot resolve to something else in between (DNS rebinding).
 */
function createPublicOnlyLookup(resolve: ResolveAll): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, (err, addresses) => {
      if (err) {
        callback(err, "", 0);
        return;
      }
      const [first] = addresses;
      if (!first || !addresses.every(({ address }) => isPublicAddress(address))) {
        callback(new OutboundRequestError("blocked"), "", 0);
        return;
      }
      if (options.all) {
        callback(null, addresses);
      } else {
        callback(null, first.address, first.family);
      }
    });
  };
}

export function createHttpsTransport(
  resolve: ResolveAll = resolveAll,
): HttpTransport {
  const lookup = createPublicOnlyLookup(resolve);
  return (url, { headers, signal }) =>
    new Promise((done, fail) => {
      // `agent: false`: never reuses a connection that something else has opened.
      const req = request(url, { agent: false, headers, lookup, signal }, (res) => {
        done({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: res,
          discard: () => res.destroy(),
        });
      });
      req.on("error", fail);
      req.end();
    });
}

function isAllowedUrl(url: URL, isAllowedHost: SafeGetOptions["isAllowedHost"]) {
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    isAllowedHost(url.hostname)
  );
}

function headerValue(response: TransportResponse, name: string): string {
  const value = response.headers[name];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

async function readBody(
  response: TransportResponse,
  maxBytes: number,
): Promise<Buffer> {
  if (Number(headerValue(response, "content-length")) > maxBytes) {
    response.discard();
    throw new OutboundRequestError("too_large");
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      response.discard();
      throw new OutboundRequestError("too_large");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

/** Resolves for every HTTP status; the body is read for 200 only. Fails with OutboundRequestError. */
export async function safeGet(
  transport: HttpTransport,
  initialUrl: string,
  options: SafeGetOptions,
): Promise<SafeResponse> {
  try {
    let url = new URL(initialUrl);
    for (let redirects = 0; ; redirects += 1) {
      if (!isAllowedUrl(url, options.isAllowedHost)) {
        throw new OutboundRequestError("blocked");
      }
      const response = await transport(url, {
        // Uncompressed, so that maxBytes limits what ends up in memory.
        headers: { ...options.headers, "accept-encoding": "identity" },
        signal: options.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        response.discard();
        const location = headerValue(response, "location");
        if (!URL.canParse(location, url) || redirects >= (options.maxRedirects ?? 0)) {
          throw new OutboundRequestError("blocked");
        }
        url = new URL(location, url);
        continue;
      }
      if (response.status !== 200) {
        response.discard();
        return { status: response.status, contentType: "", body: Buffer.alloc(0) };
      }
      return {
        status: 200,
        contentType: headerValue(response, "content-type")
          .split(";")[0]!
          .trim()
          .toLowerCase(),
        body: await readBody(response, options.maxBytes),
      };
    }
  } catch (err) {
    throw err instanceof OutboundRequestError
      ? err
      : new OutboundRequestError("network");
  }
}
