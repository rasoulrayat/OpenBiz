export interface OrgSyncSettings {
  readonly url: string;
  readonly token: string;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);

export function readOrgSyncSettings(env: Readonly<Record<string, string | undefined>>): OrgSyncSettings | null {
  const rawUrl = env.OPENBOT_ORG_URL?.trim();
  const token = env.OPENBOT_ORG_HOST_TOKEN?.trim();
  if (!rawUrl || !token) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const secure = parsed.protocol === "https:";
  const loopback = parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname);
  if (!secure && !loopback) return null;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  return { url: `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`, token };
}
