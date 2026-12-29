import { LIMITS } from "./limits";
import type { FlagType } from "./types";

/** PostgreSQL can't store U+0000 or half of a surrogate pair. */
export const isStorableText = (value: string) => !/\u0000|\p{Surrogate}/u.test(value);

const BAD_TEXT = "Contains a character that isn't allowed";
const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/** Looks at every part without calling itself, so deep nesting can't overflow the stack. */
function jsonProblem(root: object): string | null {
  const waiting: [value: unknown, depth: number][] = [[root, 1]];
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    const [value, depth] = next;
    if (typeof value === "string" && !isStorableText(value)) return BAD_TEXT;
    // A number such as 1e999 becomes Infinity, which JSON would silently save as null.
    if (typeof value === "number" && !Number.isFinite(value)) return "Contains a number that is too large";
    if (typeof value !== "object" || value === null) continue;
    if (depth > LIMITS.jsonValueDepth) return `Can be nested at most ${LIMITS.jsonValueDepth} levels deep`;
    if (!Object.keys(value).every(isStorableText)) return BAD_TEXT;
    for (const part of Object.values(value)) waiting.push([part, depth + 1]);
  }
  return jsonBytes(root) > LIMITS.jsonValueBytes ? "Can be at most 16 KB" : null;
}

/** Why a value can't be saved for this type of flag, or null when it can. Nothing is converted. */
export function flagValueProblem(type: FlagType, value: unknown): string | null {
  switch (type) {
    case "boolean":
      return typeof value === "boolean" ? null : "Must be true or false";
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? null : "Must be a number";
    case "string":
      if (typeof value !== "string") return "Must be text";
      if (value.length > LIMITS.stringValueLength) return "Can have at most 4,096 characters";
      return isStorableText(value) ? null : BAD_TEXT;
    case "json":
      return typeof value === "object" && value !== null ? jsonProblem(value) : "Must be a JSON object or array";
  }
}
