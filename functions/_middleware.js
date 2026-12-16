import { currentSession } from "./_lib/auth.js";

const PUBLIC_PATHS = new Set([
  "/api/session",
  "/api/logout",
  "/api/auth/turnstile",
  "/auth/github",
  "/auth/github/callback"
]);

const LOGIN_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#f7f8fa">
<title>Sign in · Chr0m1um CC</title>
<style>
:root{color-scheme:light;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#172033;background:#f7f8fa}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% -20%,#dce8ff 0,transparent 55%),#f7f8fa}
.card{width:min(100%,430px);padding:34px;border:1px solid #e3e8f0;border-radius:18px;background:#fff;box-shadow:0 18px 60px #1c355512}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:28px}.logo{width:42px;height:42px;border-radius:13px;display:grid;place-items:center;background:linear-gradient(135deg,#6d9cff,#a58bff);font-weight:900;color:#10203b;font-size:20px}
.eyebrow{font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#2563eb;font-weight:800}.brand h1{font-size:18px;margin:2px 0 0}
h2{font-size:23px;letter-spacing:-.5px;margin:0 0 8px}p{font-size:13px;line-height:1.6;color:#667085;margin:0 0 22px}
.verify{padding:17px;border:1px solid #e5eaf2;border-radius:12px;background:#fafbfe}.verify strong{display:block;font-size:13px;margin-bottom:5px}.state{font-size:12px;color:#667085;margin-top:10px;min-height:18px}
button{width:100%;margin-top:18px;padding:12px 15px;border:0;border-radius:9px;background:#2563eb;color:#fff;font-weight:700;font-size:13px;cursor:pointer}
button:disabled{opacity:.45;cursor:not-allowed}.error{color:#b42318;font-size:12px;min-height:18px;margin-top:12px}
.foot{font-size:10px;color:#98a2b3;text-align:center;margin:22px 0 0}
</style>
</head>
<body><main class="card">
<div class="brand"><div class="logo">C</div><div><div class="eyebrow">Secure workspace</div><h1>Chr0m1um Control Center</h1></div></div>
<h2>Sign in to continue</h2>
<p>This control panel is restricted. Complete Cloudflare verification, then sign in with an authorized GitHub account.</p>
<div class="verify"><strong>Browser security check</strong><div id="turnstile-box"></div><div class="state" id="turnstile-state">Loading Cloudflare verification…</div></div>
<button id="github-signin" type="button" disabled>Continue with GitHub</button>
<div class="error" id="login-error" role="status" aria-live="polite"></div>
<div class="foot">Only authorized accounts can access this control center.</div>
</main>
<script>
const API_BASE="https://chr0m1um-vm-cc-api.aidenliu2026.workers.dev";
const state=document.getElementById("turnstile-state");
const button=document.getElementById("github-signin");
const errorBox=document.getElementById("login-error");
let widgetId=null, verified=false, verifying=false;
const params=new URLSearchParams(location.search);
if(params.has("error")) errorBox.textContent=params.get("error")==="turnstile_required"?"Complete the security check before signing in.":"Sign-in could not be completed. Please try again.";
window.onTurnstileLoaded=async()=>{
 try{
  const cfg=await fetch(API_BASE+"/api/config",{cache:"no-store"}).then(r=>r.json());
  if(!cfg.ok||!cfg.turnstile?.sitekey) throw new Error("Turnstile configuration is missing.");
  widgetId=turnstile.render("#turnstile-box",{sitekey:cfg.turnstile.sitekey,theme:"light",callback:verifyChallenge,
   "expired-callback":()=>{verified=false;button.disabled=true;state.textContent="Verification expired. Please complete it again.";},
   "error-callback":()=>{verified=false;button.disabled=true;state.textContent="Verification could not load. Refresh and try again.";}});
  state.textContent="Complete the security check to enable sign-in.";
 }catch(e){state.textContent="Cloudflare verification is unavailable.";errorBox.textContent=e.message;}
};
async function verifyChallenge(token){
 if(verifying)return;verifying=true;button.disabled=true;state.textContent="Checking with Cloudflare…";errorBox.textContent="";
 try{
  const response=await fetch("/api/auth/turnstile",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({token})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.ok)throw new Error(data.error==="turnstile_verification_failed"?"Cloudflare could not verify this browser. Please try again.":(data.error||"Verification failed."));
  verified=true;button.disabled=false;state.textContent="✓ Browser verified. Continue with GitHub.";
 }catch(e){verified=false;state.textContent="Verification failed. Please try again.";errorBox.textContent=e.message;if(widgetId!==null)turnstile.reset(widgetId);}
 finally{verifying=false;}
}
button.addEventListener("click",()=>{if(verified)location.href="/auth/github";});
</script>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoaded" async defer></script>
</body></html>`;

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (PUBLIC_PATHS.has(url.pathname)) return context.next();

  const user = await currentSession(request, env);
  if (user) return context.next();

  if (url.pathname === "/" || url.pathname === "/index.html") {
    return new Response(LOGIN_PAGE, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate",
        "Pragma": "no-cache",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "same-origin"
      }
    });
  }

  return new Response("Authentication required.", {
    status: 401,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }
  });
}
