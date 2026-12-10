"use client";
// Motor de reservas en cliente: disponibilidad, solapamientos y flujo de la cita.
import {
  type Appointment, type AppointmentStatus, type DB, type TimeBlock, mutateDB, getDB, audit, pushNotification,
  appointmentCode, cuid, getBookingConfig,
} from "@/lib/store";
import {
  dateKeyInBogota, dayOfWeekInBogota, dayStartUtc, bogotaToUtc, parseHM, hm,
  minutesInBogota, overlaps, todayKey, timeHMInBogota,
} from "@/lib/time";
import { getAdminData } from "@/lib/store";
import { registerCompletedVisit } from "@/lib/engines/clients";

/** Intervalo entre cortes por defecto (minutos entre horas de inicio posibles). */
export const SLOT_STEP = 15;
export const PUBLIC_MIN_LEAD_MIN = 15;

/** Intervalo configurado por el dueño (sanedo, con fallback al default). */
export function slotStep(): number {
  return getBookingConfig().slotStepMin;
}

/** Anticipación mínima configurada por el dueño para reservas públicas. */
export function publicMinLead(): number {
  return getBookingConfig().minLeadMin;
}

export const BLOCKING_STATUSES: AppointmentStatus[] = ["RESERVED", "CONFIRMED", "IN_ATTENTION", "COMPLETED"];

