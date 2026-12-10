"use client";
// ============================================================ MOTOR DE CLIENTES 2.0
// Acceso simple: el celular ES la cuenta. Login/registro en un paso —
// número; si es nuevo se pide el nombre y listo (sin códigos de
// verificación). Registro, sesiones, visitas completadas (fidelización),
// recompensas, membresías y catálogo. Una sola fuente de verdad: la DB
// compartida.

import {
  getDB, mutateDB, getSession, setSession, cuid, getAdminData, audit, pushNotification,
  type Client, type Reward, type Membership, type MembershipPlan, type Service,
} from "@/lib/store";

/** Normaliza a E.164: 3001234567 / +57 300 123 4567 / 573001234567 → +573001234567. */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, "");
  if (/^3\d{9}$/.test(digits)) return `+57${digits}`; // celular colombiano sin indicativo
  if (/^573\d{9}$/.test(digits)) return `+${digits}`;
  if (/^\+?\d{10,15}$/.test(digits)) return digits.startsWith("+") ? digits : `+${digits}`;
  return null;
}

/** Login/registro con el número: entra directo; si no existe, se crea la cuenta (nombre después). */
export function loginWithPhone(phoneRaw: string): { ok: boolean; client: Client | null; isNew: boolean; reason?: "BLOCKED" | "DELETED" } {
  const phone = normalizePhone(phoneRaw);
  if (!phone) return { ok: false, client: null, isNew: false };
  const db = getDB();
  const existing = db.clients.find((c) => c.phone === phone);
  if (existing) {
    // cuenta eliminada (por el dueño o por el propio cliente): el teléfono
    // queda liberado — tratar como registro nuevo, sin revivir la cuenta vieja
    if (existing.deletedAt) {
      // limpiar sesión por si el cliente eliminó su cuenta desde su app
      setSession(null);
      return { ok: false, client: null, isNew: false, reason: "DELETED" };
    }
    // cuenta bloqueada por el dueño: no entra ni reserva
    if (existing.blocked) {
      return { ok: false, client: null, isNew: false, reason: "BLOCKED" };
    }
    mutateDB((d) => {
      const c = d.clients.find((x) => x.id === existing.id);
      if (c) {
        c.lastLoginAt = new Date().toISOString();
        c.updatedAt = new Date().toISOString(); // sello para sincronizar con otros dispositivos
      }
    });
    setSession({ role: "CLIENT", id: existing.id, name: existing.firstName || "Cliente", phone });
    return { ok: true, client: existing, isNew: false };
  }
  // registro: el teléfono es el identificador; el nombre se completa al instante en la misma pantalla
  const refBarber = typeof window !== "undefined" ? (window as unknown as { __meloRefBarber?: string }).__meloRefBarber : undefined;
  const id = cuid("cl");
  mutateDB((d) => {
    d.clients.push({
      id,
      firstName: "",
      lastName: "",
      phone,
      pinHash: null,
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
      visitsCount: 0,
      lastVisitAt: null,
      rewardsAvailable: [],
      rewardsHistory: [],
      membershipId: null,
      notifPrefs: { push: true, promos: true, email: true },
      theme: "system",
      registeredByBarberId: refBarber ?? null, // conversión: QR de plataforma del barbero
      notes: "",
    });
  });
  // conversión registrada: limpiar el origen para no repetirlo en el siguiente registro
  if (refBarber && typeof window !== "undefined") {
    (window as unknown as { __meloRefBarber?: string }).__meloRefBarber = undefined;
  }
  const client = getDB().clients.find((c) => c.id === id) ?? null;
  if (!client) return { ok: false, client: null, isNew: false };
  setSession({ role: "CLIENT", id: client.id, name: client.firstName || "Cliente", phone });
  return { ok: true, client, isNew: true };
}

