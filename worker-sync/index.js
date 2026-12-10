// MELO BARBERSHOP — servidor de sincronización (Cloudflare Worker + Durable Object).
// Guarda el estado compartido de la barbería (catálogo, equipo, citas, sitio público)
// para que TODOS los dispositivos —computador, celular, visitantes— vean lo mismo
// en tiempo real. El Durable Object es la única fuente de verdad: guarda el último
// estado mergeado con un contador de revisión monotónico.
//
// 2.3 — MERGE EN EL SERVIDOR (la lección del bug de los cierres que revivían):
// el PUT ya NO reemplaza el estado del hombre más reciente. Un dispositivo con
// un build viejo (o una pestaña dormida con copia vieja) ya no puede re-subir
// cierres muertos ni pisar aperturas/horarios editados después: el servidor
// hace el MISMO merge por sellos de última palabra que el cliente nuevo, así
// la fuente de verdad queda blindada aunque la mitad de los dispositivos
// sigan corriendo software viejo. Sin sellos (instalaciones viejas), el
// comportamiento previo se conserva (reemplazo por revisión).

const CHUNK = 512 * 1024; // 512 KB por fragmento (límite seguro del storage del DO)
const MAX_PAYLOAD = 26_214_400; // 25 MB

/** CORS: solo el sitio de la barbería (pages.dev, previews y localhost para pruebas). */
function allowOrigin(origin) {
  if (!origin) return "*"; // peticiones sin Origin (curl, scripts) — el token sigue siendo obligatorio
  try {
    const u = new URL(origin);
    if (/(^|\.)pages\.dev$/.test(u.hostname)) return origin;
    if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return origin;
  } catch {}
  return null;
}

function corsHeaders(origin) {
  const h = {
    "access-control-allow-methods": "GET, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type, x-melo-sync",
    "access-control-max-age": "86400",
    "content-type": "application/json; charset=utf-8",
  };
  const o = allowOrigin(origin);
  if (o) h["access-control-allow-origin"] = o;
  return h;
}

// ============================ merge del servidor (misma semántica que el cliente) ============================
// Regla de oro: para cada día/horario/bloqueo gana la copia con el SELLO más
// reciente; una copia vieja jamás revivió nada. Sin sellos → reemplazo por
// revisión (comportamiento histórico).

const stampOf = (s) => Date.parse(s || "") || 0;

function mergeBlockedDates(local, remote, localAt, remoteAt) {
  // local = lo que LLEGA en el PUT; remote = lo que el servidor YA tiene.
  const out = {};
  const keys = new Set([...Object.keys(local || {}), ...Object.keys(remote || {})]);
  for (const k of keys) {
    const l = (local || {})[k];
    const r = (remote || {})[k];
    const lAt = stampOf((localAt || {})[k]);
    const rAt = stampOf((remoteAt || {})[k]);
    if (l !== undefined && r === undefined) {
      // el push trae un cierre que el servidor no tiene: solo cuenta si su
      // sello es más nuevo que la última palabra del servidor sobre ese día.
      // Un cierre SIN sello (build viejo) jamás cierra un día abierto aquí.
      if (lAt > rAt) out[k] = l;
    } else if (l === undefined && r !== undefined) {
      // el push NO trae el día (está abierto en esa copia): el cierre que el
      // servidor tiene solo sobrevive si su sello es más nuevo que la
      // apertura implícita del push (sin sello de apertura = 0)… es decir,
      // un cierre con sello sobrevive a copias sin sellos de apertura.
      if (rAt > lAt) out[k] = r;
    } else if (l !== undefined && r !== undefined) {
      if (lAt > rAt) out[k] = l;
      else out[k] = r;
    }
  }
  return out;
}

function mergeStamps(local, remote) {
  // sello máximo por clave: una copia vieja nunca rebaja sellos.
  const out = { ...(remote || {}) };
  for (const [k, v] of Object.entries(local || {})) {
    if (stampOf(v) >= stampOf(out[k])) out[k] = v;
  }
  return out;
}

