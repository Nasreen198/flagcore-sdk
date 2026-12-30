import { LIMITS, overrideUserIdProblem } from "./evaluator";
import { now, since, type Moment } from "./moment";

const COLLECT_MS = 100;
/** A busy application has new visitors all the time. They are sent together. */
const PAUSE_MS = 10_000;
const TIMEOUT_MS = 3_000;
/** FlagCore keeps an ID for 30 days, so once a day is enough. */
const AGAIN_MS = 24 * 60 * 60_000;
const RETRY_MS = 60_000;
/** FlagCore keeps the newest 1,000. An application with more users must not fill its own memory. */
const MAX_REMEMBERED = 10_000;

/**
 * Tells FlagCore which user IDs the application knows, so that its owner can pick test users from a list.
 * Only when the application allows it. Nothing but the ID is sent, and nothing in the application waits for it.
 */
export function createUserList(address: string, sdkKey: string) {
  const waiting = new Set<string>();
  const sent = new Map<string, { at: Moment; again: number }>();
  let lastSent: Moment | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  function plan() {
    if (timer || closed) return;
    const pause = lastSent ? Math.max(COLLECT_MS, PAUSE_MS - since(lastSent)) : COLLECT_MS;
    timer = setTimeout(send, pause);
    // Only the first one may keep a finished program running, for a moment.
    if (lastSent) timer.unref?.();
  }

  async function send() {
    lastSent = now();
    const userIds = [...waiting].slice(0, LIMITS.usersPerReport);
    for (const userId of userIds) waiting.delete(userId);
    let arrived = false;
    try {
      const reply = await fetch(`${address}/users`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sdkKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ userIds }),
        redirect: "manual", // The key must never follow a redirect to another address.
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await reply.text();
      arrived = reply.ok;
    } catch {
      // Named again below. FlagCore's other answers already say what is wrong.
    }
    for (const userId of userIds) sent.set(userId, { at: now(), again: arrived ? AGAIN_MS : RETRY_MS });
    timer = undefined;
    if (waiting.size > 0) plan();
  }

  return {
    add(userId: string) {
      const last = sent.get(userId);
      if (closed || (last && since(last.at) < last.again) || waiting.size >= LIMITS.seenUsers) return;
      // FlagCore couldn't use such an ID for a test.
      if (overrideUserIdProblem(userId) !== null) return;
      if (sent.size >= MAX_REMEMBERED) sent.delete(sent.keys().next().value!);
      waiting.add(userId);
      sent.set(userId, { at: now(), again: Infinity }); // On its way.
      plan();
    },
    close() {
      closed = true;
      clearTimeout(timer);
    },
  };
}
