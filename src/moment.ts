/**
 * One moment on two clocks. Somebody can set the time of the computer back, and the other
 * clock can stand still while the computer sleeps.
 */
export interface Moment {
  readonly time: number;
  readonly running: number;
}

export const now = (): Moment => ({ time: Date.now(), running: performance.now() });

/** Milliseconds since then. The longer time counts, so neither clock can make old settings look new. */
export const since = ({ time, running }: Moment): number => Math.max(Date.now() - time, performance.now() - running);
