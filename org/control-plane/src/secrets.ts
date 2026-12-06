import { HttpError } from "./http";

export function toBase64Url(bytes: Uint8Array): string {
  let raw = "";
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const raw = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

async function importSecret(secret: string | undefined): Promise<CryptoKey> {
  if (!secret) throw new HttpError(500, "ORG_SECRETS_KEY is not configured.");
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = fromBase64Url(secret.trim());
  } catch {
    throw new HttpError(500, "ORG_SECRETS_KEY is not valid base64url.");
  }
  if (bytes.length !== 32) throw new HttpError(500, "ORG_SECRETS_KEY must decode to 32 bytes.");
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function context(orgId: string, provider: string): Uint8Array {
  return new TextEncoder().encode(`${orgId}:${provider}`);
}

export interface SealedSecret {
  ciphertext: string;
  iv: string;
}

export async function sealSecret(
  secret: string | undefined,
  orgId: string,
  provider: string,
  plain: string,
): Promise<SealedSecret> {
  const key = await importSecret(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: context(orgId, provider) },
    key,
    new TextEncoder().encode(plain),
  );
  return { ciphertext: toBase64Url(new Uint8Array(encrypted)), iv: toBase64Url(iv) };
}

export async function openSecret(
  secret: string | undefined,
  orgId: string,
  provider: string,
  sealed: SealedSecret,
): Promise<string> {
  const key = await importSecret(secret);
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64Url(sealed.iv), additionalData: context(orgId, provider) },
      key,
      fromBase64Url(sealed.ciphertext),
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new HttpError(500, "Stored provider key cannot be decrypted.");
  }
}
