const ALLOWED_ORIGINS = new Set([
  "https://chr0m1um-24-panel.plat1num.dpdns.org",
  "https://chr0m1um-24-panel.pages.dev"
]);
const SITEKEY = "0x4AAAAAAGsk6LnsIt_4047w";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MAX_SIGNAL_BYTES = 96 * 1024;
const SIGNAL_TTL = 180;

function corsHeaders(origin) {
  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Access-Control-Max-Age": "86400"
  };
  if (ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
function json(data, status = 200, origin = "") {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...corsHeaders(origin) }
  });
}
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
async function hmac(value, secret) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value))));
}
async function validTicket(request, env) {
  if (!env.PANEL_BRIDGE_SECRET || env.PANEL_BRIDGE_SECRET.length < 32) return null;
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const payloadPart = token.slice(0, dot), signature = token.slice(dot + 1);
  const expected = await hmac(payloadPart, env.PANEL_BRIDGE_SECRET);
  if (signature.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < signature.length; i++) diff |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff) return null;
  try {
    const payload = JSON.parse(decoder.decode(fromB64url(payloadPart)));
    if (payload.v !== 1 || typeof payload.sid !== "string" || !/^[0-9a-f-]{36}$/i.test(payload.sid) ||
        !Number.isFinite(payload.exp) || payload.exp < Date.now() || payload.exp > Date.now() + 6 * 60 * 1000) return null;
    return payload;
  } catch { return null; }
}
function runtimeAuthorized(request, env) {
  return !!env.RUNTIME_INGEST_TOKEN && request.headers.get("Authorization") === "Bearer " + env.RUNTIME_INGEST_TOKEN;
}
async function readLimitedJson(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_SIGNAL_BYTES) throw new Error("too_large");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_SIGNAL_BYTES) throw new Error("too_large");
  return JSON.parse(text);
}
function validSid(value) { return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value); }

