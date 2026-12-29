// For the tests only: a FlagCore that answers what a test tells it, and a clock that a test moves.
import { afterEach, beforeEach, expect, vi } from "vitest";
import { createFlagCoreClient, type FlagCoreClient, type FlagCoreError } from "./index";

export const KEY = "fc_dev_NOT_A_REAL_KEY";
export const ADDRESS = "https://flags.example.com";
export const flag = (enabled: boolean, more: object = {}) => ({ type: "boolean", enabled, killed: false, onValue: true, offValue: false, rolloutBasisPoints: 10_000, overrides: {}, ...more });
export const ok = (flags: object, version = 1) => new Response(JSON.stringify({ environment: "development", version, flags }), { headers: { etag: `"${version}"` } });
export const nothingNew = () => new Response(null, { status: 304 });
export const refusal = (code = "SDK_KEY_REVOKED") => new Response(JSON.stringify({ error: { code, message: "No" } }), { status: 401 });
export const offline = () => Promise.reject(new TypeError(`bad header ${KEY}`));

export const server = vi.fn<(url: string, init: RequestInit & { headers: Record<string, string> }) => Promise<Response>>();
export let errors: FlagCoreError[] = [];
let clients: FlagCoreClient[] = [];

export function create(options: object = {}): FlagCoreClient {
  const client = createFlagCoreClient({ sdkKey: KEY, baseUrl: ADDRESS, onError: (error) => void errors.push(error), ...options });
  clients.push(client);
  return client;
}
export const codes = () => errors.map(({ code }) => code);
export const wait = (milliseconds: number) => vi.advanceTimersByTimeAsync(milliseconds);
export const nextCheck = () => wait(10_000);
/** The ETag that request number `index` sent. */
export const sentEtag = (index: number) => server.mock.calls[index]![1].headers["If-None-Match"];

export function useTestServer(): void {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", server);
    server.mockReset();
    errors = [];
    clients = [];
  });
  afterEach(() => {
    for (const client of clients) client.close();
    // Whatever happened, no report may contain the key.
    expect(JSON.stringify(errors)).not.toContain(KEY);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
}
