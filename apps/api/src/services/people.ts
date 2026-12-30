// People who tell us who they are: through a form, a referral or a file from another shop.
import { get, run } from "@vireo/db";
import type { ProfileRow } from "@vireo/db";
import { sha256 } from "./crypto.ts";
import { EMAIL_RE } from "./accounts.ts";

export const cleanEmail = (v: unknown): string | null => {
  const s = String(v ?? "").trim().toLowerCase();
  return s.length <= 254 && EMAIL_RE.test(s) ? s : null;
};
/** The visitor id for things we know about an email address rather than a browser. */
export const emailVisitorId = (email: string): string => `email_${sha256(email.toLowerCase()).slice(0, 20)}`;

/**
 * The profile for this email address, made when there is none. Anyone can type any address into a public
 * form, so an existing profile is never changed. New people only get marketing emails when they said yes.
 */
export function personByEmail(email: string, name: string, consent: boolean, traits: Record<string, string> = {}): { profile: ProfileRow; isNew: boolean } {
  let profile = get<ProfileRow>("SELECT * FROM profiles WHERE email = ?", email);
  const isNew = !profile;
  if (!profile) {
    const id = run("INSERT INTO profiles (name, email, traits) VALUES (?,?,?)", name.trim().slice(0, 120) || email.split("@")[0]!, email, JSON.stringify({ ...traits, ...(consent ? {} : { unsubscribed: "true" }) })).lastInsertRowid;
    profile = get<ProfileRow>("SELECT * FROM profiles WHERE id = ?", id)!;
  }
  run("INSERT OR IGNORE INTO profile_ids (user_id, profile_id) VALUES (?,?)", emailVisitorId(email), profile.id);
  return { profile, isNew };
}
