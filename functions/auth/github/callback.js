import {makeSignedCookie,readSignedCookie,clearCookie,SESSION_COOKIE,SESSION_MAX_AGE,STATE_COOKIE_NAME} from "../../_lib/auth.js";
const CALLBACK_URL="https://chr0m1um-24-panel.plat1num.dpdns.org/auth/github/callback";
const ALLOWED_EMAILS=new Set([
  "aidenliu2026@gmail.com",
  "yliu3@bostonk12.org"
]);
export async function onRequestGet({request,env}) {
  const url=new URL(request.url);
  const fail=(message,status=400)=>new Response(message,{status,headers:{"Cache-Control":"no-store"}});
  if (url.searchParams.has("error")) return fail("GitHub authorization was cancelled or denied.");
  const code=url.searchParams.get("code"), state=url.searchParams.get("state");
  const saved=await readSignedCookie(request,env,STATE_COOKIE_NAME);
  if (!code || !state || !saved || saved.state!==state) return fail("OAuth state validation failed. Please start sign-in again.");
  const headers={"Content-Type":"application/json","Accept":"application/json","User-Agent":"Chr0m1um-24"};
  const tokenResponse=await fetch("https://github.com/login/oauth/access_token",{method:"POST",headers,body:JSON.stringify({client_id:env.GITHUB_CLIENT_ID,client_secret:env.GITHUB_CLIENT_SECRET,code,redirect_uri:CALLBACK_URL})});
  if (!tokenResponse.ok) return fail("GitHub token exchange failed.",502);
  const tokenData=await tokenResponse.json();
  if (!tokenData.access_token) {
    const error=typeof tokenData.error==="string" ? tokenData.error : "unknown_error";
    const description=typeof tokenData.error_description==="string" ? tokenData.error_description : "No description provided by GitHub.";
    return fail(`GitHub OAuth error: ${error} — ${description}`,502);
  }
  const apiHeaders={Authorization:"Bearer "+tokenData.access_token,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"Chr0m1um-24"};
  const userResponse=await fetch("https://api.github.com/user",{headers:apiHeaders});
  if (!userResponse.ok) return fail("Could not verify the GitHub account.",502);
  const user=await userResponse.json();
  const emailsResponse=await fetch("https://api.github.com/user/emails",{headers:apiHeaders});
  if (!emailsResponse.ok) return fail("Could not verify the GitHub account's email addresses. Please authorize the requested email permission and try again.",502);
  const emails=await emailsResponse.json();
  const hasAllowedVerifiedEmail=Array.isArray(emails) && emails.some(entry =>
    entry && entry.verified===true &&
    typeof entry.email==="string" &&
    ALLOWED_EMAILS.has(entry.email.trim().toLowerCase())
  );
  if (!hasAllowedVerifiedEmail) {
    return new Response("This GitHub account does not have an allowed verified email address.",{status:403,headers:{"Set-Cookie":clearCookie(STATE_COOKIE_NAME),"Cache-Control":"no-store"}});
  }
  const session=await makeSignedCookie({id:user.id,login:user.login,name:user.name||user.login,avatar_url:user.avatar_url,exp:Date.now()+SESSION_MAX_AGE*1000},env,SESSION_COOKIE,SESSION_MAX_AGE);
  const responseHeaders=new Headers({Location:"/","Cache-Control":"no-store"});
  responseHeaders.append("Set-Cookie",session);
  responseHeaders.append("Set-Cookie",clearCookie(STATE_COOKIE_NAME));
  return new Response(null,{status:302,headers:responseHeaders});
}
