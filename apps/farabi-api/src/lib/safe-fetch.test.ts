import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import {
  createHttpsTransport,
  isPublicAddress,
  safeGet,
  type HttpTransport,
  type SafeGetOptions,
} from "./safe-fetch";

type Reply = { status?: number; headers?: Record<string, string>; chunks?: string[] };

/** Answers by URL and remembers what was asked. */
function fakeTransport(replies: Record<string, Reply>) {
  const asked: string[] = [];
  let discarded = 0;
  const transport: HttpTransport = async (url) => {
    asked.push(url.href);
    const reply = replies[url.href] ?? { status: 404 };
    return {
      status: reply.status ?? 200,
      headers: reply.headers ?? {},
      body: (async function* () {
        for (const chunk of reply.chunks ?? []) yield Buffer.from(chunk);
      })(),
      discard: () => {
        discarded += 1;
      },
    };
  };
  return { transport, asked, discarded: () => discarded };
}

const options = (more: Partial<SafeGetOptions> = {}): SafeGetOptions => ({
  isAllowedHost: (hostname) => ["good.example", "other.example"].includes(hostname),
  headers: {},
  maxBytes: 10,
  signal: AbortSignal.timeout(5000),
  ...more,
});

describe("isPublicAddress", () => {
  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::7f00:1",
    "fc00::1",
    "fd12::1",
    "fe80::1",
    "ff02::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "",
    "localhost",
  ])("refuses %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(["8.8.8.8", "172.32.0.1", "207.241.224.2", "2a00:1450:4017::1"])(
    "accepts %s",
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );
});

describe("safeGet", () => {
  it("returns the body and the plain content type", async () => {
    const { transport } = fakeTransport({
      "https://good.example/a": {
        headers: { "content-type": "Application/JSON; charset=utf-8" },
        chunks: ["ab", "cd"],
      },
    });
    const res = await safeGet(transport, "https://good.example/a", options());
    expect(res).toEqual({
      status: 200,
      contentType: "application/json",
      body: Buffer.from("abcd"),
    });
  });

  it.each([
    "http://good.example/",
    "https://evil.example/",
    "https://good.example.evil.example/",
    "https://good.example:8443/",
    "https://user:pass@good.example/",
    "https://127.0.0.1/",
    "https://[::1]/",
    "file:///etc/passwd",
  ])("does not even ask %s", async (url) => {
    const { transport, asked } = fakeTransport({});
    await expect(safeGet(transport, url, options())).rejects.toMatchObject({
      reason: "blocked",
    });
    expect(asked).toEqual([]);
  });

  it("refuses redirects unless they are allowed, and then checks every target", async () => {
    const { transport, asked } = fakeTransport({
      "https://good.example/a": { status: 302, headers: { location: "/b" } },
      "https://good.example/b": {
        status: 301,
        headers: { location: "https://other.example/c" },
      },
      "https://other.example/c": { chunks: ["ok"] },
      "https://good.example/out": {
        status: 302,
        headers: { location: "https://169.254.169.254/latest" },
      },
      "https://good.example/plain": {
        status: 302,
        headers: { location: "http://good.example/a" },
      },
      "https://good.example/nowhere": { status: 302 },
    });
    const get = (path: string, maxRedirects?: number) =>
      safeGet(transport, `https://good.example${path}`, options({ maxRedirects }));

    await expect(get("/a")).rejects.toMatchObject({ reason: "blocked" });
    await expect(get("/a", 1)).rejects.toMatchObject({ reason: "blocked" });
    expect((await get("/a", 2)).body.toString()).toBe("ok");
    for (const path of ["/out", "/plain", "/nowhere"]) {
      await expect(get(path, 3)).rejects.toMatchObject({ reason: "blocked" });
    }
    expect(asked.join()).not.toMatch(/169\.254|http:/);
  });

  it("stops at the size limit, announced or not", async () => {
    const { transport, discarded } = fakeTransport({
      "https://good.example/announced": { headers: { "content-length": "11" } },
      "https://good.example/silent": { chunks: ["123456", "789012", "x"] },
      "https://good.example/fits": { chunks: ["1234567890"] },
    });
    for (const path of ["announced", "silent"]) {
      await expect(
        safeGet(transport, `https://good.example/${path}`, options()),
      ).rejects.toMatchObject({ reason: "too_large" });
    }
    expect(discarded()).toBe(2);
    const res = await safeGet(transport, "https://good.example/fits", options());
    expect(res.body).toHaveLength(10);
  });
});

describe("createHttpsTransport", () => {
  it("never connects when an allowed name resolves to a private address", async () => {
    let connections = 0;
    const server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      for (const addresses of [
        [{ address: "127.0.0.1", family: 4 }],
        // One bad address among good ones is enough.
        [
          { address: "93.184.215.14", family: 4 },
          { address: "::1", family: 6 },
        ],
        [],
      ]) {
        const transport = createHttpsTransport((_name, cb) => cb(null, addresses));
        const url = `https://good.example:${(server.address() as AddressInfo).port}/`;
        await expect(
          transport(new URL(url), { headers: {}, signal: AbortSignal.timeout(5000) }),
        ).rejects.toMatchObject({ reason: "blocked" });
        await expect(
          safeGet(transport, "https://good.example/", options()),
        ).rejects.toMatchObject({ reason: "blocked" });
      }
      expect(connections).toBe(0);
    } finally {
      server.close();
    }
  });

  it("gives up in time when the name server does not answer", async () => {
    const transport = createHttpsTransport(() => undefined);
    const started = Date.now();
    await expect(
      safeGet(
        transport,
        "https://good.example/",
        options({ signal: AbortSignal.timeout(100) }),
      ),
    ).rejects.toMatchObject({ reason: "network" });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