/** Registro paso 2: nombre y apellido del onboarding. */
export function completeProfile(clientId: string, firstName: string, lastName: string): boolean {
  mutateDB((d) => {
    const c = d.clients.find((x) => x.id === clientId);
    if (!c) return;
    c.firstName = firstName.trim().slice(0, 40);
    c.lastName = lastName.trim().slice(0, 40);
    c.updatedAt = new Date().toISOString(); // sello para sincronizar con otros dispositivos
  });
  const c = getDB().clients.find((x) => x.id === clientId);
  if (c) setSession({ role: "CLIENT", id: c.id, name: c.firstName || "Cliente", phone: c.phone });
  return true;
}

/** Marca quién registró al cliente (QR de plataforma del barbero). */
export function markRegisteredBy(clientId: string, barberId: string | null): void {
  mutateDB((d) => {
    const c = d.clients.find((x) => x.id === clientId);
    if (c && !c.registeredByBarberId) {
      c.registeredByBarberId = barberId;
      c.updatedAt = new Date().toISOString(); // sello para sincronizar con otros dispositivos
    }
  });
}

// ---------------- FIDELIZACIÓN ----------------

/**
 * Cuenta una visita COMPLETADA (dedupe exacto: se marca en la propia cita con
 * visitCounted, así cancelaciones/reprogramaciones nunca duplican) y
 * desbloquea las recompensas alcanzadas. Devuelve las recompensas nuevas.
 */
export function registerCompletedVisit(appointmentId: string): Reward[] {
  const db = getDB();
  const appt = db.appointments.find((a) => a.id === appointmentId);
  if (!appt || appt.status !== "COMPLETED" || appt.visitCounted || !appt.clientId) return [];
  const unlockedNow: Reward[] = [];
  mutateDB((d) => {
    const a = d.appointments.find((x) => x.id === appointmentId);
    const c = a?.clientId ? d.clients.find((x) => x.id === a.clientId) : null;
    if (!a || !c) return;
    a.visitCounted = true;
    a.updatedAt = new Date().toISOString(); // sello para sincronizar con otros dispositivos
    c.visitsCount += 1;
    c.lastVisitAt = new Date().toISOString();
    c.updatedAt = new Date().toISOString(); // sello para sincronizar con otros dispositivos
    for (const r of d.rewards) {
      if (!r.active) continue;
      if (c.visitsCount >= r.requiredVisits && !c.rewardsAvailable.some((g) => g.rewardId === r.id)) {
        c.rewardsAvailable.push({ rewardId: r.id, name: r.name, unlockedAt: new Date().toISOString(), usedAt: null });
        unlockedNow.push(r);
      }
    }
  });
  return unlockedNow;
}

/** Sesión del cliente autenticado (o null). */
export function currentClient(): Client | null {
  const s = getSession();
  if (!s || s.role !== "CLIENT") return null;
  const c = getDB().clients.find((x) => x.id === s.id);
  // cuenta eliminada o bloqueada (por el propio cliente o por el dueño desde
  // otro dispositivo): ya no hay sesión válida — la app lo manda al login
  if (!c || c.deletedAt || c.blocked) return null;
  return c;
}

/** Historial de visitas del cliente (citas completadas). */
export function clientHistory(clientId: string) {
  const db = getDB();
  const appts = db.appointments
    .filter((a) => a.clientId === clientId)
    .sort((a, b) => b.startTime.localeCompare(a.startTime));
  const visits = db.appointments
    .filter((a) => a.clientId === clientId && a.status === "COMPLETED")
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  return { appts, visits };
}

/** Progreso de fidelización: visitas y recompensa siguiente. */
export function loyaltyProgress(clientId: string) {
  const db = getDB();
  const client = db.clients.find((c) => c.id === clientId);
  if (!client) return null;
  const activeRewards = db.rewards.filter((r) => r.active).sort((a, b) => a.requiredVisits - b.requiredVisits);
  const next = activeRewards.find((r) => client.visitsCount < r.requiredVisits) ?? null;
  return {
    visits: client.visitsCount,
    next,
    nextIn: next ? Math.max(0, next.requiredVisits - client.visitsCount) : 0,
    unlocked: client.rewardsAvailable.filter((r) => !r.usedAt),
    used: client.rewardsHistory,
    all: activeRewards,
  };
}

