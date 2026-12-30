import { describe, expect, it } from "vitest";
import { isFlagKey, normalizeUserId, overrideUserIdProblem } from "./index";

describe("isFlagKey", () => {
  it.each(["new-dashboard", "a", "banner_text.v2", "constructor", "x".repeat(64)])("accepts %s", (key) => {
    expect(isFlagKey(key)).toBe(true);
  });

  it.each(["", "New", "a b", "a:b", "é", "new-dashboard\n", "x".repeat(65)])("refuses %j", (key) => {
    expect(isFlagKey(key)).toBe(false);
  });
});

describe("normalizeUserId", () => {
  it.each([undefined, null, ""])("treats %j as no user", (value) => {
    expect(normalizeUserId(value)).toEqual({ valid: true, userId: null });
  });

  it("turns a whole number into text", () => {
    expect(normalizeUserId(42)).toEqual({ valid: true, userId: "42" });
    expect(normalizeUserId(0)).toEqual({ valid: true, userId: "0" });
    // Too large for a normal number, as in some databases.
    expect(normalizeUserId(9_007_199_254_740_993n)).toEqual({ valid: true, userId: "9007199254740993" });
  });

  it("turns an ID of MongoDB into its text", () => {
    expect(normalizeUserId({ toHexString: () => "65a1b2c3d4e5f60718293a4b" })).toEqual({ valid: true, userId: "65a1b2c3d4e5f60718293a4b" });
  });

  it("keeps text exactly as it is", () => {
    expect(normalizeUserId(" User-1 ")).toEqual({ valid: true, userId: " User-1 " });
  });

  it.each([[1.5], [Number.NaN], [2 ** 53], [true], [{}], [[]], [{ toHexString: () => "me" }], [{ toHexString: 1 }]])("refuses %j", (value) => {
    expect(normalizeUserId(value)).toEqual({ valid: false });
  });
});

describe("user IDs that can have an override", () => {
  it.each(["42", "User-1", "a b", "x".repeat(256), "Zoë 👋", "constructor"])("accepts %j", (userId) => {
    expect(overrideUserIdProblem(userId)).toBeNull();
  });

  it.each([
    ["", "Enter"], [" ", "start"], [" user-1", "start"], ["user-1 ", "end"], ["user-1\n", "end"], ["\u00a0user-1", "start"], ["x".repeat(257), "256"],
    ["user\t1", "character"], ["user\u0000", "character"], ["user\u009f", "character"], ["\ud83d", "character"],
  ])("refuses %j", (userId, reason) => {
    expect(overrideUserIdProblem(userId)).toContain(reason);
  });
});
