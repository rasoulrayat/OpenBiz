import * as gateway from "./gateway-store";
import { type Env, HttpError, json, readBody } from "./http";
import { requireApiKey, requireEmail, requireName } from "./validate";

function segment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new HttpError(400, "Malformed path.");
  }
}

function notAllowed(): never {
  throw new HttpError(405, "Method not allowed.");
}

export async function handleGatewayAdmin(
  request: Request,
  env: Env,
  orgId: string,
  parts: string[],
): Promise<Response> {
  const method = request.method;
  const kind = parts[3];
  const rawKey = parts[4];
  if (kind === "members") {
    if (parts.length !== 6 || !rawKey) throw new HttpError(404, "Not found.");
    if (method !== "POST") return notAllowed();
    const email = requireEmail(segment(rawKey));
    const body = await readBody(request);
    const created = await gateway.createGatewayKey(
      env.DB,
      orgId,
      email,
      requireName(body.label, "label"),
      new URL(request.url).origin,
    );
    return json(created, 201);
  }
  if (parts.length > 5) throw new HttpError(404, "Not found.");
  if (kind === "providers") {
    if (!rawKey) {
      if (method !== "GET") return notAllowed();
      return json(await gateway.listProviders(env.DB, orgId));
    }
    if (segment(rawKey) !== gateway.PROVIDER) throw new HttpError(404, "Unknown provider.");
    if (method === "PUT") {
      const body = await readBody(request);
      return json(
        await gateway.putProviderKey(env.DB, env.ORG_SECRETS_KEY, orgId, gateway.PROVIDER, requireApiKey(body.apiKey)),
      );
    }
    if (method === "DELETE") {
      await gateway.deleteProviderKey(env.DB, orgId, gateway.PROVIDER);
      return json({ ok: true });
    }
    return notAllowed();
  }
  if (kind === "gateway-keys") {
    if (!rawKey) {
      if (method !== "GET") return notAllowed();
      return json(await gateway.listGatewayKeys(env.DB, orgId));
    }
    if (method !== "DELETE") return notAllowed();
    await gateway.revokeGatewayKey(env.DB, orgId, segment(rawKey));
    return json({ ok: true });
  }
  if (kind === "usage" && !rawKey) {
    if (method !== "GET") return notAllowed();
    const period = new URL(request.url).searchParams.get("period") ?? gateway.currentPeriod();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new HttpError(400, "period must be YYYY-MM.");
    return json(await gateway.readUsage(env.DB, orgId, period));
  }
  throw new HttpError(404, "Not found.");
}
