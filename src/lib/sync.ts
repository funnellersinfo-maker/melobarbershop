"use client";
// ============================================================ SINCRONIZACIÓN MULTI-DISPOSITIVO
// Un único estado compartido para computador, celular y visitantes: cualquier
// cambio hecho en un dispositivo se refleja en la página principal de todos.
//
// Estrategia (sin servidor de aplicaciones, solo un DO en Cloudflare):
//  1. Cada escritura local (mutateDB / saveAdminData) marca la copia local como
//     "sucia" y programa un push (merge local → servidor).
//  2. Un poll cada 4 s pregunta al servidor por la revisión; si cambió, baja el
//     estado, lo mezcla con el local y refresca la UI ("melo:db-changed").
//  3. El merge nunca pierde datos: las colecciones operativas (citas, pagos,
//     comisiones, reseñas…) se unen por id con desempate por marca de tiempo;
//     el catálogo y el sitio público son un reemplazo por revisión (last-write-wins).
//  4. La revisión es un contador monotónico global generado en el cliente que
//     escribe (Date.now() garantiza orden entre sesiones de trabajo reales).

import { getDB, getAdminData, seedAdminData, sanitizeBookingConfig, barberReviewCode, DB_KEY, ADMIN_KEY } from "@/lib/store";
import type { AdminData, DB, Appointment, Payment, CommissionRule, Commission, Adjustment, Settlement, Expense, AuditLog, Notification, Post, Comment, Barber, Service, Availability } from "@/lib/store";

// Worker de sincronización (Cloudflare, plan gratuito).
const SYNC_URL = "https://melo-sync.mastershop-funnellers.workers.dev/state";
const SYNC_TOKEN = "melo-sync-v1-4f2b";
const POLL_MS = 4000;

// ============================ claves de mezcla por colección ============================
type CollKey =
  | "barbers" | "services" | "appointments" | "payments" | "commissionRules" | "commissions"
  | "adjustments" | "settlements" | "expenses" | "auditLogs" | "notifications" | "posts" | "comments"
  // 2.0
  | "clients" | "rewards" | "promos" | "membershipPlans" | "memberships" | "products" | "campaigns"
  | "timeBlocks";

const COLLECTIONS: Array<{ key: CollKey; union: boolean }> = [
  // union: mezclar por id (nunca perder una reserva hecha en otro dispositivo)
  { key: "appointments", union: true },
  { key: "payments", union: true },
  { key: "commissionRules", union: true },
  { key: "commissions", union: true },
  { key: "adjustments", union: true },
  { key: "settlements", union: true },
  { key: "expenses", union: true },
  { key: "auditLogs", union: true },
  { key: "notifications", union: true },
  { key: "posts", union: true },
  { key: "comments", union: true },
  // 2.0: clientes, membresías, productos… (union por id: nunca se pierden)
  { key: "clients", union: true },
  { key: "rewards", union: true },
  { key: "promos", union: true },
  { key: "membershipPlans", union: true },
  { key: "memberships", union: true },
  { key: "products", union: true },
  { key: "campaigns", union: true },
  { key: "timeBlocks", union: true }, // 2.0: bloqueos de horas — union: nunca se pierden entre dispositivos
  // reemplazo: el dueño edita el catálogo/equipo en un solo lugar a la vez
  { key: "barbers", union: false },
  { key: "services", union: false },
];

function stampOf(o: { createdAt?: string | null; updatedAt?: string | null; completedAt?: string | null; receivedAt?: string | null; validFrom?: string | null; removedAt?: string | null }): string {
  // El sello más reciente entre todos los campos de tiempo: createdAt es fijo
  // tras la creación, pero updatedAt/completedAt/receivedAt cambian con cada
  // mutación real (cambio de estado, visita contada, reembolso…). Sin esto,
  // un dispositivo con una copia vieja (cita RESERVED) "gana" el merge y
  // revierte para siempre el estado nuevo del servidor (cita COMPLETED).
  // removedAt (tombstone de bloqueos de horas) también cuenta: un borrado
  // reciente gana sobre una copia vieja que aún lo trae vivo.
  return String(o.updatedAt ?? o.removedAt ?? o.createdAt ?? o.receivedAt ?? o.completedAt ?? o.validFrom ?? "");
}

