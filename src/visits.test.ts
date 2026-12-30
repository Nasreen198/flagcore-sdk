// The live log by itself. Real servers answer real requests here, and only FlagCore is played by the test.
import { createServer, request, type IncomingHttpHeaders, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createFlagCoreClient, type FlagCoreClient, type FlagCoreError } from "./index";
import { ADDRESS, flag, KEY, ok } from "./test-server";

const test = { id: "3f0c2b1e-0000-4000-8000-000000000000", secret: "s".repeat(43), userIds: ["user-1", "Zoë 7"], flags: { "new-menu": "New menu", limit: "Limit" } };
const own = { "user-1": true, "Zoë 7": true };
const FLAGS = { "new-menu": flag(true, { rolloutBasisPoints: 0, overrides: own }), other: flag(true), limit: { ...flag(true), type: "number", onValue: 2, offValue: 1 } };

let errors: FlagCoreError[];
let client: FlagCoreClient;
let server: Server | undefined;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ...JSON.parse(await ok(FLAGS).text()), test }), { headers: { etag: '"1"' } }));
  errors = [];
  client = createFlagCoreClient({ sdkKey: KEY, baseUrl: ADDRESS, liveLog: true, onError: (error) => void errors.push(error) });
});
afterEach(async () => {
  client.close();
  vi.unstubAllGlobals();
  server?.closeAllConnections();
  await new Promise((done) => (server ? server.close(done) : done(undefined)));
  server = undefined;
});

/** One request of a browser to an application that answers like this. */
async function open(answer: RequestListener, { method = "GET", headers = {} }: { method?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; headers: IncomingHttpHeaders; text: string }> {
  server = createServer(answer);
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return new Promise((done, failed) => {
    request({ port, host: "127.0.0.1", method, headers: { accept: "text/html,*/*", "accept-encoding": "gzip", ...headers } }, async (reply) => {
      const parts: Buffer[] = [];
      for await (const part of reply) parts.push(part as Buffer);
      done({ status: reply.statusCode!, headers: reply.headers, text: Buffer.concat(parts).toString() });
    }).on("error", failed).end();
  });
}
const PAGE = '<!doctype html><html lang="en"><head data-x="1"><title>Zoë\'s café</title></head><body><header>Menu</header></body></html>';
const HTML = { "content-type": "text/html; charset=utf-8" };
/** The page without what the SDK added, and what it added. */
function apart(text: string): { page: string; added: string } {
  const added = /(?<=<head data-x="1">).*?<script async src="[^"]+"><\/script>/s.exec(text)?.[0] ?? "";
  return { page: text.replace(added, () => ""), added };
}
const settingsOf = (added: string) => JSON.parse(/\}\)\((\{.*?\})\)<\/script>/s.exec(added)![1]!);
const readHeader = (headers: IncomingHttpHeaders) => (headers["flagcore-test"] ? JSON.parse(Buffer.from(String(headers["flagcore-test"]), "base64url").toString()) : undefined);
const check = (user: string | null, key = "new-menu") => client.isEnabled(key, user);

it("puts the script into the page of a test user, with the flags that the page asked for", async () => {
  const { status, headers, text } = await open(async (_request, response) => {
    await check("user-1");
    await check("user-1", "other"); // Isn't in the test.
    response.writeHead(200, { ...HTML, "Content-Length": Buffer.byteLength(PAGE), ETag: '"page"' }).end(PAGE);
  });
  const { page, added } = apart(text);
  expect([status, page]).toEqual([200, PAGE]);
  expect(settingsOf(added)).toMatchObject({ address: `${ADDRESS}/api/v1`, flags: { "new-menu": "New menu", limit: "Limit" }, open: ["new-menu"] });
  // A stored copy would still have the script after the test.
  expect([headers.etag, headers["cache-control"]]).toEqual([undefined, "no-store"]);
  for (const secret of [test.secret, KEY]) expect(text).not.toContain(secret);
  expect(errors).toEqual([]);
});

const letters = [...Buffer.from(PAGE)].map((_, at, all) => Buffer.from([all[at]!]));
it.each<[string, RequestListener]>([
  ["one text", (_, response) => void response.setHeader("content-type", "text/html").end(PAGE)],
  ["single bytes, also in the middle of a letter", (_, response) => {
    response.writeHead(200, "Fine", HTML);
    for (const letter of letters) response.write(letter);
    response.end();
  }],
  ["other encodings and callbacks", (_, response) => {
    response.writeHead(200, HTML);
    response.write(Buffer.from(PAGE.slice(0, 20)).toString("base64"), "base64", () => response.write(PAGE.slice(20, 60), () => response.end(PAGE.slice(60), "utf8", () => {})));
  }],
  ["headers as a list, with two cookies", (_, response) => void response.writeHead(200, ["Content-Type", "text/html", "Set-Cookie", "a=1", "Set-Cookie", "b=2"]).end(PAGE)],
])("whatever way the page is sent: %s", async (name, send) => {
  const { headers, text } = await open(async (asked, response) => {
    await check("Zoë 7");
    send(asked, response);
  });
  const { page, added } = apart(text);
  expect([page, settingsOf(added).open]).toEqual([PAGE, ["new-menu"]]);
  if (name.includes("cookies")) expect(headers["set-cookie"]).toEqual(["a=1", "b=2"]);
});

