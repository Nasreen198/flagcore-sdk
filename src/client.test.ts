import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFlagCoreClient, type FlagCoreClient, type FlagCoreError } from "./index";
import { ADDRESS, codes, create, errors, flag, KEY, nextCheck, ok, offline, refusal, sentEtag, server, useTestServer, wait } from "./test-server";

useTestServer();

describe("loading", () => {
  it("asks once for checks made together, and answers later ones from memory", async () => {
    server.mockImplementation(async () => ok({ a: flag(true), b: flag(false) }));
    const client = create();
    expect(server).not.toHaveBeenCalled();
    expect(await Promise.all([client.isEnabled("a", "user-1"), client.isEnabled("b"), client.ready()])).toEqual([true, false, true]);
    expect(await client.isEnabled("a")).toBe(true);
    expect(server).toHaveBeenCalledTimes(1);
    const [url, init] = server.mock.calls[0]!;
    expect([url, init.headers, init.redirect, init.cache]).toEqual([`${ADDRESS}/api/v1/config`, { Authorization: `Bearer ${KEY}` }, "manual", "no-store"]);
    // User IDs stay in the app.
    expect(JSON.stringify(server.mock.calls)).not.toContain("user-1");
  });

  it("follows a change at the next check, without a restart", async () => {
    server.mockResolvedValueOnce(ok({ a: flag(false) }, 1)).mockResolvedValueOnce(ok({ a: flag(true) }, 2)).mockResolvedValueOnce(ok({ a: flag(false) }, 3));
    const client = create();
    const seen = [await client.isEnabled("a")];
    for (let check = 0; check < 2; check++) {
      await nextCheck();
      seen.push(await client.isEnabled("a"));
    }
    expect(seen).toEqual([false, true, false]);
  });

  it("sends the last ETag, and keeps its settings after a 304", async () => {
    server.mockResolvedValueOnce(ok({ a: flag(true) }, 7)).mockImplementation(async () => new Response(null, { status: 304 }));
    const client = create();
    await client.ready();
    await nextCheck();
    expect(sentEtag(1)).toBe('"7"');
    expect([await client.isEnabled("a"), errors]).toEqual([true, []]);
  });

  it("stops asking after close, and still answers", async () => {
    server.mockImplementation(async () => ok({ a: flag(true) }));
    const client = create();
    await client.ready();
    client.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([await client.isEnabled("a"), server.mock.calls.length]).toEqual([true, 1]);
  });

  it("never asks when it was closed before the first check", async () => {
    const client = create();
    client.close();
    expect([await client.ready(), await client.isEnabled("a"), server.mock.calls.length]).toEqual([false, false, 0]);
  });
});