function unionById<T extends { id: string }>(local: T[], remote: T[]): T[] {
  // Base: todo lo remoto. La copia local solo gana cuando su sello es MÁS
  // reciente (una mutación real hecha en este dispositivo); si el servidor
  // tiene una versión más nueva (p. ej. la cita pasó a COMPLETED), se usa la
  // del servidor. El sello vencedor viaja en updatedAt para que la siguiente
  // ronda de merge no lo revierta.
  const map = new Map<string, T>();
  for (const r of remote) map.set(r.id, r);
  for (const l of local) {
    const r = map.get(l.id);
    if (!r || stampOf(l as never) > stampOf(r as never)) {
      map.set(l.id, { ...l, updatedAt: stampOf(l as never) } as T);
    } else if (r) {
      map.set(r.id, { ...r, updatedAt: stampOf(r as never) } as T);
    }
  }
  // conservar el orden de aparición (local primero, luego los remotos nuevos)
  const seen = new Set<string>();
  const out: T[] = [];
  for (const l of local) {
    const w = map.get(l.id);
    if (w) out.push(w);
    seen.add(l.id);
  }
  for (const r of Array.from(map.values())) {
    if (!seen.has(r.id)) out.push(r);
  }
  return out;
}

function mergeAvailability(local: DB["availability"], remote: DB["availability"]): DB["availability"] {
  // calendarios INDEPENDIENTES por barbero: gana por barbero la copia cuya
  // última ventana editada tenga el sello más nuevo (la edición de un barbero
  // nunca pisa la de otro, ni una copia vieja pisa una edición nueva).
  // Además: toda ventana guardada sale con sello (las que llegan del servidor
  // sin sello de instalaciones viejas se normalizan aquí).
  const stampOfW = (w: Availability) => Date.parse(w.updatedAt ?? "") || 0;
  const lastStamp = (wins: Availability[]) => wins.reduce((m, w) => Math.max(m, stampOfW(w)), 0);
  const withStamps = (wins: Availability[], stamp: number): Availability[] =>
    wins.map((w) => (w.updatedAt ? w : { ...w, updatedAt: new Date(stamp || Date.now()).toISOString() }));
  const out: DB["availability"] = { ...remote };
  for (const [bid, localWins] of Object.entries(local)) {
    const r = remote[bid];
    if (!r || r.length === 0) { out[bid] = withStamps(localWins, 0); continue; }
    // la copia local solo gana si tiene una edición MÁS RECIENTE que la remota
    if (lastStamp(localWins) > lastStamp(r)) out[bid] = withStamps(localWins, lastStamp(localWins));
  }
  // normalizar sellos del lado remoto también (instalaciones viejas)
  for (const bid of Object.keys(out)) out[bid] = withStamps(out[bid], lastStamp(out[bid]));
  return out;
}

function mergeBarberClosures(
  local: DB["barberClosures"],
  remote: DB["barberClosures"],
): DB["barberClosures"] {
  // cierres de día completo por barbero: unión por (barbero, fecha); en
  // colisión gana el SELLO más reciente (at/removedAt, tombstone = abierto).
  // Abrir el día AQUÍ (tombstone local) vence al cierre del servidor; una
  // copia vieja no puede revivir un cierre ya abierto.
  const out: DB["barberClosures"] = { ...(remote ?? {}) };
  const stampOf = (c: { at?: string; removedAt?: string }) =>
    Math.max(Date.parse(c.at ?? "") || 0, Date.parse(c.removedAt ?? "") || 0);
  for (const [bid, days] of Object.entries(local ?? {})) {
    for (const [dateKey, closure] of Object.entries(days ?? {})) {
      const r = remote?.[bid]?.[dateKey];
      if (!r || stampOf(closure) > stampOf(r)) {
        if (!out[bid]) out[bid] = {};
        out[bid][dateKey] = closure;
      }
    }
  }
  return out;
}

function mergeBarberServices(local: DB["barberServices"], remote: DB["barberServices"]): DB["barberServices"] {
  // unión de autorizaciones (que un barbero pueda atender un servicio nunca se
  // deshace solo por sincronizar) + limpiar pares huérfanos en el merge final
  return { ...remote, ...local };
}

