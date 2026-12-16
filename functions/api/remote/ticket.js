import { currentSession } from "../../_lib/auth.js";

const encoder = new TextEncoder();
function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
async function sign(value, secret) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value))));
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("Origin");
  const ownOrigin = new URL(request.url).origin;
  if (origin && origin !== ownOrigin) return Response.json({ ok: false, error: "origin_not_allowed" }, { status: 403 });
  const user = await currentSession(request, env);
  if (!user) return Response.json({ ok: false, error: "authentication_required" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  if (!env.PANEL_BRIDGE_SECRET || env.PANEL_BRIDGE_SECRET.length < 32) {
    return Response.json({ ok: false, error: "bridge_secret_not_configured" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  let body = {};
  try { body = await request.json(); } catch { return Response.json({ ok: false, error: "invalid_json" }, { status: 400 }); }
  if (!body || typeof body.turnstile_token !== "string" || body.turnstile_token.length > 4096) {
    return Response.json({ ok: false, error: "turnstile_required" }, { status: 400 });
  }
  const verification = await fetch("https://chr0m1um-vm-cc-api.aidenliu2026.workers.dev/api/turnstile/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: body.turnstile_token })
  });
  const verified = await verification.json().catch(() => ({ ok: false }));
  if (!verification.ok || !verified.ok) {
    return Response.json({
      ok: false,
      error: "turnstile_verification_failed",
      error_codes: Array.isArray(verified.error_codes) ? verified.error_codes : ["siteverify_unavailable"],
      hostname: verified.hostname || null
    }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const payload = {
    v: 1,
    sid: crypto.randomUUID(),
    sub: String(user.id),
    login: user.login,
    iat: Date.now(),
    exp: Date.now() + 5 * 60 * 1000
  };
  const encoded = b64url(encoder.encode(JSON.stringify(payload)));
  const signature = await sign(encoded, env.PANEL_BRIDGE_SECRET);
  return Response.json({ ok: true, ticket: encoded + "." + signature, session_id: payload.sid, expires_at: new Date(payload.exp).toISOString() }, {
    headers: { "Cache-Control": "no-store", "Pragma": "no-cache" }
  });
}
