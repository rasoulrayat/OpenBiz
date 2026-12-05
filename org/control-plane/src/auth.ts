import { bearer, type Env, HttpError, safeEqual, sha256Hex } from "./http";

export async function requireAdmin(request: Request, env: Env): Promise<void> {
  const token = bearer(request);
  if (!env.ADMIN_TOKEN || !token || !(await safeEqual(token, env.ADMIN_TOKEN)))
    throw new HttpError(401, "Invalid admin token.");
}

export interface HostIdentity {
  orgId: string;
  hostId: string;
}

export async function requireHost(request: Request, env: Env): Promise<HostIdentity> {
  const token = bearer(request);
  if (!token) throw new HttpError(401, "Missing host token.");
  const hash = await sha256Hex(token);
  const row = await env.DB.prepare("SELECT org_id, id FROM hosts WHERE token_hash = ?")
    .bind(hash)
    .first<{ org_id: string; id: string }>();
  if (!row) throw new HttpError(401, "Invalid host token.");
  return { orgId: row.org_id, hostId: row.id };
}
