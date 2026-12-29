import { isFlagKey, LIMITS, type FlagType } from "./evaluator";
import { now, since, type Moment } from "./moment";

/** Flags that are checked together are sent together. */
const COLLECT_MS = 100;
const TIMEOUT_MS = 3_000;
/** FlagCore forgets a flag that nobody asked for in 7 days, so one that is still missing is named again. */
const AGAIN_MS = 24 * 60 * 60_000;
const RETRY_MS = 60_000;

/**
 * Tells FlagCore which flags the application asks for although they don't exist, so that its owner can add them
 * with one click. Only the key and the type of a flag are sent, never a user ID.
 *
 * A failure isn't reported: the check has already reported FLAG_NOT_FOUND, and nothing in the application depends on this.
 */
export function createMissingFlags(address: string | null, sdkKey: string | undefined) {
  const waiting = new Map<string, FlagType>();
  const sent = new Map<string, { at: Moment; again: number }>();
  let planned = false;

  async function send() {
    const flags = [...waiting].map(([key, type]) => ({ key, type }));
    waiting.clear();
    planned = false;
    let arrived = false;
    try {
      const reply = await fetch(`${address}/missing-flags`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sdkKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ flags }),
        redirect: "manual", // The key must never follow a redirect to another address.
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await reply.text();
      arrived = reply.ok;
    } catch {
      // Tried again below.
    }
    for (const { key } of flags) sent.set(key, { at: now(), again: arrived ? AGAIN_MS : RETRY_MS });
  }

  return (key: string, type: FlagType) => {
    const last = sent.get(key);
    if (last ? since(last.at) < last.again : sent.size >= LIMITS.missingFlags) return; // Keys built from visitors' input must not fill the memory.
    if (!isFlagKey(key)) return;
    waiting.set(key, type);
    sent.set(key, { at: now(), again: Infinity }); // On its way.
    if (planned) return;
    planned = true;
    // A program that ends right after its checks waits for this, at most 3 seconds.
    setTimeout(send, COLLECT_MS);
  };
}
