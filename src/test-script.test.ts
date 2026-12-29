import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ADDRESS, create, errors, flag, KEY, nextCheck, ok, server, useTestServer } from "./test-server";

useTestServer();

const test = { id: "3f0c2b1e-0000-4000-8000-000000000000", secret: "s".repeat(43), userIds: ["user-1", "Zoë 7"], flags: { "new-menu": "New menu", limit: "Limit" } };
const flags = { "new-menu": flag(true, { rolloutBasisPoints: 0, overrides: { "user-1": true, "Zoë 7": true } }), limit: { type: "number", enabled: true, killed: false, onValue: 2, offValue: 1, rolloutBasisPoints: 10_000, overrides: {} } };
const during = (more: object = {}, itsFlags: object = flags) => new Response(JSON.stringify({ environment: "development", version: 1, flags: itsFlags, test: { ...test, ...more } }), { headers: { etag: '"1-t"' } });
/** What the page gets: its settings, without the code around them. */
const settingsOf = (script: string) => JSON.parse(/\}\)\((\{.*?\})\)<\/script>/s.exec(script)![1]!);

describe("testScript", () => {
  it("is empty without a test, and for everyone who isn't in it", async () => {
    server.mockResolvedValueOnce(ok(flags)).mockImplementation(async () => during());
    const client = create();
    expect(await client.testScript("user-1")).toBe("");
    await nextCheck();
    expect(await Promise.all(["user-2", "", undefined, null, 7 as never].map((user) => client.testScript(user)))).toEqual(["", "", "", "", ""]);
    expect(errors).toEqual([]);
  });

  it("gives a test user's page a pass for this user, and neither the secret nor the key", async () => {
    server.mockImplementation(async () => during());
    const script = await create().testScript("Zoë 7");
    const { address, pass, flags: names } = settingsOf(script);
    expect([address, names]).toEqual([`${ADDRESS}/api/v1`, test.flags]);
    const [id, user, signature] = pass.split(".");
    expect([id, Buffer.from(user, "base64url").toString()]).toEqual([test.id, "Zoë 7"]);
    expect(signature).toBe(createHmac("sha256", test.secret).update(`${test.id}.Zoë 7`).digest("base64url"));
    expect(script).toContain(`<script async src="${ADDRESS}/feedback.js"></script>`);
    for (const secret of [test.secret, KEY]) expect(script).not.toContain(secret);
  });

  it("names only the features that this user has", async () => {
    const own = { ...flags, "new-menu": flag(true, { overrides: { "user-1": false } }) };
    server.mockImplementation(async () => during({}, own));
    expect(settingsOf(await create().testScript("user-1")).flags).toEqual({ limit: "Limit" });
    server.mockImplementation(async () => during({ flags: { "new-menu": "New menu" } }, own));
    expect(await create().testScript("user-1")).toBe("");
  });

  it("can't be ended early by a name, and takes only a real nonce", async () => {
    server.mockImplementation(async () => during({ flags: { "new-menu": "</script><img src=x>" } }));
    const client = create();
    const script = await client.testScript("user-1", { nonce: "aB3+/=" });
    expect([script.match(/<\/script>/g)!.length, script.match(/<script nonce="aB3\+\/="/g)!.length, script.includes("<img")]).toEqual([2, 2, false]);
    expect(settingsOf(script).flags["new-menu"]).toBe("</script><img src=x>");
    expect(await client.testScript("user-1", { nonce: '"><b>' })).not.toContain("nonce");
  });

  it("follows the end of a test, and ignores a test that it can't read", async () => {
    server.mockImplementationOnce(async () => during()).mockImplementationOnce(async () => ok(flags)).mockImplementation(async () => during({ userIds: "user-1" }));
    const client = create();
    expect(await client.testScript("user-1")).not.toBe("");
    await nextCheck();
    expect(await client.testScript("user-1")).toBe("");
    await nextCheck();
    // The settings are still good.
    expect([await client.testScript("user-1"), await client.isEnabled("new-menu", "user-1"), errors]).toEqual(["", true, []]);
  });

  it("starts before the page and hands over what happened early", async () => {
    server.mockImplementation(async () => during());
    const script = await create().testScript("user-1");
    const code = script.slice("<script>".length, script.indexOf("</script>"));
    const listeners: Record<string, (event: object) => void> = {};
    const written: unknown[][] = [];
    const page = { fetch: async () => "reply" } as Record<string, any>;
    const quiet = { error: (...parts: unknown[]) => void written.push(parts) };
    new Function("window", "addEventListener", "console", code)(page, (name: string, listen: never) => (listeners[name] = listen), quiet);
    listeners.error!({ error: new Error("early") });
    listeners.error!({}); // A picture that is missing has no message.
    listeners.unhandledrejection!({ reason: "late" });
    quiet.error("seen", 1);
    expect(await page.fetch("/menu")).toBe("reply");
    expect([page.flagcoreTest.errors, page.flagcoreTest.requests.length, written]).toEqual([[new Error("early"), "late", ["seen", 1]], 1, [["seen", 1]]]);
    // From now on, FlagCore's script gets everything.
    const reported: unknown[] = [];
    Object.assign(page.flagcoreTest, { report: (problem: unknown) => reported.push(problem) });
    quiet.error("again");
    expect([reported, page.flagcoreTest.errors.length]).toEqual([[["again"]], 3]);
  });
});