/** Usa (canjea) una recompensa desbloqueada. */
export function redeemReward(clientId: string, rewardId: string): boolean {
  const db = getDB();
  const reward = db.rewards.find((r) => r.id === rewardId);
  if (!reward) return false;
  const ok = mutateDB((d) => {
    const c = d.clients.find((x) => x.id === clientId);
    if (!c) return;
    const grant = c.rewardsAvailable.find((r) => r.rewardId === rewardId && !r.usedAt);
    if (!grant) return;
    grant.usedAt = new Date().toISOString();
    c.rewardsHistory.push({ rewardId, name: reward.name, usedAt: new Date().toISOString() });
    c.updatedAt = new Date().toISOString(); // sello para sincronizar con otros dispositivos
  });
  return ok.saved;
}

// ---------------- MEMBRESÍAS ----------------

/** Suscribe (activa) una membresía a un cliente. planId null = personalizada. */
export function subscribeMembership(
  clientId: string,
  plan: Omit<MembershipPlan, "id" | "active" | "color"> & { id: string | null },
  paid: boolean,
): Membership | null {
  const db = getDB();
  const id = cuid("mbr");
  const now = new Date();
  const renews = new Date(now);
  renews.setMonth(renews.getMonth() + 1);
  let created: Membership | null = null;
  mutateDB((d) => {
    const c = d.clients.find((x) => x.id === clientId);
    if (!c) return;
    // cerrar membresía previa si existiera (sin permanencia forzada)
    for (const m of d.memberships) {
      if (m.clientId === clientId && m.status === "ACTIVE") m.status = "CANCELLED";
    }
    const m: Membership = {
      id,
      clientId,
      planId: plan.id,
      planName: plan.name,
      monthlyPrice: plan.monthlyPrice,
      includes: (plan.includes ?? []).map((i) => ({ serviceId: i.serviceId, qty: i.qty, used: 0 })),
      memberDiscountPct: plan.memberDiscountPct,
      shopDiscountPct: plan.shopDiscountPct,
      perks: plan.perks,
      startsAt: now.toISOString(),
      renewsAt: renews.toISOString(),
      status: "ACTIVE",
      createdAt: now.toISOString(),
    };
    d.memberships.push(m);
    c.membershipId = id;
    // registrar el cobro en caja si se pagó (sin cita: categoría MEMBERSHIP)
    if (paid) {
      d.payments.push({
        id: cuid("pay"),
        appointmentId: null,
        amount: plan.monthlyPrice,
        method: "CASH",
        status: "CONFIRMED",
        refundedAmount: 0,
        externalRef: null,
        notes: `Membresía ${plan.name} de ${c.firstName || c.phone}`,
        refundReason: null,
        receivedAt: now.toISOString(),
        registeredById: "OWNER",
        registeredByName: "Panel",
        category: "MEMBERSHIP",
        refId: id,
      });
    }
    created = m;
  });
  return created;
}

/** Cambia el estado de una membresía (pausar/cancelar/reactivar). */
export function setMembershipStatus(membershipId: string, status: Membership["status"]): boolean {
  const r = mutateDB((d) => {
    const m = d.memberships.find((x) => x.id === membershipId);
    if (!m) return;
    m.status = status;
    if (status === "ACTIVE") {
      const c = d.clients.find((x) => x.id === m.clientId);
      if (c) c.membershipId = m.id;
    }
  });
  return r.saved;
}

/** Consume un uso de un servicio incluido en la membresía activa. */
export function consumeMembershipService(clientId: string, serviceId: string): { covered: boolean; remaining: number } {
  const db = getDB();
  const m = db.memberships.find((x) => x.clientId === clientId && x.status === "ACTIVE");
  if (!m) return { covered: false, remaining: 0 };
  const item = m.includes.find((i) => i.serviceId === serviceId);
  if (!item) return { covered: false, remaining: 0 };
  if (item.used >= item.qty) return { covered: false, remaining: 0 };
  mutateDB((d) => {
    const mm = d.memberships.find((x) => x.id === m.id);
    const it = mm?.includes.find((i) => i.serviceId === serviceId);
    if (it) it.used++;
  });
  return { covered: true, remaining: item.qty - item.used - 1 };
}

