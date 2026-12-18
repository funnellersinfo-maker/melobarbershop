// MELO BARBERSHOP — worker de PUSH (Web Push real, barra de notificaciones del celular).
// Independiente del worker de sync (NO lo toca): lee el estado compartido por
// su endpoint público y envía los avisos a los dispositivos SUSCRITOS.
//
//  · ESPEJO: cada notificación nueva del panel (dueño/barberos, y clientes si
//    aplica) se refleja como push en los dispositivos activos de ese usuario.
//  · RECORDATORIO ~20 MIN: cita activa del cliente a 15–25 min de empezar →
//    push a los dispositivos de ese cliente (una sola vez por cita+hora).
//  · CRON cada minuto: barrido de recordatorios + espejo (el espejo también
//    corre en cada ciclo, con ventana de frescura de 10 min para no repetir).
//
// Rutas (token x-melo-sync, como el worker de sync):
//  POST /subscribe   {userId, role, name, subscription:{endpoint,keys}}
//  POST /unsubscribe {endpoint}
//  POST /test        {userId}              → aviso de prueba a sus dispositivos
//  GET  /scan?force=1&uid=<userId>         → corre el barrido YA (pruebas/debug)
//  GET  /log                                 → últimos envíos (diagnóstico)

const SYNC_STATE_URL = "https://melo-sync.mastershop-funnellers.workers.dev/state";

/** CORS: solo el sitio de la barbería (pages.dev, previews y localhost). */
function allowOrigin(origin) {
  if (!origin) return "*";
  try {
    const u = new URL(origin);
    if (/(^|\.)pages\.dev$/.test(u.hostname)) return origin;
    if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return origin;
  } catch {}
  return null;
}
function corsHeaders(origin) {
  const h = {
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-melo-sync",
    "access-control-max-age": "86400",
    "content-type": "application/json; charset=utf-8",
  };
  const o = allowOrigin(origin);
  if (o) h["access-control-allow-origin"] = o;
  return h;
}

// ============================ util binario ============================
const utf8 = (s) => new TextEncoder().encode(s);
const cat = (...arrs) => {
  const total = arrs.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
};
function b64urlToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function bytesToB64url(b) {
  let s = btoa(String.fromCharCode(...b));
  return s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ============================ Web Push (RFC 8291 aes128gcm) ============================
async function hkdf(ikm, salt, info, len) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, len * 8);
  return new Uint8Array(bits);
}

/** Cifra el payload con la clave pública de la suscripción (aes128gcm). */
async function encryptPayload(privJwk, sub, payload) {
  const uaPublic = b64urlToBytes(sub.keys.p256dh); // 65 bytes: 0x04||X||Y
  const auth = b64urlToBytes(sub.keys.auth); // 16 bytes
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asRaw = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaPub = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: bytesToB64url(uaPublic.slice(1, 33)), y: bytesToB64url(uaPublic.slice(33, 65)), ext: true },
    { name: "ECDH", namedCurve: "P-256" }, false, []
  );
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaPub }, as.privateKey, 256));
  const ikm = cat(ecdh, auth); // ecdh_secret || auth_secret
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const info = cat(utf8("WebPush: info"), Uint8Array.of(0), uaPublic, asRaw);
  const cek = await hkdf(ikm, salt, info, 16);
  const nonce = await hkdf(ikm, salt, info, 12);
  const pt = cat(utf8(JSON.stringify(payload)), Uint8Array.of(2)); // padding mínimo 0x02
  const ck = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, ck, pt));
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096); // tamaño de registro
  return cat(salt, rs, Uint8Array.of(65), asRaw, ct); // salt | rs | keylen | keyid(as público)
}

// ============================ VAPID (RFC 8292, ES256) ============================

async function vapidJwt(privJwk, aud, subject) {
  const h = bytesToB64url(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const p = bytesToB64url(utf8(JSON.stringify({
    aud,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject,
  })));
  const key = await crypto.subtle.importKey("jwk", { ...privJwk, alg: "ES256" }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(h + "." + p)));
  // OJO: la firma va en formato RAW r||s (64 bytes) — FCM rechaza el DER
  // clásico de JWS con "permission denied: invalid JWT provided".
  return h + "." + p + "." + bytesToB64url(raw);
}

