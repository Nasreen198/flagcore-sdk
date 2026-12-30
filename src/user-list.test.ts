// With the application's permission, FlagCore learns the IDs of its users, and the application never notices.
import { beforeEach, describe, expect, it } from "vitest";
import { ADDRESS, codes, create, flag, KEY, offline, ok, server, useTestServer, wait } from "./test-server";

useTestServer();

let answer: () => Promise<Response>;
beforeEach(() => {
  answer = async () => new Response(null, { status: 204 });
  server.mockImplementation(async (url) => (url.endsWith("/users") ? answer() : ok({ known: flag(true) })));
});
const requests = () => server.mock.calls.filter(([url]) => url.endsWith("/users"));
const lists = () => requests().map(([, init]) => JSON.parse(String(init.body)).userIds as string[]);
const HOUR = 3_600_000;

describe("the list of users", () => {
  it("is never sent without permission", async () => {
    const client = create();
    await client.isEnabled("known", "user-1");
    await wait(HOUR);
    expect(lists()).toEqual([]);
  });

  it("has each user once, and nothing but their ID", async () => {
    const client = create({ shareUserIds: true });
    for (const user of ["user-1", "user-2", null, undefined, "", 7 as never, "user-1"]) await client.isEnabled("known", user);
    await client.getString("banner", "user-3", "Hi");
    await wait(1_000);
    expect(lists()).toEqual([["user-1", "user-2", "7", "user-3"]]);
    const [url, init] = requests()[0]!;
    expect([url, init.method, init.headers, init.redirect, init.body]).toEqual([
      `${ADDRESS}/api/v1/users`, "POST", { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, "manual", '{"userIds":["user-1","user-2","7","user-3"]}',
    ]);
  });

  it("collects new users for 10 seconds, at most 100 at a time, and names everyone again after a day", async () => {
    const client = create({ shareUserIds: true, refreshIntervalMs: 5 * 60_000, maxStaleMs: 7 * 24 * HOUR });
    await client.isEnabled("known", "first");
    await wait(200);
    for (let number = 0; number < 150; number++) await client.isEnabled("known", `user-${number}`);
    await wait(9_000);
    expect(lists().map(({ length }) => length)).toEqual([1]);
    await wait(11_000);
    expect(lists().map(({ length }) => length)).toEqual([1, 100, 50]);
    for (let hour = 0; hour < 25; hour++) {
      await client.isEnabled("known", "first");
      await wait(HOUR);
    }
    expect(lists().filter((ids) => ids.includes("first"))).toHaveLength(2);
  });

  it("leaves out what can't be a test user, and never makes a check wait or fail", async () => {
    answer = offline;
    const client = create({ shareUserIds: true });
    await client.ready();
    const before = Date.now();
    for (const user of ["x".repeat(257), " user-1", "user-1"]) expect(await client.isEnabled("known", user)).toBe(true);
    expect(Date.now() - before).toBe(0);
    await wait(30_000);
    expect([lists(), codes()]).toEqual([[["user-1"]], []]);
    // After a minute, the next visit tries again.
    answer = async () => new Response(null, { status: 204 });
    await wait(40_000);
    await client.isEnabled("known", "user-1");
    await wait(10_000);
    expect(lists()).toEqual([["user-1"], ["user-1"]]);
    client.close();
    await client.isEnabled("known", "user-2");
    await wait(HOUR);
    expect(lists()).toHaveLength(2);
  });
});
