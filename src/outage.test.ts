// The SDK keeps its settings in memory, asks for changes as often as the application chooses,
// and never stops the application when FlagCore can't be reached.
import { describe, expect, it, vi } from "vitest";
import { codes, create, errors, flag, nextCheck, nothingNew, offline, ok, refusal, sentEtag, server, useTestServer, wait } from "./test-server";

useTestServer();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const requests = () => server.mock.calls.length;
/** The computer slept: its time moved on, but no timer ran. */
const sleep = (milliseconds: number) => vi.setSystemTime(Date.now() + milliseconds);
/** A reply that arrives when the test wants it to. */
const later = () => {
  let answer!: (reply: Response) => void, fail!: (error: unknown) => void;
  const reply = new Promise<Response>((done, failed) => ([answer, fail] = [done, failed]));
  return { reply: () => reply, answer, fail };
};
const TIMED_OUT = new DOMException("too slow", "TimeoutError");

describe("the refresh interval", () => {
  it.each([[undefined, 10_000], [5_000, 5_000], [60_000, 60_000], [300_000, 300_000]])("chosen: %s. Asks every %s ms, and answers from memory in between", async (refreshIntervalMs, every) => {
    server.mockImplementation(async () => ok({ a: flag(true) }));
    const client = create({ refreshIntervalMs });
    for (let check = 0; check < 1_000; check++) await client.isEnabled("a", `user-${check}`);
    expect(requests()).toBe(1);
    for (let round = 1; round <= 3; round++) {
      await wait(every - 1);
      expect([await client.isEnabled("a"), requests()]).toEqual([true, round]);
      await wait(1);
      expect(requests()).toBe(round + 1);
    }
    expect(errors).toEqual([]);
  });

  it.each([5_000, 10_000, 300_000])("a flag that is switched off is off within %s ms", async (refreshIntervalMs) => {
    server.mockResolvedValueOnce(ok({ a: flag(true) }, 1)).mockImplementation(async () => ok({ a: flag(false) }, 2));
    const client = create({ refreshIntervalMs });
    // Switched off right after the first load: the longest wait there is.
    expect(await client.isEnabled("a")).toBe(true);
    await wait(refreshIntervalMs - 1);
    expect(await client.isEnabled("a")).toBe(true);
    await wait(1);
    expect(await client.isEnabled("a")).toBe(false);
  });

  it("measures from the start of one attempt to the start of the next, also when the replies are slow", async () => {
    const startedAt = Date.now();
    const times: number[] = [];
    server.mockImplementation(async () => {
      times.push(Date.now() - startedAt);
      await new Promise((done) => setTimeout(done, 2_500));
      return ok({});
    });
    void create().ready();
    await wait(35_000);
    expect(times).toEqual([0, 10_000, 20_000, 30_000]);
  });

  it.each([
    ["refreshIntervalMs", 0, 5_000], ["refreshIntervalMs", 4_999, 5_000], ["refreshIntervalMs", -Infinity, 5_000], ["refreshIntervalMs", 300_001, 300_000], ["refreshIntervalMs", Infinity, 300_000],
    ["refreshIntervalMs", "5000", 10_000], ["refreshIntervalMs", NaN, 10_000], ["refreshIntervalMs", null, 10_000], ["refreshIntervalMs", Symbol("5000"), 10_000], ["refreshIntervalMs", 5_000n, 10_000],
  ])("%s: %s becomes %s, and is reported once", async (name, wanted, used) => {
    server.mockImplementation(async () => ok({}));
    const client = create({ [name]: wanted });
    await client.ready();
    await wait(used - 1);
    expect(requests()).toBe(1);
    await wait(1);
    await client.ready();
    expect(requests()).toBe(2);
    expect(errors).toEqual([{ code: "INVALID_OPTION", message: `refreshIntervalMs must be a number from 5000 to 300000. ${used} is used.` }]);
  });
});