/** Envía el push a una suscripción. Devuelve el HTTP del push service
 *  (201 = entregado al servicio; 404/410 = suscripción muerta). */
async function sendWebPush(env, sub, data, ttl) {
  const privJwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const body = await encryptPayload(privJwk, sub, data);
  const jwt = await vapidJwt(privJwk, new URL(sub.endpoint).origin, env.VAPID_SUBJECT || "mailto:admin@example.com");
  try {
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        TTL: String(ttl ?? 3600),
        Urgency: "normal",
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC}`,
      },
      body,
    });
    return res.status;
  } catch {
    return 0;
  }
}

// ============================ KV helpers ============================
const jget = async (kv, k) => (await kv.get(k)) || null;
const jput = (kv, k, v) => kv.put(k, JSON.stringify(v));

async function loadLog(kv) {
  try { return JSON.parse((await kv.get("log")) || "[]"); } catch { return []; }
}
async function logPush(kv, entry) {
  const log = await loadLog(kv);
  log.unshift({ ...entry, ts: new Date().toISOString() });
  await jput(kv, "log", log.slice(0, 60));
}

// ============================ lógica de avisos ============================
async function fetchDb(env) {
  const init = { headers: { "x-melo-sync": env.SYNC_TOKEN, "content-type": "application/json" } };
  // 1) service binding directo (rápido y sin la red pública)
  // 2) plan B: URL pública de melo-sync
  let res = null;
  try {
    if (env.SYNC) res = await env.SYNC.fetch("https://melo-sync/state?rev=0", init);
  } catch {}
  if (!res || !res.ok) {
    try { res = await fetch(`${SYNC_STATE_URL}?rev=0`, init); } catch {}
  }
  if (!res || !res.ok) throw new Error("state " + (res ? res.status + " ← " + (await res.text()).slice(0, 120) : "sin respuesta"));
  const data = await res.json();
  return (data && data.payload && data.payload.db) || null;
}

const ACTIVE_APPT = ["RESERVED", "CONFIRMED"];

/** Barrido completo: espejo de notificaciones nuevas + recordatorios.
 *  force+uid: modo pruebas — ignora la ventana de 20 min SOLO para las citas
 *  del usuario indicado (no afecta a nadie más). */
async function runAll(env, { force = false, uid = null } = {}) {
  const kv = env.PUSH_KV;
  const out = { ok: true, state: false, pushed: 0, reminders: 0, errors: 0 };
  const db = await fetchDb(env);
  if (!db) { out.ok = false; out.error = "sin estado"; return out; }
  out.state = true;

  let subs = [];
  try { subs = JSON.parse((await kv.get("subs")) || "[]"); } catch {}
  if (subs.length === 0) { out.note = "sin suscripciones"; return out; }
  const dead = [];

  const sendTo = async (userIds, data, ttl) => {
    let sent = 0;
    for (const sub of subs) {
      if (!userIds.includes(sub.userId)) continue;
      const st = await sendWebPush(env, sub, data, ttl);
      await logPush(kv, { to: sub.userId, name: sub.name || "", title: data.title, st });
      if (st === 404 || st === 410) { dead.push(sub.endpoint); out.errors++; }
      else if (st >= 200 && st < 300) { sent++; out.pushed++; }
      else out.errors++;
    }
    return sent;
  };

  // ---- 1) ESPEJO: notificaciones nuevas del panel → push al dueño/barbero/cliente
  let seen = null;
  try { seen = JSON.parse((await kv.get("ntfseen")) || "null"); } catch {}
  // OJO: el merge del servidor AÑADE las notificaciones nuevas al FINAL del
  // array (orden arbitrario): hay que ordenar por fecha y tomar las más
  // recientes, no las primeras posiciones.
  const notifs = (Array.isArray(db.notifications) ? db.notifications : [])
    .filter((n) => n && n.id && n.createdAt)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 60);
  const seenSet = new Set(seen || notifs.map((n) => n.id)); // primera vez: sembrar, no repetir historia
  const fresh = notifs.filter((n) => n && n.id && !seenSet.has(n.id) && Date.parse(n.createdAt) > Date.now() - 10 * 60 * 1000);
  // diagnóstico (visible en /scan y en el log de errores)
  out.debug = {
    subs: subs.map((x) => x.userId).slice(0, 6),
    seenSize: seenSet.size,
    fresh: fresh.map((n) => n.title.slice(0, 24)),
    newest: notifs[0] ? notifs[0].title.slice(0, 24) + " (" + Math.round((Date.now() - Date.parse(notifs[0].createdAt)) / 60000) + " min)" : "sin notifs",
  };
  for (const n of fresh) {
    await sendTo([n.userId], { title: n.title, body: n.message, tag: n.id, url: "/" }, 3600);
    seenSet.add(n.id);
  }
  await jput(kv, "ntfseen", Array.from(seenSet).slice(-800));

  // ---- 2) RECORDATORIO ~20 min antes (solo citas activas del cliente)
  let marks = {};
  try { marks = JSON.parse((await kv.get("marks")) || "{}"); } catch {}
  const now = Date.now();
  const svcName = (id) => {
    const s = (db.services || []).find((x) => x.id === id);
    return s ? s.name : "Tu servicio";
  };
  const barbName = (id) => {
    const b = (db.barbers || []).find((x) => x.id === id);
    return b ? b.name : "Tu barbero";
  };
  for (const a of db.appointments || []) {
    if (!a || a.removedAt || !ACTIVE_APPT.includes(a.status) || !a.startTime || !a.clientId) continue;
    const mins = (Date.parse(a.startTime) - now) / 60000;
    const mark = `r:${a.id}:${a.startTime}`;
    if (marks[mark]) continue;
    const due = mins >= 15 && mins <= 25;
    const targetUid = "CLIENT:" + a.clientId;
    const isForced = force && uid && targetUid === uid;
    if (!due && !isForced) continue;
    if (!subs.some((s) => s.userId === targetUid)) continue;
    const t = new Date(Date.parse(a.startTime) - 5 * 3600 * 1000); // reloj de pared Bogotá (UTC-5)
    const hm = `${String(t.getUTCHours()).padStart(2, "0")}:${String(t.getUTCMinutes()).padStart(2, "0")}`;
    const sent = await sendTo(
      [targetUid],
      {
        title: "💈 Tu cita en MELO es en 20 minutos",
        body: `${svcName(a.serviceId)} con ${barbName(a.barberId)} · hoy ${hm} · código ${a.code}. ¡Vamos!`,
        tag: "cita-" + a.id,
        url: "/",
      },
      120
    );
    if (sent > 0) out.reminders += sent;
    marks[mark] = new Date().toISOString();
  }
  // limpiar marcas viejas (48 h)
  const cut = now - 48 * 3600 * 1000;
  for (const k of Object.keys(marks)) if (Date.parse(marks[k]) < cut) delete marks[k];
  await jput(kv, "marks", marks);

  // ---- 3) suscripciones muertas (404/410) se retiran
  if (dead.length) subs = subs.filter((s) => !dead.includes(s.endpoint));
  await jput(kv, "subs", subs);
  return out;
}

// ============================ rutas ============================
export default {
  async fetch(req, env) {
    const headers = corsHeaders(req.headers.get("origin") || "");
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const url = new URL(req.url);
    const path = url.pathname;

    if (req.method === "GET" && path === "/health") {
      return new Response(JSON.stringify({ ok: true, service: "melo-push" }), { status: 200, headers });
    }
    if (req.headers.get("x-melo-sync") !== env.SYNC_TOKEN) {
      return new Response("forbidden", { status: 403, headers });
    }

    const kv = env.PUSH_KV;
    let body = {};
    if (req.method === "POST") { try { body = await req.json(); } catch {} }

    // POST /subscribe — registrar/actualizar ESTE dispositivo para un usuario
    if (req.method === "POST" && path === "/subscribe") {
      const s = body.subscription || {};
      if (!s.endpoint || !s.keys || !s.keys.p256dh || !s.keys.auth || !body.userId) {
        return Response.json({ ok: false, error: "suscripción incompleta" }, { status: 400, headers });
      }
      let subs = [];
      try { subs = JSON.parse((await kv.get("subs")) || "[]"); } catch {}
      const rec = {
        endpoint: s.endpoint,
        keys: { p256dh: s.keys.p256dh, auth: s.keys.auth },
        userId: String(body.userId),
        role: body.role || null,
        name: String(body.name || "").slice(0, 60),
        createdAt: new Date().toISOString(),
        lastSeen: new Date().toISOString(),
      };
      const i = subs.findIndex((x) => x.endpoint === s.endpoint);
      if (i >= 0) { rec.createdAt = subs[i].createdAt; subs[i] = rec; } else subs.push(rec);
      if (subs.length > 200) subs = subs.slice(-200);
      await jput(kv, "subs", subs);
      return Response.json({ ok: true, devices: subs.filter((x) => x.userId === body.userId).length }, { headers });
    }

    // POST /unsubscribe — retirar este dispositivo
    if (req.method === "POST" && path === "/unsubscribe") {
      let subs = [];
      try { subs = JSON.parse((await kv.get("subs")) || "[]"); } catch {}
      subs = subs.filter((x) => x.endpoint !== body.endpoint);
      await jput(kv, "subs", subs);
      return Response.json({ ok: true }, { headers });
    }

    // POST /test — aviso de prueba a los dispositivos de un usuario
    if (req.method === "POST" && path === "/test") {
      let subs = [];
      try { subs = JSON.parse((await kv.get("subs")) || "[]"); } catch {}
      const mine = subs.filter((x) => x.userId === body.userId);
      if (mine.length === 0) return Response.json({ ok: false, sent: 0, error: "Este usuario no tiene celulares activos" }, { headers });
      let sent = 0;
      for (const sub of mine) {
        const st = await sendWebPush(env, sub, {
          title: "✅ Avisos activados",
          body: "Este celular recibirá los avisos de MELO Barbershop (reservas, cancelaciones y recordatorios de citas).",
          tag: "melo-test",
          url: "/",
        }, 60);
        await logPush(kv, { to: sub.userId, name: sub.name || "", title: "✅ Avisos activados (prueba)", st });
        if (st >= 200 && st < 300) sent++;
      }
      return Response.json({ ok: sent > 0, sent }, { headers });
    }

    // GET /scan — correr el barrido YA (cron usa la misma función)
    if (req.method === "GET" && path === "/scan") {
      const force = url.searchParams.get("force") === "1";
      const uid = url.searchParams.get("uid");
      const out = await runAll(env, { force, uid });
      await logPush(env.PUSH_KV, { to: "scan", title: `barrido manual (pushed ${out.pushed}, reminders ${out.reminders})`, st: out.ok ? 200 : 500 });
      return Response.json(out, { headers });
    }

    // GET /log — últimos envíos (diagnóstico)
    if (req.method === "GET" && path === "/log") {
      return Response.json({ log: await loadLog(kv) }, { headers });
    }

    return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers });
  },

  // CRON cada minuto: recordatorios + espejo (el heartbeat solo se loguea si
  // hubo actividad o error, para no llenar el log de barridos vacíos)
  async scheduled(event, env) {
    try {
      const out = await runAll(env, {});
      if (out.pushed > 0 || out.reminders > 0 || !out.ok) {
        await logPush(env.PUSH_KV, { to: "cron", title: `barrido (pushed ${out.pushed}, reminders ${out.reminders})`, st: out.ok ? 200 : 500 });
      }
    } catch (e) {
      await logPush(env.PUSH_KV, { to: "cron", title: "error: " + String(e && e.message).slice(0, 120), st: 500 });
    }
  },
};