describe("when something goes wrong", () => {
  const timeout = () => Promise.reject(new DOMException("too slow", "TimeoutError"));
  const broken = [
    ["no connection", "NETWORK", offline],
    ["no answer in time", "TIMEOUT", timeout],
    ["403", "SERVER", async () => new Response("{}", { status: 403 })],
    ["404", "SERVER", async () => new Response("{}", { status: 404 })],
    ["429", "SERVER", async () => new Response("{}", { status: 429 })],
    ["503", "SERVER", async () => new Response("{}", { status: 503 })],
    ["a redirect", "SERVER", async () => new Response(null, { status: 302 })],
    ["a 401 that isn't from FlagCore", "SERVER", async () => new Response("<h1>Sign in</h1>", { status: 401 })],
    ["a web page instead of settings", "INVALID_RESPONSE", async () => new Response("<h1>Hello</h1>")],
    ["one flag with a wrong value", "INVALID_RESPONSE", async () => ok({ a: flag(false), b: flag(true, { onValue: "yes" }) }, 2)],
    ["one override with a wrong value", "INVALID_RESPONSE", async () => ok({ a: flag(false), b: flag(true, { overrides: { "user-1": "no" } }) }, 2)],
    ["a flag without its overrides", "INVALID_RESPONSE", async () => ok({ a: flag(false, { overrides: undefined }) }, 2)],
    ["an unknown type", "INVALID_RESPONSE", async () => ok({ a: flag(false, { type: "date" }) }, 2)],
  ] as const;

  it.each(broken)("%s: keeps the last settings and reports it once", async (_name, code, reply) => {
    server.mockResolvedValueOnce(ok({ a: flag(true) }, 1)).mockImplementation(reply);
    const client = create();
    await client.ready();
    await nextCheck();
    await nextCheck();
    expect([await client.isEnabled("a"), codes()]).toEqual([true, [code]]);
    // The old ETag stays with the old settings.
    expect(sentEtag(2)).toBe('"1"');
    server.mockImplementation(async () => ok({ a: flag(false) }, 3));
    await nextCheck();
    expect(await client.isEnabled("a")).toBe(false);
  });

  it.each(broken)("%s at the start: gives the fallback, then recovers by itself", async (_name, code, reply) => {
    server.mockImplementationOnce(reply).mockImplementation(async () => ok({ a: flag(true) }));
    const client = create();
    expect([await client.ready(), await client.isEnabled("a"), await client.isEnabled("a", null, true), codes()]).toEqual([false, false, true, [code]]);
    expect(server).toHaveBeenCalledTimes(1);
    await nextCheck();
    expect(await client.isEnabled("a")).toBe(true);
  });

  it("gives up after 3 seconds", async () => {
    server.mockImplementation((_url, { signal }) => new Promise((_resolve, reject) => signal!.addEventListener("abort", () => reject(signal!.reason))));
    vi.useRealTimers();
    const startedAt = performance.now();
    expect(await create().isEnabled("a")).toBe(false);
    expect(performance.now() - startedAt).toBeGreaterThan(2_900);
    expect(performance.now() - startedAt).toBeLessThan(4_500);
    expect(codes()).toEqual(["TIMEOUT"]);
  }, 10_000);

  it.each(["SDK_KEY_INVALID", "SDK_KEY_REVOKED"])("%s: clears the settings", async (code) => {
    server.mockResolvedValueOnce(ok({ a: flag(true) })).mockImplementation(async () => refusal(code));
    const client = create();
    await client.ready();
    await nextCheck();
    expect([await client.isEnabled("a"), await client.ready(), codes()]).toEqual([false, false, ["KEY_REJECTED"]]);
    await wait(300_000);
    expect([server.mock.calls.length, sentEtag(2)]).toEqual([3, undefined]);
  });

  it.each([
    ["no key", { sdkKey: undefined }], ["an empty key", { sdkKey: "" }], ["a shortened key", { sdkKey: "fc_dev_abc…" }], ["a key with a line break", { sdkKey: `${KEY}\n` }], ["no address", { baseUrl: undefined }], ["not an address", { baseUrl: "flags" }],
    ["http on the internet", { baseUrl: "http://flags.example.com" }], ["a lookalike of localhost", { baseUrl: "http://localhost.example.com" }],
  ])("%s: never connects, and says so once", async (_name, options) => {
    const client = create(options);
    expect([await client.isEnabled("a"), await client.isEnabled("a", "x", true), await client.ready()]).toEqual([false, true, false]);
    expect([server.mock.calls.length, codes()]).toEqual([0, ["INVALID_OPTION"]]);
  });

  it.each(["http://localhost:3000", "http://127.0.0.1:3000/", "http://[::1]:3000"])("allows %s", async (baseUrl) => {
    server.mockImplementation(async () => ok({}));
    expect(await create({ baseUrl }).ready()).toBe(true);
    expect(server.mock.calls[0]![0]).toBe(`${baseUrl.replace(/\/$/, "")}/api/v1/config`);
  });
});

describe("inside the application", () => {
  it("works without any options", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await createFlagCoreClient(undefined as never).isEnabled("a")).toBe(false);
    expect(warn.mock.calls).toEqual([["[flagcore] INVALID_OPTION: sdkKey is missing. Every check returns its fallback."]]);
    warn.mockRestore();
  });

  it.each(["console.warn", true, { warn() {} }])("prints the problems when onError isn't a function: %s", async (onError) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await create({ sdkKey: "", onError }).ready();
    expect(warn.mock.calls).toEqual([["[flagcore] INVALID_OPTION: sdkKey is missing. Every check returns its fallback."]]);
    warn.mockRestore();
  });

  it("works where a timer is only a number, as in a browser-like test environment", async () => {
    server.mockImplementation(async () => ok({ a: flag(true) }));
    const real = globalThis.setTimeout;
    vi.stubGlobal("setTimeout", (...args: Parameters<typeof setTimeout>) => Number(real(...args)));
    expect(await create().isEnabled("a")).toBe(true);
  });

  it("allows onError to check a flag", async () => {
    let calls = 0;
    const client = create({ sdkKey: "", onError: () => { calls++; void client.isEnabled("log-errors"); } });
    expect([await client.isEnabled("a"), calls]).toEqual([false, 1]);
  });

  it("doesn't keep a finished program running", async () => {
    server.mockImplementation(async () => ok({}));
    const start = vi.spyOn(globalThis, "setTimeout");
    await create().ready();
    expect(start.mock.results.map(({ value }) => value.hasRef())).toEqual([false]);
  });

  it("stops reporting after 1,000 unknown flags", async () => {
    server.mockImplementation(async () => ok({}));
    const client = create();
    for (let i = 0; i < 1_100; i++) await client.isEnabled(`flag-${i}`);
    expect(errors).toHaveLength(1_000);
  });
});

