import { LIMITS } from "./limits";

/** Lowercase letters, numbers, `-`, `_` and `.`; 1 to 64 characters. */
export function isFlagKey(value: string): boolean {
  return value.length <= LIMITS.flagKeyLength && /^[a-z0-9._-]+$/.test(value);
}
