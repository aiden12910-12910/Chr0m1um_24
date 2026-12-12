const encoder = new TextEncoder();
const COOKIE_NAME = "__Host-chromium24_session";
const STATE_COOKIE = "__Host-chromium24_oauth_state";
const MAX_AGE = 7 * 24 * 60 * 60;
const ALLOWED_GITHUB_ID = 318792764;
const ALLOWED_GITHUB_LOGIN = "aiden12910-12910";

function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function fromB64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
async function sign(value, secret) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value))));
}
async function verify(value, signature, secret) {
  if (!value || !signature || !secret) return false;
  const expected = await sign(value, secret);
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i=0;i<expected.length;i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}
export function cookieValue(request, name) {
  const entry = (request.headers.get("Cookie") || "").split(";").map(v=>v.trim()).find(v=>v.startsWith(name+"="));
  return entry ? entry.slice(name.length+1) : "";
}
function cookie(name, value, maxAge) {
  return name+"="+value+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age="+maxAge;
}
export async function signedCookie(value, env, name, maxAge) {
  const signature = await sign(value, env.GITHUB_CLIENT_SECRET);
  return cookie(name, value+"."+signature, maxAge);
}
export async function readSignedCookie(request, env, name) {
  const raw = cookieValue(request,name);
  const split = raw.lastIndexOf(".");
  if (split < 1) return null;
  const value=raw.slice(0,split), signature=raw.slice(split+1);
  if (!await verify(value,signature,env.GITHUB_CLIENT_SECRET)) return null;
  try {
    const data=JSON.parse(new TextDecoder().decode(fromB64url(value)));
    if (!data || !Number.isFinite(data.exp) || data.exp < Date.now()) return null;
    return data;
  } catch { return null; }
}
export async function makeSignedCookie(data, env, name, maxAge) {
  const value=b64url(encoder.encode(JSON.stringify(data)));
  return signedCookie(value,env,name,maxAge);
}
export function clearCookie(name) {
  return name+"=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
}
export async function currentSession(request, env) {
  const data=await readSignedCookie(request,env,COOKIE_NAME);
  if (!data || data.id !== ALLOWED_GITHUB_ID || data.login !== ALLOWED_GITHUB_LOGIN) return null;
  return {id:data.id,login:data.login,name:data.name || data.login,avatar_url:data.avatar_url || null,expires_at:new Date(data.exp).toISOString()};
}
export const SESSION_COOKIE=COOKIE_NAME;
export const STATE_COOKIE_NAME=STATE_COOKIE;
export const SESSION_MAX_AGE=MAX_AGE;
export const ALLOWED_LOGIN=ALLOWED_GITHUB_LOGIN;
export const ALLOWED_ID=ALLOWED_GITHUB_ID;
