// Encryption for secrets kept in the database (OAuth client secrets) and for the
// short-lived OAuth cookie. The key comes from VIREO_SESSION_SECRET.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { getSetting, setSetting } from "@vireo/db";
import { config } from "../config.ts";

/** Production with sign-in always has VIREO_SESSION_SECRET (checked at boot). Otherwise one is made and kept. */
function rootSecret(): string {
  if (config.auth.sessionSecret.length >= 32) return config.auth.sessionSecret;
  if (config.isProduction && config.signIn) throw new Error("VIREO_SESSION_SECRET is missing");
  let secret = getSetting("dev_secret");
  if (!secret) {
    secret = randomBytes(32).toString("hex");
    setSetting("dev_secret", secret);
  }
  return secret;
}

const keyFor = (purpose: string): Buffer => Buffer.from(hkdfSync("sha256", rootSecret(), "vireo", purpose, 32));

/** AES-256-GCM. `purpose` separates keys, so a value made for one use cannot be replayed in another. */
export function encrypt(text: string, purpose: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyFor(purpose), iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}

/** The original text, or null when the value was changed or encrypted with another key. */
export function decrypt(value: string, purpose: string): string | null {
  try {
    const raw = Buffer.from(value, "base64url");
    const d = createDecipheriv("aes-256-gcm", keyFor(purpose), raw.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export const sha256 = (v: string): string => createHash("sha256").update(v).digest("hex");
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString("base64url");