function latestAdmin(local: AdminDataWithRev, remote: AdminDataWithRev): AdminData {
  return (local.__rev ?? 0) >= (remote.__rev ?? 0) ? local : remote;
}

// estado extendido con metadatos de revisión (no se persisten)
type AdminDataWithRev = AdminData & { __rev?: number };
type MergeSide = { db: DB; admin: AdminDataWithRev; __wins: boolean };

// ============================ estado del sincronizador ============================
let remoteRev = 0; // revisión del servidor conocida
let lastPushRev = 0; // revisión que este dispositivo subió por última vez
let dirty = false; // hay cambios locales sin subir
let booted = false; // ya bajó (o intentó bajar) el estado inicial: evita subir la semilla antes de mezclar
let lastPulledAdmin: AdminData | null = null; // admin tal como llegó del servidor (para detectar edición local)
let lastPulledDb: DB | null = null; // db tal como llegó del servidor
let pushing = false;
let started = false;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pushTimer: ReturnType<typeof setTimeout> | null = null;

declare global {
  interface Window {
    __meloSyncStarted?: boolean;
  }
}

function refreshUI() {
  window.dispatchEvent(new CustomEvent("melo:db-changed", { detail: "sync" }));
  window.dispatchEvent(new CustomEvent("storage")); // refresca useMeloDB en todas las vistas
}

function writeLocal(db: DB | null, admin: AdminDataWithRev | null) {
  if (db) localStorage.setItem(DB_KEY, JSON.stringify(db));
  if (admin) {
    const { __rev, ...rest } = admin;
    void __rev;
    localStorage.setItem(ADMIN_KEY, JSON.stringify(rest));
  }
}

// ============================ merge principal ============================
/** Mezcla el estado local con el remoto y devuelve el estado combinado. */
export function mergeStates(local: MergeSide, remote: MergeSide) {
  const db: DB = { ...remote.db } as DB;
  for (const { key, union } of COLLECTIONS) {
    const l = local.db[key] as { id: string }[];
    const r = remote.db[key] as { id: string }[];
    db[key] = (union ? unionById(l, r) : local.__wins ? l : r) as never;
  }
  // disponibilidad: merge por barbero con sellos (arriba) — ya NO reemplazo por revisión,
  // así la edición de un barbero nunca es pisada por un cambio de catálogo del dueño
  db.availability = mergeAvailability(local.db.availability, remote.db.availability);
  db.barberServices = mergeBarberServices(local.db.barberServices, remote.db.barberServices);
  // días cerrados (barbería completa): desempate por SELLO de última edición —
  // una apertura hecha aquí nunca es revertida por una copia vieja del servidor
  db.blockedDates = mergeBlockedDates(
    local.db.blockedDates ?? {},
    remote.db.blockedDates ?? {},
    local.__wins,
    local.db.blockedDatesAt ?? {},
    remote.db.blockedDatesAt ?? {},
  );
  db.blockedDatesAt = {
    ...(remote.db.blockedDatesAt ?? {}),
    ...(local.db.blockedDatesAt ?? {}),
  };
  // cierres de día por barbero (calendarios independientes): unión por sello
  db.barberClosures = mergeBarberClosures(local.db.barberClosures ?? {}, remote.db.barberClosures ?? {});
  const admin = latestAdmin(local.admin, remote.admin);
  return { db, admin };
}

/**
 * Mezcla dos mapas de días cerrados. Claves presentes en ambos: gana el lado
 * con la escritura más reciente (local si __wins). Claves en un solo lado: se
 * conservan siempre (cerrar un día en un dispositivo nunca se pierde por
 * sincronizar; abrirlo tampoco).
 */