describe("FlagCore can't be reached", () => {
  const all = { menu: flag(true), text: flag(true, { type: "string", onValue: "Saved", offValue: "" }), limit: flag(true, { type: "number", onValue: 25, offValue: 0 }), theme: flag(true, { type: "json", onValue: { mode: "dark" }, offValue: {} }) };
  const look = (client: ReturnType<typeof create>) => Promise.all([client.isEnabled("menu", "user-1"), client.getString("text", "user-1", "Fallback"), client.getNumber("limit", "user-1", 5), client.getJson("theme", "user-1", { mode: "light" })]);

  it("keeps the last settings of all four types for hours, then follows FlagCore again", async () => {
    server.mockResolvedValueOnce(ok(all)).mockImplementation(offline);
    const client = create();
    const saved = [true, "Saved", 25, { mode: "dark" }];
    expect(await look(client)).toEqual(saved);
    for (let hour = 1; hour <= 23; hour++) {
      await wait(HOUR);
      expect(await look(client)).toEqual(saved);
    }
    expect(codes()).toEqual(["NETWORK"]);
    server.mockImplementation(async () => ok({ ...all, menu: flag(false) }, 2));
    await nextCheck();
    expect(await look(client)).toEqual([false, "Saved", 25, { mode: "dark" }]);
  });

  it("gives the fallbacks of all four types when the application starts during the outage, then recovers", async () => {
    server.mockImplementation(offline);
    const client = create();
    for (let round = 0; round < 3; round++) {
      expect(await look(client)).toEqual([false, "Fallback", 5, { mode: "light" }]);
      await nextCheck();
    }
    server.mockImplementation(async () => ok(all));
    await nextCheck();
    expect([await look(client), codes()]).toEqual([[true, "Saved", 25, { mode: "dark" }], ["NETWORK"]]);
  });

  it("reports each problem once for each outage, also when the problems take turns", async () => {
    const slow = () => Promise.reject(TIMED_OUT);
    server.mockResolvedValueOnce(ok(all));
    const client = create();
    await client.ready();
    for (let round = 0; round < 5; round++) server.mockImplementationOnce(offline).mockImplementationOnce(slow);
    await wait(100_000);
    expect(codes()).toEqual(["NETWORK", "TIMEOUT"]);
    server.mockImplementationOnce(async () => nothingNew()).mockImplementation(offline);
    await wait(30_000);
    expect(codes()).toEqual(["NETWORK", "TIMEOUT", "NETWORK"]);
  });

  it("never throws, whatever goes wrong", async () => {
    for (const reply of [() => { throw new Error("at once"); }, async () => undefined, async () => ({ status: 200, headers: new Headers(), text: () => Promise.reject(null) }), () => Promise.reject(undefined)]) {
      server.mockReset().mockImplementation(reply as never);
      const client = create();
      expect([await client.ready(), await look(client)]).toEqual([false, [false, "Fallback", 5, { mode: "light" }]]);
      await nextCheck();
      client.close();
    }
  });
});

describe("a refused key", () => {
  it("clears the settings, asks again after 5 minutes, and then as often as before", async () => {
    server.mockResolvedValueOnce(ok({ a: flag(true) })).mockImplementationOnce(async () => refusal()).mockImplementation(async () => ok({ a: flag(true) }));
    const client = create();
    await client.ready();
    await nextCheck();
    expect([await client.isEnabled("a"), codes()]).toEqual([false, ["KEY_REJECTED"]]);
    await wait(5 * MINUTE - 1);
    expect([await client.isEnabled("a"), requests()]).toEqual([false, 2]);
    await wait(1);
    // Without an ETag, because there is nothing left that it belongs to.
    expect([await client.isEnabled("a"), requests(), sentEtag(2)]).toEqual([true, 3, undefined]);
    await nextCheck();
    expect(requests()).toBe(4);
  });

  it("counts the 5 minutes from the start of the attempt, like the normal interval", async () => {
    const { reply, answer } = later();
    server.mockImplementation(reply);
    void create().ready();
    await wait(2_500);
    answer(refusal());
    await wait(5 * MINUTE - 2_501);
    expect(requests()).toBe(1);
    await wait(1);
    expect(requests()).toBe(2);
  });

  it.each([["a good answer", async () => ok({ a: flag(true) })], ["a failure", offline]])("the 5 minutes end with %s, also for an application that stands still", async (_name, next) => {
    server.mockImplementationOnce(async () => refusal()).mockImplementationOnce(next).mockImplementation(async () => ok({ a: flag(true) }, 2));
    const client = create();
    await client.ready();
    await wait(5 * MINUTE);
    expect(requests()).toBe(2);
    sleep(15_001);
    expect([await client.isEnabled("a"), requests()]).toEqual([true, 3]);
  });

  it("no check waits while it asks again after the 5 minutes", async () => {
    server.mockImplementationOnce(async () => refusal()).mockImplementation(later().reply);
    const client = create();
    await client.ready();
    await wait(5 * MINUTE);
    expect([await client.isEnabled("a"), requests()]).toEqual([false, 2]);
  });

  it("asks at the normal interval again when the next answer is a temporary problem", async () => {
    server.mockImplementationOnce(async () => refusal()).mockImplementation(offline);
    await create().ready();
    await wait(5 * MINUTE);
    expect(requests()).toBe(2);
    await nextCheck();
    expect(requests()).toBe(3);
  });

  it("doesn't ask again after close, also when the refusal arrives later", async () => {
    const { reply, answer } = later();
    server.mockImplementation(reply);
    const client = create();
    const ready = client.ready();
    client.close();
    answer(refusal());
    await ready;
    await wait(HOUR);
    expect(requests()).toBe(1);
  });
});

