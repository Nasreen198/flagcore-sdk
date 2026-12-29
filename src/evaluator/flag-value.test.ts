import { describe, expect, it } from "vitest";
import { flagValueProblem, type FlagType } from "./index";

const nested = (levels: number) => JSON.parse("[".repeat(levels) + "]".repeat(levels)) as unknown;

describe("flagValueProblem", () => {
  it.each<[FlagType, unknown]>([
    ["boolean", true],
    ["boolean", false],
    ["string", ""],
    ["string", "123"],
    ["string", "null"],
    ["string", "👍".repeat(2_048)],
    ["number", 0],
    ["number", -2.5e-7],
    ["number", Number.MAX_VALUE],
    ["json", {}],
    ["json", []],
    ["json", { a: [1, null, true, "x", { b: {} }] }],
    ["json", ["x".repeat(16 * 1_024 - 4)]],
    ["json", nested(100)],
  ])("accepts a %s value: %j", (type, value) => {
    expect(flagValueProblem(type, value)).toBeNull();
  });

  it.each<[FlagType, string, unknown]>([
    ["boolean", "text", "true"],
    ["boolean", "a number", 1],
    ["string", "a number", 123],
    ["string", "nothing", null],
    ["string", "4,097 characters", "x".repeat(4_097)],
    ["string", "U+0000", "a\u0000b"],
    ["string", "half a character", "a\ud83d"],
    ["number", "text", "12"],
    ["number", "infinity", Number.POSITIVE_INFINITY],
    ["number", "no number", Number.NaN],
    ["number", "a missing value", undefined],
    ["json", "plain text", "text"],
    ["json", "a plain number", 5],
    ["json", "null", null],
    ["json", "16 KB and one byte", ["x".repeat(16 * 1_024 - 3)]],
    ["json", "16 KB counted in bytes, not characters", ["é".repeat(9_000)]],
    ["json", "U+0000 inside", { a: [{ b: "\u0000" }] }],
    ["json", "U+0000 in a name", { "a\u0000": 1 }],
    ["json", "a number that is too large", JSON.parse('{"a":1e999}')],
    ["json", "101 levels", nested(101)],
    ["json", "20,000 levels", nested(20_000)],
  ])("refuses for %s: %s", (type, _name, value) => {
    expect(flagValueProblem(type, value)).toEqual(expect.any(String));
  });
});
