import { normalizeUserId, type EnvironmentConfiguration, type FlagType } from "./evaluator";
import { evaluateFlag } from "./evaluator/evaluate";
import { apiAddress } from "./api-address";
import { MAX_AGE, REFRESH_INTERVAL, withinLimits } from "./limits";
import { createMissingFlags } from "./missing-flags";
import { now, since, type Moment } from "./moment";
import { isKeyRejection, readConfiguration } from "./read-reply";
import { createTestScript } from "./test-script";
import type { FlagCoreClient, FlagCoreError, FlagCoreErrorCode, FlagCoreOptions } from "./types";

export type { FlagCoreClient, FlagCoreError, FlagCoreErrorCode, FlagCoreOptions, UserId } from "./types";
export type { FlagConfiguration, JsonFlagValue } from "./evaluator";

const TIMEOUT_MS = 3_000;
/** A refused key is tried again, but rarely: the refusal may have been a mistake of the server. */
const REFUSED_KEY_MS = 5 * 60_000;
/** Without a result for this much longer than usual, checks wait for one. So a change takes effect within the interval plus this time. */
const LATE_MS = 5_000;
/** A time limit that is noticed this late says nothing about FlagCore: the application itself stood still. */
const NOTICE_MS = 500;
/** An app that builds flag keys from its visitors' input must not fill the memory. */
const MAX_FLAG_REPORTS = 1_000;
const MAX_KEY_LENGTH = 64;
const METHODS: Record<FlagType, string> = { boolean: "isEnabled", string: "getString", number: "getNumber", json: "getJson" };

/** Never contains the key itself. */
function findOptionProblem(sdkKey: unknown, address: string | null): string | null {
  if (typeof sdkKey !== "string" || sdkKey === "") return "sdkKey is missing";
  // Such as the dots of a shortened key. It couldn't even be sent.
  if (!/^[\x21-\x7e]+$/.test(sdkKey)) return "sdkKey contains a character that no key has. Copy the whole key";
  return address ? null : "baseUrl must be an https address, or http on localhost";
}

/**
 * Downloads the settings of one environment, keeps them in memory and asks for changes
 * regularly. Create one client for the whole application. It never throws.
 */