describe("the maximum age of the saved settings", () => {
  it.each([[undefined, 24 * HOUR], [15 * MINUTE, 15 * MINUTE], [7 * 24 * HOUR, 7 * 24 * HOUR]])("chosen: %s. After %s ms without an answer, the fallback is used", async (maxStaleMs, limit) => {
    server.mockResolvedValueOnce(ok({ a: flag(true) })).mockImplementation(offline);
    // The slowest interval, because seven days have 60,000 checks otherwise.
    const client = create({ maxStaleMs, refreshIntervalMs: 5 * MINUTE });
    await client.ready();
    await wait(limit);
    expect([await client.isEnabled("a"), codes()]).toEqual([true, ["NETWORK"]]);
    await wait(1);
    for (let check = 0; check < 3; check++) expect(await client.isEnabled("a")).toBe(false);
    expect([await client.ready(), codes()]).toEqual([false, ["NETWORK", "CONFIG_EXPIRED"]]);
    // Everything is loaded again as soon as FlagCore answers.
    server.mockImplementation(async () => ok({ a: flag(true) }));
    await wait(5 * MINUTE);
    expect([await client.isEnabled("a"), sentEtag(requests() - 1)]).toEqual([true, undefined]);
    expect(codes()).toEqual(["NETWORK", "CONFIG_EXPIRED"]);
  });

  it.each([[0, 15 * MINUTE], [5 * MINUTE, 15 * MINUTE], [Infinity, 7 * 24 * HOUR], ["1 day", 24 * HOUR]])("%s becomes %s ms, and is reported", async (maxStaleMs, used) => {
    server.mockResolvedValueOnce(ok({ a: flag(true) })).mockImplementation(offline);
    const client = create({ maxStaleMs, refreshIntervalMs: 5 * MINUTE });
    await client.ready();
    await wait(used);
    expect(await client.isEnabled("a")).toBe(true);
    await wait(1);
    expect(await client.isEnabled("a")).toBe(false);
    expect(errors[0]).toEqual({ code: "INVALID_OPTION", message: `maxStaleMs must be a number from 900000 to 604800000. ${used} is used.` });
  });

  it("can't be extended by setting the time of the computer back", async () => {
    server.mockResolvedValueOnce(ok({ a: flag(true) })).mockImplementation(offline);
    const client = create({ maxStaleMs: 15 * MINUTE });
    await client.ready();
    sleep(-365 * 24 * HOUR);
    await wait(15 * MINUTE + 1);
    expect([await client.isEnabled("a"), codes()]).toEqual([false, ["NETWORK", "CONFIG_EXPIRED"]]);
  });

  it("counts the time that the computer slept", async () => {
    server.mockResolvedValueOnce(ok({ a: flag(true) })).mockImplementation(offline);
    const client = create();
    await client.ready();
    sleep(25 * HOUR);
    expect([await client.isEnabled("a"), codes()]).toEqual([false, ["NETWORK", "CONFIG_EXPIRED"]]);
  });

  it("counts from the moment of the question, not of a slow answer", async () => {
    const { reply, answer } = later();
    server.mockImplementationOnce(reply).mockImplementation(offline);
    const client = create({ maxStaleMs: 15 * MINUTE });
    const ready = client.ready();
    await wait(2_500);
    answer(ok({ a: flag(true) }));
    await ready;
    await wait(15 * MINUTE - 2_500);
    expect(await client.isEnabled("a")).toBe(true);
    await wait(1);
    expect(await client.isEnabled("a")).toBe(false);
  });

  it("also applies after close", async () => {
    server.mockImplementation(async () => ok({ a: flag(true) }));
    const client = create();
    await client.ready();
    client.close();
    await wait(24 * HOUR);
    expect(await client.isEnabled("a")).toBe(true);
    await wait(1);
    expect([await client.isEnabled("a"), requests()]).toEqual([false, 1]);
  });

  it("asks for all settings at once when they got too old while FlagCore answered 'nothing new'", async () => {
    const { reply, answer } = later();
    server.mockResolvedValueOnce(ok({ a: flag(true) }, 7)).mockImplementationOnce(offline).mockImplementationOnce(offline).mockImplementationOnce(reply).mockImplementation(async () => ok({ a: flag(true) }, 7));
    const client = create({ maxStaleMs: 15 * MINUTE, refreshIntervalMs: 5 * MINUTE });
    await client.ready();
    await wait(15 * MINUTE + 1);
    expect([await client.isEnabled("a"), requests(), sentEtag(3)]).toEqual([false, 4, '"7"']);
    answer(nothingNew());
    await wait(0);
    expect([await client.isEnabled("a"), requests(), sentEtag(4)]).toEqual([true, 5, undefined]);
    // Both questions together have the 3 seconds.
    expect(server.mock.calls[4]![1].signal).toBe(server.mock.calls[3]![1].signal);
  });

  it("doesn't ask without an end when FlagCore answers 'nothing new' although nothing is saved", async () => {
    server.mockImplementation(async () => nothingNew());
    expect([await create().ready(), requests(), codes()]).toEqual([false, 1, ["SERVER"]]);
  });
});

