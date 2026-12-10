/* Cloudflare Worker v2 — trusted backend for the classmates SMS site.
   The API key lives ONLY in Worker secrets (env), never in the site files.
   Member numbers live in KV and are returned by GET /members, so the site
   shows them in the member list. Deploy: paste into a Worker, bind a KV namespace
   as MEMBERS, and set secrets SMSIR_API_KEY, SMSIR_LINE_NUMBER,
   BROADCAST_PASSWORD (optional), ALLOWED_ORIGIN (optional).
   Routes: GET / or /health, GET /members, GET /status, POST /register, POST /send.
   Each mobile number can register only once; registering the same number
   again returns 409 already_registered, so every number appears once in
   the member list. GET /members returns each member's name, mobile and
   join date. A member who ticks "don't show my number" at registration is
   stored with hidden: true and is returned with mobile "***" and hidden true;
   the real number is still the KV key, so hidden members still receive
   broadcasts — only the display is hidden. Members live under keys
   "m:<mobile>" so rate-limit keys ("rl:...") and "last_broadcast" are never
   mistaken for members when listing. */

const REG_PER_IP_PER_HOUR = 5;
const SEND_PER_IP_PER_HOUR = 3;
const BROADCAST_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_MEMBERS = 1000;
const MAX_MESSAGE_CHARS = 1000;
const MAX_NAME_CHARS = 60;
const CHUNK_SIZE = 100;
const MEMBER_PREFIX = "m:";

function normalizeMobile(raw) {
  if (typeof raw !== "string") return null;
  let s = raw
    .replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
    .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/[\s\-()]/g, "");
  if (s.startsWith("+98")) s = "0" + s.slice(3);
  else if (s.startsWith("0098")) s = "0" + s.slice(4);
  else if (s.startsWith("98")) s = "0" + s.slice(2);
  return /^09\d{9}$/.test(s) ? s : null;
}

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

function corsHeaders(request, env) {
  const allowed = env.ALLOWED_ORIGIN || "*";
  const origin = request.headers.get("Origin") || "";
  const allowOrigin = allowed === "*" ? "*" : origin === allowed ? allowed : null;
  const headers = { "Content-Type": "application/json" };
  if (allowOrigin) headers["Access-Control-Allow-Origin"] = allowOrigin;
  return headers;
}

function jsonResponse(request, env, body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders(request, env),
  });
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function hitRateLimit(kv, key, limit) {
  const raw = await kv.get(key);
  const count = raw ? parseInt(raw, 10) || 0 : 0;
  if (count >= limit) return true;
  await kv.put(key, String(count + 1), { expirationTtl: 3600 });
  return false;
}

async function listMemberMobiles(kv) {
  const listed = await kv.list({ prefix: MEMBER_PREFIX, limit: MAX_MEMBERS });
  return listed.keys.map((k) => k.name.slice(MEMBER_PREFIX.length));
}

async function handleHealth(request, env) {
  const mobiles = await listMemberMobiles(env.MEMBERS);
  return jsonResponse(request, env, { ok: true, members: mobiles.length }, 200);
}

/* GET /status — diagnostics for the site's "check service status" button.
   It only reports whether each piece is configured and answering; it never
   returns the API key, the line number, or the account credit. */
async function handleStatus(request, env) {
  const mobiles = await listMemberMobiles(env.MEMBERS);
  const lineConfigured = !!env.SMSIR_LINE_NUMBER && !Number.isNaN(Number(env.SMSIR_LINE_NUMBER));
  const apiKeyConfigured = !!env.SMSIR_API_KEY;
  let apiKeyValid = null;
  let smsirError = null;
  if (apiKeyConfigured) {
    try {
      const resp = await fetch("https://api.sms.ir/v1/credit", {
        headers: { "X-API-KEY": env.SMSIR_API_KEY },
      });
      if (resp.status === 401) {
        apiKeyValid = false;
        smsirError = "invalid_key";
      } else if (resp.ok) {
        apiKeyValid = true;
      } else {
        smsirError = "smsir_http_" + resp.status;
      }
    } catch {
      smsirError = "smsir_unreachable";
    }
  }
  return jsonResponse(
    request,
    env,
    {
      ok: true,
      worker: true,
      members: mobiles.length,
      apiKeyConfigured,
      apiKeyValid,
      lineConfigured,
      smsirError,
    },
    200
  );
}

async function handleMembers(request, env) {
  const listed = await env.MEMBERS.list({ prefix: MEMBER_PREFIX, limit: MAX_MEMBERS });
  const members = [];
  for (const k of listed.keys) {
    const raw = await env.MEMBERS.get(k.name);
    if (!raw) continue;
    try {
      const v = JSON.parse(raw);
      if (typeof v.name === "string") {
        const hidden = v.hidden === true;
        members.push({
          name: v.name,
          mobile: hidden ? "***" : k.name.slice(MEMBER_PREFIX.length),
          hidden,
          joinedAt: v.createdAt || null,
        });
      }
    } catch {
      continue;
    }
  }
  members.sort((a, b) => {
    if (a.joinedAt === b.joinedAt) return 0;
    if (!a.joinedAt) return 1;
    if (!b.joinedAt) return -1;
    return a.joinedAt < b.joinedAt ? -1 : 1;
  });
  return jsonResponse(request, env, { ok: true, total: members.length, members }, 200);
}

