export interface Limits {
  least: number;
  usual: number;
  most: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** What an application may choose, in milliseconds. */
export const REFRESH_INTERVAL: Limits = { least: 5_000, usual: 10_000, most: 5 * MINUTE };
/** Never without an end, and always far above the refresh interval, so that a delay can't clear the settings. */
export const MAX_AGE: Limits = { least: 15 * MINUTE, usual: 24 * HOUR, most: 7 * 24 * HOUR };

/** The nearest allowed number. Whoever asks for a stricter setting never gets a looser one without being told. */
export function withinLimits(name: string, wanted: unknown, { least, usual, most }: Limits): { ms: number; problem: string | null } {
  if (wanted === undefined) return { ms: usual, problem: null };
  const ms = typeof wanted !== "number" || Number.isNaN(wanted) ? usual : Math.min(most, Math.max(least, wanted));
  return { ms, problem: ms === wanted ? null : `${name} must be a number from ${least} to ${most}. ${ms} is used` };
}