function mergeBlockedDates(
  local: Record<string, string>,
  remote: Record<string, string>,
  localWins: boolean,
  localAt: Record<string, string>,
  remoteAt: Record<string, string>,
): Record<string, string> {
  // desempate por SELLO (blockedDatesAt), no por contenido: abrir un día
  // (delete) es una edición con la última palabra — una copia vieja con el
  // cierre no puede revivirlo. El sello también evita que cierres hechos
  // queden borrados por pushes con copias viejas.
  const out: Record<string, string> = { ...remote };
  const stampOf = (k: string, m: Record<string, string>) => Date.parse(m[k] ?? "") || 0;
  for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const l = local[k];
    const r = remote[k];
    if (l === undefined && r === undefined) continue;
    const lAt = stampOf(k, localAt);
    const rAt = stampOf(k, remoteAt);
    if (l !== undefined && r === undefined) {
      if (lAt >= rAt || !r && lAt > 0) out[k] = l; // cierre nuevo local: lo crea
      else if (lAt === 0) out[k] = l; // instalación sin sellos: comportamiento previo
      else delete out[k]; // la apertura remota más nueva gana
    } else if (l === undefined && r !== undefined) {
      // el local no lo tiene: o nunca existió aquí, o lo ABRIÓN aquí. Solo se
      // borra si este dispositivo tiene un sello de apertura MÁS NUEVO que el
      // cierre remoto (la apertura fue hecha aquí); si no, el cierre remoto persiste
      if (lAt > rAt) delete out[k];
    } else if (l !== undefined && r !== undefined) {
      if (lAt > rAt || (lAt === rAt && localWins)) out[k] = l;
      else out[k] = r;
    }
  }
  return out;
}

// ============================ ciclo pull / push ============================
async function pull(): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch(`${SYNC_URL}?rev=${remoteRev}`, { headers: { "x-melo-sync": SYNC_TOKEN } });
  } catch {
    return false; // sin conexión: seguimos con el estado local
  }
  if (!res.ok) return false;
  let body: { rev?: number; same?: boolean; payload?: { db?: DB; admin?: AdminData } | null };
  try {
    body = await res.json();
  } catch {
    return false;
  }
  const rev = Number(body.rev || 0);
  booted = true; // ya hablamos con el servidor: se puede subir con seguridad
  if (!rev || !body.payload || !body.payload.db) {
    // servidor vacío (primera vez en la historia): subir nuestro estado completo
    remoteRev = rev;
    dirty = true;
    schedulePush(0);
    return false;
  }
  if (body.same || rev === remoteRev) return false;
  try {
  const remoteDb = body.payload.db;
  const remoteAdmin: AdminDataWithRev = { ...(body.payload.admin ?? seedAdminData()), __rev: rev };
  // ¿este dispositivo editó el catálogo/equipo/sitio desde el último pull?
  // (comparación por contenido: detecta también ediciones hechas sin conexión)
  const localDb = getDB();
  const localAdmin = getAdminData();
  const dbChangedLocally =
    !!lastPulledDb &&
    (JSON.stringify(localDb.barbers) !== JSON.stringify(lastPulledDb.barbers) ||
      JSON.stringify(localDb.services) !== JSON.stringify(lastPulledDb.services) ||
      JSON.stringify(localDb.availability) !== JSON.stringify(lastPulledDb.availability) ||
      JSON.stringify(localDb.barberServices) !== JSON.stringify(lastPulledDb.barberServices) ||
      JSON.stringify(localDb.blockedDates ?? {}) !== JSON.stringify(lastPulledDb.blockedDates ?? {}) ||
      JSON.stringify(localDb.barberClosures ?? {}) !== JSON.stringify(lastPulledDb.barberClosures ?? {}));
  const adminChangedLocally =
    !!lastPulledAdmin && JSON.stringify(localAdmin) !== JSON.stringify(lastPulledAdmin);
  const localWinsCatalog = dirty || dbChangedLocally; // hay edición local no publicada aún

  const { db, admin } = mergeStates(
    {
      db: localDb,
      admin: { ...localAdmin, __rev: adminChangedLocally ? rev + 1 : lastPushRev },
      __wins: localWinsCatalog,
    },
    { db: remoteDb, admin: remoteAdmin, __wins: false },
  );

  // limpiar autorizaciones huérfanas (barbero o servicio eliminado en otro lado)
  const keep = new Set<string>();
  for (const b of db.barbers) for (const s of db.services) keep.add(`${b.id}:${s.id}`);
  db.barberServices = Object.fromEntries(Object.entries(db.barberServices).filter(([k]) => keep.has(k)));

    remoteRev = rev;
  {
    // guardar la referencia del servidor SIN __rev (igual a como se persiste),
    // para que la comparación del siguiente pull detecte solo cambios reales
    const { __rev: _rev, ...adminNoRev } = admin as AdminDataWithRev;
    void _rev;
    lastPulledAdmin = JSON.parse(JSON.stringify(adminNoRev)) as AdminData;
    lastPulledDb = JSON.parse(JSON.stringify(db)) as DB;
  }
  // migración en vivo: barberos que llegaron del servidor sin reviewCode público
  for (const b of db.barbers) {
    if (!b.reviewCode) b.reviewCode = barberReviewCode();
  }
  writeLocal(db, admin);
  // invalidar cachés del store y refrescar toda la UI al instante
  window.dispatchEvent(new CustomEvent("melo:invalidate-cache"));
  refreshUI();
  return true;
  } catch (e) {
    // estado remoto corrupto o inesperado: ignorar este pull y seguir con el local
    console.error("[melo-sync] pull falló", e);
    return false;
  }
}