export function createFlagCoreClient(options: FlagCoreOptions): FlagCoreClient {
  // Plain JavaScript can leave the options out.
  const { sdkKey, baseUrl, refreshIntervalMs, maxStaleMs, onError } = options ?? ({} as FlagCoreOptions);
  const address = apiAddress(baseUrl);
  const optionProblem = findOptionProblem(sdkKey, address);
  const refresh = withinLimits("refreshIntervalMs", refreshIntervalMs, REFRESH_INTERVAL);
  const maxAge = withinLimits("maxStaleMs", maxStaleMs, MAX_AGE);

  let saved: { configuration: EnvironmentConfiguration; etag: string | null; confirmed: Moment } | null = null;
  let started = false;
  let closed = false;
  /** The start of the newest attempt, and its end. */
  let newest: Moment | undefined;
  let loading: Promise<void> | undefined;
  /**
   * The start of the last attempt that had a result, good or bad. Some hosts freeze an application
   * between two visitors. Its attempts start then, but never get an answer.
   */
  let lastResult: Moment | undefined;
  /** From that attempt to the next one: longer after a refused key. */
  let pause = refresh.ms;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const reportedProblems = new Set<FlagCoreErrorCode>();
  const reportedFlags = new Set<string>();
  const tellMissing = createMissingFlags(address, sdkKey);

  function report(error: FlagCoreError) {
    try {
      if (typeof onError !== "function") return console.warn(`[flagcore] ${error.code}: ${error.message}`);
      // The app's handler may be async. Its failure must not stop the app either.
      const result: unknown = onError(error);
      Promise.resolve(result).catch(() => {});
    } catch {
      // The app's own handler failed. The SDK never throws into the app.
    }
  }

  /** Connection problems: each kind once, until FlagCore answers again. Not on every attempt. */
  function reportProblem(code: FlagCoreErrorCode, message: string) {
    if (reportedProblems.has(code)) return;
    reportedProblems.add(code);
    report({ code, message });
  }

  /** Problems with one flag: once for each flag and code. */
  function reportFlag(code: FlagCoreErrorCode, flagKey: string | undefined, message: string) {
    const id = `${code}:${flagKey}`;
    if (reportedFlags.has(id) || reportedFlags.size >= MAX_FLAG_REPORTS) return;
    reportedFlags.add(id);
    report(flagKey === undefined ? { code, message } : { code, message, flagKey });
  }

  /** The settings, unless they are too old. Tested at every check, so it doesn't depend on a timer. */
  function usable(): EnvironmentConfiguration | null {
    if (saved && since(saved.confirmed) > maxAge.ms) {
      saved = null;
      report({ code: "CONFIG_EXPIRED", message: "FlagCore hasn't confirmed the saved settings for longer than maxStaleMs. Every check returns its fallback until it answers." });
    }
    return saved && saved.configuration;
  }

  async function ask(url: string, signal: AbortSignal): Promise<{ status: number; etag: string | null; text: string }> {
    const known = saved?.etag;
    const reply = await fetch(url, {
      headers: { Authorization: `Bearer ${sdkKey}`, ...(known ? { "If-None-Match": known } : {}) },
      redirect: "manual", // The key must never follow a redirect to another address.
      cache: "no-store",
      signal,
    });
    const text = await reply.text();
    // "Nothing new", but the settings got too old in the meantime and are gone. So ask for all of them.
    if (reply.status === 304 && known && !saved) return ask(url, signal);
    return { status: reply.status, etag: reply.headers.get("etag"), text };
  }

  function planNext(milliseconds: number, attempt: Moment) {
    clearTimeout(timer);
    if (closed) return;
    timer = setTimeout(load, milliseconds - since(attempt));
    timer.unref?.(); // Doesn't keep a finished program running. Only Node.js has it.
  }

  const isLate = () => !lastResult || since(lastResult) > pause + LATE_MS;
  const isOver = (attempt: Moment) => since(attempt) > TIMEOUT_MS + NOTICE_MS;

  function load() {
    if (!address) return;
    newest = now();
    // Planned at once, so nothing that happens to this attempt can stop the next one.
    // It ends after 3 seconds, so two normally never run at the same time.
    planNext(refresh.ms, newest);
    loading = attemptToLoad(`${address}/config`, newest);
  }

  async function attemptToLoad(url: string, attempt: Moment): Promise<void> {
    try {
      const { status, etag, text } = await ask(url, AbortSignal.timeout(TIMEOUT_MS));
      // The application stood still during this attempt, and a newer one has started.
      if (attempt !== newest) return;
      lastResult = attempt;
      pause = refresh.ms;

      if (status === 200) {
        const configuration = readConfiguration(text);
        if (!configuration) return reportProblem("INVALID_RESPONSE", "FlagCore's reply wasn't a valid configuration. It was ignored.");
        // Saved together, and only after checking, so old flags never get a new ETag.
        saved = { configuration, etag, confirmed: attempt };
      } else if (status === 304 && saved) {
        saved.confirmed = attempt;
      } else if (status === 401 && isKeyRejection(text)) {
        saved = null;
        pause = REFUSED_KEY_MS;
        planNext(pause, attempt);
        return reportProblem("KEY_REJECTED", "FlagCore refused the SDK key. Every check returns its fallback.");
      } else {
        return reportProblem("SERVER", `FlagCore answered with status ${status}. Check the address if this stays.`);
      }
      reportedProblems.clear();
    } catch (error) {
      if (isOver(attempt)) return;
      lastResult = attempt;
      pause = refresh.ms;
      // Fixed messages: Node's own error text can contain the key.
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      if (timedOut) reportTimeout();
      else reportProblem("NETWORK", "Couldn't connect to FlagCore.");
    }
  }

  const reportTimeout = () => reportProblem("TIMEOUT", "FlagCore didn't answer within 3 seconds.");

  /**
   * Before each check. Normally there is nothing to wait for: the settings are in memory. Checks wait
   * only for the first attempt, and after the application stood still. They share one attempt.
   */
  async function upToDate(): Promise<void> {
    if (!started && !closed) {
      // Set first: the app's onError may check a flag itself.
      started = true;
      for (const { problem } of [refresh, maxAge]) if (problem) report({ code: "INVALID_OPTION", message: `${problem}.` });
      if (optionProblem) report({ code: "INVALID_OPTION", message: `${optionProblem}. Every check returns its fallback.` });
    }
    if (optionProblem) return;
    // The second time is for an attempt that had no result, because the application stood still during it.
    for (let time = 0; time < 2 && isLate(); time++) {
      if (!newest || isOver(newest)) {
        if (closed) return;
        load();
      }
      await loading;
    }
    if (newest && !closed && isLate()) {
      // An overloaded application. The next checks mustn't wait again, one after the other.
      lastResult = newest;
      reportTimeout();
    }
  }

  /** What one user gets, or the fallback. The same for every type of flag. */
  async function read<Value>(type: FlagType, flagKey: string, userId: unknown, fallback: Value): Promise<Value> {
    // Plain JavaScript can pass on what a visitor sent. Some objects can't even be put into a message,
    // and long texts would stay in the memory, because each reported key does.
    if (typeof flagKey !== "string" || flagKey.length > MAX_KEY_LENGTH) {
      reportFlag("INVALID_ARGUMENT", undefined, `The flag key must be text with at most ${MAX_KEY_LENGTH} characters. The check returned its fallback.`);
      return fallback;
    }
    const user = normalizeUserId(userId);
    if (!user.valid) {
      reportFlag("INVALID_ARGUMENT", flagKey, "The user ID must be text or a whole number. It was treated as no user.");
    }
    await upToDate();
    const configuration = usable();
    if (!configuration) return fallback;
    const { flags } = configuration;
    // Own keys only: "constructor" is a valid flag key.
    const flag = Object.hasOwn(flags, flagKey) ? flags[flagKey] : undefined;
    if (!flag) {
      reportFlag("FLAG_NOT_FOUND", flagKey, `There is no flag "${flagKey}" in this environment.`);
      if (!closed) tellMissing(flagKey, type);
      return fallback;
    }
    if (flag.type !== type) {
      reportFlag("TYPE_MISMATCH", flagKey, `"${flagKey}" is a ${flag.type} flag. ${METHODS[type]} is for ${type} flags.`);
      return fallback;
    }
    const { value } = evaluateFlag(flagKey, flag, user.valid ? user.userId : null);
    // Loading checked that the values fit the type of the flag. JSON is copied: if the app
    // changes what it got, the saved settings and other users must not change with it.
    return (type === "json" ? structuredClone(value) : value) as Value;
  }

  return {
    async ready() {
      await upToDate();
      return usable() !== null;
    },
    isEnabled: (flagKey, userId, fallback = false) => read("boolean", flagKey, userId, fallback),
    getString: (flagKey, userId, fallback) => read("string", flagKey, userId, fallback),
    getNumber: (flagKey, userId, fallback) => read("number", flagKey, userId, fallback),
    getJson: (flagKey, userId, fallback) => read("json", flagKey, userId, fallback),
    async testScript(userId, options) {
      const user = normalizeUserId(userId);
      if (!user.valid || user.userId === null) return "";
      await upToDate();
      const configuration = usable();
      if (!address || !configuration?.test) return "";
      return createTestScript(address, configuration.test, configuration.flags, user.userId, options?.nonce);
    },
    close() {
      closed = true;
      clearTimeout(timer);
    },
  };
}
