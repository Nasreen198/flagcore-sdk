const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Where FlagCore answers an SDK, or null. The key is only sent over https, except on this computer. */
export function apiAddress(baseUrl: unknown): string | null {
  if (typeof baseUrl !== "string" || !URL.canParse(baseUrl)) return null;
  const { protocol, hostname, origin, pathname } = new URL(baseUrl);
  if (protocol !== "https:" && !(protocol === "http:" && LOCAL_HOSTS.includes(hostname))) return null;
  return `${origin}${pathname.replace(/\/+$/, "")}/api/v1`;
}
