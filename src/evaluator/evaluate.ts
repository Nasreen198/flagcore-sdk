import { rolloutBucket } from "./bucket";
import { FULL_ROLLOUT } from "./limits";
import type { EvaluationResult, FlagConfiguration } from "./types";

/**
 * What one user gets, and why. The first rule that matches wins:
 * kill switch, on or off, override, rollout. The user ID comes from `normalizeUserId`.
 */
export function evaluateFlag(flagKey: string, flag: FlagConfiguration, userId: string | null): EvaluationResult {
  if (flag.killed) return { value: flag.offValue, reason: "KILLED" };
  if (!flag.enabled) return { value: flag.offValue, reason: "DISABLED" };
  // Own keys only: "constructor" can be a user ID.
  const forced = userId !== null && Object.hasOwn(flag.overrides, userId) ? flag.overrides[userId] : undefined;
  if (forced !== undefined) return { value: forced, reason: "OVERRIDE" };
  if (flag.type !== "boolean") return { value: flag.onValue, reason: "ENABLED" };
  // Without a user there is no position, so only 100% includes them.
  const position = userId === null ? {} : { bucket: rolloutBucket(flagKey, userId) };
  const included = (position.bucket ?? FULL_ROLLOUT - 1) < flag.rolloutBasisPoints;
  return included ? { value: flag.onValue, reason: "ROLLOUT", ...position } : { value: flag.offValue, reason: "NOT_IN_ROLLOUT", ...position };
}
