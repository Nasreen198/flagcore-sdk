// The numbers were calculated by two separate scripts from
// the specification, and not by this code.
import { describe, expect, it } from "vitest";
import { rolloutBucket } from "./bucket";
import { evaluateFlag } from "./evaluate";
import type { FlagConfiguration } from "./index";

const at = (rolloutBasisPoints: number, more: object = {}) =>
  ({ type: "boolean", enabled: true, killed: false, onValue: true, offValue: false, rolloutBasisPoints, overrides: {}, ...more }) as FlagConfiguration;
const USERS = Array.from({ length: 10_000 }, (_, index) => `user-${index + 1}`);
const included = (flagKey: string, basisPoints: number) => USERS.filter((userId) => evaluateFlag(flagKey, at(basisPoints), userId).value === true);

describe("the position of a user", () => {
  it.each([
    ["new-dashboard", "user-1", 8_946], ["new-dashboard", "user-2", 8_740], ["new-dashboard", "user-42", 93], ["checkout-v2", "user-1", 386],
    ["new-dashboard", "user-9399", 0], ["new-dashboard", "user-9013", 999], ["new-dashboard", "user-12893", 1_000],
    ["new-dashboard", "user-469", 4_999], ["new-dashboard", "user-9718", 5_000], ["new-dashboard", "user-456", 9_999],
  ])("matches the reference value of %s for %s", (flagKey, userId, bucket) => {
    expect(rolloutBucket(flagKey, userId)).toBe(bucket);
  });

  it("compares IDs exactly: capitals, spaces and numbers", () => {
    expect(["user-42 ", "User-42", "42"].map((userId) => rolloutBucket("new-dashboard", userId))).toEqual([2_606, 3_616, 1_483]);
  });

  it("keeps the flag key and the user ID apart", () => {
    expect([rolloutBucket("ab", "c"), rolloutBucket("a", "bc")]).toEqual([7_802, 9_572]);
  });
});

describe("the percentage", () => {
  it.each([[0, 0], [1, 1], [100, 121], [1_000, 1_040], [2_500, 2_564], [5_000, 5_036], [9_999, 9_999], [10_000, 10_000]])("at %i basis points, includes exactly %i of 10,000 users", (basisPoints, users) => {
    expect(included("new-dashboard", basisPoints)).toHaveLength(users);
  });

  it("gives every user the same answer again, in any order", () => {
    const answers = new Map(USERS.map((userId) => [userId, evaluateFlag("new-dashboard", at(1_000), userId)]));
    for (const userId of [...USERS].reverse()) expect(evaluateFlag("new-dashboard", at(1_000), userId)).toEqual(answers.get(userId));
  });

  it("only adds users when it is raised, and only removes them when it is lowered", () => {
    let before = new Set<string>();
    for (const basisPoints of [0, 1, 100, 1_000, 2_500, 2_501, 5_000, 7_500, 9_999, 10_000]) {
      const now = new Set(included("new-dashboard", basisPoints));
      expect([...before].filter((userId) => !now.has(userId))).toEqual([]);
      before = now;
    }
  });

  it.each([
    ["user-9399", 0, false], ["user-9399", 1, true], ["user-9013", 1_000, true], ["user-12893", 1_000, false],
    ["user-469", 5_000, true], ["user-9718", 5_000, false], ["user-456", 9_999, false], ["user-456", 10_000, true],
  ])("puts %s at %i basis points on the right side of the limit", (userId, basisPoints, value) => {
    expect(evaluateFlag("new-dashboard", at(basisPoints), userId)).toEqual({ value, reason: value ? "ROLLOUT" : "NOT_IN_ROLLOUT", bucket: rolloutBucket("new-dashboard", userId) });
  });

  it.each(["new-dashboard", "checkout-v2", "banner-text"])("includes about the chosen share of users of %s", (flagKey) => {
    for (const percent of [1, 5, 10, 25, 50, 75, 90, 99]) expect(Math.abs(included(flagKey, percent * 100).length / 100 - percent)).toBeLessThanOrEqual(2);
  });

  it("picks other users for another flag", () => {
    const others = new Set(included("checkout-v2", 1_000));
    // Two independent groups of 10% share about 1% of all users.
    expect(included("new-dashboard", 1_000).filter((userId) => others.has(userId))).toHaveLength(102);
  });

  it("includes a visitor without an ID only at 100%, and gives them no position", () => {
    expect([0, 5_000, 9_999, 10_000].map((basisPoints) => evaluateFlag("new-dashboard", at(basisPoints), null))).toEqual([
      ...Array(3).fill({ value: false, reason: "NOT_IN_ROLLOUT" }), { value: true, reason: "ROLLOUT" },
    ]);
  });

  it("comes after the kill switch, the state and an override", () => {
    const forced = { overrides: { "user-42": false } };
    const answers = [at(10_000, { killed: true }), at(10_000, { enabled: false }), at(10_000, forced)].map((flag) => evaluateFlag("new-dashboard", flag, "user-42"));
    expect(answers).toEqual([{ value: false, reason: "KILLED" }, { value: false, reason: "DISABLED" }, { value: false, reason: "OVERRIDE" }]);
  });

  it("isn't used for other types", () => {
    const text = at(0, { type: "string", onValue: "Sale", offValue: "" });
    expect(evaluateFlag("banner-text", text, "user-1")).toEqual({ value: "Sale", reason: "ENABLED" });
  });
});

describe("unusual names are ordinary text", () => {
  it.each([
    ["new-dashboard", "constructor", 300], ["new-dashboard", "__proto__", 1_498], ["constructor", "user-1", 4_532], ["__proto__", "user-1", 8_141],
    ["new-dashboard", "Zoë 👋", 5_567], ["new-dashboard", "x".repeat(5_000), 9_130],
    // Half of an emoji can't be written as UTF-8, and becomes the replacement character.
    ["new-dashboard", "\ud83d", 7_351],
  ])("%s for %s", (flagKey, userId, bucket) => {
    expect(evaluateFlag(flagKey, at(bucket), userId)).toEqual({ value: false, reason: "NOT_IN_ROLLOUT", bucket });
    expect(evaluateFlag(flagKey, at(bucket + 1), userId)).toEqual({ value: true, reason: "ROLLOUT", bucket });
  });
});