describe("one flag", () => {
  beforeEach(() => void server.mockImplementation(async () => ok({ on: flag(true), text: flag(true, { type: "string", onValue: "x", offValue: "" }), killed: flag(true, { killed: true }) })));

  it("reports an unknown flag and a wrong type once, and gives the fallback", async () => {
    const client = create();
    for (let time = 0; time < 2; time++) {
      expect([await client.isEnabled("constructor", null, true), await client.isEnabled("text", null, true)]).toEqual([true, true]);
    }
    expect(errors.map(({ code, flagKey }) => [code, flagKey])).toEqual([["FLAG_NOT_FOUND", "constructor"], ["TYPE_MISMATCH", "text"]]);
  });

  it("is off when killed", async () => {
    expect(await create().isEnabled("killed", null, true)).toBe(false);
  });

  it("treats a wrong user ID as no user", async () => {
    expect([await create().isEnabled("on", { id: 1 } as never), codes()]).toEqual([true, ["INVALID_ARGUMENT"]]);
  });

  it("doesn't keep long texts that can't be a flag key", async () => {
    const flags = create();
    for (let time = 0; time < 3; time++) expect(await flags.getNumber(`${time}`.repeat(100_000), "user-1", 5)).toBe(5);
    expect(await flags.getNumber("x".repeat(64), "user-1", 5)).toBe(5);
    expect(errors).toEqual([
      { code: "INVALID_ARGUMENT", message: "The flag key must be text with at most 64 characters. The check returned its fallback." },
      { code: "FLAG_NOT_FOUND", message: `There is no flag "${"x".repeat(64)}" in this environment.`, flagKey: "x".repeat(64) },
    ]);
  });

  it("gives the fallback for a flag key that isn't text, and never throws", async () => {
    const keys = [Object.create(null), Symbol("x"), { toString: 1 }, { toString() { throw new Error("app"); } }, 42, null, undefined];
    const flags = create();
    expect(await Promise.all(keys.map((key) => flags.getNumber(key as never, "user-1", 5)))).toEqual(keys.map(() => 5));
    expect(codes()).toEqual(["INVALID_ARGUMENT"]);
  });

  it.each([
    ["throws", () => { throw new Error("app"); }],
    ["fails later", async () => { throw new Error("app"); }],
  ])("isn't stopped when the app's own onError %s", async (_name, onError) => {
    expect(await create({ onError }).isEnabled("missing")).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
  });
});

describe("text values", () => {
  const text = (enabled: boolean, more: object = {}) => flag(enabled, { type: "string", onValue: "Free delivery today!", offValue: "Welcome", ...more });
  const FALLBACK = "Hello";

  it("gives the value, the configured default when the flag is off, and a user's own text", async () => {
    server.mockImplementation(async () => ok({ on: text(true, { overrides: { "user-1": "Hello user-1", "42": "" } }), off: text(false, { overrides: { "user-1": "Hello user-1" } }) }));
    const client = create();
    const all = (key: string) => Promise.all(["user-1", "user-2", 42 as never, null, undefined].map((userId) => client.getString(key, userId, FALLBACK)));
    // An empty text is a real value, not a missing one.
    expect(await all("on")).toEqual(["Hello user-1", "Free delivery today!", "", "Free delivery today!", "Free delivery today!"]);
    expect(await all("off")).toEqual(Array(5).fill("Welcome"));
    expect(errors).toEqual([]);
  });

  it("follows a changed text at the next check, without a restart", async () => {
    server.mockResolvedValueOnce(ok({ a: text(true) }, 1)).mockResolvedValueOnce(ok({ a: text(true, { onValue: "Closed today" }) }, 2)).mockRejectedValue(new TypeError("offline"));
    const client = create();
    const seen = [await client.getString("a", null, FALLBACK)];
    for (let check = 0; check < 2; check++) {
      await nextCheck();
      seen.push(await client.getString("a", null, FALLBACK));
    }
    // Without a connection, the last text stays.
    expect([seen, codes()]).toEqual([["Free delivery today!", "Closed today", "Closed today"], ["NETWORK"]]);
  });

  it("gives the fallback for an unknown flag, for another type and before the first settings", async () => {
    server.mockImplementation(async () => ok({ menu: flag(true), limit: flag(true, { type: "number", onValue: 5, offValue: 1 }) }));
    const client = create();
    for (let time = 0; time < 2; time++) {
      expect(await Promise.all(["missing", "menu", "limit"].map((key) => client.getString(key, "user-1", FALLBACK)))).toEqual([FALLBACK, FALLBACK, FALLBACK]);
    }
    expect(errors.map(({ code, message }) => `${code} ${message}`)).toEqual([
      'FLAG_NOT_FOUND There is no flag "missing" in this environment.',
      'TYPE_MISMATCH "menu" is a boolean flag. getString is for string flags.',
      'TYPE_MISMATCH "limit" is a number flag. getString is for string flags.',
    ]);
    server.mockRejectedValue(new TypeError("offline"));
    expect(await create().getString("menu", null, FALLBACK)).toBe(FALLBACK);
  });
});