async function handleRegister(request, env) {
  const body = await readJson(request);
  if (!body) {
    return jsonResponse(request, env, { ok: false, error: "invalid_json" }, 400);
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > MAX_NAME_CHARS) {
    return jsonResponse(request, env, { ok: false, error: "invalid_name" }, 400);
  }
  const mobile = normalizeMobile(body.mobile);
  if (!mobile) {
    return jsonResponse(request, env, { ok: false, error: "invalid_mobile" }, 400);
  }
  const hideNumber = body.hideNumber === true;
  const ip = clientIp(request);
  const existingRaw = await env.MEMBERS.get(MEMBER_PREFIX + mobile);
  if (existingRaw) {
    return jsonResponse(request, env, { ok: false, error: "already_registered" }, 409);
  }
  if (await hitRateLimit(env.MEMBERS, "rl:reg:" + ip, REG_PER_IP_PER_HOUR)) {
    return jsonResponse(request, env, { ok: false, error: "rate_limited" }, 429);
  }
  const createdAt = new Date().toISOString();
  await env.MEMBERS.put(MEMBER_PREFIX + mobile, JSON.stringify({ name, createdAt, hidden: hideNumber }));
  return jsonResponse(
    request,
    env,
    { ok: true, registered: true, updated: false, name, mobile },
    200
  );
}

async function handleSend(request, env) {
  const body = await readJson(request);
  if (!body) {
    return jsonResponse(request, env, { ok: false, error: "invalid_json" }, 400);
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE_CHARS) {
    return jsonResponse(request, env, { ok: false, error: "invalid_message" }, 400);
  }
  let sendDateTime = body.sendDateTime == null ? null : Number(body.sendDateTime);
  if (sendDateTime !== null) {
    const now = Math.floor(Date.now() / 1000);
    if (
      Number.isNaN(sendDateTime) ||
      sendDateTime < now + 3600 ||
      sendDateTime > now + 365 * 86400
    ) {
      return jsonResponse(request, env, { ok: false, error: "invalid_schedule" }, 400);
    }
  }
  if (env.BROADCAST_PASSWORD) {
    if (body.password !== env.BROADCAST_PASSWORD) {
      return jsonResponse(request, env, { ok: false, error: "wrong_password" }, 401);
    }
  }
  const ip = clientIp(request);
  if (await hitRateLimit(env.MEMBERS, "rl:send:" + ip, SEND_PER_IP_PER_HOUR)) {
    return jsonResponse(request, env, { ok: false, error: "rate_limited" }, 429);
  }
  const lastRaw = await env.MEMBERS.get("last_broadcast");
  if (lastRaw) {
    const elapsed = Date.now() - Number(lastRaw);
    if (!Number.isNaN(elapsed) && elapsed < BROADCAST_COOLDOWN_MS) {
      return jsonResponse(
        request,
        env,
        {
          ok: false,
          error: "cooldown",
          retryAfterSeconds: Math.ceil((BROADCAST_COOLDOWN_MS - elapsed) / 1000),
        },
        429
      );
    }
  }
  const mobiles = await listMemberMobiles(env.MEMBERS);
  if (mobiles.length === 0) {
    return jsonResponse(request, env, { ok: false, error: "no_members" }, 400);
  }
  const lineNumber = Number(env.SMSIR_LINE_NUMBER);
  if (!env.SMSIR_API_KEY || !lineNumber) {
    return jsonResponse(request, env, { ok: false, error: "server_misconfigured" }, 500);
  }

  const packIds = [];
  let sent = 0;
  let cost = 0;
  for (let i = 0; i < mobiles.length; i += CHUNK_SIZE) {
    const chunk = mobiles.slice(i, i + CHUNK_SIZE);
    let resp;
    try {
      resp = await fetch("https://api.sms.ir/v1/send/bulk", {
        method: "POST",
        headers: {
          "X-API-KEY": env.SMSIR_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          lineNumber,
          messageText: message,
          mobiles: chunk,
          sendDateTime,
        }),
      });
    } catch (e) {
      return jsonResponse(
        request,
        env,
        { ok: false, error: "smsir_error", detail: "Upstream request failed", packIds, sent, cost },
        502
      );
    }
    let result;
    try {
      result = await resp.json();
    } catch {
      return jsonResponse(
        request,
        env,
        {
          ok: false,
          error: "smsir_error",
          detail: "Bad response from sms.ir (HTTP " + resp.status + ")",
          packIds,
          sent,
          cost,
        },
        502
      );
    }
    if (!resp.ok || result.status !== 1) {
      return jsonResponse(
        request,
        env,
        {
          ok: false,
          error: "smsir_error",
          detail: result.message || "HTTP " + resp.status,
          packIds,
          sent,
          cost,
        },
        502
      );
    }
    const data = result.data || {};
    if (data.packId) packIds.push(data.packId);
    if (Array.isArray(data.messageIds)) {
      sent += data.messageIds.filter((id) => id !== null && id !== undefined).length;
    }
    cost += Number(data.cost) || 0;
  }

  await env.MEMBERS.put("last_broadcast", String(Date.now()));
  return jsonResponse(
    request,
    env,
    { ok: true, total: mobiles.length, sent, packIds, cost },
    200
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let path = url.pathname;
    if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...corsHeaders(request, env),
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }

    if (!env.MEMBERS) {
      return jsonResponse(request, env, { ok: false, error: "kv_not_configured" }, 500);
    }

    if (request.method === "GET" && (path === "/" || path === "/health")) {
      return handleHealth(request, env);
    }
    if (request.method === "GET" && path === "/members") {
      return handleMembers(request, env);
    }
    if (request.method === "GET" && path === "/status") {
      return handleStatus(request, env);
    }
    if (request.method === "POST" && path === "/register") {
      return handleRegister(request, env);
    }
    if (request.method === "POST" && path === "/send") {
      return handleSend(request, env);
    }

    return jsonResponse(request, env, { ok: false, error: "not_found" }, 404);
  },
};