it.each<[string, () => Promise<unknown>]>([
  ["nobody is signed in", () => check(null)],
  ["the user isn't in the test", () => check("user-2")],
  ["only other flags were asked for", () => check("user-1", "other")],
  ["the page is about several users", () => Promise.all([check("user-1"), check("user-2")])],
  ["nothing was asked", async () => {}],
  ["the application adds the script itself", async () => [await check("user-1"), await client.testScript("user-1")]],
])("leaves the answer alone when %s", async (_name, asks) => {
  const { headers, text } = await open(async (_request, response) => {
    await asks();
    response.writeHead(200, { ...HTML, "Content-Length": Buffer.byteLength(PAGE), ETag: '"page"' }).end(PAGE);
  });
  expect([text, headers.etag, headers["content-length"], headers["flagcore-test"]]).toEqual([PAGE, '"page"', String(Buffer.byteLength(PAGE)), undefined]);
});

it("changes nothing that isn't a readable page", async () => {
  const packed = gzipSync(PAGE);
  const answers: [Record<string, string>, string | Buffer][] = [
    [{ ...HTML, "content-encoding": "gzip" }, packed],
    [{ "content-type": "text/html; charset=utf-16le" }, Buffer.from(PAGE, "utf16le")],
    [HTML, "<header>Only a part of a page</header>"],
  ];
  for (const [headers, body] of answers) {
    const { text } = await open(async (_request, response) => {
      await check("user-1");
      response.writeHead(200, headers).end(body);
    });
    expect(text).toBe(Buffer.from(body as string).toString());
    server!.closeAllConnections();
  }
});

it("asks for a fresh page that isn't compressed, but only for test users and pages", async () => {
  const conditions = { "if-none-match": '"page"', "if-modified-since": "Tue, 29 Dec 2026 10:00:00 GMT" };
  const left = async (user: string, headers: Record<string, string> = {}) =>
    JSON.parse(
      (
        await open(
          async (asked, response) => {
            await check(user);
            response.setHeader("content-type", "text/plain").end(JSON.stringify(Object.keys(conditions).concat("accept-encoding").filter((name) => name in asked.headers)));
          },
          { headers: { ...conditions, ...headers } },
        )
      ).text,
    );
  expect(await left("user-1")).toEqual([]);
  expect(await left("user-2")).toHaveLength(3);
  expect(await left("user-1", { accept: "application/json" })).toHaveLength(3);
});

it("a website that is separate from its server gets a header, with nothing but the flags of this answer", async () => {
  const answer = (more: Record<string, string>): RequestListener => async (_request, response) => {
    await check("Zoë 7");
    response.writeHead(200, { "content-type": "application/json", "access-control-expose-headers": "etag", ...more }).end("{}");
  };
  const { headers, text } = await open(answer({}), { headers: { origin: "https://shop.example" } });
  expect(text).toBe("{}");
  expect(readHeader(headers)).toMatchObject({ flags: { "new-menu": "New menu" }, open: ["new-menu"] });
  expect(headers["access-control-expose-headers"]).toBe("etag, flagcore-test");
  // Such an answer is stored for everyone.
  expect(readHeader((await open(answer({ "cache-control": "public, max-age=60" }))).headers)).toBeUndefined();
});

it("testHeaders is the same for servers without Node.js' HTTP server", async () => {
  expect(await Promise.all([client.testHeaders("user-2", ["new-menu"]), client.testHeaders(null, ["new-menu"]), client.testHeaders("user-1", ["other"])])).toEqual([{}, {}, {}]);
  const headers = await client.testHeaders("user-1", ["new-menu"]);
  expect(readHeader(headers)).toMatchObject({ address: `${ADDRESS}/api/v1`, open: ["new-menu"] });
  expect(headers["access-control-expose-headers"]).toBe("flagcore-test");
});

it("uses the nonce of the page's policy, and says once when the policy leaves FlagCore out", async () => {
  const visit = async (policy: string) => {
    const { text } = await open(async (_request, response) => {
      await check("user-1");
      response.writeHead(200, { ...HTML, "content-security-policy": policy }).end(PAGE);
    });
    return text;
  };
  expect((await visit(`script-src 'nonce-aB3+/=' ${ADDRESS}; connect-src 'self' ${ADDRESS}`)).match(/<script nonce="aB3\+\/="/g)).toHaveLength(2);
  await visit("frame-ancestors 'none'");
  expect(errors).toEqual([]);
  await visit("default-src 'self'");
  await visit("default-src 'self'");
  expect(errors.map(({ code, message }) => [code, message.includes(`Allow ${ADDRESS} in script-src and connect-src.`)])).toEqual([["PAGE_POLICY", true]]);
});

it("does nothing without the option", async () => {
  client.close();
  client = createFlagCoreClient({ sdkKey: KEY, baseUrl: ADDRESS });
  const { text } = await open(async (_request, response) => {
    await check("user-1");
    response.writeHead(200, HTML).end(PAGE);
  });
  expect(text).toBe(PAGE);
});