export default {
 async fetch(request, env) {
  const url = new URL(request.url), origin = request.headers.get("Origin") || "";
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ ok: false, error: "origin_not_allowed" }, 403, origin);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });

  if (url.pathname === "/api/health" && request.method === "GET")
    return json({ ok: true, service: "Chr0m1um_24 API", status: "online", version: "0.3.0", timestamp: new Date().toISOString() }, 200, origin);

  if (url.pathname === "/api/config" && request.method === "GET")
    return json({ ok: true, turnstile: { sitekey: SITEKEY, enabled: true }, authentication: { github_oauth: true }, remote_browser: { enabled: !!env.PANEL_BRIDGE_SECRET } }, 200, origin);

  if (url.pathname === "/api/status" && request.method === "GET") {
   let runtime = null;
   try { runtime = await env.RUNTIME_STATUS.get("latest", "json"); } catch {}
   const fresh = runtime && Date.now() - Date.parse(runtime.received_at) < 90000;
   return json({
    ok: true, api: "online", version: "0.3.0", authentication: "configured", turnstile: "configured",
    runtime: fresh ? "online" : runtime ? "stale" : "not_connected",
    chromium: fresh ? (runtime.chromium || "unknown") : "unknown",
    gpu: fresh ? (runtime.gpu || "unknown") : "unknown",
    cpu: fresh ? (runtime.cpu || "unknown") : "unknown",
    memory: fresh ? (runtime.memory || "unknown") : "unknown",
    runtime_data: fresh ? runtime : null, timestamp: new Date().toISOString()
   }, 200, origin);
  }

  if (url.pathname === "/api/turnstile/verify" && request.method === "POST") {
   let body; try { body = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, origin); }
   if (!body.token || typeof body.token !== "string" || body.token.length > 4096) return json({ ok: false, error: "missing_token" }, 400, origin);
   if (!env.TURNSTILE_SECRET) return json({ ok: false, error: "turnstile_not_configured" }, 503, origin);
   const form = new FormData(); form.append("secret", env.TURNSTILE_SECRET); form.append("response", body.token);
   const ip = request.headers.get("CF-Connecting-IP"); if (ip) form.append("remoteip", ip);
   const check = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
   const result = await check.json();
   return json({
     ok: !!result.success,
     challenge_ts: result.challenge_ts || null,
     hostname: result.hostname || null,
     // Cloudflare's documented error codes are safe to expose; never return the submitted token or secret.
     error_codes: result.success ? [] : (Array.isArray(result["error-codes"]) ? result["error-codes"] : ["siteverify_failed"])
    }, result.success ? 200 : 403, origin);
  }

  if (url.pathname === "/api/runtime/report" && request.method === "POST") {
   if (!runtimeAuthorized(request, env)) return json({ ok: false, error: "unauthorized" }, 401, origin);
   let data; try { data = await readLimitedJson(request); } catch { return json({ ok: false, error: "invalid_payload" }, 400, origin); }
   const allowed = ["chromium", "gpu", "cpu", "memory", "runtime_id"];
   if (!data || typeof data !== "object") return json({ ok: false, error: "invalid_payload" }, 400, origin);
   const clean = {};
   for (const key of allowed) { const v = data[key]; if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") clean[key] = String(v).slice(0, 120); }
   clean.received_at = new Date().toISOString();
   await env.RUNTIME_STATUS.put("latest", JSON.stringify(clean), { expirationTtl: 86400 });
   return json({ ok: true, received_at: clean.received_at }, 200, origin);
  }

  // Panel -> Worker: authenticated offer. A new session id is single-use.
  if (url.pathname === "/api/remote/offer" && request.method === "POST") {
   const ticket = await validTicket(request, env);
   if (!ticket) return json({ ok: false, error: "invalid_or_expired_ticket" }, 401, origin);
   let body; try { body = await readLimitedJson(request); } catch { return json({ ok: false, error: "invalid_payload" }, 400, origin); }
   if (body.session_id !== ticket.sid || typeof body.sdp !== "string" || body.sdp.length > MAX_SIGNAL_BYTES / 2 || !body.sdp.includes("v=0")) return json({ ok: false, error: "invalid_offer" }, 400, origin);
   const key = "remote:" + ticket.sid + ":offer";
   if (await env.RUNTIME_STATUS.get(key)) return json({ ok: false, error: "session_already_used" }, 409, origin);
   await env.RUNTIME_STATUS.put(key, JSON.stringify({ sdp: body.sdp, type: "offer", created_at: Date.now() }), { expirationTtl: SIGNAL_TTL });
   return json({ ok: true, accepted: true }, 200, origin);
  }

  // Panel polls for the Colab answer.
  if (url.pathname === "/api/remote/answer" && request.method === "GET") {
   const ticket = await validTicket(request, env);
   if (!ticket || url.searchParams.get("session_id") !== ticket.sid) return json({ ok: false, error: "invalid_ticket_or_session" }, 401, origin);
   const answer = await env.RUNTIME_STATUS.get("remote:" + ticket.sid + ":answer", "json");
   if (!answer) return json({ ok: true, pending: true }, 200, origin);
   return json({ ok: true, pending: false, sdp: answer.sdp, type: "answer" }, 200, origin);
  }

  // Colab runtime -> Worker: discover and consume the next pending offer.
  // KV list is scoped to the remote signaling prefix; only valid offer keys are read.
  if (url.pathname === "/api/runtime/remote/next" && request.method === "GET") {
   if (!runtimeAuthorized(request, env)) return json({ ok: false, error: "unauthorized" }, 401, origin);
   const listed = await env.RUNTIME_STATUS.list({ prefix: "remote:", limit: 100 });
   for (const item of listed.keys) {
    const match = /^remote:([0-9a-f-]{36}):offer$/i.exec(item.name);
    if (!match) continue;
    const offer = await env.RUNTIME_STATUS.get(item.name, "json");
    if (!offer || typeof offer.sdp !== "string" || !offer.sdp.includes("v=0")) continue;
    await env.RUNTIME_STATUS.delete(item.name);
    return json({ ok: true, pending: false, session_id: match[1], sdp: offer.sdp, type: "offer" }, 200, origin);
   }
   return json({ ok: true, pending: true }, 200, origin);
  }

  // Panel opens a short-lived WebSocket session. The pending marker lets Colab discover it.
  if (url.pathname === "/api/remote/socket" && request.method === "GET") {
   if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ ok: false, error: "websocket_required" }, 426, origin);
   const role = url.searchParams.get("role");
   const sid = url.searchParams.get("session_id");
   if (!validSid(sid) || !["panel", "runtime"].includes(role)) return json({ ok: false, error: "invalid_session" }, 400, origin);
   if (role === "panel") {
    const ticketValue = url.searchParams.get("ticket") || "";
    const ticketRequest = new Request(request.url, { headers: { "Authorization": "Bearer " + ticketValue } });
    const ticket = await validTicket(ticketRequest, env);
    if (!ticket || ticket.sid !== sid) return json({ ok: false, error: "invalid_or_expired_ticket" }, 401, origin);
    await env.RUNTIME_STATUS.put("remote:ws-pending:" + sid, JSON.stringify({ created_at: Date.now() }), { expirationTtl: 300 });
   } else if (!runtimeAuthorized(request, env)) {
    return json({ ok: false, error: "unauthorized" }, 401, origin);
   }
   if (!env.REMOTE_RELAY) return json({ ok: false, error: "websocket_relay_not_configured" }, 503, origin);
   const relayUrl = new URL(request.url);
   relayUrl.searchParams.delete("ticket");
   const relayRequest = new Request(relayUrl.toString(), request);
   relayRequest.headers.set("X-Relay-Role", role);
   relayRequest.headers.set("X-Relay-Session", sid);
   return env.REMOTE_RELAY.get(env.REMOTE_RELAY.idFromName(sid)).fetch(relayRequest);
  }

  // Colab discovers pending WebSocket sessions without consuming WebRTC offers.
  if (url.pathname === "/api/runtime/remote/ws-next" && request.method === "GET") {
   if (!runtimeAuthorized(request, env)) return json({ ok: false, error: "unauthorized" }, 401, origin);
   const listed = await env.RUNTIME_STATUS.list({ prefix: "remote:ws-pending:", limit: 100 });
   for (const item of listed.keys) {
    const match = /^remote:ws-pending:([0-9a-f-]{36})$/i.exec(item.name);
    if (!match) continue;
    const pending = await env.RUNTIME_STATUS.get(item.name, "json");
    if (!pending || Date.now() - Number(pending.created_at || 0) > 300000) {
     await env.RUNTIME_STATUS.delete(item.name);
     continue;
    }
    await env.RUNTIME_STATUS.delete(item.name);
    return json({ ok: true, pending: false, session_id: match[1] }, 200, origin);
   }
   return json({ ok: true, pending: true }, 200, origin);
  }

  // Colab runtime -> Worker: consume the offer.
  if (url.pathname === "/api/runtime/remote/offer" && request.method === "GET") {
   if (!runtimeAuthorized(request, env)) return json({ ok: false, error: "unauthorized" }, 401, origin);
   const sid = url.searchParams.get("session_id");
   if (!validSid(sid)) return json({ ok: false, error: "invalid_session" }, 400, origin);
   const key = "remote:" + sid + ":offer";
   const offer = await env.RUNTIME_STATUS.get(key, "json");
   if (!offer) return json({ ok: true, pending: true }, 200, origin);
   await env.RUNTIME_STATUS.delete(key);
   return json({ ok: true, pending: false, sdp: offer.sdp, type: "offer" }, 200, origin);
  }

  // Colab runtime -> Worker: publish answer.
  if (url.pathname === "/api/runtime/remote/answer" && request.method === "POST") {
   if (!runtimeAuthorized(request, env)) return json({ ok: false, error: "unauthorized" }, 401, origin);
   let body; try { body = await readLimitedJson(request); } catch { return json({ ok: false, error: "invalid_payload" }, 400, origin); }
   if (!validSid(body.session_id) || typeof body.sdp !== "string" || body.sdp.length > MAX_SIGNAL_BYTES / 2 || !body.sdp.includes("v=0")) return json({ ok: false, error: "invalid_answer" }, 400, origin);
   await env.RUNTIME_STATUS.put("remote:" + body.session_id + ":answer", JSON.stringify({ sdp: body.sdp, created_at: Date.now() }), { expirationTtl: SIGNAL_TTL });
   return json({ ok: true }, 200, origin);
  }


  // InstaBox VM control: short-lived server-signed panel ticket required for all operations.
  const vmMatch=url.pathname.match(/^\/vm\/operation\/([A-Za-z0-9_-]+)$/);
  const vmRoute=["/vm/status","/vm/info","/vm/start","/vm/stop"].includes(url.pathname)||!!vmMatch;
  if(vmRoute){
   const ticket=await validTicket(request,env);
   if(!ticket)return json({ok:false,error:"authentication_required"},401,origin);
   if(!env.INSTABOX_API_KEY)return json({ok:false,error:"instabox_not_configured"},503,origin);
   const machineId="m_agrhxezbh7lu4ehwgjr5ubadcm";
   const callInstaBox=async(path,method="GET")=>{
    const headers={"Authorization":"Bearer "+env.INSTABOX_API_KEY,"Accept":"application/json"};
    const options={method,headers};
    if(method==="POST"){headers["Content-Type"]="application/json";headers["Idempotency-Key"]=crypto.randomUUID();options.body="{}";}
    const response=await fetch("https://api.instabox.sh/v1"+path,options);
    const data=await response.json().catch(()=>({}));
    if(!response.ok)return {ok:false,status:response.status,code:data?.error?.code||data?.code||"instabox_request_failed"};
    return {ok:true,status:response.status,data};
   };
   if((url.pathname==="/vm/status"||url.pathname==="/vm/info")&&request.method==="GET"){
    const result=await callInstaBox("/machines/"+machineId);
    if(!result.ok)return json({ok:false,error:result.code,upstream_status:result.status},result.status>=500?502:result.status,origin);
    return json({ok:true,machine:result.data.machine||result.data.result||result.data},200,origin);
   }
   if((url.pathname==="/vm/start"||url.pathname==="/vm/stop")&&request.method==="POST"){
    let body={};try{body=await readLimitedJson(request);}catch{return json({ok:false,error:"invalid_json"},400,origin);}
    if(body&&Object.keys(body).length)return json({ok:false,error:"unexpected_fields"},400,origin);
    const action=url.pathname.endsWith("/start")?"start":"stop";
    const result=await callInstaBox("/machines/"+machineId+"/"+action,"POST");
    if(!result.ok)return json({ok:false,error:result.code,upstream_status:result.status},result.status>=500?502:result.status,origin);
    return json({ok:true,operation:result.data.operation||result.data.result||result.data},202,origin);
   }
   if(vmMatch&&request.method==="GET"){
    const result=await callInstaBox("/operations/"+encodeURIComponent(vmMatch[1]));
    if(!result.ok)return json({ok:false,error:result.code,upstream_status:result.status},result.status>=500?502:result.status,origin);
    return json({ok:true,operation:result.data.operation||result.data.result||result.data},200,origin);
   }
   return json({ok:false,error:"method_not_allowed"},405,origin);
  }

  return json({ ok: false, error: "not_found" }, 404, origin);
 }
};