async function push() {
  if (pushing) return;
  pushing = true;
  try {
    // ¿el servidor tiene una revisión que este dispositivo aún no ha bajado?
    // (otro dispositivo subió algo después de nuestro último pull) → mezclar antes de subir
    try {
      const probe = await fetch(`${SYNC_URL}?rev=${remoteRev}`, { headers: { "x-melo-sync": SYNC_TOKEN } });
      if (probe.ok) {
        const body = (await probe.json()) as { rev?: number; same?: boolean };
        if (!body.same && Number(body.rev || 0) > remoteRev) {
          await pull(); // baja y mezcla el estado nuevo antes de pisarlo
        }
      }
    } catch {
      /* sin conexión al sondear: intentar el PUT igualmente */
    }
    // revisión monotónica global: nunca menor que la del servidor ni que la
    // última subida (por si el reloj del dispositivo está atrasado/adelantado)
    const rev = Math.max(Date.now(), remoteRev + 1, lastPushRev + 1);
    const payload = { db: getDB(), admin: getAdminData() };
    if (typeof window !== "undefined") {
      (window as unknown as { __meloSync?: unknown }).__meloSync = {
        phase: "push", rev, tagline: (payload.admin as AdminData).site.footerTagline.slice(0, 40),
        dirty, booted, remoteRev, lastPushRev,
      };
    }
    const res = await fetch(SYNC_URL, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-melo-sync": SYNC_TOKEN },
      body: JSON.stringify({ rev, payload }),
    });
    if (res.ok) {
      remoteRev = rev;
      lastPushRev = rev;
      dirty = false;
      if (typeof window !== "undefined") {
        (window as unknown as { __meloSync?: unknown }).__meloSync = { phase: "push-ok", rev, dirty: false };
      }
    } else if (res.status === 409) {
      // el servidor tiene una revisión mayor: bajarla y reintentar con merge
      lastPushRev = 0;
      await pull();
      if (dirty) await push(); // una sola reintentada para no entrar en bucle
    }
  } catch {
    // sin conexión: el próximo cambio o el poll lo reintenta
  } finally {
    pushing = false;
  }
}

function schedulePush(delayMs = 700) {
  dirty = true;
  if (!booted) return; // aún no baja el estado inicial: el push se dispara al terminar el arranque
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void push();
  }, delayMs);
}

// ============================ API pública ============================
/** Marca que hay cambios locales (lo llama mutateDB / saveAdminData). */
export function notifyLocalChange() {
  if (!started) return;
  schedulePush();
}

/** Arranca la sincronización (una sola vez por pestaña). */
export function startSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  window.__meloSyncStarted = true;
  void pull().finally(() => {
    // si hubo cambios locales mientras arrancaba (o el servidor estaba vacío), subirlos ya
    if (dirty) schedulePush(0);
  });
  pollTimer = setInterval(() => {
    if (!pushing) void pull();
  }, POLL_MS);
  // al volver la conexión tras estar sin internet, sincronizar de inmediato
  window.addEventListener("online", () => {
    void pull();
    if (dirty) schedulePush(0);
  });
  // refrescar cuando la pestaña vuelve a primer plano (celular en segundo plano)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void pull();
  });
}

export function stopSync() {
  started = false;
  if (pollTimer) clearInterval(pollTimer);
  if (pushTimer) clearTimeout(pushTimer);
  pollTimer = null;
  pushTimer = null;
}