describe("a bad connection and a sleeping computer", () => {
  it("counts the age again from each answer, also from 'nothing new'", async () => {
    server.mockResolvedValueOnce(ok({ a: flag(true) }, 1)).mockImplementation(offline);
    const client = create({ refreshIntervalMs: 5 * MINUTE });
    await client.ready();
    for (let day = 0; day < 3; day++) {
      await wait(23 * HOUR);
      expect(await client.isEnabled("a")).toBe(true);
      server.mockImplementationOnce(async () => nothingNew());
      await wait(5 * MINUTE);
    }
    await wait(24 * HOUR + 1);
    expect([await client.isEnabled("a"), codes()]).toEqual([false, ["NETWORK", "NETWORK", "NETWORK", "NETWORK", "CONFIG_EXPIRED"]]);
  });

  it("asks first after a sleep, once for all checks together", async () => {
    server.mockResolvedValueOnce(ok({ a: flag(true) }, 1)).mockImplementation(async () => ok({ a: flag(false) }, 2));
    const client = create();
    await client.ready();
    sleep(HOUR);
    expect(await Promise.all(Array.from({ length: 50 }, () => client.isEnabled("a")))).toEqual(Array(50).fill(false));
    expect([requests(), sentEtag(1)]).toEqual([2, '"1"']);
    // The interval starts again.
    await wait(9_999);
    expect(requests()).toBe(2);
    await wait(1);
    expect(requests()).toBe(3);
  });

  it("also waits when the timer woke up before the first check", async () => {
    const { reply, answer } = later();
    server.mockResolvedValueOnce(ok({ a: flag(true) }, 1)).mockImplementation(reply);
    const client = create();
    await client.ready();
    sleep(HOUR);
    await nextCheck();
    expect(requests()).toBe(2);
    const check = client.isEnabled("a");
    answer(ok({ a: flag(false) }, 2));
    expect(await check).toBe(false);
  });

  it("uses the saved settings when FlagCore can't be reached after a sleep, and only one check waits", async () => {
    server.mockResolvedValueOnce(ok({ a: flag(true) }, 1)).mockImplementation(offline);
    const client = create();
    await client.ready();
    sleep(HOUR);
    for (let check = 0; check < 20; check++) expect(await client.isEnabled("a")).toBe(true);
    expect([requests(), codes()]).toEqual([2, ["NETWORK"]]);
  });

  it("doesn't wait when it is only a little late", async () => {
    server.mockResolvedValueOnce(ok({ a: flag(true) }, 1)).mockImplementation(async () => ok({ a: flag(false) }, 2));
    const client = create();
    await client.ready();
    sleep(15_000);
    expect([await client.isEnabled("a"), requests()]).toEqual([true, 1]);
    sleep(1);
    expect([await client.isEnabled("a"), requests()]).toEqual([false, 2]);
  });

  it("after a refused key, being late counts from the 5 minutes", async () => {
    server.mockImplementation(async () => refusal());
    const client = create();
    await client.ready();
    sleep(5 * MINUTE + 5_000);
    expect([await client.isEnabled("a"), requests()]).toEqual([false, 1]);
    sleep(1);
    expect([await client.isEnabled("a"), requests()]).toEqual([false, 2]);
  });

  it.each([["an old answer", () => ok({ a: flag(false) }, 1)], ["an old refusal", () => refusal()], ["an old error page", () => new Response("<h1>Error</h1>", { status: 502 })], ["an old failure", () => Promise.reject(new TypeError("cut off"))]])("%s from before the sleep never replaces a newer one", async (_name, old) => {
    const { reply, answer } = later() as { reply: () => Promise<Response>; answer: (reply: Response | Promise<Response>) => void };
    server.mockImplementationOnce(reply).mockImplementation(async () => ok({ a: flag(true) }, 2));
    const client = create();
    const first = client.isEnabled("a");
    sleep(HOUR);
    expect(await client.isEnabled("a")).toBe(true);
    answer(old());
    await first;
    await nextCheck();
    expect([sentEtag(2), await client.isEnabled("a"), codes()]).toEqual(['"2"', true, []]);
  });

  // Such as many hosts for cloud functions. An attempt starts when a visitor comes, but the application
  // is frozen before the answer arrives. At the next visitor, the time limit of the attempt is over.
  it.each([1_000, 5_000, 9_000, 12_000, 16_000, 60_000])("on a host that freezes the application between visitors, with one every %s ms, a change still arrives within 15 seconds", async (gap) => {
    let current = true;
    let open: { startedAt: number; flags: object; attempt: ReturnType<typeof later> }[] = [];
    server.mockImplementation(() => {
      const attempt = later();
      open.push({ startedAt: Date.now(), flags: { a: flag(current) }, attempt });
      return attempt.reply();
    });
    // Nothing runs while the application is frozen. A timer that is due runs when it wakes up.
    let timer: { run: () => void; due: number } | undefined;
    vi.stubGlobal("setTimeout", (run: () => void, milliseconds: number) => (timer = { run, due: Date.now() + milliseconds }));
    vi.stubGlobal("clearTimeout", () => (timer = undefined));

    const client = create();
    const visit = async () => {
      let seen: boolean | undefined;
      void client.isEnabled("a").then((value) => (seen = value));
      await wait(0);
      // The visitor is still waiting, so the application stays awake until FlagCore's answer is there.
      if (seen === undefined) for (const { flags, attempt } of open.splice(0)) attempt.answer(ok(flags));
      await wait(0);
      return seen;
    };
    expect(await visit()).toBe(true);
    current = false;
    for (let time = gap; time <= 60_000; time += gap) {
      sleep(gap);
      for (const { startedAt, flags, attempt } of open.splice(0)) {
        if (Date.now() - startedAt > 3_000) attempt.fail(TIMED_OUT);
        else attempt.answer(ok(flags));
      }
      await wait(0);
      if (timer && timer.due <= Date.now()) timer.run();
      const seen = await visit();
      if (time > 15_000) expect([time, seen]).toEqual([time, false]);
    }
    // FlagCore always worked, so there is nothing to report.
    expect(errors).toEqual([]);
  });

  it("asks once more when the application was too busy to notice the answer in time", async () => {
    const { reply, fail } = later();
    server.mockImplementationOnce(reply).mockImplementation(async () => ok({ a: flag(true) }));
    const client = create();
    const ready = client.ready();
    sleep(3_501);
    fail(TIMED_OUT);
    expect([await ready, await client.isEnabled("a"), requests(), errors]).toEqual([true, true, 2, []]);
  });

  it("an answer that is only slow counts as an outage, and nobody asks twice", async () => {
    const { reply, fail } = later();
    server.mockImplementation(reply);
    const client = create();
    const ready = client.ready();
    sleep(3_400);
    fail(TIMED_OUT);
    expect([await ready, requests(), codes()]).toEqual([false, 1, ["TIMEOUT"]]);
  });

  it("an application that is always too busy waits twice at most, and the next checks don't wait", async () => {
    server.mockImplementation(async () => {
      sleep(4_000);
      throw TIMED_OUT;
    });
    const client = create();
    for (let check = 0; check < 5; check++) expect(await client.isEnabled("a")).toBe(false);
    expect([requests(), codes()]).toEqual([2, ["TIMEOUT"]]);
  });

  it("the first caller gets the newer answer when the time of the computer jumps during the first load", async () => {
    const { reply, answer } = later();
    server.mockImplementationOnce(reply).mockImplementation(async () => ok({ a: flag(true) }, 2));
    const client = create();
    const ready = client.ready();
    sleep(HOUR);
    const second = client.isEnabled("a");
    answer(ok({ a: flag(false) }, 1));
    expect([await ready, await second]).toEqual([true, true]);
  });
});
