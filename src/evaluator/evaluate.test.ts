import { describe, expect, it } from "vitest";
import { evaluateFlag as evaluate } from "./evaluate";
import type { FlagConfiguration } from "./index";

const flag = (more: object) =>
  ({ type: "boolean", enabled: true, killed: false, onValue: true, offValue: false, rolloutBasisPoints: 10_000, overrides: {}, ...more }) as FlagConfiguration;
/** The key matters only for the rollout: rollout.test.ts. */
const evaluateFlag = (target: FlagConfiguration, userId: string | null) => evaluate("new-dashboard", target, userId);
const text = { type: "string", onValue: "Sale", offValue: "Hello" };
/** One flag of each type, with another value for "user-1". */
const TYPES = [
  ["boolean", { overrides: { "user-1": false } }, { on: true, off: false, forced: false }],
  ["string", { ...text, overrides: { "user-1": "" } }, { on: "Sale", off: "Hello", forced: "" }],
  ["number", { type: "number", onValue: 25, offValue: 10, overrides: { "user-1": 0 } }, { on: 25, off: 10, forced: 0 }],
  ["json", { type: "json", onValue: { mode: "dark" }, offValue: {}, overrides: { "user-1": [] } }, { on: { mode: "dark" }, off: {}, forced: [] }],
] as const;

describe("the rules in order", () => {
  it.each([
    ["on", {}, true, "ROLLOUT"],
    ["off", { enabled: false }, false, "DISABLED"],
    ["killed, although it is on", { killed: true }, false, "KILLED"],
    ["killed and off", { killed: true, enabled: false }, false, "KILLED"],
    ["at 0%", { rolloutBasisPoints: 0 }, false, "NOT_IN_ROLLOUT"],
    ["text, on", text, "Sale", "ENABLED"],
    ["text, off", { ...text, enabled: false }, "Hello", "DISABLED"],
  ])("evaluates a flag that is %s", (_name, more, value, reason) => {
    for (const userId of [null, "user-1"]) expect(evaluateFlag(flag(more), userId)).toMatchObject({ value, reason });
  });
});

describe("an override wins", () => {
  it.each([[0, true], [0, false], [10_000, true], [10_000, false]])("over a rollout of %i basis points, with the value %s", (rolloutBasisPoints, forced) => {
    const target = flag({ rolloutBasisPoints, overrides: { "user-1": forced } });
    expect(evaluateFlag(target, "user-1")).toEqual({ value: forced, reason: "OVERRIDE" });
    // Everyone else still follows the rollout.
    for (const other of ["user-2", null]) expect(evaluateFlag(target, other).value).toBe(rolloutBasisPoints === 10_000);
  });

  it.each(TYPES)("over the value when on of a %s flag", (_type, more, { on, forced }) => {
    expect(evaluateFlag(flag(more), "user-1")).toEqual({ value: forced, reason: "OVERRIDE" });
    expect(evaluateFlag(flag(more), "user-2").value).toEqual(on);
  });
});

describe("a flag that is off", () => {
  it.each(TYPES)("gives everyone the default of a %s flag, also a user with an override", (_type, more, { off }) => {
    for (const userId of ["user-1", "user-2", null]) expect(evaluateFlag(flag({ ...more, enabled: false }), userId)).toEqual({ value: off, reason: "DISABLED" });
  });

  it("gives everyone false when it is killed, also a user with an override of true", () => {
    expect(evaluateFlag(flag({ killed: true, overrides: { "user-1": true } }), "user-1")).toEqual({ value: false, reason: "KILLED" });
  });
});

describe("whose override it is", () => {
  it.each(["User-1", "user-1 ", " user-1", "user-10", "", "constructor", "__proto__", "toString"])("doesn't give it to %j", (userId) => {
    expect(evaluateFlag(flag({ overrides: { "user-1": false } }), userId).reason).toBe("ROLLOUT");
  });

  it.each(["constructor", "__proto__", "42", "Zoë 👋"])("gives it to %j", (userId) => {
    // As it arrives from the Config API: JSON.parse keeps "__proto__" as an ordinary name.
    const overrides = JSON.parse(`{${JSON.stringify(userId)}:false}`);
    expect(evaluateFlag(flag({ overrides }), userId)).toEqual({ value: false, reason: "OVERRIDE" });
  });
});
