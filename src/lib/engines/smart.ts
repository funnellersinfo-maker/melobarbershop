"use client";
// 2.2 — Motor inteligente de la agenda: la plataforma se autocorrige sola.
//  · Auto-NO_SHOW: si el servicio no empezó dentro de la gracia tras su hora,
//    la cita se anula EN TIEMPO REAL (la hora cumplida cuenta, no la recarga).
//  · Recordatorios por barbero: X minutos antes de cada cita le llega aviso
//    (en la app y al sistema operativo). Cada barbero configura sus X en su perfil.
// Corre cada 30 s y al volver la pestaña a primer plano. Idempotente: los
// cambios viajan sellados (updatedAt/reminderSentAt) y el sync los propaga,
// nunca los revierte (merge por sello). Nada de lo creado por barberos o el
// dueño se borra: solo muta estados de citas y añade notificaciones.
import {
  getDB, getBookingConfig, mutateDB, audit, pushNotification,
} from "@/lib/store";
import { timeHMInBogota, dateKeyInBogota } from "@/lib/time";
import { BLOCKING_STATUSES } from "@/lib/engines/booking";

export type SmartTickResult = {
  autoNoShow: Array<{ code: string; clientName: string; time: string; barberId: string }>;
  reminders: Array<{ code: string; clientName: string; time: string; barberId: string; leadMin: number }>;
};

/** Minutos de recordatorio del barbero (limpia el valor elegido en su perfil). */
export function reminderLeadOf(barber: { reminderLeadMin?: number }): number {
  const v = Math.round(Number(barber.reminderLeadMin));
  if (!Number.isFinite(v) || v < 5) return 15; // sin configurar: 15 min
  return Math.min(v, 240);
}

/**
 * Un ciclo del cerebro. Léelo como "¿qué debe hacer la plataforma ahora que
 * el reloj avanzó?". Devuelve lo que hizo (para pruebas y para el aviso en UI).
 */
