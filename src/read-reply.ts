import { ENVIRONMENT_TYPES, FLAG_TYPES, flagValueProblem, type EnvironmentConfiguration, type FlagConfiguration, type RunningTest } from "./evaluator";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function isFlag(value: unknown): value is FlagConfiguration {
  if (!isObject(value)) return false;
  const type = FLAG_TYPES.find((known) => known === value.type);
  return (
    type !== undefined &&
    typeof value.enabled === "boolean" &&
    typeof value.killed === "boolean" &&
    flagValueProblem(type, value.onValue) === null &&
    flagValueProblem(type, value.offValue) === null &&
    typeof value.rolloutBasisPoints === "number" &&
    isObject(value.overrides) &&
    Object.values(value.overrides).every((forced) => flagValueProblem(type, forced) === null)
  );
}

/** Without a readable test, the settings are still good. */
function isTest(value: unknown): value is RunningTest {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.secret === "string" &&
    Array.isArray(value.userIds) &&
    value.userIds.every((user) => typeof user === "string") &&
    isObject(value.flags) &&
    Object.values(value.flags).every((name) => typeof name === "string")
  );
}

/** The configuration in a `200` reply, or null if anything in it is wrong. */
export function readConfiguration(text: string): EnvironmentConfiguration | null {
  try {
    const body: unknown = JSON.parse(text);
    const valid =
      isObject(body) &&
      ENVIRONMENT_TYPES.some((known) => known === body.environment) &&
      Number.isSafeInteger(body.version) &&
      isObject(body.flags) &&
      Object.values(body.flags).every(isFlag);
    if (!valid) return null;
    if (!isTest(body.test)) delete body.test;
    return body as unknown as EnvironmentConfiguration;
  } catch {
    return null;
  }
}

/** True only for FlagCore's own refusal. A 401 from something in between isn't one. */
export function isKeyRejection(text: string): boolean {
  try {
    const body: unknown = JSON.parse(text);
    return isObject(body) && isObject(body.error) && ["SDK_KEY_INVALID", "SDK_KEY_REVOKED"].includes(String(body.error.code));
  } catch {
    return false;
  }
}