function mergeBarberClosures(local, remote) {
  // cierres por barbero: unión por (barbero, día); gana el sello más nuevo
  // (at/removedAt). Un push viejo no revive un cierre que otro abrió después.
  const out = JSON.parse(JSON.stringify(remote || {}));
  for (const [bid, days] of Object.entries(local || {})) {
    for (const [dateKey, c] of Object.entries(days || {})) {
      const r = (out[bid] || {})[dateKey];
      const stamp = (x) => Math.max(stampOf(x && x.at), stampOf(x && x.removedAt));
      if (!r || stamp(c) > stamp(r)) {
        if (!out[bid]) out[bid] = {};
        out[bid][dateKey] = c;
      }
    }
  }
  return out;
}

function mergeUnionById(local, remote) {
  // colecciones por id (citas, pagos, planes de membresía, recompensas…):
  // base remota + los locales cuyo sello sea más nuevo. Un push viejo no
  // borra ni revierte nada.
  // EMPATES 0=0 (ítems guardados por builds viejos SIN campo de tiempo):
  // gana el push ENTRANTE — llegar con una revisión estrictamente mayor
  // significa que ese dispositivo acaba de editar deliberadamente. Empatar a
  // favor del remoto era lo que hacía que "el cambio no me guarda" en
  // membresías/fidelización: la edición sin sello jamás ganaba.
  const map = new Map();
  for (const r of remote || []) map.set(r.id, r);
  for (const l of local || []) {
    const r = map.get(l.id);
    const ls = stampOf(l && l.updatedAt);
    const rs = r ? stampOf(r && r.updatedAt) : 0;
    // ¿el push CAMBIÓ el contenido del ítem respecto al servidor? (dif de
    // campos, ignorando los sellos mismos): eso es una EDICIÓN deliberada.
    const changed = !r || JSON.stringify({ ...l, updatedAt: null }) !== JSON.stringify({ ...r, updatedAt: null });
    if (!r || ls > rs || (changed && ls === 0 && rs === 0)) {
      // gana el push entrante en tres casos: ítem NUEVO, sello más nuevo, o
      // cambio de contenido con ambos sellos vacíos (cero=zero: la primera
      // edición de un build viejo). Si el servidor ya tiene sello REAL y el
      // push trae contenido distinto SIN sello (copia vieja pre-fix): el
      // servidor GANA — una copia vieja jamás revierte una edición guardada.
      map.set(l.id, ls ? l : { ...l, updatedAt: new Date().toISOString() });
    }
  }
  return Array.from(map.values());
}

