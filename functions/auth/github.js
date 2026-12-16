import {makeSignedCookie,readSignedCookie,clearCookie,STATE_COOKIE_NAME,TURNSTILE_COOKIE_NAME} from "../_lib/auth.js";
const CALLBACK_URL="https://chr0m1um-24-panel.plat1num.dpdns.org/auth/github/callback";
export async function onRequestGet({request,env}) {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return new Response("GitHub OAuth is not configured.",{status:503});
  const challenge=await readSignedCookie(request,env,TURNSTILE_COOKIE_NAME);
  if (!challenge || challenge.verified!==true) return Response.redirect(new URL("/?error=turnstile_required",request.url),303);
  const state=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
  const stateCookie=await makeSignedCookie({state,exp:Date.now()+10*60*1000},env,STATE_COOKIE_NAME,600);
  const url=new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id",env.GITHUB_CLIENT_ID);
  url.searchParams.set("redirect_uri",CALLBACK_URL);
  url.searchParams.set("scope","read:user user:email");
  url.searchParams.set("state",state);
  const responseHeaders=new Headers({Location:url.toString(),"Cache-Control":"no-store"});
  responseHeaders.append("Set-Cookie",stateCookie);
  responseHeaders.append("Set-Cookie",clearCookie(TURNSTILE_COOKIE_NAME));
  return new Response(null,{status:302,headers:responseHeaders});
}
