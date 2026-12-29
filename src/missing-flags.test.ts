// The SDK tells FlagCore which flags are missing, and the application never notices.
import { beforeEach, describe, expect, it } from "vitest";
import { ADDRESS, codes, create, flag, KEY, nextCheck, ok, offline, refusal, server, useTestServer, wait } from "./test-server";

useTestServer();

/** What FlagCore answers to a list of missing flags. */
let answer: () => Promise<Response>;
beforeEach(() => {
  answer = async () => new Response(null, { status: 204 });
  server.mockImplementation(async (url) => (url.endsWith("/missing-flags") ? answer() : ok({ known: flag(true) })));
});
const requests = () => server.mock.calls.filter(([url]) => url.endsWith("/missing-flags"));
const lists = () => requests().map(([, init]) => (JSON.parse(String(init.body)).flags as { key: string; type: string }[]).map(({ key, type }) => `${key} ${type}`));
const HOUR = 3_600_000;

describe("flags that don't exist yet", () => {
  it("names them together, each once, with the type that the code expects", async () => {
    const client = create();
    for (let time = 0; time < 3; time++) {
      await client.isEnabled("free-dessert", "user-1");
      await client.getString("banner", "user-2", "Hi");
      await client.getNumber("limit", null, 5);
      await client.getJson("theme", null, {});
      await client.isEnabled("known", "user-1");
      await wait(1_000);
    }
    expect(lists()).toEqual([["free-dessert boolean", "banner string", "limit number", "theme json"]]);
    const [url, init] = requests()[0]!;
    expect([url, init.method, init.headers, init.redirect]).toEqual([`${ADDRESS}/api/v1/missing-flags`, "POST", { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, "manual"]);
    // User IDs and fallbacks stay in the application.
    expect(init.body).toBe('{"flags":[{"key":"free-dessert","type":"boolean"},{"key":"banner","type":"string"},{"key":"limit","type":"number"},{"key":"theme","type":"json"}]}');
  });

  it("a check never waits for it", async () => {
    answer = () => new Promise(() => {});
    const client = create();
    await client.ready();
    const before = Date.now();
    expect([await client.isEnabled("new"), await client.isEnabled("new", null, true), Date.now() - before]).toEqual([false, true, 0]);
  });

  it("names a flag again every day while it's missing, because FlagCore forgets it after a week", async () => {
    // The longest interval, because 26 hours with a check every 10 seconds were too much for a busy computer.
    const client = create({ maxStaleMs: 7 * 24 * HOUR, refreshIntervalMs: 5 * 60_000 });
    for (let hour = 0; hour < 26; hour++) {
      await client.isEnabled("new");
      await wait(HOUR);
    }
    expect(lists()).toEqual([["new boolean"], ["new boolean"]]);
  });

  it.each([
    ["no connection", offline],
    ["an older FlagCore", async () => new Response("{}", { status: 404 })],
    ["a refused key", async () => refusal()],
  ])("%s: tries again after a minute, and reports nothing more", async (_name, reply) => {
    answer = reply;
    const client = create();
    for (let second = 0; second < 59; second++) {
      await client.isEnabled("new");
      await wait(1_000);
    }
    expect(lists()).toHaveLength(1);
    answer = async () => new Response(null, { status: 204 });
    await wait(2_000);
    await client.isEnabled("new");
    await wait(1_000);
    expect(lists()).toEqual([["new boolean"], ["new boolean"]]);
    expect(codes()).toEqual(["FLAG_NOT_FOUND"]);
  });

  it("sends nothing that can't be a flag, and at most 100 different ones", async () => {
    const client = create();
    for (const key of ["Not A Key", "maria@example.com", ""]) await client.isEnabled(key);
    await wait(1_000);
    expect(lists()).toEqual([]);
    for (let visitor = 0; visitor < 250; visitor++) await client.isEnabled(`offer-${visitor}`);
    await wait(1_000);
    expect(lists().map((list) => list.length)).toEqual([100]);
  });

  it("sends nothing before the first settings, without a key, or after close", async () => {
    server.mockImplementation(offline);
    const early = create();
    await early.isEnabled("new");
    await create({ sdkKey: undefined }).isEnabled("new");
    await nextCheck();
    server.mockImplementation(async () => ok({}));
    const closed = create();
    await closed.ready();
    closed.close();
    await closed.isEnabled("new");
    await wait(1_000);
    expect(requests()).toEqual([]);
  });

  it("still sends what was found just before close", async () => {
    const client = create();
    await client.isEnabled("new");
    client.close();
    await wait(1_000);
    expect(lists()).toEqual([["new boolean"]]);
  });
});
