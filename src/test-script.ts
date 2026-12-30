import { createHmac } from "node:crypto";
import type { FlagConfiguration, RunningTest } from "./evaluator";
import { evaluateFlag } from "./evaluator/evaluate";

/** Good for one user in one running test, and for nothing else. FlagCore checks it with the same secret. */
export function createPass({ id, secret }: RunningTest, userId: string): string {
  const signature = createHmac("sha256", secret).update(`${id}.${userId}`).digest("base64url");
  return `${id}.${Buffer.from(userId).toString("base64url")}.${signature}`;
}

/**
 * Starts before anything else on the page, so that an early error isn't missed. It only keeps errors and requests until
 * FlagCore's script takes over. If that never loads, the page works as always.
 */
const LISTEN = `(t=>{if(window.flagcoreTest)return;window.flagcoreTest=t;t.errors=[];t.requests=[];t.fetch=window.fetch.bind(window);
const f=e=>{t.report?t.report(e):t.errors.length<20&&t.errors.push(e)};
addEventListener("error",e=>{if(e.error||e.message)f(e.error||e.message)});addEventListener("unhandledrejection",e=>f(e.reason));
const c=console.error;console.error=(...a)=>{c.apply(console,a);f(a)};
window.fetch=(...a)=>{const p=t.fetch(...a);const r=[a[0],a[1],p,Date.now()];t.request?t.request(r):t.requests.length<50&&t.requests.push(r);return p}})`;

/** The user gets nothing of a feature that they don't have, so its page can't tell anything about it. */
function testedFlags({ flags: names }: RunningTest, flags: Record<string, FlagConfiguration>, userId: string): Record<string, string> {
  const has = (key: string) => {
    const flag = Object.hasOwn(flags, key) ? flags[key] : undefined;
    return flag !== undefined && (flag.type !== "boolean" || evaluateFlag(key, flag, userId).value === true);
  };
  return Object.fromEntries(Object.entries(names).filter(([key]) => has(key)));
}

interface TestSettings {
  address: string;
  pass: string;
  /** The features of the test that this user has, with their names. */
  flags: Record<string, string>;
  /** The ones that the application asked for while it made this answer. So they are on the page, also without a mark. */
  open?: string[];
}

/** What the page of a test user needs, or null for everyone else. */
export function testSettings(apiAddress: string, test: RunningTest, flags: Record<string, FlagConfiguration>, userId: string, asked?: ReadonlySet<string>): TestSettings | null {
  if (!test.userIds.includes(userId)) return null;
  const tested = testedFlags(test, flags, userId);
  const open = asked && Object.keys(tested).filter((key) => asked.has(key));
  if (open ? open.length === 0 : Object.keys(tested).length === 0) return null;
  return { address: apiAddress, pass: createPass(test, userId), flags: tested, ...(open ? { open } : {}) };
}

/** Servers and browsers refuse an answer whose headers are too long. */
const MAX_HEADER = 8_000;

/** The settings as text for a header, with nothing but the flags of this answer. */
export function inHeader(found: TestSettings | null): string {
  if (!found) return "";
  const { flags, open = [] } = found;
  const text = Buffer.from(JSON.stringify({ ...found, flags: Object.fromEntries(open.map((key) => [key, flags[key]])) })).toString("base64url");
  return text.length > MAX_HEADER ? "" : text;
}

/** Two script elements for the page of a test user, or an empty text for everyone else. */
export function createTestScript(found: TestSettings | null, nonce: unknown): string {
  if (!found) return "";
  // "<" could end the script element.
  const settings = JSON.stringify(found).replaceAll("<", "\\u003c");
  const allowed = typeof nonce === "string" && /^[\w+/=-]+$/.test(nonce) ? ` nonce="${nonce}"` : "";
  const source = `${found.address.slice(0, -"/api/v1".length)}/feedback.js`.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  return `<script${allowed}>${LISTEN}(${settings})</script><script${allowed} async src="${source}"></script>`;
}
