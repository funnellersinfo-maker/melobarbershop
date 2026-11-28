"use client";
// ============================================================ MOTOR DE CLIENTES 2.0
// Acceso simple: el celular ES la cuenta. Login/registro en un paso —
// número; si es nuevo se pide el nombre y listo (sin códigos de
// verificación). Registro, sesiones, visitas completadas (fidelización),
// recompensas, membresías y catálogo. Una sola fuente de verdad: la DB
// compartida.

import {
  getDB, mutateDB, getSession, setSession, cuid, getAdminData,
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
export function loginWithPhone(phoneRaw: string): { ok: boolean; client: Client | null; isNew: boolean } {
  const phone = normalizePhone(phoneRaw);
  if (!phone) return { ok: false, client: null, isNew: false };
  const db = getDB();
  const existing = db.clients.find((c) => c.phone === phone);
  if (existing) {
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
  return getDB().clients.find((c) => c.id === s.id) ?? null;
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