/** Membresía activa del cliente (o null). */
export function activeMembership(clientId: string): Membership | null {
  const db = getDB();
  return db.memberships.find((m) => m.clientId === clientId && m.status === "ACTIVE") ?? null;
}

/** Calcula el precio de un paquete personalizado con descuentos por combinación. */
export function customPackagePrice(
  picks: Array<{ service: Service; qty: number }>,
  rules: { minPrice: number; discountPerExtra: number; maxDiscountPct: number },
): { total: number; discountPct: number; breakdown: Array<{ name: string; qty: number; price: number }> } {
  let total = 0;
  const breakdown: Array<{ name: string; qty: number; price: number }> = [];
  for (const p of picks) {
    const line = p.service.price * p.qty;
    total += line;
    breakdown.push({ name: p.service.name, qty: p.qty, price: line });
  }
  const distinct = picks.length;
  const discountPct = Math.min(rules.maxDiscountPct, Math.max(0, (distinct - 1) * rules.discountPerExtra));
  const discounted = Math.max(rules.minPrice, Math.round(total * (1 - discountPct / 100)));
  return { total: discounted, discountPct, breakdown };
}

// ---------------- BLOQUEO / ELIMINACIÓN DE CUENTAS ----------------

/** El dueño bloquea o desbloquea la cuenta de un cliente desde el CRM.
 *  Bloquear no borra nada: el cliente deja de poder entrar a la app (y por
 *  tanto de reservar) pero su historial, visitas y recompensas quedan
 *  intactos. Desbloquear restaura el acceso tal como estaba. */
export function setClientBlocked(clientId: string, blocked: boolean, actorName: string): boolean {
  const db = getDB();
  const c = db.clients.find((x) => x.id === clientId);
  if (!c) return false;
  const before = { ...c };
  const now = new Date().toISOString();
  const ok = mutateDB((d) => {
    const t = d.clients.find((x) => x.id === clientId);
    if (!t) return;
    t.blocked = blocked;
    t.blockedAt = blocked ? now : null;
    t.updatedAt = now; // sello para sincronizar con otros dispositivos
  });
  if (!ok.saved) return false;
  audit("CLIENT", clientId, blocked ? "BLOCK" : "UNBLOCK", actorName, before, getDB().clients.find((x) => x.id === clientId));
  return true;
}

/** 2.9 — Editar un contacto del CRM: nombre, celular y notas internas.
 *  El dueño lo pide con el lápiz de la tabla; los cambios viajan sellados
 *  (updatedAt) para que ningún dispositivo con copia vieja los revierta.
 *  El celular se re-normaliza a E.164 (mismo formato del registro por OTP). */
/** 2.9 — R5: el cliente publica el video/foto de su último corte.
 *  Se graba desde la cámara o se elige de la galería; se comprime duro
 *  (los videos a ~12 s y ~480 p) para que el localStorage no explote.
 *  Reemplaza el anterior (siempre queda UNO activo). */
/** 2.9 — R6: el dueño personaliza los beneficios de UN cliente concreto:
 *  agrega un beneficio (de los definidos o creado a mano con nombre libre),
 *  lo quita, o lo marca como usado. Cada cambio queda sellado (updatedAt)
 *  para que viaje a todos los dispositivos y ninguna copia vieja lo revierta. */