describe("number and JSON values", () => {
  const limit = (enabled: boolean, more: object = {}) => flag(enabled, { type: "number", onValue: 25, offValue: 10, ...more });
  const theme = (enabled: boolean, more: object = {}) => flag(enabled, { type: "json", onValue: { mode: "dark", sizes: [1, 2] }, offValue: { mode: "light" }, ...more });
  const users = ["user-1", "user-2", 42 as never, null, undefined];

  it("gives the value, the configured default when the flag is off, and a user's own number", async () => {
    const overrides = { "user-1": 100, "42": 0 };
    server.mockImplementation(async () => ok({ on: limit(true, { overrides }), off: limit(false, { overrides }), part: limit(true, { onValue: -0.5 }) }));
    const client = create();
    const all = (key: string) => Promise.all(users.map((userId) => client.getNumber(key, userId, 5)));
    // 0 is a real value, not a missing one.
    expect([await all("on"), await all("off"), await client.getNumber("part", null, 5)]).toEqual([[100, 25, 0, 25, 25], Array(5).fill(10), -0.5]);
    expect(errors).toEqual([]);
  });

  it("gives JSON objects and lists, the configured default, and a user's own JSON", async () => {
    server.mockImplementation(async () => ok({ on: theme(true, { overrides: { "user-1": { mode: "blue" }, "42": [] } }), off: theme(false), list: theme(true, { onValue: [1, { a: null }] }) }));
    const client = create();
    const all = (key: string) => Promise.all(users.map((userId) => client.getJson<unknown>(key, userId, "none")));
    const dark = { mode: "dark", sizes: [1, 2] };
    expect(await all("on")).toEqual([{ mode: "blue" }, dark, [], dark, dark]);
    expect([await all("off"), await client.getJson<unknown>("list", null, "none")]).toEqual([Array(5).fill({ mode: "light" }), [1, { a: null }]]);
    expect(errors).toEqual([]);
  });

  it("gives every caller their own copy of the JSON", async () => {
    server.mockImplementation(async () => ok({ a: theme(true) }));
    const client = create();
    const fallback = { mode: "none", sizes: [0] };
    const first = await client.getJson("a", "user-1", fallback);
    first.mode = "changed";
    first.sizes.push(3);
    expect(await client.getJson("a", "user-1", fallback)).toEqual({ mode: "dark", sizes: [1, 2] });
    // The fallback belongs to the app, so it comes back as it is.
    expect(await client.getJson("missing", null, fallback)).toBe(fallback);
  });

  it("follows a changed number and JSON at the next check, without a restart", async () => {
    server.mockResolvedValueOnce(ok({ a: limit(true), b: theme(true) }, 1)).mockResolvedValueOnce(ok({ a: limit(false), b: theme(false) }, 2)).mockRejectedValue(new TypeError("offline"));
    const client = create();
    const look = () => Promise.all([client.getNumber("a", null, 5), client.getJson<{ mode: string }>("b", null, { mode: "none" }).then(({ mode }) => mode)]);
    const seen = [await look()];
    for (let check = 0; check < 2; check++) {
      await nextCheck();
      seen.push(await look());
    }
    expect([seen, codes()]).toEqual([[[25, "dark"], [10, "light"], [10, "light"]], ["NETWORK"]]);
  });

  it("gives the fallback when the method doesn't fit the type of the flag, and says which one does", async () => {
    server.mockImplementation(async () => ok({ menu: flag(true), text: flag(true, { type: "string", onValue: "25", offValue: "" }), limit: limit(true), theme: theme(true) }));
    const client = create();
    const wrong = async () => [
      await client.isEnabled("limit", null, true), await client.getString("theme", null, "x"), await client.getNumber("text", null, 5), await client.getNumber("theme", null, 5),
      await client.getJson("menu", null, 5), await client.getNumber("missing", null, 5), await client.getJson("constructor", null, 5),
    ];
    for (let time = 0; time < 2; time++) expect(await wrong()).toEqual([true, "x", 5, 5, 5, 5, 5]);
    expect(errors.map(({ message }) => message)).toEqual([
      '"limit" is a number flag. isEnabled is for boolean flags.',
      '"theme" is a json flag. getString is for string flags.',
      '"text" is a string flag. getNumber is for number flags.',
      '"menu" is a boolean flag. getJson is for json flags.',
      'There is no flag "missing" in this environment.',
      'There is no flag "constructor" in this environment.',
    ]);
  });

  it("gives the fallback before the first settings and after a rejected key", async () => {
    server.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(ok({ a: limit(true), b: theme(true) })).mockImplementation(async () => refusal("SDK_KEY_REVOKED"));
    const client = create();
    const seen = [];
    for (let check = 0; check < 3; check++) {
      seen.push([await client.getNumber("a", null, 5), await client.getJson<unknown>("b", null, null)]);
      await nextCheck();
    }
    expect(seen).toEqual([[5, null], [25, { mode: "dark", sizes: [1, 2] }], [5, null]]);
  });
});

