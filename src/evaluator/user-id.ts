import { isStorableText } from "./flag-value";
import { LIMITS } from "./limits";

export type NormalizedUserId = { valid: true; userId: string | null } | { valid: false };

/**
 * Turns the ID an app passes into the text used for overrides and the rollout.
 * Missing, null or empty means "no user". A whole number becomes text, so its
 * override isn't missed, and so does an ID of MongoDB, which is an object.
 * Nothing is trimmed or lower-cased.
 */
export function normalizeUserId(value: unknown): NormalizedUserId {
  if (value === undefined || value === null || value === "") return { valid: true, userId: null };
  if (typeof value === "string") return { valid: true, userId: value };
  if (typeof value === "bigint" || (typeof value === "number" && Number.isSafeInteger(value))) {
    return { valid: true, userId: String(value) };
  }
  const hex: unknown = typeof value === "object" && "toHexString" in value && typeof value.toHexString === "function" ? value.toHexString() : undefined;
  return typeof hex === "string" && /^[\da-f]{24}$/.test(hex) ? { valid: true, userId: hex } : { valid: false };
}

/** Why an override can't be saved for this user ID, or null when it can. */
export function overrideUserIdProblem(userId: string): string | null {
  if (userId === "") return "Enter a user ID";
  if (userId.length > LIMITS.overrideUserIdLength) return `Can have at most ${LIMITS.overrideUserIdLength} characters`;
  // Such a space is almost always a copying mistake, and the override would never match.
  if (userId.trimStart() !== userId) return "Remove the space at the start";
  if (userId.trimEnd() !== userId) return "Remove the space at the end";
  return /\p{Cc}/u.test(userId) || !isStorableText(userId) ? "Contains a character that isn't allowed" : null;
}
