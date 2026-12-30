export const LIMITS = {
  nameLength: 100,
  descriptionLength: 500,
  flagKeyLength: 64,
  overrideUserIdLength: 256,
  stringValueLength: 4_096,
  jsonValueBytes: 16 * 1_024,
  jsonValueDepth: 100,
  requestBodyBytes: 64 * 1_024,
  overridesPerFlag: 1_000,
  configurationBytes: 1_024 * 1_024,
  /** Flags that applications ask for although they don't exist: for each project, and for each running SDK. */
  missingFlags: 100,
  /** Users of one group, and of one test in the Evaluation Lab. */
  groupUsers: 100,
  groupsPerProject: 50,
  /** User IDs that an application shows to its owner: the newest of each environment, and how many arrive together. */
  seenUsers: 1_000,
  usersPerReport: 100,
  /** What the page of a test user can send. */
  pageLength: 200,
  errorLength: 300,
  feedbackLength: 300,
} as const;

/** 100% as basis points. 25% is 2,500. */
export const FULL_ROLLOUT = 10_000;