export function adjustClientRewards(
  clientId: string,
  op: "ADD" | "REMOVE" | "USE" | "CLEAR",
  opts: { grantId?: string; rewardId?: string; name?: string },
  actorName: string,
): { ok: boolean; reason?: string } {
  const db = getDB();
  const c = db.clients.find((x) => x.id === clientId);
  if (!c || c.deletedAt) return { ok: false, reason: "La cuenta no existe o fue eliminada" };

  const now = new Date().toISOString();
  let added: string | null = null;

  const ok = mutateDB((d) => {
    const t = d.clients.find((x) => x.id === clientId);
    if (!t) return;
    if (op === "CLEAR") {
      t.rewardsAvailable = [];
    } else if (op === "ADD") {
      // beneficio de catálogo (rewardId) o creado a mano (name)
      const name =
        opts.name?.trim() ||
        (opts.rewardId ? d.rewards.find((r) => r.id === opts.rewardId)?.name : "") ||
        "Beneficio especial";
      t.rewardsAvailable.push({
        rewardId: opts.rewardId ?? "manual-" + now,
        name,
        unlockedAt: now,
        usedAt: null,
      });
      added = name;
    } else if (op === "REMOVE") {
      t.rewardsAvailable = t.rewardsAvailable.filter((g) => g.rewardId !== opts.grantId);
    } else if (op === "USE") {
      const g = t.rewardsAvailable.find((x) => x.rewardId === opts.grantId);
      if (g) g.usedAt = now;
    }
    t.updatedAt = now; // sello: personalización deliberada, viaja al sync
  });
  if (!ok.saved) return { ok: false, reason: "No se pudo guardar (almacenamiento lleno)" };
  audit("CLIENT", clientId, op === "ADD" ? "REWARD_ADD" : op === "REMOVE" ? "REWARD_REMOVE" : op === "USE" ? "REWARD_USE" : "REWARD_CLEAR", actorName, null, { grantId: opts.grantId, rewardId: opts.rewardId, name: added ?? opts.name });
  return { ok: true };
}

export function setClientCutMedia(
  clientId: string,
  media: { type: "IMAGE" | "VIDEO"; src: string; caption?: string } | null,
  actorName: string,
): { ok: boolean; reason?: string } {
  const db = getDB();
  const c = db.clients.find((x) => x.id === clientId);
  if (!c || c.deletedAt) return { ok: false, reason: "La cuenta no existe o fue eliminada" };
  const before = { myCutMedia: c.myCutMedia ?? null };
  const now = new Date().toISOString();
  const ok = mutateDB((d) => {
    const t = d.clients.find((x) => x.id === clientId);
    if (!t) return;
    t.myCutMedia = media;
    t.updatedAt = now; // sello: viaja al sync y no lo revierte una copia vieja
  });
  if (!ok.saved) return { ok: false, reason: "No se pudo guardar (almacenamiento lleno): graba un video más corto" };
  audit("CLIENT", clientId, "CUT_MEDIA", actorName, before, { myCutMedia: media ? { type: media.type } : null });
  return { ok: true };
}

export function updateClientAccount(
  clientId: string,
  patch: { firstName?: string; lastName?: string; phone?: string; notes?: string },
  actorName: string,
): { ok: boolean; reason?: string; client?: Client } {
  const db = getDB();
  const c = db.clients.find((x) => x.id === clientId);
  if (!c || c.deletedAt) return { ok: false, reason: "La cuenta no existe o fue eliminada" };

  // validar celular si llega: 10 dígitos locales → +57XXXXXXXXXX
  let phone: string | undefined;
  if (patch.phone !== undefined) {
    const raw = patch.phone.trim();
    if (raw) {
      const digits = raw.replace(/\D/g, "");
      if (digits.length < 7) return { ok: false, reason: "El celular parece incompleto" };
      phone = digits.startsWith("57") && digits.length >= 12 ? `+${digits}` : `+57${digits.slice(-10)}`;
      // unicidad: el celular es la llave de la cuenta (login por OTP)
      const taken = db.clients.some((x) => x.id !== clientId && !x.deletedAt && x.phone === phone);
      if (taken) return { ok: false, reason: "Otra cuenta ya usa ese celular" };
    } else {
      return { ok: false, reason: "El celular no puede quedar vacío" };
    }
  }

  const before = { ...c };
  const now = new Date().toISOString();
  const ok = mutateDB((d) => {
    const t = d.clients.find((x) => x.id === clientId);
    if (!t) return;
    if (patch.firstName !== undefined) t.firstName = patch.firstName.trim().slice(0, 40);
    if (patch.lastName !== undefined) t.lastName = patch.lastName.trim().slice(0, 40);
    if (phone !== undefined) t.phone = phone;
    if (patch.notes !== undefined) t.notes = patch.notes.slice(0, 500);
    t.updatedAt = now; // sello: la edición sobrevive el merge por id
  });
  if (!ok.saved) return { ok: false, reason: "No se pudo guardar (almacenamiento lleno)" };
  audit("CLIENT", clientId, "UPDATE", actorName, before, getDB().clients.find((x) => x.id === clientId));
  return { ok: true, client: getDB().clients.find((x) => x.id === clientId) };
}

