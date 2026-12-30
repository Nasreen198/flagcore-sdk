import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";
import type { IncomingMessage, OutgoingHttpHeader, ServerResponse } from "node:http";

/** One request to the application, from its start to its answer. */
export interface Visit {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  /** Whom the application asked for. Null when it was more than one, such as in a list of all users. */
  userId?: string | null;
  /** The flags that it asked for. */
  readonly asked: Set<string>;
  /** The answer gets the script, if it is for one test user. */
  followed: boolean;
  /** The application adds the script to its page itself. */
  byHand: boolean;
}

const visits = new AsyncLocalStorage<Visit>();
let watching = false;

/** From now on, a check knows which request it belongs to. Node.js itself says when one starts, so this works with every framework. */
export function watchVisits(): void {
  if (watching) return;
  watching = true;
  subscribe("http.server.request.start", (message) => {
    const { request, response } = message as Pick<Visit, "request" | "response">;
    visits.enterWith({ request, response, asked: new Set(), followed: false, byHand: false });
  });
}
export const currentVisit = (): Visit | undefined => visits.getStore();

/** The browser gets this with an answer that isn't a page, for websites that are separate from their server. */
export const TEST_HEADER = "flagcore-test";

export interface Additions {
  /** Two script elements, or an empty text. */
  script(nonce: string | undefined): string;
  header(): string;
  /** The policy of a page may forbid the script. */
  onPolicy(policy: string): void;
}

type GivenHeaders = Record<string, OutgoingHttpHeader> | [string, OutgoingHttpHeader][] | OutgoingHttpHeader[] | undefined;
/** Node.js takes an object, pairs, or one list with names and values in turn. */
function headersOf(given: GivenHeaders): [string, OutgoingHttpHeader | undefined][] {
  if (!Array.isArray(given)) return Object.entries(given ?? {});
  if (Array.isArray(given[0])) return given as [string, OutgoingHttpHeader][];
  return given.flatMap((name, at) => (at % 2 ? [] : [[String(name), given[at + 1] as OutgoingHttpHeader] as [string, OutgoingHttpHeader]]));
}

/** A page whose <head> hasn't come after this much isn't a page that a browser opens. */
const MAX_START = 256 * 1024;

/**
 * Puts the script into the page that answers this request, or the header into any other answer. Only called for users
 * of a running test. Whatever happens in here, the application's own answer arrives.
 */
export function addToAnswer({ request, response }: Visit, additions: Additions): void {
  if (response.headersSent || request.method === "HEAD") return;
  if (request.headers.accept?.includes("text/html")) {
    // A compressed page can't be changed, and "nothing new" would show an old page without the script.
    for (const name of ["accept-encoding", "if-none-match", "if-modified-since"]) delete request.headers[name];
  }
  const { writeHead, write, end } = response;
  let decided = false;
  /** The script while it still has to be added, with the start of the page. */
  let script: Buffer | undefined;
  let start: Buffer[] = [];

  function decide() {
    if (decided) return;
    decided = true;
    try {
      const type = String(response.getHeader("content-type") ?? "");
      if (!/^text\/html\b/i.test(type)) {
        // Somebody else could get a stored answer.
        if (/\b(public|s-maxage)\b/i.test(String(response.getHeader("cache-control") ?? ""))) return;
        const header = additions.header();
        if (!header) return;
        response.setHeader(TEST_HEADER, header);
        if (request.headers.origin) response.appendHeader("access-control-expose-headers", TEST_HEADER);
        return;
      }
      if (response.getHeader("content-encoding") || /charset=(?!"?utf-?8)/i.test(type)) return;
      const policy = [response.getHeader("content-security-policy") ?? []].flat().join(", ");
      const text = additions.script(/'nonce-([\w+/=-]+)'/.exec(policy)?.[1]);
      if (!text) return;
      if (/\b(script|connect|default)-src\b/.test(policy)) additions.onPolicy(policy);
      script = Buffer.from(text);
      response.removeHeader("content-length");
      response.removeHeader("etag");
      response.setHeader("cache-control", "no-store");
    } catch {
      script = undefined;
    }
  }

  /** What to send now. Undefined while the <head> hasn't come. */
  function change(part: unknown, encoding: unknown, last: boolean): Buffer | undefined {
    if (typeof part === "string") start.push(Buffer.from(part, typeof encoding === "string" ? (encoding as BufferEncoding) : "utf8"));
    else if (part) start.push(Buffer.from(part as Uint8Array));
    const all = Buffer.concat(start);
    // One sign for each byte, so a place in this text is the same place in the page.
    const head = /<head(\s[^>]*)?>/i.exec(all.toString("latin1"));
    if (!head && !last && all.length < MAX_START) return undefined;
    const added = head && script ? [all.subarray(0, head.index + head[0].length), script, all.subarray(head.index + head[0].length)] : [all];
    script = undefined;
    start = [];
    return Buffer.concat(added);
  }

  response.writeHead = function (status: number, reason?: unknown, more?: unknown) {
    const given = (typeof reason === "string" ? more : (reason ?? more)) as GivenHeaders;
    const known = new Set<string>();
    for (const [name, value] of headersOf(given)) {
      if (value === undefined) continue;
      if (known.has(name.toLowerCase())) response.appendHeader(name, value as string); // Such as two cookies.
      else response.setHeader(name, value);
      known.add(name.toLowerCase());
    }
    decide();
    // Everything else is set on the answer already.
    return (writeHead as (...parts: unknown[]) => ServerResponse).apply(response, typeof reason === "string" ? [status, reason] : [status]);
  } as typeof writeHead;

  response.write = function (part: unknown, encoding?: unknown, done?: unknown) {
    if (!response.headersSent) decide();
    if (!script) return write.call(response, part, encoding as BufferEncoding, done as () => void);
    const callback = typeof encoding === "function" ? encoding : done;
    const next = change(part, encoding, false);
    if (next) return write.call(response, next, undefined as never, callback as () => void);
    if (typeof callback === "function") queueMicrotask(callback as () => void);
    return true;
  } as typeof write;

  response.end = function (part?: unknown, encoding?: unknown, done?: unknown) {
    if (!response.headersSent) decide();
    if (!script) return end.call(response, part, encoding as BufferEncoding, done as () => void);
    const callback = [part, encoding, done].find((one) => typeof one === "function");
    return end.call(response, change(typeof part === "function" ? undefined : part, encoding, true), undefined as never, callback as () => void);
  } as typeof end;
}