export function smartTick(now?: Date): SmartTickResult {
  const db = getDB();
  const cfg = getBookingConfig();
  const nowMs = (now ?? new Date()).getTime();

  const autoNoShow: SmartTickResult["autoNoShow"] = [];
  const reminders: SmartTickResult["reminders"] = [];

  // ---------- 1) AUTO-NO_SHOW: cita vencida que nunca empezó ----------
  if (cfg.autoNoShow) {
    const graceMs = cfg.autoNoShowGraceMin * 60_000;
    // solo citas "en espera de servicio": si el barbero ya la está atendiendo
    // o la completó, el reloj no la toca. IN_ATTENTION vence igual por su
    // endTime×2: un servicio que se quedó abierto también se autocorrige.
    for (const a of db.appointments) {
      if (a.status === "RESERVED" || a.status === "CONFIRMED") {
        // 2.9 — R7: las citas MANUALES (walk-in/telefónicas) con hora pasada
        // son clientes que ya ESTÁN en la barbería o registros de atención al
        // momento: el auto-no-show solo aplica a reservas remotas. Anular
        // solas las manuales convertía cada registro presencial en ausencia.
        if (a.origin === "MANUAL") continue;
        const start = Date.parse(a.startTime);
        if (Number.isFinite(start) && start + graceMs < nowMs) {
          const barber = db.barbers.find((b) => b.id === a.barberId);
          const service = db.services.find((s) => s.id === a.serviceId);
          const cuando = `${dateKeyInBogota(new Date(a.startTime))} ${timeHMInBogota(new Date(a.startTime))}`;
          const before = { ...a };
          mutateDB((d) => {
            const x = d.appointments.find((y) => y.id === a.id);
            if (!x || (x.status !== "RESERVED" && x.status !== "CONFIRMED")) return;
            x.status = "NO_SHOW";
            x.cancelReason = `Auto-anulada: pasaron ${cfg.autoNoShowGraceMin} min de la hora y el servicio no inició`;
            x.updatedAt = new Date().toISOString();
          });
          audit("APPOINTMENT", a.id, "STATUS_NO_SHOW", "Sistema (IA interna)", before, { ...a, status: "NO_SHOW", cancelReason: "Auto-anulada por hora cumplida" });
          autoNoShow.push({ code: a.code, clientName: a.clientName, time: cuando, barberId: a.barberId });
          // avisos: al barbero y al dueño
          pushSystem(
            a.barberId,
            "appointment.autonoshow",
            "⏰ Cita auto-anulada",
            `${a.code} · ${service?.name ?? "Servicio"} · ${a.clientName} · ${cuando}: pasó la hora ${cfg.autoNoShowGraceMin} min sin iniciar.`,
          );
          if (a.clientId) {
            pushSystem(
              `CLIENT:${a.clientId}`,
              "appointment.autonoshow",
              "⏰ Tu cita fue anulada",
              `Tu cita ${a.code} del ${cuando} se anuló sola porque el servicio no inició a tiempo. Puedes reservar de nuevo.`,
            );
          }
          void barber;
        }
      } else if (a.status === "IN_ATTENTION") {
        // servicio en curso que quedó abierto: se cierra como NO_SHOW
        // (no como completado: nadie cobró ni hay comisión) tras 2× su duración.
        // 2.9 — R7: los walk-ins/manuales no se tocan: el cliente está en la
        // silla AHORA y el dueño la procesa cuando termine (pago, completar…).
        if (a.origin === "MANUAL") continue;
        const end = Date.parse(a.endTime);
        const dur = end - Date.parse(a.startTime);
        if (Number.isFinite(end) && end + Math.max(dur, 30 * 60_000) < nowMs) {
          const cuando = `${dateKeyInBogota(new Date(a.startTime))} ${timeHMInBogota(new Date(a.startTime))}`;
          const before = { ...a };
          mutateDB((d) => {
            const x = d.appointments.find((y) => y.id === a.id);
            if (!x || x.status !== "IN_ATTENTION") return;
            x.status = "NO_SHOW";
            x.cancelReason = "Auto-anulada: el servicio quedó abierto tras más del doble de su duración";
            x.updatedAt = new Date().toISOString();
          });
          audit("APPOINTMENT", a.id, "STATUS_NO_SHOW", "Sistema (IA interna)", before, { ...a, status: "NO_SHOW" });
          autoNoShow.push({ code: a.code, clientName: a.clientName, time: cuando, barberId: a.barberId });
          pushSystem(
            a.barberId,
            "appointment.autonoshow",
            "⏰ Servicio sin cerrar",
            `${a.code} · ${a.clientName} · ${cuando}: quedó en atención más de ${Math.round(Math.max(dur, 30 * 60_000) / 60_000)} min y se anuló.`,
          );
        }
      }
    }
  }

  // ---------- 2) RECORDATORIOS: X minutos antes de cada cita ----------
  // ventana [lead, lead+2min): dispara una única vez (reminderSentAt sella la
  // cita) aunque el ciclo corra cada 30 s o la pestaña lleve horas cerrada.
  {
    const fresh = getDB(); // releer tras las mutaciones de arriba
    for (const a of fresh.appointments) {
      if (!BLOCKING_STATUSES.includes(a.status) || a.removedAt) continue; // solo citas vivas (las eliminadas no existen)
      if (a.reminderSentAt) continue; // ya se avisó (idempotencia)
      const start = Date.parse(a.startTime);
      if (!Number.isFinite(start)) continue;
      const barber = db.barbers.find((b) => b.id === a.barberId);
      const lead = reminderLeadOf(barber ?? {});
      const msToStart = start - nowMs;
      if (msToStart <= 0 || msToStart > lead * 60_000) continue; // no está en ventana
      const service = db.services.find((s) => s.id === a.serviceId);
      const cuando = `${dateKeyInBogota(new Date(a.startTime))} ${timeHMInBogota(new Date(a.startTime))}`;
      const faltan = Math.max(1, Math.round(msToStart / 60_000));
      mutateDB((d) => {
        const x = d.appointments.find((y) => y.id === a.id);
        if (!x || x.reminderSentAt) return; // otro ciclo ya lo selló
        x.reminderSentAt = new Date().toISOString();
        x.updatedAt = new Date().toISOString();
      });
      reminders.push({ code: a.code, clientName: a.clientName, time: cuando, barberId: a.barberId, leadMin: lead });
      pushSystem(
        a.barberId,
        "appointment.reminder",
        `🔔 Te falta poco: ${faltan} min`,
        `${a.code} · ${service?.name ?? "Servicio"} · ${a.clientName} · ${cuando}. Prepara tu estación.`,
      );
    }
  }

  return { autoNoShow, reminders };
}

/** Notifica en la app (campana) y — con el permiso activo — al sistema
 *  operativo del barbero (el event "melo:notification" que pushNotification
 *  emite ya viaja a notify-client). */
function pushSystem(userId: string, type: string, title: string, message: string) {
  pushNotification(userId, type, title, message);
}