export type DeleteAccountResult = {
  ok: boolean;
  cancelledAppointments: number; // citas activas canceladas al eliminar la cuenta
  closedMemberships: number; // membresías activas cerradas
  reason?: string; // cuando ok=false: por qué no se pudo
};

/** Elimina la cuenta de un cliente: la borra el dueño desde el CRM o el
 *  propio cliente desde su app (por eso el actor va como parámetro).
 *
 *  No se borra físicamente el registro: se marca con deletedAt (tombstone)
 *  para que la eliminación sincronice a todos los dispositivos — si se
 *  quitara de la lista, la unión por id del sync lo "reviviría" desde un
 *  dispositivo que aún tuviera su copia. Su historial de citas completadas
 *  se conserva (dinero y comisiones no se tocan); las citas FUTURAS se
 *  cancelan y las membresías activas se cierran. Su teléfono queda libre
 *  para re-registrarse cuando quiera (cuenta nueva, limpia). */
export function deleteClientAccount(clientId: string, actorName: string): DeleteAccountResult {
  const db = getDB();
  const c = db.clients.find((x) => x.id === clientId);
  if (!c || c.deletedAt) return { ok: false, cancelledAppointments: 0, closedMemberships: 0, reason: "La cuenta no existe o ya fue eliminada" };
  const before = { ...c };
  const now = new Date().toISOString();
  // citas activas (reservadas/confirmadas/en atención) que se cancelan con la cuenta
  const active = db.appointments.filter(
    (a) => a.clientId === clientId && !a.removedAt && (a.status === "RESERVED" || a.status === "CONFIRMED" || a.status === "IN_ATTENTION"),
  );
  let cancelledAppointments = 0;
  let closedMemberships = 0;
  const ok = mutateDB((d) => {
    const t = d.clients.find((x) => x.id === clientId);
    if (!t) return;
    // 1. cancelar citas activas (motivo visible en la agenda)
    for (const a of d.appointments) {
      if (a.clientId === clientId && (a.status === "RESERVED" || a.status === "CONFIRMED" || a.status === "IN_ATTENTION")) {
        a.status = "CANCELLED";
        a.cancelReason = "Cuenta eliminada";
        a.updatedAt = now;
        cancelledAppointments += 1;
      }
    }
    // 2. cerrar membresías activas (sin cobrar meses futuros)
    for (const m of d.memberships) {
      if (m.clientId === clientId && m.status === "ACTIVE") {
        m.status = "CANCELLED";
        closedMemberships += 1;
      }
    }
    // 3. tombstone de la cuenta: anonimiza el contacto, conserva la trazabilidad
    t.deletedAt = now;
    t.updatedAt = now;
    t.blocked = false; // bloqueo sin efecto sobre una cuenta eliminada
    t.blockedAt = null;
    t.firstName = "";
    t.lastName = "";
    t.phone = `deleted:${t.id}`; // libera el teléfono real para un re-registro limpio
    t.pinHash = null;
    t.notes = "";
    t.rewardsAvailable = [];
    t.notifPrefs = { push: false, promos: false, email: false };
  });
  if (!ok.saved) return { ok: false, cancelledAppointments: 0, closedMemberships: 0, reason: "No se pudo guardar el cambio" };
  audit("CLIENT", clientId, "DELETE_ACCOUNT", actorName, before, getDB().clients.find((x) => x.id === clientId));
  return { ok: true, cancelledAppointments, closedMemberships };
}