describe("the SDK key stays secret", () => {
  // Also with a mistake in it, a key is almost the real one.
  const mistakes = [["right", KEY], ["with a line break", `${KEY}\n`], ["with a space", ` ${KEY}`], ["in quotes", `“${KEY}”`], ["shortened", `${KEY}…`]] as const;

  it.each(mistakes)("a key %s is never printed or reported", async (_name, sdkKey) => {
    const printed = vi.spyOn(console, "warn").mockImplementation(() => {});
    const seen: unknown[] = [];
    for (const onError of [undefined, (error: FlagCoreError) => void seen.push(error, String(error), Object.values(error))]) {
      // Node's own error text contains the header it couldn't send.
      server.mockReset().mockImplementationOnce(async () => refusal("SDK_KEY_INVALID")).mockRejectedValue(new TypeError(`Invalid header value: Bearer ${sdkKey}`));
      const client = create({ sdkKey, onError });
      await client.getNumber("a", null, 5);
      await nextCheck();
      client.close();
    }
    expect(printed).toHaveBeenCalled();
    expect(seen).not.toEqual([]);
    expect(JSON.stringify([printed.mock.calls, seen])).not.toContain("NOT_A_REAL_KEY");
    printed.mockRestore();
  });
});

describe("overrides", () => {
  const all = (client: FlagCoreClient, key: string) => Promise.all(["user-1", "user-2", "42", 42 as never, "User-1", null, undefined, ""].map((userId) => client.isEnabled(key, userId)));

  it("gives chosen users their own value, and everyone else the rollout", async () => {
    server.mockImplementation(async () => ok({
      block: flag(true, { overrides: { "user-1": false, "42": false } }),
      allow: flag(true, { rolloutBasisPoints: 0, overrides: { "user-1": true, "42": true } }),
      off: flag(false, { overrides: { "user-1": true } }),
      killed: flag(true, { killed: true, overrides: { "user-1": true } }),
    }));
    const client = create();
    expect(await all(client, "block")).toEqual([false, true, false, false, true, true, true, true]);
    expect(await all(client, "allow")).toEqual([true, false, true, true, false, false, false, false]);
    expect([await all(client, "off"), await all(client, "killed")]).toEqual([Array(8).fill(false), Array(8).fill(false)]);
    expect(errors).toEqual([]);
  });

  it("follows an override that is added and removed, without a restart", async () => {
    const blocked = { overrides: { "user-1": false } };
    server.mockResolvedValueOnce(ok({ a: flag(true) }, 1)).mockResolvedValueOnce(ok({ a: flag(true, blocked) }, 2)).mockResolvedValueOnce(ok({ a: flag(true) }, 3));
    const client = create();
    const seen = [await client.isEnabled("a", "user-1")];
    for (let check = 0; check < 2; check++) {
      await nextCheck();
      seen.push(await client.isEnabled("a", "user-1"));
    }
    expect(seen).toEqual([true, false, true]);
  });
});
