import { decodeOrgAuditUpload, ORG_HTTP, type OrgAuditUpload } from "../../../src/main/org/org-contract";
import adminHtml from "./admin.html";
import { requireAdmin, requireHost } from "./auth";
import { handleGateway } from "./gateway";
import { handleGatewayAdmin } from "./gateway-admin";
import { type Env, HttpError, json, readBody } from "./http";
import { handleProvision } from "./member";
import { MEMBER_PROVISION_PATH } from "./member-contract";
import * as store from "./store";
import {
  requireEmail,
  requireEmailList,
  requireGrants,
  requireId,
  requireModels,
  requireName,
  requirePermissions,
  requireRole,
  requireTokenLimit,
} from "./validate";

function segment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new HttpError(400, "Malformed path.");
  }
}

async function handleHost(request: Request, env: Env, path: string): Promise<Response> {
  if (path === ORG_HTTP.hostConfig) {
    if (request.method !== "GET") throw new HttpError(405, "Method not allowed.");
    const host = await requireHost(request, env);
    return json(await store.hostConfig(env.DB, host.orgId, host.hostId));
  }
  if (request.method !== "POST") throw new HttpError(405, "Method not allowed.");
  const host = await requireHost(request, env);
  let upload: OrgAuditUpload;
  try {
    upload = decodeOrgAuditUpload(await request.json());
  } catch {
    throw new HttpError(400, "Invalid audit upload.");
  }
  return json({ accepted: await store.insertAudit(env.DB, host.orgId, host.hostId, upload.events) });
}

async function handleOrgs(request: Request, env: Env, parts: string[]): Promise<Response> {
  await requireAdmin(request, env);
  const method = request.method;
  const [, , rawOrgId, kind, rawKey] = parts;
  if (!rawOrgId) {
    if (method === "GET") return json({ organizations: await store.listOrgs(env.DB) });
    if (method !== "POST") throw new HttpError(405, "Method not allowed.");
    const body = await readBody(request);
    return json(await store.createOrg(env.DB, requireName(body.name)), 201);
  }
  const orgId = segment(rawOrgId);
  if (!kind) {
    if (method !== "GET") throw new HttpError(405, "Method not allowed.");
    return json(await store.readOrg(env.DB, orgId));
  }
  if (kind === "audit" && !rawKey) {
    if (method !== "GET") throw new HttpError(405, "Method not allowed.");
    const url = new URL(request.url);
    const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get("limit") ?? "100", 10) || 100, 1), 500);
    return json({ events: await store.readAudit(env.DB, orgId, limit, url.searchParams.get("hostId")) });
  }
  if (kind === "everyone" && !rawKey) {
    if (method !== "PUT") throw new HttpError(405, "Method not allowed.");
    return json(await store.putEveryone(env.DB, orgId, requireGrants(await readBody(request))));
  }
  if (kind === "hosts" && !rawKey) {
    if (method !== "POST") throw new HttpError(405, "Method not allowed.");
    const body = await readBody(request);
    return json(await store.createHost(env.DB, orgId, requireName(body.name)), 201);
  }
  if (kind === "providers" || kind === "gateway-keys" || kind === "usage" || parts[5] === "gateway-keys")
    return await handleGatewayAdmin(request, env, orgId, parts);
  if (!rawKey || parts.length > 5) throw new HttpError(404, "Not found.");
  const key = segment(rawKey);
  if (kind === "members") {
    const email = requireEmail(key);
    if (method === "PUT") {
      const body = await readBody(request);
      if (body.disabled !== undefined && typeof body.disabled !== "boolean")
        throw new HttpError(400, "disabled must be a boolean.");
      return json(
        await store.putMember(
          env.DB,
          orgId,
          email,
          requireRole(body.role),
          body.disabled === true,
          requireTokenLimit(body.monthlyTokenLimit),
        ),
      );
    }
    if (method === "DELETE") {
      await store.deleteMember(env.DB, orgId, email);
      return json({ ok: true });
    }
  }
  if (kind === "teams") {
    const teamId = requireId(key, "teamId");
    if (method === "PUT") {
      const body = await readBody(request);
      const grants = requireGrants(body);
      return json(
        await store.putTeam(
          env.DB,
          orgId,
          {
            id: teamId,
            name: requireName(body.name),
            memberEmails: requireEmailList(body.memberEmails),
            permissions: requirePermissions(body.permissions),
            ...grants,
          },
          requireModels(body.models),
          requireTokenLimit(body.monthlyTokenLimit) ?? null,
        ),
      );
    }
    if (method === "DELETE") {
      await store.deleteTeam(env.DB, orgId, teamId);
      return json({ ok: true });
    }
  }
  if (kind === "hosts" && method === "DELETE") {
    await store.deleteHost(env.DB, orgId, key);
    return json({ ok: true });
  }
  if (kind === "members" || kind === "teams" || kind === "hosts") throw new HttpError(405, "Method not allowed.");
  throw new HttpError(404, "Not found.");
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
      if (path === "/admin" && request.method === "GET")
        return new Response(String(adminHtml), {
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        });
      if (path === MEMBER_PROVISION_PATH) return await handleProvision(request, env);
      if (path.startsWith("/llm/")) return await handleGateway(request, env, ctx, path);
      if (path === ORG_HTTP.hostConfig || path === ORG_HTTP.hostAudit) return await handleHost(request, env, path);
      const parts = path.split("/").slice(1);
      if (parts[0] === "v1" && parts[1] === "orgs") return await handleOrgs(request, env, parts);
      throw new HttpError(404, "Not found.");
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      return json({ error: "Internal error." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
