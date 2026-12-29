// Shared contract between the server, the dashboard and the SDK.

export const ENVIRONMENT_TYPES = ["development", "staging", "production"] as const;
export type EnvironmentType = (typeof ENVIRONMENT_TYPES)[number];

export const FLAG_TYPES = ["boolean", "string", "number", "json"] as const;
export type FlagType = (typeof FLAG_TYPES)[number];

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/** A JSON flag holds an object or an array, never a bare value. */
export type JsonFlagValue = JsonValue[] | { [key: string]: JsonValue };

export type FlagValue = boolean | string | number | JsonFlagValue;

interface FlagBase<Type extends FlagType, Value extends FlagValue> {
  type: Type;
  enabled: boolean;
  /** Always false for string, number and JSON flags. */
  killed: boolean;
  onValue: Value;
  /** The configured default. Always false for Boolean flags. */
  offValue: Value;
  /** 0 to 10,000. Always 10,000 for string, number and JSON flags. */
  rolloutBasisPoints: number;
  /** Customer's user ID -> forced value. Read it with an own-property check. */
  overrides: Record<string, Value>;
}

export type BooleanFlag = FlagBase<"boolean", boolean>;
export type StringFlag = FlagBase<"string", string>;
export type NumberFlag = FlagBase<"number", number>;
export type JsonFlag = FlagBase<"json", JsonFlagValue>;

/** One flag in one environment, as the Config API sends it. */
export type FlagConfiguration = BooleanFlag | StringFlag | NumberFlag | JsonFlag;

/** The body of `GET /api/v1/config`. */
export interface EnvironmentConfiguration {
  environment: EnvironmentType;
  version: number;
  flags: Record<string, FlagConfiguration>;
  /** Only while a test runs. Its users already have their overrides in `flags`. */
  test?: RunningTest;
}

/** A running test of the Evaluation Lab, for the SDK. */
export interface RunningTest {
  id: string;
  /** Signs the pass of each test user. */
  secret: string;
  userIds: string[];
  /** The key of each tested flag -> its name, which the popup shows. */
  flags: Record<string, string>;
}

/** Why a user got a value. */
export type EvaluationReason =
  | "KILLED"
  | "DISABLED"
  | "OVERRIDE"
  | "ROLLOUT"
  | "NOT_IN_ROLLOUT"
  | "ENABLED";

export interface EvaluationResult {
  value: FlagValue;
  reason: EvaluationReason;
  /** The user's position, 0 to 9,999. Only when the rollout decided, and a user ID was given. */
  bucket?: number;
}

export const API_ERROR_STATUS = {
  VALIDATION_FAILED: 400,
  NOT_SIGNED_IN: 401,
  SDK_KEY_INVALID: 401,
  SDK_KEY_REVOKED: 401,
  ORIGIN_NOT_ALLOWED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VERSION_CONFLICT: 409,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  /** The change may or may not have been saved, because the last answer of the database never came. */
  NOT_CONFIRMED: 504,
} as const;
export type ApiErrorCode = keyof typeof API_ERROR_STATUS;

/** The body of every FlagCore error reply. */
export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string; fields?: Record<string, string> };
}