// Durable Object relay for the experimental WebSocket transport.
// Uses the WebSocket Hibernation API so idle sockets do not pin an isolate in memory.
export class Chr0m1umRelay {
 constructor(state, env) {
  this.ctx = state;
  this.env = env;
 }
 async fetch(request) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
   return new Response("WebSocket upgrade required", { status: 426 });
  }
  const role = request.headers.get("X-Relay-Role");
  const sid = request.headers.get("X-Relay-Session");
  if (!validSid(sid) || !["panel", "runtime"].includes(role)) {
   return new Response("Invalid relay session", { status: 400 });
  }
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  // Keep only one active socket per role in this session Durable Object.
  for (const oldSocket of this.ctx.getWebSockets(role)) {
   try { oldSocket.close(4001, "Replaced by a newer connection"); } catch {}
  }
  server.serializeAttachment({ sessionId: sid, role });
  this.ctx.acceptWebSocket(server, [role]);
  const otherRole = role === "panel" ? "runtime" : "panel";
  const peers = this.ctx.getWebSockets(otherRole).filter(socket => {
   const attachment = socket.deserializeAttachment();
   return attachment?.sessionId === sid && socket.readyState === WebSocket.OPEN;
  });
  const sendJson = (socket, data) => {
   if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
  };
  sendJson(server, { type: "relay_connected", role, paired: peers.length > 0 });
  for (const peer of peers) {
   sendJson(server, { type: "peer_connected", role: otherRole });
   sendJson(peer, { type: "peer_connected", role });
  }
  return new Response(null, { status: 101, webSocket: client });
 }
 async webSocketMessage(socket, message) {
  const attachment = socket.deserializeAttachment();
  if (!attachment || !validSid(attachment.sessionId)) {
   try { socket.close(1008, "Invalid session attachment"); } catch {}
   return;
  }
  const size = typeof message === "string"
   ? new TextEncoder().encode(message).byteLength
   : (message?.byteLength || 0);
  if (size > 2 * 1024 * 1024) {
   try { socket.close(1009, "Message too large"); } catch {}
   return;
  }
  const otherRole = attachment.role === "panel" ? "runtime" : "panel";
  for (const peer of this.ctx.getWebSockets(otherRole)) {
   const peerAttachment = peer.deserializeAttachment();
   if (peerAttachment?.sessionId === attachment.sessionId && peer.readyState === WebSocket.OPEN) {
    try { peer.send(message); } catch {}
   }
  }
 }
 async webSocketClose(socket, code, reason, wasClean) {
  const attachment = socket.deserializeAttachment();
  const otherRole = attachment?.role === "panel" ? "runtime" : "panel";
  if (attachment?.sessionId && ["panel", "runtime"].includes(attachment.role)) {
   for (const peer of this.ctx.getWebSockets(otherRole)) {
    const peerAttachment = peer.deserializeAttachment();
    if (peerAttachment?.sessionId === attachment.sessionId && peer.readyState === WebSocket.OPEN) {
     try { peer.send(JSON.stringify({ type: "peer_disconnected", role: attachment.role })); } catch {}
    }
   }
  }
  try {
   if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) socket.close(code, reason);
   else socket.close();
  } catch {}
 }
 async webSocketError(socket, error) {
  try { socket.close(1011, "WebSocket relay error"); } catch {}
 }
}