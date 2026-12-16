import crypto from "crypto";
import { supabaseAdmin } from "@/app/utils/supabase/supabaseClient";

// Mirrors the web app's userbase session model (app/api/userbase/auth/*),
// EXCEPT the token is delivered to the client as a bearer token (JSON body +
// Authorization header) instead of an httpOnly cookie — so React Native can use
// it. The DB shape (userbase_sessions) is identical, so web cookies and mobile
// bearer tokens are interchangeable session rows.

const SESSION_TTL_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_TTL_MS = SESSION_TTL_DAYS * DAY_MS;
// Hard cap from creation: sliding renewal never keeps a session past this.
const SESSION_MAX_AGE_MS = 365 * DAY_MS;

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/** Create a session row and return the raw opaque token (store its hash only). */
export async function createSession(
  userId: string,
  userAgent?: string | null
): Promise<{ token: string; expiresAt: string }> {
  if (!supabaseAdmin) throw new Error("Userbase backend not configured");
  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const { error } = await supabaseAdmin.from("userbase_sessions").insert({
    user_id: userId,
    refresh_token_hash: hashToken(token),
    created_at: new Date().toISOString(),
    expires_at: expiresAt,
    user_agent: userAgent ?? null,
  });
  if (error) throw new Error(`Session insert failed: ${error.message}`);
  return { token, expiresAt };
}

/** Extract the bearer token from a request, or null. */
export function getBearerToken(req: Request): string | null {
  const auth =
    req.headers.get("authorization") || req.headers.get("Authorization");
  if (!auth || !auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

/** Read the userbase_refresh cookie value from a request, or null. */
export function getCookieToken(req: Request): string | null {
  const cookie = req.headers.get("cookie") || "";
  const m = cookie.match(/(?:^|;\s*)userbase_refresh=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Resolve a raw session token → user_id (shared by bearer + cookie paths). */
async function userIdForToken(token: string): Promise<string | null> {
  if (!supabaseAdmin) return null;
  const { data } = await supabaseAdmin
    .from("userbase_sessions")
    .select("id, user_id, created_at, expires_at, revoked_at")
    .eq("refresh_token_hash", hashToken(token))
    .is("revoked_at", null)
    .limit(1);
  const session = data?.[0];
  if (!session) return null;
  const expiresAt = new Date(session.expires_at).getTime();
  if (expiresAt < Date.now()) return null;
  const hardLimit = new Date(session.created_at).getTime() + SESSION_MAX_AGE_MS;
  if (!Number.isFinite(hardLimit) || hardLimit < Date.now()) return null;
  await extendSessionIfStale(session.id, expiresAt, hardLimit);
  return session.user_id as string;
}

/**
 * Sliding expiry: a session that is still being used never runs out. The app
 * keeps its token for good, so a fixed 30 days silently logged active skaters
 * out and every signed action came back "Unauthorized". Extends at most once a
 * day per session, never past `hardLimit` (SESSION_MAX_AGE_MS after creation);
 * a failed write never blocks the request.
 */
async function extendSessionIfStale(
  sessionId: string,
  expiresAt: number,
  hardLimit: number
): Promise<void> {
  if (!supabaseAdmin) return;
  if (expiresAt - Date.now() > SESSION_TTL_MS - DAY_MS) return;
  const next = Math.min(Date.now() + SESSION_TTL_MS, hardLimit);
  if (next <= expiresAt) return;
  try {
    const { error } = await supabaseAdmin
      .from("userbase_sessions")
      .update({ expires_at: new Date(next).toISOString() })
      .eq("id", sessionId);
    if (error) console.warn("[userbase/session] extend failed", error.message);
  } catch (e) {
    console.warn("[userbase/session] extend failed", e);
  }
}

/** Validate the bearer token → user_id, or null if missing/expired/revoked. */
export async function getBearerUserId(req: Request): Promise<string | null> {
  const token = getBearerToken(req);
  return token ? userIdForToken(token) : null;
}

/**
 * Dual-transport session resolver: accepts BOTH `Authorization: Bearer <token>`
 * (mobile) and `Cookie: userbase_refresh=<token>` (web). Both hash to the same
 * userbase_sessions row, so one helper serves both clients — this is what lets
 * api.skatehive.app own shared userbase endpoints for web + mobile.
 */
export async function resolveUserbaseUserId(req: Request): Promise<string | null> {
  const token = getBearerToken(req) || getCookieToken(req);
  return token ? userIdForToken(token) : null;
}

/** The user's primary linked Hive handle (or null). */
export async function getPrimaryHiveHandle(userId: string): Promise<string | null> {
  if (!supabaseAdmin) return null;
  const { data } = await supabaseAdmin
    .from("userbase_identities")
    .select("handle")
    .eq("user_id", userId)
    .eq("type", "hive")
    .order("is_primary", { ascending: false })
    .limit(1);
  return (data?.[0]?.handle as string) || null;
}

export async function revokeSessionByToken(token: string): Promise<void> {
  if (!supabaseAdmin) return;
  await supabaseAdmin
    .from("userbase_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("refresh_token_hash", hashToken(token));
}

/** Fetch the public user profile for a session response. */
export async function getUserPublic(userId: string) {
  if (!supabaseAdmin) return null;
  const { data } = await supabaseAdmin
    .from("userbase_users")
    .select("id, handle, display_name, avatar_url, status, onboarding_step")
    .eq("id", userId)
    .limit(1);
  return data?.[0] ?? null;
}