function mergeAvailability(local, remote, localStamps, remoteStamps) {
  // por barbero: gana el conjunto con sello de conjunto más nuevo si difiere;
  // sin sellos, gana la copia con la ventana más recientemente editada (como
  // el cliente). Además se descartan ventanas imposibles (inicio ≥ fin): esos
  // días generan cero horas y "parecen cerrados".
  const out = { ...(remote || {}) };
  for (const [bid, wins] of Object.entries(local || {})) {
    const r = (remote || {})[bid];
    const lStamp = stampOf((localStamps || {})[bid]);
    const rStamp = stampOf((remoteStamps || {})[bid]);
    if (!r || r.length === 0) { out[bid] = wins; continue; }
    if (lStamp > rStamp) { out[bid] = wins; continue; }
    if (lStamp === rStamp) {
      const lastOf = (a) => (a || []).reduce((m, w) => Math.max(m, stampOf(w.updatedAt)), 0);
      if (lastOf(wins) > lastOf(r)) out[bid] = wins;
    }
  }
  const mins = (t) => { const [h, m] = String(t || "").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
  for (const bid of Object.keys(out)) {
    out[bid] = (out[bid] || []).filter(
      (w) => w && mins(w.startTime) < mins(w.endTime) && w.dayOfWeek >= 0 && w.dayOfWeek <= 6,
    );
  }
  return out;
}

function mergeServerState(incoming, current) {
  if (!current || !current.db) return incoming; // primer estado: tal cual
  const db = { ...current.db };
  const i = incoming.db || {};
  const c = current.db;
  // mapas con sellos de última palabra
  db.blockedDates = mergeBlockedDates(i.blockedDates, c.blockedDates, i.blockedDatesAt, c.blockedDatesAt);
  db.blockedDatesAt = mergeStamps(i.blockedDatesAt, c.blockedDatesAt);
  db.barberClosures = mergeBarberClosures(i.barberClosures, c.barberClosures);
  db.availability = mergeAvailability(i.availability, c.availability, i.availabilityStamps, c.availabilityStamps);
  db.availabilityStamps = mergeStamps(i.availabilityStamps, c.availabilityStamps);
  // colecciones por id: nunca se pierden con un push viejo
  for (const key of ["appointments", "payments", "commissions", "adjustments", "settlements", "expenses",
    "auditLogs", "notifications", "posts", "comments", "clients", "rewards", "promos",
    "membershipPlans", "memberships", "products", "campaigns", "timeBlocks", "commissionRules"]) {
    if (Array.isArray(i[key])) db[key] = mergeUnionById(i[key], c[key]);
  }
  // 2.9 — catálogo y equipo TAMBIÉN por id+sello (antes reemplazo ciego: un
  // push con copia vieja de barbers PISABA la foto/perfil que el barbero
  // acababa de guardar, y una cita confirmada volvía a "Reservada"). Con
  // union: la copia sellada más reciente gana; el borrado viaja como
  // tombstone removedAt y no resucita.
  for (const key of ["barbers", "services"]) {
    if (Array.isArray(i[key])) db[key] = mergeUnionById(i[key], c[key]);
  }
  if (i.barberServices) db.barberServices = { ...c.barberServices, ...i.barberServices };
  // 2.9 — colapsar bloqueos de horas GEMELOS (mismo día+barbero+rango): un
  // build viejo duplicaba bloqueos y el síntoma era "borro uno, al refrescar
  // sigue bloqueado" (el gemelo seguía vivo). Queda UNO por grupo: si algún
  // miembro tiene tombstone, el grupo completo muere (el borrado es la última
  // palabra); si todos viven, gana el más reciente.
  if (Array.isArray(db.timeBlocks)) {
    const keyOf = (t) => t && `${t.dateKey}|${t.barberId}|${t.startMin}|${t.endMin}`;
    const groups = new Map();
    for (const t of db.timeBlocks) {
      const k = keyOf(t);
      if (!k) continue;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    }
    const stamp = (t) => Math.max(stampOf(t && t.updatedAt), stampOf(t && t.createdAt), stampOf(t && t.removedAt));
    const out = [];
    for (const list of groups.values()) {
      if (list.length === 1) { out.push(list[0]); continue; }
      const anyDead = list.some((t) => t.removedAt);
      if (anyDead) {
        // alguien borró el bloqueo: TODOS los gemelos mueren con ese sello
        const deadStamp = Math.max(...list.map((t) => stampOf(t.removedAt)));
        for (const t of list) out.push({ ...t, removedAt: t.removedAt || new Date(deadStamp).toISOString() });
      } else {
        // todos vivos: queda el de mayor sello; los demás mueren ahora
        list.sort((a, b) => stamp(b) - stamp(a));
        out.push(list[0]);
        const now = new Date().toISOString();
        for (const t of list.slice(1)) out.push({ ...t, removedAt: now, updatedAt: now });
      }
    }
    db.timeBlocks = out;
  }
  return { db, admin: incoming.admin || c.admin };
}

export class MeloSyncDO {
  constructor(state) {
    this.state = state;
  }

  async fetch(req) {
    const url = new URL(req.url);

    // GET /state[?rev=N] → { rev, same:true } si el cliente ya está al día;
    // si no, { rev, payload:{db,admin} } con el estado completo.
    if (req.method === "GET") {
      const rev = (await this.state.storage.get("rev")) || 0;
      if (!rev) return Response.json({ rev: 0 });
      const clientRev = Number(url.searchParams.get("rev") || 0);
      if (clientRev === rev) return Response.json({ rev, same: true });
      const n = (await this.state.storage.get("chunks")) || 0;
      let raw = "";
      for (let i = 0; i < n; i++) raw += (await this.state.storage.get("c" + i)) || "";
      let payload = null;
      try {
        payload = raw ? JSON.parse(raw) : null;
      } catch {
        return Response.json({ rev: 0 }); // estado corrupto: empezar de cero
      }
      return Response.json({ rev, payload });
    }

    // PUT /state { rev, payload } → solo acepta revisiones estrictamente mayores.
    if (req.method === "PUT") {
      let body;
      try {
        body = await req.json();
      } catch {
        return Response.json({ ok: false, error: "bad json" }, { status: 400 });
      }
      const cur = (await this.state.storage.get("rev")) || 0;
      const rev = Number(body && body.rev);
      if (!Number.isFinite(rev) || rev <= cur) {
        return Response.json({ ok: false, rev: cur }, { status: 409 });
      }
      // 2.3: merge con sellos ANTES de guardar: un push viejo no puede revivir
      // cierres ni pisar horarios — la fuente de verdad se defiende sola.
      let payload = (body && body.payload) || {};
      if (cur > 0) {
        try {
          const n = (await this.state.storage.get("chunks")) || 0;
          let raw = "";
          for (let i = 0; i < n; i++) raw += (await this.state.storage.get("c" + i)) || "";
          const current = raw ? JSON.parse(raw) : null;
          if (current && current.db) payload = mergeServerState(payload, current);
        } catch {
          /* estado previo ilegible: guardar el PUT tal cual (sin merge) */
        }
      }
      const raw = JSON.stringify(payload);
      if (raw.length > MAX_PAYLOAD) {
        return Response.json({ ok: false, error: "payload too large" }, { status: 413 });
      }
      const n = Math.max(1, Math.ceil(raw.length / CHUNK));
      const oldN = (await this.state.storage.get("chunks")) || 0;
      const ops = [];
      for (let i = n; i < oldN; i++) ops.push(this.state.storage.delete("c" + i));
      for (let i = 0; i < n; i++) ops.push(this.state.storage.put("c" + i, raw.slice(i * CHUNK, (i + 1) * CHUNK)));
      ops.push(this.state.storage.put("chunks", n));
      ops.push(this.state.storage.put("rev", rev));
      ops.push(this.state.storage.put("updatedAt", Date.now()));
      await Promise.all(ops);
      return Response.json({ ok: true, rev });
    }

    // DELETE /state → borra todo (reiniciar la sincronización desde cero).
    if (req.method === "DELETE") {
      await this.state.storage.deleteAll();
      return Response.json({ ok: true });
    }

    return Response.json({ error: "not found" }, { status: 404 });
  }
}

export default {
  async fetch(req, env) {
    const headers = corsHeaders(req.headers.get("origin") || "");
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });

    const path = new URL(req.url).pathname;
    if (req.method === "GET" && path === "/health") {
      return new Response(JSON.stringify({ ok: true, service: "melo-sync" }), { status: 200, headers });
    }

    // token compartido: evita que bots arbitrarios escriban el estado
    if (req.headers.get("x-melo-sync") !== env.SYNC_TOKEN) {
      return new Response("forbidden", { status: 403, headers });
    }

    if (path !== "/state") {
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 }, { headers });
    }

    const stub = env.SYNC_DO.get(env.SYNC_DO.idFromName("melo-global"));
    const body = req.method === "PUT" ? await req.text() : undefined;
    const res = await stub.fetch(req.url, {
      method: req.method,
      headers: { "content-type": "application/json" },
      body,
    });
    const data = await res.text();
    return new Response(data, { status: res.status, headers });
  },
};
