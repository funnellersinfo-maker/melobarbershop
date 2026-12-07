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
  // 2.4: catálogo/equipo también por id+sello (antes reemplazo ciego: el pull
  // de un dispositivo tranquilo DESCARTABA su propia edición subida 4s antes —
  // bug "no guarda los cambios"). Con union, la edición sellada SIEMPRE viaja;
  // el borrado viaja como tombstone removedAt y no resucita.
  { key: "barbers", union: true },
  { key: "services", union: true },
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
  // EMPATES (0 = 0, p. ej. planes/recompensas guardadas por builds viejos sin
  // sello): gana la copia LOCAL — en este dispositivo acaba de haber una
  // edición deliberada (rev nueva); la copia remota sin sello no es "más
  // nueva", es simplemente VIEJA. Empatar a favor del remoto era lo que hacía
  // que "el cambio no se guarda".
  const map = new Map<string, T>();
  for (const r of remote) map.set(r.id, r);
  for (const l of local) {
    const r = map.get(l.id);
    const ls = stampOf(l as never);
    const rs = r ? stampOf(r as never) : "";
    if (!r || ls > rs || (ls === rs && ls === "")) {
      // gana la edición local; queda SELLADA para que la próxima ronda de merge
      // (y el servidor) no re-decida el mismo empate. Sello = hora de AHORA:
      // representa una edición deliberada de este dispositivo, no un 1970 fijo
      // que cualquier edición posterior en otro dispositivo pisaría.
      const stamp = ls || new Date().toISOString();
      map.set(l.id, { ...l, updatedAt: stamp } as T);
    } else if (r) {
      map.set(r.id, { ...r, updatedAt: rs } as T);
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

/** Sello máximo por clave entre dos lados: una copia vieja nunca rebaja el
 *  sello de una edición más nueva (rebajarlo abría la puerta a resurrecciones). */
function mergeMapStamps(local: Record<string, string>, remote: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...remote };
  for (const [k, at] of Object.entries(local)) {
    const prev = Date.parse(out[k] ?? "") || 0;
    const cur = Date.parse(at) || 0;
    if (cur >= prev) out[k] = at;
  }
  return out;
}

function latestAdmin(local: AdminDataWithRev, remote: AdminDataWithRev): AdminData {
  return (local.__rev ?? 0) >= (remote.__rev ?? 0) ? local : remote;
}

// estado extendido con metadatos de revisión (no se persisten)
type AdminDataWithRev = AdminData & { __rev?: number };
type MergeSide = { db: DB; admin: AdminDataWithRev; __wins: boolean };

// ============================ estado del sincronizador ============================
let remoteRev = 0; // revisión del servidor conocida
let lastSyncAt = 0; // hora de la última comunicación con el servidor (indicador del panel)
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
  // sello de conjunto por barbero: si un barbero borró TODAS sus ventanas, su
  // sello nuevo gana y el conjunto viejo del servidor NO revive (antes el merge
  // por ventanas individuales resucitaba el horario eliminado).
  db.availabilityStamps = mergeMapStamps(local.db.availabilityStamps ?? {}, remote.db.availabilityStamps ?? {});
  for (const [bid] of Object.entries(db.availabilityStamps)) {
    const lastLocal = Date.parse((local.db.availabilityStamps ?? {})[bid] ?? "") || 0;
    const lastRemote = Date.parse((remote.db.availabilityStamps ?? {})[bid] ?? "") || 0;
    const winner = lastLocal > lastRemote ? local : remote;
    if ((winner.db.availability[bid] ?? []).length === 0) {
      // el último en tocar el conjunto dejó CERO ventanas: queda vacío (sin
      // revivir ventanas viejas) — el barbero no recibe citas porque así lo pidió
      db.availability[bid] = [];
    }
  }
  db.barberServices = mergeBarberServices(local.db.barberServices, remote.db.barberServices);
  // 2.9 — SANEAMIENTO DE BLOQUEOS DUPLICADOS: builds viejos crearon gemelos
  // exactos (mismo día+barbero+rango) sin sello. El síntoma en producción:
  // el dueño borra UNO, el otro sigue vivo → "desbloqueo y al refrescar
  // sigue bloqueado". Aquí se colapsan: por cada grupo se conserva el más
  // reciente y los demás quedan con tombstone.
  {
    const tbs = (db.timeBlocks ?? []) as Array<{ id: string; dateKey: string; startMin: number; endMin: number; barberId: string; removedAt?: string | null; updatedAt?: string | null; createdAt: string }>;
    const keyOf = (t: typeof tbs[number]) => `${t.dateKey}|${t.barberId}|${t.startMin}|${t.endMin}`;
    const groups = new Map<string, typeof tbs>();
    for (const t of tbs) {
      const k = keyOf(t);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(t);
    }
    const now = new Date().toISOString();
    const cleaned: typeof tbs = [];
    for (const [k, list] of groups) {
      void k;
      // primero los vivos (sin tombstone), más reciente primero
      const vivos = list.filter((t) => !t.removedAt).sort((a, b) => String(b.updatedAt ?? b.createdAt).localeCompare(String(a.updatedAt ?? a.createdAt)));
      const muertos = list.filter((t) => t.removedAt);
      if (vivos.length <= 1) { cleaned.push(...list); continue; }
      // queda UNO vivo; los gemelos vivos sobrantes mueren AHORA con sello
      cleaned.push(vivos[0]);
      for (const extra of vivos.slice(1)) cleaned.push({ ...extra, removedAt: now, updatedAt: now });
      cleaned.push(...muertos);
    }
    db.timeBlocks = cleaned as never;
  }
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
  };
  // el sello de cada día es el MÁXIMO visto (local vs remoto): una copia vieja
  // nunca pisa el sello de una edición más nueva hecha en otro dispositivo —
  // pisarlo era lo que permitía que cierres muertos revivieran después.
  for (const [k, at] of Object.entries(local.db.blockedDatesAt ?? {})) {
    const prev = Date.parse(db.blockedDatesAt[k] ?? "") || 0;
    const cur = Date.parse(at) || 0;
    if (cur >= prev) db.blockedDatesAt[k] = at;
  }
  // cierres de día por barbero (calendarios independientes): unión por sello
  db.barberClosures = mergeBarberClosures(local.db.barberClosures ?? {}, remote.db.barberClosures ?? {});
  // sanitizar disponibilidad mezclada: ventanas imposibles (inicio ≥ fin)
  // generan cero horas y pintan días como "cerrados". Se descartan ANTES de
  // subir/persistir, así el estado sano viaja al servidor y a todos los
  // dispositivos (el conjunto saneado queda sellado como última edición).
  {
    const minutos = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
    for (const bid of Object.keys(db.availability ?? {})) {
      const previas = db.availability[bid] ?? [];
      const validas = previas.filter((w) =>
        /^\d{1,2}:\d{2}$/.test(w.startTime) && /^\d{1,2}:\d{2}$/.test(w.endTime) &&
        minutos(w.startTime) < minutos(w.endTime) && w.dayOfWeek >= 0 && w.dayOfWeek <= 6);
      if (validas.length !== previas.length) {
        const now = new Date().toISOString();
        db.availability[bid] = validas;
        db.availabilityStamps = { ...(db.availabilityStamps ?? {}), [bid]: now };
      }
    }
  }
  const admin = latestAdmin(local.admin, remote.admin);
  return { db, admin };
}

