import { makeSignedCookie, TURNSTILE_COOKIE_NAME } from "../../_lib/auth.js";

const VERIFY_URL = "https://chr0m1um-vm-cc-api.aidenliu2026.workers.dev/api/turnstile/verify";
const ALLOWED_HOSTNAMES = new Set([
  "chr0m1um-24-panel.plat1num.dpdns.org",
  "chr0m1um-24-panel.pages.dev"
]);

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("Origin");
  const ownOrigin = new URL(request.url).origin;
  if (origin && origin !== ownOrigin) {
    return Response.json({ ok: false, error: "origin_not_allowed" }, { status: 403 });
  }
  let body;
  try { body = await request.json(); } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  if (typeof body?.token !== "string" || !body.token || body.token.length > 4096) {
    return Response.json({ ok: false, error: "turnstile_required" }, { status: 400 });
  }

  const verification = await fetch(VERIFY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: body.token })
  });
  const result = await verification.json().catch(() => ({ ok: false }));
  if (!verification.ok || !result.ok || !ALLOWED_HOSTNAMES.has(result.hostname)) {
    return Response.json({ ok: false, error: "turnstile_verification_failed" }, {
      status: 403, headers: { "Cache-Control": "no-store" }
    });
  }

  const cookie = await makeSignedCookie({
    verified: true,
    hostname: result.hostname,
    exp: Date.now() + 10 * 60 * 1000
  }, env, TURNSTILE_COOKIE_NAME, 600);

  return Response.json({ ok: true }, {
    headers: {
      "Set-Cookie": cookie,
      "Cache-Control": "no-store",
      "Pragma": "no-cache"
    }
  });
}