export const TRANSITIONS: Record<string, AppointmentStatus[]> = {
  RESERVED: ["CONFIRMED", "CANCELLED", "NO_SHOW"],
  CONFIRMED: ["IN_ATTENTION", "CANCELLED", "NO_SHOW"],
  IN_ATTENTION: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export class BizError extends Error {}

function fail(msg: string): never {
  throw new BizError(msg);
}

// ---------- disponibilidad ----------
export type SlotInfo = { time: string; startMin: number; barbers: string[] };

export function slotsForService(db: DB, serviceId: string, dateKey: string, barberChoice: string): SlotInfo[] {
  const service = db.services.find((s) => s.id === serviceId && s.active && !s.removedAt); // 2.4: eliminados no se reservan
  if (!service) return [];
  // día cerrado para toda la barbería (fumigación, vacaciones, festivo…): sin horas
  if (db.blockedDates?.[dateKey]) return [];
  const dayStart = dayStartUtc(dateKey);
  const dow = dayOfWeekInBogota(dayStart);
  const now = new Date();
  const step = slotStep(); // intervalo entre cortes: configurable por el dueño
  const minLead = publicMinLead();

  const candidates =
    barberChoice === "ANY"
      ? db.barbers.filter((b) => b.active && db.barberServices[`${b.id}:${serviceId}`] && !isBarberDayClosed(db, b.id, dateKey))
      : db.barbers.filter((b) => b.id === barberChoice && b.active && db.barberServices[`${b.id}:${serviceId}`] && !isBarberDayClosed(db, b.id, dateKey));
  if (candidates.length === 0) return [];

  const todayK = todayKey();
  const minStart =
    dateKey === todayK ? minutesInBogota(now) + minLead : dateKey < todayK ? 24 * 60 + 1 : -1;

  const byMinute = new Map<number, Set<string>>();
  for (const b of candidates) {
    const windows = (db.availability[b.id] ?? []).filter((w) => w.dayOfWeek === dow && w.active);
    const blocking = db.appointments.filter(
      (a) => a.barberId === b.id && !a.removedAt && BLOCKING_STATUSES.includes(a.status) &&
        a.startTime < new Date(dayStart.getTime() + 24 * 3600 * 1000).toISOString() &&
        a.endTime > dayStart.toISOString()
    );
    for (const w of windows) {
      const ws = parseHM(w.startTime);
      const we = parseHM(w.endTime);
      for (let m = ws; m + service.durationMin <= we; m += step) {
        if (minStart >= 0 && m < minStart) continue;
        const s = new Date(dayStart.getTime() + m * 60000);
        const e = new Date(s.getTime() + service.durationMin * 60000);
        const busy = blocking.some((b2) => overlaps(s, e, new Date(b2.startTime), new Date(b2.endTime)));
        if (busy) continue;
        // 2.0: rango bloqueado en esa fecha para este barbero (o para todos)
        if (timeBlocksHit(db, dateKey, b.id, m, m + service.durationMin)) continue;
        if (!byMinute.has(m)) byMinute.set(m, new Set());
        byMinute.get(m)!.add(b.id);
      }
    }
  }
  return Array.from(byMinute.entries())
    .map(([m, set]) => ({ time: hm(m), startMin: m, barbers: Array.from(set) }))
    .sort((a, b) => a.startMin - b.startMin);
}

// ---------- bloqueos de horas en fechas concretas (2.0) ----------

/** ¿El rango [from,to) choca con un bloqueo de esa fecha para el barbero o para todos? */
export function timeBlocksHit(db: DB, dateKey: string, barberId: string, fromMin: number, toMin: number): boolean {
  return (db.timeBlocks ?? []).some(
    (tb) => !tb.removedAt && tb.dateKey === dateKey && (tb.barberId === "ALL" || tb.barberId === barberId) &&
      fromMin < tb.endMin && toMin > tb.startMin
  );
}

/** Bloqueos de horas VIGENTES (sin tombstone) para una fecha y barbero. */
export function activeTimeBlocks(db: DB, dateKey: string, barberId: string): TimeBlock[] {
  return (db.timeBlocks ?? []).filter(
    (tb) => !tb.removedAt && tb.dateKey === dateKey && (tb.barberId === "ALL" || tb.barberId === barberId)
  );
}

/** Crea un bloqueo de rango de horas. barberId "ALL" = toda la barbería. */
export function createTimeBlock(input: {
  dateKey: string; startMin: number; endMin: number; barberId: string | "ALL"; reason: string; createdBy: string;
}): TimeBlock {
  const db = getDB();
  if (input.startMin >= input.endMin) fail("La hora de fin debe ser posterior a la de inicio");
  if (input.startMin < 0 || input.endMin > 24 * 60) fail("El rango debe estar entre 00:00 y 24:00");
  // 2.9 — SIN DUPLICADOS NI SOLAPADOS: dos bloqueos que se pisan en el mismo
  // día y barbero crean el síntoma "borro uno y el día sigue bloqueado"
  // (queda el gemelo). Se rechaza si ya existe un bloqueo VIGENTE que se
  // solape; para ampliar, se borra el viejo y se crea el rango completo.
  const overlapping = activeTimeBlocks(db, input.dateKey, input.barberId === "ALL" ? "ALL" : input.barberId);
  const choque = overlapping.some(
    (tb) => tb.barberId === input.barberId && input.startMin < tb.endMin && input.endMin > tb.startMin
  );
  if (choque) fail("Ya existe un bloqueo en ese rango para ese día: bórralo primero si quieres cambiarlo");
  const reason = input.reason.trim() || "Bloqueado";
  const block: TimeBlock = {
    id: cuid("tblk"),
    dateKey: input.dateKey,
    startMin: input.startMin,
    endMin: input.endMin,
    barberId: input.barberId,
    reason: reason.slice(0, 80),
    createdAt: new Date().toISOString(),
    createdBy: input.createdBy,
    updatedAt: new Date().toISOString(), // sello: edición deliberada viaja al sync
  };
  mutateDB((d) => { (d.timeBlocks ??= []).push(block); });
  audit("TIME_BLOCK", block.id, "CREATE", input.createdBy, null, block);
  // subir YA: el bloqueo debe verse (y desbloquearse) en todos los dispositivos
  try {
    const { pushNow } = require("@/lib/sync") as typeof import("@/lib/sync");
    void pushNow();
  } catch { /* build estático */ }
  return block;
}

/** Elimina un bloqueo (desbloquear). Deja tombstone con sello para que el
 *  sync no lo devuelva desde dispositivos con copia vieja. */
export function deleteTimeBlock(blockId: string, actorName: string): void {
  const db = getDB();
  const block = (db.timeBlocks ?? []).find((x) => x.id === blockId);
  if (!block || block.removedAt) fail("Bloqueo no encontrado");
  const now = new Date().toISOString();
  mutateDB((d) => {
    const x = (d.timeBlocks ?? []).find((t) => t.id === blockId);
    if (x) { x.removedAt = now; x.updatedAt = now; } // sello: el borrado gana el merge
  });
  audit("TIME_BLOCK", blockId, "DELETE", actorName, block, { ...block, removedAt: now });
  // 2.9 — desbloquear es lo MÁS urgente de subir: sin este push inmediato,
  // el desbloqueo tardaba el debounce y una pestaña cerrada lo perdía; el
  // cliente seguía viendo la hora bloqueada "para siempre".
  try {
    const { pushNow } = require("@/lib/sync") as typeof import("@/lib/sync");
    void pushNow();
  } catch { /* build estático */ }
}

// ---------- creación ----------
export type CreateInput = {
  barberId: string; // "ANY" o id
  serviceId: string;
  dateKey: string;
  startMin: number;
  clientName: string;
  clientPhone?: string | null;
  clientId?: string | null; // 2.0: cliente registrado que reserva
  origin: "PUBLIC" | "MANUAL";
  createdByName: string;
  notes?: string | null;
  allowPastToday?: boolean;
};

function pickBarberForAny(db: DB, serviceId: string, dateKey: string, startMin: number, durationMin: number): string {
  const dayStart = dayStartUtc(dateKey);
  const dow = dayOfWeekInBogota(dayStart);
  const start = new Date(dayStart.getTime() + startMin * 60000);
  const end = new Date(start.getTime() + durationMin * 60000);
  const dayEnd = new Date(dayStart.getTime() + 24 * 3600 * 1000);

  const candidates: Array<{ id: string; count: number; name: string }> = [];
  for (const b of db.barbers) {
    if (!b.active || !db.barberServices[`${b.id}:${serviceId}`]) continue;
    if (isBarberDayClosed(db, b.id, dateKey)) continue; // calendario independiente: no elegir a un barbero con el día cerrado
    const windows = (db.availability[b.id] ?? []).filter((w) => w.dayOfWeek === dow && w.active);
    const covered = windows.some((w) => startMin >= parseHM(w.startTime) && startMin + durationMin <= parseHM(w.endTime));
    if (!covered) continue;
    const busy = db.appointments.some(
      (a) => a.barberId === b.id && !a.removedAt && BLOCKING_STATUSES.includes(a.status) &&
        a.startTime < dayEnd.toISOString() && a.endTime > dayStart.toISOString() &&
        overlaps(start, end, new Date(a.startTime), new Date(a.endTime))
    );
    if (busy) continue;
    const count = db.appointments.filter(
      (a) => a.barberId === b.id && !a.removedAt && BLOCKING_STATUSES.includes(a.status) && a.startTime >= dayStart.toISOString() && a.startTime < dayEnd.toISOString()
    ).length;
    candidates.push({ id: b.id, count, name: b.name });
  }
  if (candidates.length === 0) fail("Ningún barbero disponible en ese horario");
  candidates.sort((a, b) => a.count - b.count || a.name.localeCompare(b.name));
  return candidates[0].id;
}

export function createAppointment(input: CreateInput): Appointment {
  const db = getDB();
  const service = db.services.find((s) => s.id === input.serviceId && s.active && !s.removedAt);
  if (!service) fail("El servicio no existe o está inactivo");
  // día cerrado para toda la barbería (fumigación, vacaciones…)
  if (db.blockedDates?.[input.dateKey]) {
    fail(`Ese día la barbería está cerrada: ${db.blockedDates[input.dateKey]}`);
  }

  const barberId =
    input.barberId === "ANY"
      ? pickBarberForAny(db, input.serviceId, input.dateKey, input.startMin, service.durationMin)
      : input.barberId;
  const barber = db.barbers.find((b) => b.id === barberId && b.active && !b.removedAt); // 2.4: barbero eliminado no atiende
  if (!barber) fail("El barbero no existe o está inactivo");
  if (!db.barberServices[`${barberId}:${input.serviceId}`]) fail("El barbero no está autorizado para ofrecer este servicio");
  // día cerrado POR ESE BARBERO (su calendario es independiente al de los demás)
  if (isBarberDayClosed(db, barberId, input.dateKey)) {
    const cierre = db.barberClosures?.[barberId]?.[input.dateKey];
    if (db.blockedDates?.[input.dateKey]) fail(`Ese día la barbería está cerrada: ${db.blockedDates[input.dateKey]}`);
    fail(`Ese día ${barber.name} no atiende${cierre ? ` (${cierre.motivo})` : ""}: elige otro barbero u otro día`);
  }

  const dayStart = dayStartUtc(input.dateKey);
  const startTime = new Date(dayStart.getTime() + input.startMin * 60000);
  const endTime = new Date(startTime.getTime() + service.durationMin * 60000);
  const now = new Date();

  if (input.dateKey < todayKey()) fail("No se pueden crear citas en días pasados");
  if (input.origin === "PUBLIC") {
    if (endTime.getTime() < now.getTime() + publicMinLead() * 60000) {
      fail(`La reserva pública debe tener al menos ${publicMinLead()} minutos de anticipación`);
    }
  } else if (!input.allowPastToday && startTime.getTime() < now.getTime()) {
    fail("La hora de la cita debe ser futura");
  }

  const dow = dayOfWeekInBogota(dayStart);
  const windows = (db.availability[barberId] ?? []).filter((w) => w.dayOfWeek === dow && w.active);
  const covered = windows.some(
    (w) => input.startMin >= parseHM(w.startTime) && input.startMin + service.durationMin <= parseHM(w.endTime)
  );
  if (!covered) fail("La hora no está dentro de la disponibilidad del barbero");

  const conflict = db.appointments.some(
    (a) => a.barberId === barberId && !a.removedAt && BLOCKING_STATUSES.includes(a.status) &&
      overlaps(startTime, endTime, new Date(a.startTime), new Date(a.endTime))
  );
  if (conflict) fail("El horario se cruza con otra cita del barbero");

  // 2.0: rango bloqueado en esa fecha concreta (almuerzo, diligencia, fumigación…)
  if (timeBlocksHit(db, input.dateKey, barberId, input.startMin, input.startMin + service.durationMin)) {
    const reason = (db.timeBlocks ?? []).find(
      (tb) => tb.dateKey === input.dateKey && (tb.barberId === "ALL" || tb.barberId === barberId) &&
        input.startMin < tb.endMin && input.startMin + service.durationMin > tb.startMin
    )?.reason;
    fail(`Esa hora está bloqueada${reason ? ` (${reason})` : ""}: escoge otra hora`);
  }

  // 2.9 — R3: si el cliente tiene CUENTA (por teléfono) pero la reserva
  // llega sin clientId (wizard público anónimo), se liga a su cuenta: así su
  // app muestra el estado REAL de la cita (Confirmada/En atención/Completada)
  // en lugar de dejarla huérfana mostrando "Reservada" para siempre.
  let linkedClientId = input.clientId ?? null;
  if (!linkedClientId && input.clientPhone) {
    const digits = (s: string) => s.replace(/\D/g, "");
    const mine = digits(input.clientPhone);
    if (mine.length >= 10) {
      const last10 = mine.slice(-10);
      const match = db.clients.find(
        (c) => !c.deletedAt && digits(c.phone).slice(-10) === last10
      );
      if (match) linkedClientId = match.id;
    }
  }
  const codes = new Set(db.appointments.map((a) => a.code));
  const appt: Appointment = {
    id: cuid("apt"),
    code: appointmentCode(),
    barberId,
    serviceId: input.serviceId,
    origin: input.origin,
    status: "RESERVED",
    clientName: input.clientName.trim(),
    clientPhone: input.clientPhone?.trim() || null,
    clientId: linkedClientId, // 2.0/2.9: cliente registrado que reserva (o ligado por teléfono)
    startTime: startTime.toISOString(),
    endTime: endTime.toISOString(),
    priceSnapshot: service.price,
    discount: 0,
    notes: input.notes?.trim() || null,
    cancelReason: null,
    completedAt: null,
    createdAt: now.toISOString(),
  };
  while (codes.has(appt.code)) appt.code = appointmentCode();

  const savedOk = mutateDB((d) => {
    d.appointments.push(appt);
    // sello de creación: sin esto, el merge por id del sync puede descartar
    // una cita recién creada cuando compite con una copia vieja del servidor
    appt.updatedAt = appt.createdAt;
  });
  audit("APPOINTMENT", appt.id, "CREATE", input.createdByName, null, appt);
  // 2.9 — AGENDA EN TIEMPO REAL, SIEMPRE: subir la cita al servidor YA, sin
  // esperar el debounce de 700 ms. El wizard público abre WhatsApp justo
  // después de crear (window.open): eso quita el foco de la pestaña y el
  // push programado nunca salía → la cita existía solo en ese navegador y el
  // panel del dueño jamás la bajaba. Con pushNow el PUT sale ANTES de que
  // el navegador se vaya a WhatsApp; y como el servidor mantiene la cita,
  // cualquier dispositivo la ve en su próximo pull (≤4 s). Si el push no
  // puede salir ahora (sin conexión), queda el reintento del ciclo normal.
  try {
    const { pushNow } = require("@/lib/sync") as typeof import("@/lib/sync");
    void pushNow();
  } catch {
    /* sync no disponible (build estático): la cita queda local y saldrá en el ciclo */
  }
  if (!savedOk.saved) {
    // localStorage lleno: la cita podría no persistir localmente. Aun así se
    // devuelve (el push la subió al servidor, que es la fuente compartida).
    console.warn("[melo] aviso: cita creada pero localStorage bajo presión");
  }

  const admin = getAdminData();
  if (input.origin === "PUBLIC" && admin.notif.notifyOnBooking) {
    pushNotification(
      "OWNER",
      "appointment.created",
      "🆕 Nueva reserva web",
      `${service.name} · ${input.clientName} · ${dateKeyInBogota(startTime)} ${hm(input.startMin)} con ${barber.name} · código ${appt.code}`
    );
    pushNotification(
      barberId,
      "appointment.created",
      "🆕 Nueva reserva",
      `${service.name} · ${input.clientName} · ${dateKeyInBogota(startTime)} ${hm(input.startMin)} · código ${appt.code}`
    );
  }
  return appt;
}

// ---------- acciones sobre la cita ----------
export function changeStatus(apptId: string, to: AppointmentStatus, actorName: string, reason?: string): Appointment {
  const db = getDB();
  const appt = db.appointments.find((a) => a.id === apptId);
  if (!appt) fail("Cita no encontrada");
  // 2.3: se cancela desde cualquier estado ACTIVO (reservada, confirmada o en
  // atención) — "siempre que quiera", no solo antes de iniciar el servicio.
  if (appt.status === "CANCELLED" || appt.status === "NO_SHOW" || appt.status === "COMPLETED") {
    // 2.4: REABRIR UNA AUSENCIA — el cliente sí llegó y el barbero procesa
    // tarde: desde NO_SHOW se puede volver a IN_ATTENTION (y de ahí el flujo
    // normal: completar, comisión, pago). La anulación era un malentendido,
    // no un hecho; se limpia su motivo. Cualquier otro destino sigue
    // bloqueado, igual que una cita cancelada.
    if (appt.status === "NO_SHOW" && to === "IN_ATTENTION") {
      // permitido: cae al mutateDB de abajo
    } else {
      if (appt.status === "COMPLETED") fail("Una cita completada no se cancela: edítala o elimínala");
      fail("La cita ya está cancelada o marcada como ausencia");
    }
  }
  const before = { ...appt };

  mutateDB((d) => {
    const a = d.appointments.find((x) => x.id === apptId)!;
    a.status = to;
    if (to === "CANCELLED") a.cancelReason = reason?.trim() || "Sin motivo";
    // reabierta la ausencia: el motivo de la anulación automática pierde
    // sentido — era "no inició", pero sí se atendió (aunque sea tarde).
    if (appt.status === "NO_SHOW" && to === "IN_ATTENTION") a.cancelReason = null;
    if (to === "COMPLETED") a.completedAt = new Date().toISOString();
    a.updatedAt = new Date().toISOString(); // sello para sincronizar con otros dispositivos
  });

  const updated = getDB().appointments.find((a) => a.id === apptId)!;
  audit("APPOINTMENT", apptId, `STATUS_${to}`, actorName, before, updated);

  const admin = getAdminData();
  const service = db.services.find((s) => s.id === appt.serviceId);
  const barber = db.barbers.find((b) => b.id === appt.barberId);
  if (to === "CANCELLED" && admin.notif.notifyOnCancel) {
    pushNotification("OWNER", "appointment.cancelled", "❌ Cita cancelada", `${appt.code} · ${service?.name} · ${appt.clientName} · motivo: ${updated.cancelReason}`);
    pushNotification(appt.barberId, "appointment.cancelled", "❌ Cita cancelada", `${appt.code} · ${service?.name} · ${appt.clientName}`);
  }
  // 2.6 — TIEMPO REAL para el cliente: su cita y su historial se conectan
  // con el panel en vivo. Si su cita cambia de estado y él está registrado,
  // se le avisa AL INSTANTE en su campana (la app del cliente hace pull al
  // volver a primer plano y cada pocos segundos).
  if (appt.clientId && to !== "CONFIRMED") {
    const cuando = `${dateKeyInBogota(new Date(appt.startTime))} ${timeHMInBogota(new Date(appt.startTime))}`;
    if (to === "CANCELLED") {
      pushNotification(`CLIENT:${appt.clientId}`, "appointment.cancelled", "❌ Tu cita fue cancelada", `Tu cita ${appt.code} del ${cuando} fue cancelada${updated.cancelReason ? ` (${updated.cancelReason})` : ""}. Reserva de nuevo o escríbenos por WhatsApp.`);
    } else if (to === "NO_SHOW") {
      pushNotification(`CLIENT:${appt.clientId}`, "appointment.noshow", "⚠️ Tu cita quedó en ausencia", `Tu cita ${appt.code} del ${cuando} quedó marcada como ausencia. ¿Viniste? Avísanos y la reabrimos.`);
    } else if (to === "COMPLETED") {
      pushNotification(`CLIENT:${appt.clientId}`, "appointment.completed", "✂️ ¡Servicio completado!", `Tu cita ${appt.code} del ${cuando} quedó completada. ¡Gracias por visitarnos! Ya suma a tus recompensas.`);
    } else if (to === "IN_ATTENTION") {
      pushNotification(`CLIENT:${appt.clientId}`, "appointment.inattention", "🪑 Te están atendiendo", `Tu cita ${appt.code} del ${cuando} pasó a "en atención".`);
    }
  }
  if (to === "CONFIRMED") {
    pushNotification(appt.barberId, "appointment.confirmed", "✅ Cita confirmada", `${appt.code} · ${service?.name} · ${appt.clientName}`);
  }
  return updated;
}

export function completeAppointment(apptId: string, discount: number, actorName: string): { appointment: Appointment } {
  const db = getDB();
  const appt = db.appointments.find((a) => a.id === apptId);
  if (!appt) fail("Cita no encontrada");
  if (appt.status !== "IN_ATTENTION") fail("Solo se completa una cita en atención");
  if (discount < 0 || discount > appt.priceSnapshot) fail("Descuento inválido");
  if (db.commissions.some((c) => c.appointmentId === apptId)) fail("La cita ya tiene una comisión registrada");

  const base = appt.priceSnapshot - discount;
  const now = new Date();

  // regla vigente: específica > defecto del barbero
  const rule =
    db.commissionRules.find((r) => r.barberId === appt.barberId && r.serviceId === appt.serviceId && !r.validTo) ??
    db.commissionRules.find((r) => r.barberId === appt.barberId && r.serviceId === null && !r.validTo) ??
    null;
  const source: "SPECIFIC" | "BARBER_DEFAULT" | "NONE" = rule ? (rule.serviceId ? "SPECIFIC" : "BARBER_DEFAULT") : "NONE";
  const configured = !!rule;
  let amount = 0;
  if (rule) {
    const percent = rule.percent ?? 0;
    const fixed = rule.fixedAmount ?? 0;
    if (rule.commissionType === "PERCENT") amount = Math.round((base * percent) / 100);
    else if (rule.commissionType === "FIXED") amount = fixed;
    else amount = Math.round((base * percent) / 100) + fixed;
  }
  const service = db.services.find((s) => s.id === appt.serviceId);
  const ruleLabel = rule
    ? rule.commissionType === "PERCENT" ? `${rule.percent}% de la venta neta`
      : rule.commissionType === "FIXED" ? `$ ${rule.fixedAmount} fijo por servicio`
        : `${rule.percent}% + $ ${rule.fixedAmount} (mixto)`
    : "Sin regla vigente";

  mutateDB((d) => {
    const a = d.appointments.find((x) => x.id === apptId)!;
    a.status = "COMPLETED";
    a.discount = discount;
    a.completedAt = now.toISOString();
    a.updatedAt = now.toISOString(); // sello para sincronizar con otros dispositivos
    d.commissions.push({
      id: cuid("com"),
      appointmentId: apptId,
      barberId: appt.barberId,
      status: configured ? "PENDING_PAYMENT" : "PENDING_CONFIG",
      configured,
      commissionType: rule?.commissionType ?? null,
      percent: rule?.percent ?? null,
      fixedAmount: rule?.fixedAmount ?? null,
      baseAmount: base,
      calculatedAmount: amount,
      manualSet: false,
      manualReason: null,
      snapshot: {
        serviceName: service?.name ?? "?",
        servicePrice: service?.price ?? 0,
        appointmentPrice: appt.priceSnapshot,
        discount,
        base,
        ruleLabel,
        ruleSource: source,
        completedAt: now.toISOString(),
      },
      createdAt: now.toISOString(),
    });
  });

  const updated = getDB().appointments.find((a) => a.id === apptId)!;
  audit("APPOINTMENT", apptId, "COMPLETE", actorName, appt, updated);
  audit("COMMISSION", apptId, "CREATE_SNAPSHOT", actorName, null, { base, amount, ruleLabel });

  const admin = getAdminData();
  if (admin.notif.notifyOnComplete) {
    pushNotification("OWNER", "appointment.completed", "✂️ Servicio completado", `${appt.code} · ${service?.name} · ${appt.clientName} · comisión ${configured ? "generada" : "sin configurar"}`);
    pushNotification(appt.barberId, "appointment.completed", "✂️ Servicio completado", `${appt.code} · ${service?.name} · ${appt.clientName}`);
  }

  // 2.0 — fidelización: la visita completada suma al cliente registrado y
  // desbloquea recompensas (dedupe interno por cita; nunca cuenta dos veces)
  const unlocked = registerCompletedVisit(apptId);
  for (const r of unlocked) {
    const client = getDB().clients.find((c) => c.id === updated.clientId);
    if (client) {
      pushNotification(
        "CLIENT:" + client.id,
        "reward.unlocked",
        `🎁 Recompensa desbloqueada: ${r.name}`,
        `¡Felicidades! Ya puedes usar tu recompensa «${r.name}» en tu próxima visita.`,
      );
    }
  }
  return { appointment: updated };
}

export function rescheduleAppointment(apptId: string, dateKey: string, time: string, barberId: string, actorName: string): Appointment {
  const db = getDB();
  const appt = db.appointments.find((a) => a.id === apptId);
  if (!appt) fail("Cita no encontrada");
  // 2.3: se reprograma desde cualquier estado ACTIVO — el dueño decide
  // "siempre que quiera", incluso si ya estaba en atención (se atiende luego
  // a la nueva hora). Canceladas/no-show hay que crearlas de nuevo.
  if (appt.status !== "RESERVED" && appt.status !== "CONFIRMED" && appt.status !== "IN_ATTENTION") fail("Solo se reprograman citas activas (reservada, confirmada o en atención)");
  const service = db.services.find((s) => s.id === appt.serviceId);
  if (!service) fail("Servicio no encontrado");
  if (!db.barberServices[`${barberId}:${appt.serviceId}`]) fail("El barbero no está autorizado para ese servicio");

  const dayStart = dayStartUtc(dateKey);
  const startMin = parseHM(time);
  const startTime = new Date(dayStart.getTime() + startMin * 60000);
  const endTime = new Date(startTime.getTime() + service.durationMin * 60000);

  const dow = dayOfWeekInBogota(dayStart);
  const windows = (db.availability[barberId] ?? []).filter((w) => w.dayOfWeek === dow && w.active);
  const covered = windows.some((w) => startMin >= parseHM(w.startTime) && startMin + service.durationMin <= parseHM(w.endTime));
  if (!covered) fail("La nueva hora no está dentro de la disponibilidad del barbero");

  const conflict = db.appointments.some(
    (a) => a.id !== apptId && !a.removedAt && a.barberId === barberId && BLOCKING_STATUSES.includes(a.status) &&
      overlaps(startTime, endTime, new Date(a.startTime), new Date(a.endTime))
  );
  if (conflict) fail("El nuevo horario se cruza con otra cita del barbero");

  // 2.0: rango bloqueado en la nueva fecha concreta
  if (timeBlocksHit(db, dateKey, barberId, startMin, startMin + service.durationMin)) {
    fail("La nueva hora está bloqueada en esa fecha: escoge otra hora");
  }

  const before = { ...appt };
  mutateDB((d) => {
    const a = d.appointments.find((x) => x.id === apptId)!;
    a.barberId = barberId;
    a.startTime = startTime.toISOString();
    a.endTime = endTime.toISOString();
    a.updatedAt = new Date().toISOString(); // sello para sincronizar con otros dispositivos
  });
  const updated = getDB().appointments.find((a) => a.id === apptId)!;
  audit("APPOINTMENT", apptId, "RESCHEDULE", actorName, before, updated);
  return updated;
}

/** 2.3: elimina la cita de la agenda SIEMPRE que el dueño quiera (cualquier
 *  estado). No es lo mismo que cancelar: cancelar DEJA el registro con estado
 *  CANCELLED (historial visible "anulada por X motivo"); eliminar lo saca de
 *  la vista por completo. El registro NO se borra físicamente: se marca con
 *  removedAt (tombstone sellado) para que la eliminación sincronice a todos
 *  los dispositivos y la unión por id del merge NO la resucite desde una copia
 *  vieja. Los lectores la filtran (no aparece en agenda, cuadres ni cálculos).
 *  La auditoría conserva el before completo: el registro es trazable. */
export function deleteAppointment(apptId: string, actorName: string): void {
  const db = getDB();
  const appt = db.appointments.find((a) => a.id === apptId);
  if (!appt) fail("Cita no encontrada");
  if (appt.removedAt) fail("La cita ya fue eliminada");
  const before = { ...appt };
  const dead = new Date().toISOString();
  mutateDB((d) => {
    // TOMBSTONE sellado: sin esto la unión por id del sync RESUCITA la cita
    // borrada en cuanto un dispositivo con copia vieja sincroniza.
    d.appointments = d.appointments.filter((a) => a.id !== apptId);
    d.appointments.push({ ...appt, status: appt.status, updatedAt: dead, removedAt: dead });
  });
  audit("APPOINTMENT", apptId, "DELETE", actorName, before, null);
  // avisar a quien corresponda para que nadie llegue a una cita que ya no existe
  const service = db.services.find((s) => s.id === appt.serviceId);
  const quien = `${appt.code} · ${service?.name} · ${appt.clientName}`;
  pushNotification(appt.barberId, "appointment.deleted", "🗑️ Cita eliminada", `${quien} · eliminada por ${actorName}`);
  if (appt.clientId) {
    pushNotification(`CLIENT:${appt.clientId}`, "appointment.deleted", "🗑️ Tu cita fue eliminada", `Tu cita ${appt.code} fue eliminada. Comunícate con la barbería para reprogramar.`);
  }
}

// ---------- pagos ----------
export function registerPayment(params: {
  appointmentId: string;
  amount: number;
  method: "CASH" | "TRANSFER" | "CARD" | "OTHER";
  externalRef?: string | null;
  registeredByName: string;
  registeredById: string;
}): void {
  const db = getDB();
  const appt = db.appointments.find((a) => a.id === params.appointmentId);
  if (!appt) fail("Cita no encontrada");
  if (appt.status !== "COMPLETED") fail("Solo se registran pagos en citas completadas");
  if (params.amount <= 0) fail("El monto debe ser mayor que cero");
  // 2.0: el valor final REAL es editable por el barbero — puede superar el
  // valor del ticket (servicios extra, ajustes al final). La diferencia queda
  // registrada en las notas para trazabilidad, sin bloquear la operación.
  const pagado = db.payments
    .filter((p) => p.appointmentId === params.appointmentId)
    .reduce((s, p) => s + p.amount - p.refundedAmount, 0);
  const net = appt.priceSnapshot - appt.discount;
  const exceso = pagado + Math.round(params.amount) - net;

  const payment = {
    id: cuid("pay"),
    appointmentId: params.appointmentId,
    amount: Math.round(params.amount),
    method: params.method,
    status: "CONFIRMED" as const,
    refundedAmount: 0,
    externalRef: params.externalRef || null,
    notes: exceso > 0
      ? `Valor final ajustado por ${params.registeredByName}: excede el ticket en $ ${exceso.toLocaleString("es-CO")}`
      : null,
    refundReason: null,
    receivedAt: new Date().toISOString(),
    registeredById: params.registeredById,
    registeredByName: params.registeredByName,
    updatedAt: new Date().toISOString(), // sello para sincronizar con otros dispositivos
  };
  mutateDB((d) => {
    d.payments.push(payment);
  });
  audit("PAYMENT", payment.id, "CREATE", params.registeredByName, null, payment);

  const admin = getAdminData();
  if (admin.notif.notifyOnPayment) {
    const service = db.services.find((s) => s.id === appt.serviceId);
    pushNotification("OWNER", "payment.registered", "💰 Pago registrado", `${appt.code} · ${service?.name} · ${params.method} · $ ${payment.amount.toLocaleString("es-CO")}`);
  }
}

export function refundPayment(paymentId: string, amount: number, reason: string, actorName: string): void {
  const db = getDB();
  const p = db.payments.find((x) => x.id === paymentId);
  if (!p) fail("Pago no encontrado");
  const max = p.amount - p.refundedAmount;
  if (amount <= 0 || amount > max) fail("Monto de devolución inválido");
  if (!reason?.trim()) fail("El motivo es obligatorio");
  const before = { ...p };
  mutateDB((d) => {
    const pay = d.payments.find((x) => x.id === paymentId)!;
    pay.refundedAmount += Math.round(amount);
    pay.status = pay.refundedAmount >= pay.amount ? "REFUNDED" : "PARTIALLY_REFUNDED";
    pay.refundReason = reason.trim();
    pay.updatedAt = new Date().toISOString(); // sello para sincronizar con otros dispositivos
  });
  const updated = getDB().payments.find((x) => x.id === paymentId)!;
  audit("PAYMENT", paymentId, "REFUND", actorName, before, updated);
}

export function appointmentFinancial(db: DB, apptId: string) {
  const appt = db.appointments.find((a) => a.id === apptId)!;
  const net = appt.priceSnapshot - appt.discount;
  const pays = db.payments.filter((p) => p.appointmentId === apptId);
  const pagado = pays.reduce((s, p) => s + p.amount - p.refundedAmount, 0);
  const commission = db.commissions.find((c) => c.appointmentId === apptId) ?? null;
  return {
    net,
    pagado,
    pendiente: Math.max(0, net - pagado),
    commission: commission
      ? { status: commission.status, amount: commission.calculatedAmount, configured: commission.configured, id: commission.id }
      : null,
  };
}

// utilidad para slots libres de un barbero concreto (dialog manual)
export function freeSlotsForBarber(db: DB, barberId: string, serviceId: string, dateKey: string): string[] {
  const service = db.services.find((s) => s.id === serviceId);
  if (!service) return [];
  return slotsForService(db, serviceId, dateKey, barberId).map((s) => s.time);
}

// ---------- días cerrados para toda la barbería ----------
/**
 * Cierra un día completo (fumigación, vacaciones, festivo…). Cancela las citas
 * activas de ese día con el motivo indicado y devuelve un resumen de lo que
 * había, para que el dueño pueda avisar a esos clientes.
 */
export function blockDay(dateKey: string, motivo: string, actorName: string): { cancelled: Array<{ code: string; clientName: string; time: string; barberName: string }> } {
  const db = getDB();
  const dayStart = dayStartUtc(dateKey);
  const dayEnd = new Date(dayStart.getTime() + 24 * 3600 * 1000);

  const activas = db.appointments.filter(
    (a) => !a.removedAt && BLOCKING_STATUSES.includes(a.status) &&
      a.startTime < dayEnd.toISOString() && a.endTime > dayStart.toISOString()
  );
  const cancelled: Array<{ code: string; clientName: string; time: string; barberName: string }> = [];
  for (const a of activas) {
    const barber = db.barbers.find((b) => b.id === a.barberId);
    const before = { ...a };
    mutateDB((d) => {
      const x = d.appointments.find((y) => y.id === a.id);
      if (x) { x.status = "CANCELLED"; x.cancelReason = `Día cerrado: ${motivo}`; x.updatedAt = new Date().toISOString(); } // sello: sin esto la cita REVIVE como reservada al sincronizar
    });
    audit("APPOINTMENT", a.id, "STATUS_CANCELLED", actorName, before, { ...a, status: "CANCELLED", cancelReason: `Día cerrado: ${motivo}` });
    cancelled.push({
      code: a.code,
      clientName: a.clientName,
      time: `${dateKeyInBogota(new Date(a.startTime))} ${hm(minutesInBogota(new Date(a.startTime)))}`,
      barberName: barber?.name ?? "?",
    });
    pushNotification(a.barberId, "appointment.cancelled", "❌ Cita cancelada (día cerrado)", `${a.code} · ${a.clientName} · motivo: ${motivo}`);
  }

  mutateDB((d) => {
    if (!d.blockedDates) d.blockedDates = {};
    d.blockedDates[dateKey] = motivo;
    if (!d.blockedDatesAt) d.blockedDatesAt = {};
    d.blockedDatesAt[dateKey] = new Date().toISOString(); // sello: la última palabra sobre ese día
  });
  audit("BOOKING", dateKey, "BLOCK_DAY", actorName, null, { motivo, canceladas: cancelled.length });
  return { cancelled };
}

/** Vuelve a abrir un día cerrado. Deja sello en blockedDatesAt: la APERTURA
 *  también es una edición con la última palabra (el sync no la revierte). */
export function unblockDay(dateKey: string, actorName: string): boolean {
  const db = getDB();
  if (!db.blockedDates?.[dateKey]) return false;
  const motivo = db.blockedDates[dateKey];
  mutateDB((d) => {
    if (d.blockedDates) delete d.blockedDates[dateKey];
    if (!d.blockedDatesAt) d.blockedDatesAt = {};
    d.blockedDatesAt[dateKey] = new Date().toISOString();
  });
  audit("BOOKING", dateKey, "UNBLOCK_DAY", actorName, { motivo }, null);
  return true;
}

// ---------- cierres de día completo POR BARBERO (calendarios independientes) ----------

/**
 * Cierra o abre el día completo PARA UN BARBERO. El cierre vive en
 * barberClosures[barberId][dateKey] con sello: los demás barberos siguen
 * atendiendo ese día y su agenda no cambia en nada. Cancela las citas activas
 * QUE ESE BARBERO tenía ese día, avisando a cada cliente y al barbero.
 * barbero === "ALL" usa el cierre global de toda la barbería (blockedDates).
 */
export function setBarberDayClosed(
  barberId: string,
  dateKey: string,
  closed: boolean,
  actorName: string,
  motivo?: string,
): { cancelled: Array<{ code: string; clientName: string; time: string }> } {
  const db = getDB();
  const now = new Date().toISOString();
  const cancelled: Array<{ code: string; clientName: string; time: string }> = [];

  if (barberId === "ALL") {
    // cierre de toda la barbería: vía existente (cancela citas de todos)
    if (closed) {
      const res = blockDay(dateKey, motivo?.trim() || "Cerrado", actorName);
      return { cancelled: res.cancelled.map((c) => ({ code: c.code, clientName: c.clientName, time: c.time })) };
    }
    unblockDay(dateKey, actorName);
    return { cancelled: [] };
  }

  const barber = db.barbers.find((b) => b.id === barberId);
  if (!barber) fail("Barbero no encontrado");

  const dayStart = dayStartUtc(dateKey);
  const dayEnd = new Date(dayStart.getTime() + 24 * 3600 * 1000);
  const motivoFinal = (motivo?.trim() || "Cerrado por el barbero").slice(0, 80);

  // cancelar las citas activas de ESE barbero ese día (los demás no se tocan)
  if (closed) {
    const activas = db.appointments.filter(
      (a) => a.barberId === barberId && BLOCKING_STATUSES.includes(a.status) &&
        a.startTime < dayEnd.toISOString() && a.endTime > dayStart.toISOString()
    );
    for (const a of activas) {
      const before = { ...a };
      mutateDB((d) => {
        const x = d.appointments.find((y) => y.id === a.id);
        if (x) { x.status = "CANCELLED"; x.cancelReason = `Día cerrado del barbero: ${motivoFinal}`; x.updatedAt = new Date().toISOString(); } // sello: sin esto la cita REVIVE como reservada al sincronizar
      });
      audit("APPOINTMENT", a.id, "STATUS_CANCELLED", actorName, before, { ...a, status: "CANCELLED", cancelReason: `Día cerrado del barbero: ${motivoFinal}` });
      cancelled.push({ code: a.code, clientName: a.clientName, time: hm(minutesInBogota(new Date(a.startTime))) });
      pushNotification(barberId, "appointment.cancelled", "❌ Cita cancelada (día cerrado)", `${a.code} · ${a.clientName} · ${motivoFinal}`);
      if (a.clientId) {
        pushNotification(`CLIENT:${a.clientId}`, "appointment.cancelled", "❌ Tu cita fue cancelada", `Tu cita ${a.code} del ${dateKey} fue cancelada: ${barber.name} cerró su día (${motivoFinal}). Reserva de nuevo otra hora.`);
      }
    }
  }

  const ok = mutateDB((d) => {
    if (!d.barberClosures) d.barberClosures = {};
    if (!d.barberClosures[barberId]) d.barberClosures[barberId] = {};
    if (closed) {
      // cerrar: sello de cierre vivo (limpia tombstone previa si re-cierra)
      d.barberClosures[barberId][dateKey] = { motivo: motivoFinal, at: now };
    } else {
      // abrir: TOMBSTONE — queda el registro con removedAt para que el sync
      // no traiga de vuelta el cierre desde un dispositivo con copia vieja
      const prev = d.barberClosures[barberId][dateKey];
      d.barberClosures[barberId][dateKey] = { motivo: prev?.motivo ?? motivoFinal, at: prev?.at ?? now, removedAt: now };
    }
  });
  if (!ok.saved) fail("No se pudo guardar el cambio (almacenamiento lleno)");
  audit("BOOKING", `${barberId}:${dateKey}`, closed ? "BARBER_CLOSE_DAY" : "BARBER_OPEN_DAY", actorName, null, { motivo: motivoFinal });
  return { cancelled };
}

/** ¿Ese barbero tiene cerrado ese día (cierre propio o cierre de toda la barbería)? */
export function isBarberDayClosed(db: DB, barberId: string, dateKey: string): boolean {
  if (db.blockedDates?.[dateKey]) return true; // cierre global de la barbería
  const closure = db.barberClosures?.[barberId]?.[dateKey];
  return !!closure && !closure.removedAt; // tombstone = día ABIERTO
}