/**
 * Mezcla dos mapas de días cerrados. REGLA ÚNICA (2.2, sin excepciones):
 * para cada día gana la copia con el SELLO MÁS RECIENTE (blockedDatesAt);
 * sin sello cuenta como tiempo 0. La presencia del día en un lado u otro NO
 * decide — solo el sello. Así:
 *  · una copia vieja con el cierre JAMÁS revive un día que otro dispositivo
 *    abrió después (sello de apertura más nuevo gana);
 *  · un cierre legítimo hecho después de una apertura vuelve a cerrar
 *    (su sello es el más nuevo);
 *  · instalaciones sin sellos: desempate neutro por revisión (__wins).
 */
function mergeBlockedDates(
  local: Record<string, string>,
  remote: Record<string, string>,
  localWins: boolean,
  localAt: Record<string, string>,
  remoteAt: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const stamp = (k: string, m: Record<string, string>) => Date.parse(m[k] ?? "") || 0;
  for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const l = local[k];
    const r = remote[k];
    const lAt = stamp(k, localAt);
    const rAt = stamp(k, remoteAt);
    if (l !== undefined && r === undefined) {
      // cerrado aquí, abierto allá. El servidor ya resolvió ese día como
      // ABIERTO: este cierre solo procede si es MÁS NUEVO que la última
      // palabra del servidor (sello remoto). Un cierre sin sello de una copia
      // vieja JAMÁS cierra un día que el servidor tiene abierto.
      if (lAt > rAt) out[k] = l;
    } else if (l === undefined && r !== undefined) {
      // abierto aquí, cerrado allá: el cierre remoto solo persiste si es MÁS
      // NUEVO que la apertura hecha aquí (rAt > lAt). Si aquí se abrió
      // después (lAt > rAt) o sin sellos, el día queda ABIERTO.
      if (rAt > lAt) out[k] = r;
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
  lastSyncAt = Date.now();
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
    // 2.9 — keepalive solo cuando el cuerpo lo permite: el límite del
    // navegador para fetch keepalive es ~64 KB; con un payload de ~1 MB
    // Chrome rechaza el fetch COMPLETO con "TypeError: Failed to fetch" y el
    // PUT jamás salía (por eso la cita no llegaba al servidor). Para cuerpos
    // grandes usamos un fetch normal: el push YA se dispara ANTES de que el
    // wizard abra WhatsApp (pushNow en createAppointment), así no depende de
    // que la pestaña siga viva: el fetch normal ya está en vuelo y completa.
    const bodyStr = JSON.stringify({ rev, payload });
    const useKeepalive = bodyStr.length < 60_000; // margen bajo el límite
    const res = await fetch(SYNC_URL, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-melo-sync": SYNC_TOKEN },
      body: bodyStr,
      ...(useKeepalive ? { keepalive: true } : {}),
    });
    if (res.ok) {
      remoteRev = rev;
      lastPushRev = rev;
      lastSyncAt = Date.now();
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

/** Sube YA los cambios locales al servidor, sin esperar el debounce.
 *  La usan los cambios que el cliente DEBE ver al instante (aperturas y
 *  cierres de día): sin esto, el dueño ve su toggle "guardado" pero el
 *  cambio viaja recién ~1 s después — y si la pestaña se cierra antes,
 *  nunca viaja. */
export function pushNow(): Promise<void> {
  if (!started || !booted) return Promise.resolve();
  if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
  return push();
}

/** Arranca la sincronización (una sola vez por pestaña). */
/** Bajar YA los cambios del servidor (merge + refresco de UI).
 *  La usa la app del cliente para ver en el instante lo que el panel
 *  admin acaba de cambiar (cancelaciones, estados, precios, dirección). */
export function pullNow(): Promise<boolean> {
  return pull();
}

export type SyncStatus = {
  phase: "idle" | "pushing" | "pushed" | "offline";
  rev: number;      // revisión del servidor que este dispositivo conoce
  dirty: boolean;    // hay cambios locales aún no subidos
  at: number;       // hora (ms) de la última comunicación con el servidor
};

/** 2.7 — estado de la sincronización para mostrarlo al dueño: ver con sus
 *  ojos que el cambio viajó (rev del servidor + si queda algo por subir). */
export function syncStatus(): SyncStatus {
  const w = (window as unknown as { __meloSync?: { phase?: string; rev?: number; dirty?: boolean } });
  const s = w.__meloSync;
  const phase = !booted
    ? "offline"
    : s?.phase === "push"
      ? "pushing"
      : s?.phase === "push-ok"
        ? "pushed"
        : dirty
          ? "pushing"   // hay cambios pendientes: en camino
          : "idle";
  return {
    phase,
    rev: remoteRev,
    dirty,
    at: lastSyncAt,
  };
}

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
