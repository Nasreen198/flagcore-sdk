/**
 * Your own ID of the signed-in user. Without one, leave it out or pass null. It never leaves your app, except for
 * users whose ID you entered in FlagCore for a test in the Evaluation Lab, and only while that test runs.
 */
export type UserId = string | null | undefined;

export type FlagCoreErrorCode =
  | "NETWORK"
  | "TIMEOUT"
  | "SERVER"
  | "INVALID_RESPONSE"
  | "KEY_REJECTED"
  | "CONFIG_EXPIRED"
  | "FLAG_NOT_FOUND"
  | "TYPE_MISMATCH"
  | "INVALID_OPTION"
  | "INVALID_ARGUMENT";

export interface FlagCoreError {
  readonly code: FlagCoreErrorCode;
  /** Never contains the SDK key. */
  readonly message: string;
  readonly flagKey?: string;
}

export interface FlagCoreOptions {
  /** If missing, this is reported and every check returns its fallback. */
  sdkKey: string | undefined;
  /** https, except for localhost. */
  baseUrl: string | undefined;
  /**
   * How often the SDK asks for changes: 10 seconds, unless you choose from 5 seconds (5_000) to 5 minutes (300_000).
   * A change reaches your app within this time plus 5 seconds.
   */
  refreshIntervalMs?: number;
  /**
   * How long the saved settings are used when FlagCore can't be reached: 24 hours, unless you choose
   * from 15 minutes (900_000) to 7 days (604_800_000). After that, every check returns its fallback.
   */
  maxStaleMs?: number;
  onError?: (error: FlagCoreError) => void;
}

/** Each check gives the user's value, or the fallback when FlagCore can't answer. Nothing here ever throws. */
export interface FlagCoreClient {
  /** Optional: waits for the first settings, at most 3 seconds. True if there are any. */
  ready(): Promise<boolean>;
  /** For a boolean flag. The fallback is false, unless you give another. */
  isEnabled(flagKey: string, userId?: UserId, fallback?: boolean): Promise<boolean>;
  /** For a string flag. */
  getString(flagKey: string, userId: UserId, fallback: string): Promise<string>;
  /** For a number flag. */
  getNumber(flagKey: string, userId: UserId, fallback: number): Promise<number>;
  /**
   * For a JSON flag. You get your own copy. TypeScript takes the type from the fallback,
   * but nobody checks that the saved JSON has the same shape.
   */
  getJson<T>(flagKey: string, userId: UserId, fallback: T): Promise<T>;
  /**
   * For the pages of your app: put the text into the <head>, as it is. It is empty, unless this user is in a running test
   * of the Evaluation Lab. Then the page notices errors, asks the user, and tells FlagCore. Mark each feature with
   * data-flag="its-key". With a Content Security Policy, pass the nonce of your scripts.
   */
  testScript(userId?: UserId, options?: { nonce?: string }): Promise<string>;
  /** Stops asking for changes. The last settings stay in use, up to maxStaleMs. */
  close(): void;
}
