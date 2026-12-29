import { createHash } from "node:crypto";
import { FULL_ROLLOUT } from "./limits";

/**
 * The fixed position of one user for one flag, from 0 to 9,999. It depends on nothing else, so
 * the same user always gets the same one, and raising the percentage only adds users.
 * A flag key can't contain ":", so two different pairs never give the same text.
 */
export function rolloutBucket(flagKey: string, userId: string): number {
  // Unsigned: a signed number would put half of all users in at 0%.
  return createHash("sha256").update(`${flagKey}:${userId}`, "utf8").digest().readUInt32BE(0) % FULL_ROLLOUT;
}
