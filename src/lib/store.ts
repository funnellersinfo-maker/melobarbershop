"use client";
// MELO BARBERSHOP — capa de datos en el navegador (sustituye al backend).
// Todo persiste en localStorage; un JSON completo por clave "melo.db.v1".
// Persistencia del admin: "melo.adminData.v1" (sitio, notificaciones, extras).

import { dateKeyInBogota } from "@/lib/time";

export const DB_KEY = "melo.db.v1";
export const ADMIN_KEY = "melo.adminData.v1";
export const SESSION_KEY = "melo.session.v1";

export const OWNER_KEY = "PACO2027";

// ============================================================ TIPOS
export type Role = "OWNER" | "BARBER";

export type Barber = {
  id: string;
  name: string;
  bio: string; // reseña corta
  photo: string | null; // dataURL
  code: string; // código único de acceso (contraseña del barbero)
  reviewCode: string; // código público para el link/QR de reseñas (no es secreto)
  active: boolean;
  phone: string | null;
  specialty: string;
  permissions: Record<string, boolean>;
  /** 2.2: minutos ANTES de cada cita para recibir el recordatorio (el barbero
   *  lo elige en su perfil). Sin valor = 15 min por defecto. */
  reminderLeadMin?: number;
  createdAt: string;
  updatedAt?: string; // 2.4 sello: la edición del perfil/equipo sobrevive el merge por id
  removedAt?: string | null; // 2.4 tombstone: barbero eliminado — no resucita al sincronizar
};

export type Service = {
  id: string;
  name: string;
  description: string;
  price: number;
  durationMin: number;
  active: boolean;
  sortOrder: number;
  updatedAt?: string; // 2.4 sello: el cambio de precio/nombre/estado persiste al sincronizar
  removedAt?: string | null; // 2.4 tombstone: servicio eliminado — no resucita ni aparece en la pública
};

export type Availability = { dayOfWeek: number; startTime: string; endTime: string; active: boolean; updatedAt?: string };

export type AppointmentStatus = "RESERVED" | "CONFIRMED" | "IN_ATTENTION" | "COMPLETED" | "CANCELLED" | "NO_SHOW";

export type Appointment = {
  id: string;
  code: string;
  barberId: string;
  serviceId: string;
  origin: "PUBLIC" | "MANUAL";
  status: AppointmentStatus;
  clientName: string;
  clientPhone: string | null;
  clientId: string | null; // 2.0: cliente registrado que reservó (null = huésped)
  startTime: string; // ISO UTC
  endTime: string;
  priceSnapshot: number;
  discount: number;
  notes: string | null;
  cancelReason: string | null;
  completedAt: string | null;
  updatedAt?: string; // sello de la última mutación (para sincronizar con otros dispositivos)
  removedAt?: string | null; // 2.3 tombstone: cita eliminada por el dueño — la unión por id del sync no la resucita
  visitCounted?: boolean; // 2.0: la visita ya sumó a fidelización (dedupe exacto)
  /** 2.2: momento en que se envió el recordatorio anticipado de esta cita
   *  (para no repetirlo en cada ciclo del cerebro). */
  reminderSentAt?: string | null;
  createdAt: string;
};

export type Payment = {
  id: string;
  appointmentId: string | null; // null = cobro no ligado a cita (2.0: membresías, productos)
  amount: number;
  method: "CASH" | "TRANSFER" | "CARD" | "OTHER";
  status: "CONFIRMED" | "PARTIALLY_REFUNDED" | "REFUNDED";
  refundedAmount: number;
  externalRef: string | null;
  notes: string | null;
  refundReason: string | null;
  receivedAt: string;
  registeredById: string;
  registeredByName: string;
  category?: "SERVICE" | "MEMBERSHIP" | "PRODUCT" | "OTHER"; // 2.0: origen del dinero
  refId?: string | null; // id de la membresía/producto cuando no hay cita
  updatedAt?: string; // sello de la última mutación (para sincronizar con otros dispositivos)
};

export type CommissionRule = {
  id: string;
  barberId: string;
  serviceId: string | null; // null = regla por defecto del barbero
  commissionType: "PERCENT" | "FIXED" | "MIXED";
  percent: number | null;
  fixedAmount: number | null;
  validFrom: string;
  validTo: string | null;
  note: string | null;
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};

export type Commission = {
  id: string;
  appointmentId: string;
  barberId: string;
  status: "PENDING_CONFIG" | "PENDING_PAYMENT" | "PAID";
  configured: boolean;
  commissionType: "PERCENT" | "FIXED" | "MIXED" | null;
  percent: number | null;
  fixedAmount: number | null;
  baseAmount: number;
  calculatedAmount: number;
  manualSet: boolean;
  manualReason: string | null;
  snapshot: CommissionSnapshot;
  createdAt: string;
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};

export type CommissionSnapshot = {
  serviceName: string;
  servicePrice: number;
  appointmentPrice: number;
  discount: number;
  base: number;
  ruleLabel: string;
  ruleSource: "SPECIFIC" | "BARBER_DEFAULT" | "NONE";
  completedAt: string;
};

export type Adjustment = {
  id: string;
  barberId: string;
  type: "ADVANCE" | "REFUND" | "MANUAL";
  amount: number; // con signo
  reason: string;
  status: "PENDING" | "SETTLED";
  createdByName: string;
  createdAt: string;
};

export type SettlementItem = {
  id: string;
  itemType: "COMMISSION" | "ADVANCE" | "REFUND" | "MANUAL";
  label: string;
  amount: number;
  commissionId: string | null;
  adjustmentId: string | null;
};

export type Settlement = {
  id: string;
  code: string;
  barberId: string;
  status: "DRAFT" | "APPROVED" | "PAID";
  notes: string | null;
  totalCommissions: number;
  totalAdjustments: number;
  totalAmount: number;
  approvedByName: string | null;
  approvedAt: string | null;
  paidAt: string | null;
  paymentMethod: string | null;
  createdAt: string;
  items: SettlementItem[];
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};

export type Expense = {
  id: string;
  description: string;
  category: "ALQUILER" | "INSUMOS" | "SERVICIOS" | "MANTENIMIENTO" | "NOMINA_EXTRA" | "OTROS";
  amount: number;
  method: string | null;
  notes: string | null;
  updatedAt?: string; // sello de la última edición (merge multi-dispositivo)
  removedAt?: string | null; // tombstone: borrado que propaga y no resucita
  spentAt: string;
  createdByName: string;
};

export type AuditLog = {
  id: string;
  entity: string;
  entityId: string;
  action: string;
  before: unknown;
  after: unknown;
  userName: string;
  createdAt: string;
};

export type Notification = {
  id: string;
  type: string;
  title: string;
  message: string;
  userId: string; // "OWNER", barberId o "CLIENT:<clientId>" (2.0)
  read: boolean;
  createdAt: string;
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};

export type PostMedia = { type: "IMAGE" | "VIDEO"; src: string; };

export type Post = {
  id: string;
  barberId: string;
  caption: string;
  media: PostMedia[];
  likes: string[]; // deviceIds que dieron like
  createdAt: string;
  hidden?: boolean;
  updatedAt?: string; // sello de la última edición (merge multi-dispositivo)
  removedAt?: string | null; // tombstone: borrado que propaga y no resucita
};

export type Comment = {
  id: string;
  postId: string | null; // comentario en post (null = reseña directa del barbero)
  barberId: string; // barbero reseñado (para reseñas)
  authorName: string;
  deviceId: string;
  rating: number | null; // 1-5 solo para reseñas
  text: string;
  createdAt: string;
  hidden?: boolean;
  updatedAt?: string; // sello de la última edición (merge multi-dispositivo)
  removedAt?: string | null; // tombstone: borrado que propaga y no resucita
  photo?: string | null; // foto opcional de la reseña (dataURL comprimido)
  reported?: boolean; // marcada por un cliente (cola de moderación)
  clientId?: string | null; // cliente registrado que la escribió (opcional)
};

// ============================================================ ENTIDADES 2.0 — CLIENTES

/** Cliente registrado en la app. El celular (normalizado) es el identificador único. */
export type Client = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string; // "+57300XXXXXXX" normalizado E.164
  pinHash: string | null; // hash SHA-256(salt + pin) del OTP verificado (nunca el OTP)
  createdAt: string;
  lastLoginAt: string | null;
  visitsCount: number; // visitas COMPLETADAS (dedupe por día) — fuente de fidelización
  lastVisitAt: string | null;
  rewardsAvailable: RewardGrant[]; // recompensas desbloqueadas y no usadas
  rewardsHistory: Array<{ rewardId: string; name: string; usedAt: string }>;
  membershipId: string | null; // membresía activa
  notifPrefs: { push: boolean; promos: boolean; email: boolean };
  theme: "light" | "dark" | "system";
  registeredByBarberId: string | null; // conversión: qué barbero lo registró (QR plataforma)
  notes: string; // notas internas del dueño (CRM)
  /** 2.9 — El último corte del cliente en video/foto (dataURL comprimido):
   *  el propio cliente lo graba o elige desde su app y se muestra en su
   *  perfil. Máximo 1 activo (reemplazable) para no llenar el almacenamiento. */
  myCutMedia?: { type: "IMAGE" | "VIDEO"; src: string; caption?: string } | null;
  blocked?: boolean; // 2.0: el dueño bloqueó la cuenta (no puede entrar a la app ni reservar)
  blockedAt?: string | null; // momento del bloqueo (mostrar en CRM)
  deletedAt?: string | null; // tombstone: cuenta eliminada (por el dueño o por el propio cliente) — el registro NO se borra físicamente para que sincronice entre dispositivos
  updatedAt?: string; // sello de la última mutación (para sincronizar con otros dispositivos)
};

/** Código OTP enviado al cliente (solo el hash vive en memoria). */
export type OtpChallenge = {
  phone: string;
  codeHash: string; // SHA-256(phone + código + sal) — el código nunca se persiste
  expiresAt: string; // 10 minutos
  attempts: number; // máx 5
  createdAt: string;
};

/** Recompensa configurada por el dueño (p.ej. 5ª visita → corte gratis). */
export type Reward = {
  id: string;
  name: string;
  description: string;
  requiredVisits: number; // visitas completadas para desbloquear
  serviceId: string | null; // servicio que se otorga (null = beneficio libre/descuento)
  discountPct: number; // 0-100 (para beneficios tipo descuento)
  active: boolean;
  updatedAt?: string; // sello de la última edición (merge multi-dispositivo)
};

/** Recompensa desbloqueada de un cliente. */
export type RewardGrant = {
  rewardId: string;
  name: string;
  unlockedAt: string;
  usedAt: string | null;
};

/** Plan de membresía prediseñado (VIP / Royal / Black / configurables). */
export type MembershipPlan = {
  id: string;
  name: string;
  monthlyPrice: number;
  description: string;
  includes: Array<{ serviceId: string; qty: number }>; // servicios incluidos al mes
  memberDiscountPct: number; // descuento en servicios adicionales
  shopDiscountPct: number; // descuento en vitrina
  perks: string[]; // beneficios listados
  terms: string; // condiciones
  active: boolean;
  color: string; // acento visual del plan (hex)
  updatedAt?: string; // sello de la última edición (merge multi-dispositivo)
};

/** Membresía activa de un cliente (prediseñada o personalizada). */
export type Membership = {
  id: string;
  clientId: string;
  planId: string | null; // null = personalizada
  planName: string; // denormalizado para historial
  monthlyPrice: number;
  includes: Array<{ serviceId: string; qty: number; used: number }>; // usos consumidos
  memberDiscountPct: number;
  shopDiscountPct: number;
  perks: string[];
  startsAt: string;
  renewsAt: string; // próxima renovación
  status: "ACTIVE" | "PAUSED" | "CANCELLED";
  createdAt: string;
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};

/** Producto de la vitrina. */
export type Product = {
  id: string;
  name: string;
  brand: string;
  description: string;
  photo: string | null;
  /** 2.8 — galería del producto (fotos extra; photo sigue siendo la portada).
   *  Se edita desde el panel admin y se muestra en la ficha pública como
   *  carrusel. Compatible hacia atrás: productos viejos = lista vacía. */
  photos?: string[];
  /** 2.8 — detalles visibles en la ficha (presentación, tamaño, contenido…). */
  details?: string;
  price: number;
  cost: number; // para margen de contribución
  stock: number;
  memberOnly: boolean; // exclusivo socios
  active: boolean;
  updatedAt?: string; // sello de la última edición (merge multi-dispositivo)
};

/** Promoción/banner del carrusel superior de la app del cliente. */
export type Promo = {
  id: string;
  title: string;
  subtitle: string;
  mediaMode: "IMAGE" | "VIDEO";
  mediaSrc: string | null; // dataURL o URL
  link: string | null; // acción opcional (reservar, membresías…)
  startsAt: string | null; // fechas de publicación (null = siempre)
  endsAt: string | null;
  order: number;
  active: boolean;
  updatedAt?: string; // sello de la última edición (merge multi-dispositivo)
  removedAt?: string | null; // tombstone de borrado (la unión por id no resucita)
};

/** Campaña de marketing segmentada. */
export type Campaign = {
  id: string;
  name: string;
  segment: "NEW" | "RECURRENT" | "INACTIVE" | "VISITS_N" | "NO_MEMBERSHIP" | "MEMBERS_ACTIVE" | "MEMBERS_EXPIRING" | "REWARD_UNLOCKED" | "ALL";
  segmentParam: number; // p.ej. N visitas para VISITS_N
  title: string;
  body: string;
  createdAt: string;
  sentAt: string | null;
  sentCount: number;
  updatedAt?: string; // sello de la última mutación (merge multi-dispositivo)
};

// ============================================================ DB PRINCIPAL
export type DB = {
  version: number;
  barbers: Barber[];
  services: Service[];
  availability: Record<string, Availability[]>;
  /** Sello de la última edición del conjunto de ventanas de cada barbero
   *  (2.2): si un barbero borra TODAS sus ventanas, el sello nuevo debe ganar
   *  al conjunto viejo del servidor — sin este campo, el merge por ventanas
   *  individuales revivía el conjunto anterior. */
  availabilityStamps: Record<string, string>;
  barberServices: Record<string, boolean>; // `${barberId}:${serviceId}` -> autorizado
  appointments: Appointment[];
  payments: Payment[];
  commissionRules: CommissionRule[];
  commissions: Commission[];
  adjustments: Adjustment[];
  settlements: Settlement[];
  expenses: Expense[];
  auditLogs: AuditLog[];
  notifications: Notification[];
  posts: Post[];
  comments: Comment[];
  /** Días completamente cerrados para toda la barbería: "2026-11-24" -> motivo (fumigación, vacaciones…) */
  blockedDates: Record<string, string>;
  /** Sello de la ÚLTIMA edición de cada día global: evita que el sync revierta
   *  una apertura (el merge compara sellos y la eliminación persiste). */
  blockedDatesAt: Record<string, string>;
  /** Cierres de día COMPLETO POR BARBERO (3 calendarios independientes): barberId -> dateKey -> {motivo, at, removedAt?}.
   *  Si un barbero cierra su día, los demás barberos siguen atendiendo ese día.
   *  removedAt = tombstone: el barbero ABRIÓ su día; el sello evita que el sync lo vuelva a cerrar. */
  barberClosures: Record<string, Record<string, { motivo: string; at: string; removedAt?: string }>>;
  /** Bloqueos de horas en fechas concretas (2.0): "2026-12-03 14:00-16:30 para Ronald". */
  timeBlocks: TimeBlock[];
  // ---- 2.0 ----
  clients: Client[];
  rewards: Reward[];
  promos: Promo[];
  membershipPlans: MembershipPlan[];
  memberships: Membership[];
  products: Product[];
  campaigns: Campaign[];
};

/** Bloqueo de rango de horas para un barbero (o toda la barbería) en una fecha concreta. */
export type TimeBlock = {
  id: string;
  dateKey: string; // "2026-12-03" (Bogotá)
  startMin: number; // minutos desde medianoche Bogotá (inclusive)
  endMin: number; // exclusive
  barberId: string | "ALL"; // "ALL" = todos los barberos
  reason: string; // almuerzo, diligencia, fumigación…
  createdAt: string;
  createdBy: string; // nombre del actor
  /** Tombstone: el bloqueo fue ELIMINADO en el sello indicado; evita que el
   *  sync lo traiga de vuelta desde un dispositivo con copia vieja. */
  removedAt?: string;
  updatedAt?: string; // 2.9 sello: creación/borrado deliberado gana el merge del sync
};

export const DEVICE_ID_KEY = "melo.deviceId.v1";
export function deviceId(): string {
  if (typeof window === "undefined") return "server";
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

// ---------- utilidades ----------
export function cuid(prefix = "id"): string {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`;
}

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function appointmentCode(): string {
  let s = "";
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return `MB-${s}`;
}

export function uniqueCode(existing: Set<string>): string {
  for (let i = 0; i < 20; i++) {
    const c = appointmentCode();
    if (!existing.has(c)) return c;
  }
  return `MB-${Date.now().toString(36).toUpperCase()}`;
}

export function barberAccessCode(name: string): string {
  // Código legible y único basado en el nombre + aleatorio
  const base = name.toUpperCase().normalize("NFD").replace(/[^A-Z0-9]/g, "").slice(0, 4) || "BRB";
  return `${base}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

/** Código público del link de reseñas: RV-XXXXXX (alfabeto sin caracteres ambiguos). */
export function barberReviewCode(): string {
  let s = "";
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return `RV-${s}`;
}

/** Asegura que cada barbero tenga su reviewCode público único (migración en vivo). */
export function ensureReviewCodes(): void {
  const db = getDB();
  const missing = db.barbers.some((b) => !b.reviewCode);
  if (!missing) return;
  mutateDB((d) => {
    const used = new Set<string>();
    for (const b of d.barbers) {
      if (b.reviewCode && !used.has(b.reviewCode)) { used.add(b.reviewCode); continue; }
      let code = barberReviewCode();
      while (used.has(code)) code = barberReviewCode();
      used.add(code);
      b.reviewCode = code;
    }
  });
}

// ============================================================ SEED
function seedAvailability(): Record<string, Availability[]> {
  const av: Record<string, Availability[]> = {};
  const windows: Availability[] = [];
  for (let day = 2; day <= 6; day++) {
    windows.push({ dayOfWeek: day, startTime: "10:00", endTime: "13:00", active: true });
    windows.push({ dayOfWeek: day, startTime: "14:00", endTime: "19:00", active: true });
  }
  for (const id of ["b-ronald"]) av[id] = windows.map((w) => ({ ...w }));
  return av;
}

/** Barber y servicio de ejemplo con los que arranca la barbería. */
export const EXAMPLE_BARBER_ID = "b-ronald";
export const EXAMPLE_SERVICE_ID = "svc-1";

export function seedDB(): DB {
  const services: Service[] = [
    { id: EXAMPLE_SERVICE_ID, name: "Corte Clásico", description: "Corte a tijera y máquina, acabado con toalla caliente.", price: 35000, durationMin: 45, active: true, sortOrder: 1 },
  ];
  const barbers: Barber[] = [
    { id: EXAMPLE_BARBER_ID, name: "Ronald", bio: "Barbero de la casa. Pide con él tu corte de siempre.", photo: null, code: "RONA-D44D", reviewCode: "RV-EXAMPLE", active: true, phone: "+573210000000", specialty: "Corte clásico", permissions: {}, createdAt: new Date().toISOString() },
  ];
  const barberServices: Record<string, boolean> = {};
  for (const b of barbers) for (const s of services) barberServices[`${b.id}:${s.id}`] = true;

  return {
    version: 2,
    barbers,
    services,
    availability: seedAvailability(),
    availabilityStamps: {},
    barberServices,
    appointments: [],
    payments: [],
    commissionRules: [],
    commissions: [],
    adjustments: [],
    settlements: [],
    expenses: [],
    auditLogs: [],
    notifications: [],
    posts: [],
    comments: [],
    blockedDates: {},
    blockedDatesAt: {}, // sellos de última edición por día (persistencia de aperturas)
    barberClosures: {}, // cierres de día completo por barbero (calendarios independientes)
    // ---- 2.0 ----
    clients: [],
    rewards: [
      { id: "rwd-5v", name: "Beneficio 5ª visita", description: "Al completar tu 5ª visita te desbloqueamos un beneficio especial de la casa.", requiredVisits: 5, serviceId: EXAMPLE_SERVICE_ID, discountPct: 0, active: true },
      { id: "rwd-10v", name: "Corte gratis 10ª visita", description: "Tu décima visita completada es gratis: ¡el corte lo paga la casa!", requiredVisits: 10, serviceId: EXAMPLE_SERVICE_ID, discountPct: 0, active: true },
    ],
    promos: [],
    membershipPlans: [
      {
        id: "plan-vip", name: "VIP", monthlyPrice: 60000,
        description: "Tu corte clásico garantizado cada mes + beneficios de socio.",
        includes: [{ serviceId: EXAMPLE_SERVICE_ID, qty: 2 }],
        memberDiscountPct: 10, shopDiscountPct: 10,
        perks: ["2 cortes clásicos al mes", "10% de descuento en servicios adicionales", "10% de descuento en vitrina"],
        terms: "Vigencia mensual con renovación automática opcional. Sin permanencia: puedes cancelar cuando quieras.",
        active: true, color: "#b08d57",
      },
      {
        id: "plan-royal", name: "Royal", monthlyPrice: 90000,
        description: "Para los que no fallan: más cortes y mejores descuentos.",
        includes: [{ serviceId: EXAMPLE_SERVICE_ID, qty: 4 }],
        memberDiscountPct: 15, shopDiscountPct: 15,
        perks: ["4 cortes clásicos al mes", "15% de descuento en servicios adicionales", "15% de descuento en vitrina"],
        terms: "Vigencia mensual con renovación automática opcional. Sin permanencia: puedes cancelar cuando quieras.",
        active: true, color: "#8a6d3b",
      },
    ],
    memberships: [],
    products: [
      { id: "prd-1", name: "Pomada mate", brand: "Barbería", description: "Fijación media, acabado mate, aroma clásico.", photo: null, price: 25000, cost: 15000, stock: 10, memberOnly: false, active: true },
      { id: "prd-2", name: "Aceite para barba", brand: "Barbería", description: "Nutre y controla la barba con aroma a madera.", photo: null, price: 30000, cost: 18000, stock: 8, memberOnly: false, active: true },
    ],
    campaigns: [],
    timeBlocks: [],
  };
}

/**
 * Migración de datos viejos: la barbería pidió empezar de cero con UN barbero
 * de ejemplo (Ronald) y UN servicio de ejemplo. Conservamos del historial todo
 * lo que no sea catálogo (citas, pagos, comisiones) por si hay registros, pero
 * el equipo y el catálogo vuelven al estado de ejemplo limpio.
 */
function migrateDB(db: DB): DB {
  const fresh = seedDB();
  const keep = {
    appointments: db.appointments,
    payments: db.payments,
    commissionRules: db.commissionRules,
    commissions: db.commissions,
    adjustments: db.adjustments,
    settlements: db.settlements,
    expenses: db.expenses,
    auditLogs: db.auditLogs,
    notifications: db.notifications,
    posts: db.posts,
    comments: db.comments,
    blockedDates: db.blockedDates ?? {},
  };
  // el barbero de ejemplo conserva su foto si el dueño ya le puso una
  const oldRonald = db.barbers.find((b) => b.id === EXAMPLE_BARBER_ID || b.name.trim().toLowerCase() === "ronald");
  if (oldRonald?.photo) {
    fresh.barbers[0] = { ...fresh.barbers[0], photo: oldRonald.photo, bio: oldRonald.bio || fresh.barbers[0].bio, specialty: oldRonald.specialty || fresh.barbers[0].specialty };
  }
  return { ...fresh, ...keep };
}

// ============================================================ ADMIN DATA (sitio editable)
export type HeroMediaItem = {
  id: string;
  type: "IMAGE" | "VIDEO" | "CAROUSEL";
  src: string;
  src2?: string; // segunda pieza del carrusel
  src3?: string;
};

export type SiteConfig = {
  // HERO
  heroTitle: string;
  heroTitleAccent: string;
  heroSubtitle: string;
  heroBadge: string;
  heroPrimaryCta: string;
  heroSecondaryCta: string;
  heroMediaMode: "LOGO" | "IMAGE" | "VIDEO" | "CAROUSEL";
  heroMedia: HeroMediaItem[];
  heroSchedule: string[]; // líneas de horario que se muestran en el hero
  // Secciones
  servicesTitle: string;
  servicesSubtitle: string;
  teamTitle: string;
  teamSubtitle: string;
  bookingTitle: string;
  bookingSubtitle: string;
  faqTitle: string;
  faqSubtitle: string;
  faq: Array<{ q: string; a: string }>;
  showTeamSection: boolean;
  showFaqSection: boolean;
  showServicesSection: boolean;
  showBookingSection: boolean;
  showSocialHero: boolean; // perfiles tipo red social en el hero (opcional)
  // Footer / membrete
  businessName: string;
  footerTagline: string;
  footerPhone: string;
  footerAddress: string;
  footerEmail: string;
  footerWhatsapp: string; // número WhatsApp del negocio (reservas)
  footerHours: string[];
  footerHoursMode: "AUTO" | "MANUAL"; // AUTO = derivado de la disponibilidad real (2.0)
  socialInstagram: string;
  socialFacebook: string;
  socialTiktok: string;
  // ---- 2.0: tema visual de la app del cliente y del portal ----
  clientTheme: "classic" | "noir" | "royal"; // estilos predefinidos del dueño
};

export type NotifConfig = {
  sound: "ding" | "chime" | "bell" | "pulse" | "none";
  vibrate: boolean;
  insistSeconds: number; // cada cuántos segundos repetir la solicitud de permiso
  notifyOnBooking: boolean;
  notifyOnCancel: boolean;
  notifyOnPayment: boolean;
  notifyOnComplete: boolean;
};

/** Configuración del motor de reservas (editable por el dueño y por la IA interna). */
export type BookingConfig = {
  slotStepMin: number; // intervalo entre cortes: cada cuántos minutos puede empezar una cita (5–60)
  minLeadMin: number; // anticipación mínima para reservar el mismo día (0–240)
  /** 2.2: auto-anulación de citas vencidas. Si el servicio no empezó dentro
   *  de los minutos de gracia tras su hora, la cita pasa a NO_SHOW sola. */
  autoNoShow: boolean; // encendido por defecto: la plataforma se autocorrige
  autoNoShowGraceMin: number; // 10–240 minutos de tolerancia antes de anular
};

export function defaultBookingConfig(): BookingConfig {
  return { slotStepMin: 15, minLeadMin: 15, autoNoShow: true, autoNoShowGraceMin: 30 };
}

export function sanitizeBookingConfig(c: Partial<BookingConfig> | undefined | null): BookingConfig {
  const d = defaultBookingConfig();
  if (!c) return d;
  const step = Math.round(Number(c.slotStepMin));
  const lead = Math.round(Number(c.minLeadMin));
  const grace = Math.round(Number(c.autoNoShowGraceMin));
  return {
    slotStepMin: Number.isFinite(step) && step >= 5 && step <= 60 ? step : d.slotStepMin,
    minLeadMin: Number.isFinite(lead) && lead >= 0 && lead <= 240 ? lead : d.minLeadMin,
    // instalaciones viejas sin el campo: encendido con gracia por defecto (30)
    autoNoShow: c.autoNoShow === undefined ? true : !!c.autoNoShow,
    autoNoShowGraceMin: Number.isFinite(grace) && grace >= 10 && grace <= 240 ? grace : d.autoNoShowGraceMin,
  };
}

export type AdminData = {
  version: number;
  site: SiteConfig;
  notif: NotifConfig;
  profile: OwnerProfile;
  booking?: BookingConfig; // opcional: instalaciones viejas no lo tienen
};

// ============================================================ PERFIL DEL PROPIETARIO (premium "Ronald")
export type OwnerProfile = {
  name: string; // nombre del administrador (se muestra en el panel)
  manualXP: boolean; // premium: controlar el XP manualmente
  xpOverride: number; // valor manual del XP
  levelOverride: string | null; // premium: rango fijo ("Aprendiz"…"Leyenda") o null = automático
};

/** Nombre que activa el premium del administrador. */
export const PREMIUM_OWNER_NAME = "ronald";

export function seedOwnerProfile(): OwnerProfile {
  return { name: "Propietario", manualXP: false, xpOverride: 0, levelOverride: null };
}

/** El premium solo existe para el administrador cuyo nombre sea exactamente "Ronald". */
export function isOwnerPremium(p: OwnerProfile): boolean {
  return p.name.trim().toLowerCase() === PREMIUM_OWNER_NAME;
}

/** XP automático del propietario: servicios completados en toda la barbería. */
export function ownerAutoXP(db: DB): number {
  return db.appointments.filter((a) => a.status === "COMPLETED").length;
}

export function seedAdminData(): AdminData {
  return {
    version: 1,
    site: {
      heroTitle: "Más que un corte,",
      heroTitleAccent: "una experiencia…",
      heroSubtitle: "Reserva en línea con el barbero de tu preferencia. Sin filas, sin llamadas: elige el servicio, la hora y nosotros nos encargamos del resto.",
      heroBadge: "Estética y barbería clásica",
      heroPrimaryCta: "Reservar ahora",
      heroSecondaryCta: "Ver servicios y precios",
      heroMediaMode: "LOGO",
      heroMedia: [],
      heroSchedule: ["Mar–Sáb · 10:00–13:00 y 14:00–19:00", "Dom y Lun: cerrado"],
      servicesTitle: "Servicios",
      servicesSubtitle: "Elige tu servicio; los precios los administra la barbería.",
      teamTitle: "Nuestro equipo",
      teamSubtitle: "Elige con quién quieres tu experiencia. O deja que el sistema asigne el barbero disponible.",
      bookingTitle: "Reserva tu cita",
      bookingSubtitle: "Al confirmar, tu resumen llega directo a nuestro WhatsApp y te respondemos para dejarla agendada.",
      faqTitle: "Preguntas frecuentes",
      faqSubtitle: "Todo lo que suelen preguntarnos antes de reservar.",
      faq: [
        { q: "¿Cómo reservo mi cita?", a: "Elige el servicio, el barbero (o «cualquiera»), el día y la hora. Al confirmar se abre WhatsApp con tu resumen listo para enviar: al recibirlo confirmamos tu cita." },
        { q: "¿Necesito pagar por adelantado?", a: "No. El pago se realiza en la barbería al terminar el servicio, en efectivo o transferencia." },
        { q: "¿Puedo cambiar o cancelar mi cita?", a: "Sí. Escríbenos por WhatsApp con tu código de cita y la reprogramamos o cancelamos sin costo." },
        { q: "¿Qué pasa si llego tarde?", a: "Tenemos 10 minutos de cortesía. Después el cupo puede pasar a otro cliente, así que avísanos si vas demorado." },
        { q: "¿Atienden niños?", a: "Claro, tenemos corte infantil. Los menores deben venir acompañados por un adulto." },
      ],
      showTeamSection: true,
      showFaqSection: true,
      showServicesSection: true,
      showBookingSection: true,
      showSocialHero: false,
      businessName: "MELO BARBERSHOP",
      footerTagline: "Más que un corte, una experiencia. Barbería clásica con estándar moderno.",
      footerPhone: "+57 321 367 2594",
      footerAddress: "Cra 14 #104-46 sur, Brazuelos, Usme",
      footerEmail: "",
      footerWhatsapp: "573213672594",
      footerHours: ["Martes a sábado", "10:00–13:00 · 14:00–19:00", "Domingo y lunes: cerrado"],
      footerHoursMode: "AUTO", // 2.0: se deriva de la disponibilidad real salvo MANUAL
      clientTheme: "classic", // 2.0: tema visual de la app del cliente
      socialInstagram: "",
      socialFacebook: "",
      socialTiktok: "",
    },
      notif: {
        sound: "ding",
        vibrate: true,
        insistSeconds: 25,
        notifyOnBooking: true,
        notifyOnCancel: true,
        notifyOnPayment: true,
        notifyOnComplete: true,
      },
      booking: defaultBookingConfig(),
      profile: seedOwnerProfile(),
    };
}

// ============================================================ LECTURA / ESCRITURA
function readJSON<T>(key: string, fallback: () => T): T {
  if (typeof window === "undefined") return fallback();
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback();
    return JSON.parse(raw) as T;
  } catch {
    return fallback();
  }
}

function writeJSON(key: string, value: unknown): boolean {
  if (typeof window === "undefined") return true;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new CustomEvent("melo:db-changed", { detail: key }));
    // sincronización multi-dispositivo: programar subida al servidor compartido
    if (typeof window !== "undefined" && !key.includes("session") && !key.includes("deviceId")) {
      try {
        const { notifyLocalChange } = require("@/lib/sync") as typeof import("@/lib/sync");
        notifyLocalChange();
      } catch {
        /* sync no disponible (build estático): ignorar */
      }
    }
    return true;
  } catch (e) {
    // localStorage lleno o bloqueado: avisar a la app para NO decir "guardado" en falso
    console.error("[melo] no se pudo guardar", key, e);
    window.dispatchEvent(new CustomEvent("melo:save-failed", { detail: { key } }));
    return false;
  }
}

/** Persistir sin avisar a la sincronización: para materializar semillas o
 *  re-escribir lo que ya estaba (NO es un cambio del usuario, no debe subirse). */
function writeJSONQuiet(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* silencioso por diseño */
  }
}

/** @internal solo para pruebas: fuerza relectura del almacenamiento. */
export const __resetCache = () => { memDb = null; memAdmin = null; };

let memDb: DB | null = null;
let memAdmin: AdminData | null = null;

// Sincronización entre pestañas: si el dueño guarda en otra pestaña/ventana,
// invalidar la caché en memoria para que las vistas relean el estado nuevo.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === null) {
      // localStorage.clear() en otra pestaña
      memDb = null;
      memAdmin = null;
      return;
    }
    if (e.key === DB_KEY) memDb = null;
    if (e.key === ADMIN_KEY) memAdmin = null;
  });
  // llegó estado nuevo desde el servidor de sincronización (otro dispositivo)
  window.addEventListener("melo:invalidate-cache", () => {
    memDb = null;
    memAdmin = null;
  });
}

export function getDB(): DB {
  if (!memDb) {
    const stored = readJSON<DB>(DB_KEY, () => null as unknown as DB);
    if (!stored || !Array.isArray(stored.barbers) || typeof stored.version !== "number" || stored.version < 2) {
      // primera visita o datos del esquema viejo: semilla limpia (+ migración del historial si había)
      const base = seedDB();
      memDb = stored && Array.isArray(stored.barbers) ? migrateDB(stored) : base;
      writeJSONQuiet(DB_KEY, memDb); // persistir de inmediato (sin eco de sincronización)
    } else {
      // instalaciones con esquema v2 anterior a blockedDates: rellenar campos nuevos
      memDb = { ...stored, blockedDates: stored.blockedDates ?? {}, barberClosures: stored.barberClosures ?? {}, blockedDatesAt: stored.blockedDatesAt ?? {} };
    }
    // ---- migración 2.0 en vivo: colecciones nuevas vacías (nunca rompe datos existentes)
    if (!memDb.clients) memDb = { ...memDb, clients: [] };
    if (!memDb.rewards) memDb = { ...memDb, rewards: [] };
    if (!memDb.promos) memDb = { ...memDb, promos: [] };
    if (!memDb.membershipPlans) memDb = { ...memDb, membershipPlans: [] };
    if (!memDb.memberships) memDb = { ...memDb, memberships: [] };
    if (!memDb.products) memDb = { ...memDb, products: [] };
    if (!memDb.campaigns) memDb = { ...memDb, campaigns: [] };
    if (!memDb.timeBlocks) memDb = { ...memDb, timeBlocks: [] };
    if (!memDb.barberClosures) memDb = { ...memDb, barberClosures: {} };
    if (!memDb.blockedDatesAt) memDb = { ...memDb, blockedDatesAt: {} };
    // ---- migración de cierres globales hechos POR BARBEROS (bug pre-2.1):
    // "Cerrado por el barbero" en blockedDates cerró la barbería entera.
    // Se convierten en cierres por barbero para TODOS los barberos activos y
    // la barbería queda ABIERTA ese día. Solo se migran los que no tengan
    // sello en blockedDatesAt (cierre del dueño legítimo: se queda global).
    if ((globalThis as { __meloMigratedLegacyBarberClosures?: boolean }).__meloMigratedLegacyBarberClosures !== true) {
      (globalThis as { __meloMigratedLegacyBarberClosures?: boolean }).__meloMigratedLegacyBarberClosures = true;
      const LEGACY = "cerrado por el barbero";
      const migrados: string[] = [];
      for (const [k, motivo] of Object.entries(memDb.blockedDates ?? {})) {
        if (String(motivo).toLowerCase() === LEGACY && !(memDb.blockedDatesAt ?? {})[k]) {
          const now = new Date().toISOString();
          for (const b of memDb.barbers ?? []) {
            if (!b.active) continue;
            if (!memDb.barberClosures[b.id]) memDb.barberClosures[b.id] = {};
            if (!memDb.barberClosures[b.id][k]) memDb.barberClosures[b.id][k] = { motivo: "Cerrado por el barbero", at: now };
          }
          delete memDb.blockedDates[k];
          memDb.blockedDatesAt[k] = now; // la apertura de la barbería también queda sellada
          migrados.push(k);
        }
      }
      if (migrados.length > 0) {
        try { console.info("[melo] cierres de barbero migrados a calendarios independientes:", migrados.join(", ")); } catch { /* SSR */ }
      }
    }
    // ventanas sin sello (instalaciones viejas): sello neutro para que el merge
    // por updatedAt las trate como base y no pisen ediciones nueva de otros
    if (memDb.availability) {
      for (const wid of Object.keys(memDb.availability)) {
        for (const w of memDb.availability[wid]) {
          if (!w.updatedAt) w.updatedAt = "";
        }
      }
    }
    if (!memDb.availabilityStamps) memDb = { ...memDb, availabilityStamps: {} };
    // ---- autorreparación 2.2: ventanas imposibles (inicio ≥ fin) generan cero
    // horas y hacen que el día "aparezca cerrado" aunque el dueño guardó
    // horarios. Se descartan en CADA lectura fresca del almacenamiento (no en
    // cada getDB desde caché: esto corre una vez por recarga) y se sella el
    // conjunto para que la reparación propague y no reviva. Ventanas de 24h
    // (00:00→24:00) sí son válidas: fin exclusivo.
    {
      const minutos = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
      const saneadas: string[] = [];
      for (const bid of Object.keys(memDb.availability ?? {})) {
        const previas = memDb.availability[bid] ?? [];
        const validas = previas.filter((w) => {
          const ok = /^\d{1,2}:\d{2}$/.test(w.startTime) && /^\d{1,2}:\d{2}$/.test(w.endTime) && minutos(w.startTime) < minutos(w.endTime) && w.dayOfWeek >= 0 && w.dayOfWeek <= 6;
          return ok;
        });
        if (validas.length !== previas.length) {
          const now = new Date().toISOString();
          memDb.availability[bid] = validas;
          // sello del conjunto también actualizado: el estado saneado gana al
          // conjunto roto que pueda estar en el servidor
          memDb.availabilityStamps = { ...(memDb.availabilityStamps ?? {}), [bid]: now };
          saneadas.push(`${(memDb.barbers.find((b) => b.id === bid)?.name ?? bid)}: ${previas.length - validas.length} ventana(s) inválida(s) descartada(s)`);
        }
      }
      if (saneadas.length > 0) {
        writeJSONQuiet(DB_KEY, memDb); // persistir la reparación ya mismo
        try { console.warn("[melo] disponibilidad reparada:", saneadas.join(" · ")); } catch { /* SSR */ }
      }
    }
    // recompensas por defecto (5ª visita / 10ª visita) solo la primera vez
    if (memDb.rewards.length === 0 && memDb.services.length > 0) {
      memDb = {
        ...memDb,
        rewards: [
          { id: "rwd-5v", name: "Beneficio 5ª visita", description: "Al completar tu 5ª visita te desbloqueamos un beneficio especial de la casa.", requiredVisits: 5, serviceId: memDb.services[0]?.id ?? null, discountPct: 0, active: true },
          { id: "rwd-10v", name: "Corte gratis 10ª visita", description: "Tu décima visita completada es gratis: ¡el corte lo paga la casa!", requiredVisits: 10, serviceId: memDb.services[0]?.id ?? null, discountPct: 0, active: true },
        ],
      };
    }
    // persistir de inmediato cualquier migración en vivo hecha arriba
    // (blockedDatesAt, cierres migrados, sellos de ventanas…): sin esto el
    // estado corregido solo vivía en memoria y el sync lo revertía al bajar
    // la copia vieja del servidor.
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(DB_KEY);
        if (raw !== JSON.stringify(memDb)) writeJSONQuiet(DB_KEY, memDb);
      } catch { /* almacenamiento bloqueado: seguir con la copia en memoria */ }
    }
  }
  return memDb;
}


    // 2.6 — dirección real de la barbería (el placeholder "Calle de la
    // Barbería, Bogotá" del seed viejo se corrige en vivo UNA sola vez:
    // solo se reemplaza si aún no se personalizó a otra dirección real).
    if (memDb && typeof memDb === "object") {
      const adm = getAdminData();
      if (adm.site.footerAddress === "Calle de la Barbería, Bogotá") {
        adm.site.footerAddress = "Cra 14 #104-46 sur, Brazuelos, Usme";
        saveAdminData(adm);
      }
    }

export function getAdminData(): AdminData {
  if (!memAdmin) {
    const fallback = () => {
      const stored = (() => {
        try {
          if (typeof window === "undefined") return null;
          const raw = localStorage.getItem(ADMIN_KEY);
          return raw ? (JSON.parse(raw) as AdminData) : null;
        } catch {
          return null;
        }
      })();
      if (!stored) return seedAdminData();
      // migración: rellenar campos nuevos con valores por defecto
      const base = seedAdminData();
      return {
        ...stored,
        version: base.version,
        site: {
          ...base.site,
          ...stored.site,
          footerHoursMode: stored.site.footerHoursMode ?? "AUTO", // 2.0: derivar de disponibilidad real
          clientTheme: stored.site.clientTheme ?? base.site.clientTheme,
        },
        notif: { ...base.notif, ...stored.notif },
        profile: { ...base.profile, ...(stored.profile ?? {}) },
        booking: sanitizeBookingConfig(stored.booking),
      };
    };
    memAdmin = fallback();
    writeJSONQuiet(ADMIN_KEY, memAdmin); // semilla/migración: no dispara sincronización
  }
  return memAdmin;
}

export function saveDB(db: DB) {
  memDb = db;
  writeJSON(DB_KEY, db);
}

export function mutateDB(fn: (db: DB) => void): { db: DB; saved: boolean } {
  const db = getDB();
  fn(db);
  const saved = writeJSON(DB_KEY, db);
  return { db, saved };
}

export function saveAdminData(data: AdminData) {
  memAdmin = data;
  writeJSON(ADMIN_KEY, data);
}

/** Configuración de reservas vigente (siempre saneada). */
export function getBookingConfig(): BookingConfig {
  return sanitizeBookingConfig(getAdminData().booking);
}

// ============================================================ HORARIOS: FUENTE ÚNICA DE VERDAD (2.0)
/**
 * Deriva las líneas de horario visibles (footer/membrete) desde la
 * disponibilidad REAL de los barberos (availability) y los días bloqueados.
 * Solo se usa cuando site.footerHoursMode === "AUTO": así el pie de página y el
 * hero nunca vuelven a desviarse de los horarios que gobiernan las reservas.
 */
/** Fusiona rangos horarios solapados: ['09:00–21:00','10:00–21:00'] → ['09:00–21:00']. */
function mergeRanges(segs: string[]): string[] {
  const toMin = (t: string): number => {
    const [h, m] = t.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const toHHMM = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  const ranges = segs
    .map((s) => s.split("–"))
    .filter((p) => p.length === 2)
    .map(([a, b]) => [toMin(a), toMin(b)] as [number, number])
    .sort((x, y) => x[0] - y[0]);
  const out: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out.map(([a, b]) => `${toHHMM(a)}–${toHHMM(b)}`);
}

export function derivedFooterHours(): string[] {
  const db = getDB();
  // convención del resto del motor (getUTCDay): 0=domingo … 6=sábado.
  // Antes este mapeo propio estaba desplazado un día (el horario del lunes
  // aparecía como domingo en el pie — y el widget público y las reservas
  // usaban la convención correcta: TODO debe hablar el mismo idioma).
  const dias: Array<[number, string]> = [[1, "Lunes"], [2, "Martes"], [3, "Miércoles"], [4, "Jueves"], [5, "Viernes"], [6, "Sábado"], [0, "Domingo"]];
  const hoy = dateKeyInBogota(new Date());
  const lines: string[] = [];
  // horario efectivo por día: un día está abierto si algún barbero activo tiene ventana
  for (const [dow, nombre] of dias) {
    let ventanas: string[] = [];
    for (const b of db.barbers) {
      if (!b.active) continue;
      for (const w of db.availability[b.id] ?? []) {
        if (w.dayOfWeek !== dow || !w.active) continue;
        const seg = `${w.startTime}–${w.endTime}`;
        if (!ventanas.includes(seg)) ventanas.push(seg);
      }
    }
    // FIX: fusionar ventanas solapadas de varios barberos en un rango
    // continuo — antes 3 barberos con 09–21/10–21 listaban 3 segmentos
    // idénticos en el horario visible del cliente.
    ventanas = mergeRanges(ventanas);
    // día bloqueado permanente para toda la barbería → cerrado
    if (ventanas.length === 0) continue;
    // próximos días bloqueados con motivo: se anotan
    const bloqueadoProximo = Object.entries(db.blockedDates ?? {})
      .filter(([k]) => k >= hoy && new Date(`${k}T12:00:00-05:00`).getDay() === dow)
      .slice(0, 1);
    if (bloqueadoProximo.length) {
      lines.push(`${nombre}: cerrado (${bloqueadoProximo[0][1]})`);
      continue;
    }
    lines.push(`${nombre}: ${ventanas.sort().join(" · ")}`);
  }
  if (lines.length === 0) return ["Horarios por definir en el panel"];
  // compactar días con idéntico horario ("Mar–Vie: …")
  const compact: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const [, horario] = lines[i].split(": ");
    let j = i;
    while (j + 1 < lines.length && lines[j + 1].split(": ")[1] === horario) j++;
    const diasTxt = i === j ? lines[i].split(": ")[0] : `${lines[i].split(": ")[0]}–${lines[j].split(": ")[0]}`;
    compact.push(`${diasTxt}: ${horario}`);
    i = j + 1;
  }
  const diasAbiertos = new Set(compact.map((l) => l.split(": ")[0]));
  const cerrados = dias.filter(([dow, nombre]) => !diasAbiertos.has(nombre) && !compact.some((l) => l.startsWith(nombre))).map(([, n]) => n);
  if (cerrados.length) compact.push(`${cerrados.join(" y ")}: cerrado`);
  return compact;
}

/** Horario que ve el cliente en el footer/membrete: derivado (AUTO) o manual. */
export function effectiveFooterHours(): string[] {
  const admin = getAdminData();
  if (admin.site.footerHoursMode === "MANUAL") return admin.site.footerHours.filter((l) => l.trim().length > 0);
  return derivedFooterHours();
}

/** Cambia la configuración de reservas (dueño o IA interna). true si persistió. */
export function setBookingConfig(patch: Partial<BookingConfig>): boolean {
  const admin = getAdminData();
  const next = sanitizeBookingConfig({ ...getBookingConfig(), ...patch });
  admin.booking = next;
  saveAdminData(admin);
  return true;
}

export function resetAll() {
  memDb = null;
  memAdmin = null;
  if (typeof window !== "undefined") {
    localStorage.removeItem(DB_KEY);
    localStorage.removeItem(ADMIN_KEY);
    localStorage.removeItem(SESSION_KEY);
  }
}

// ============================================================ AUDITORÍA + NOTIFICACIONES
export function audit(entity: string, entityId: string, action: string, userName: string, before?: unknown, after?: unknown) {
  mutateDB((db) => {
    db.auditLogs.unshift({
      id: cuid("aud"),
      entity,
      entityId,
      action,
      // FIX de peso: los logs jamás guardan imágenes base64 (una foto de
      // 250 KB repetida en cientos de audits rompía el límite del
      // localStorage en los celulares → la vitrina no cargaba). La
      // auditoría registra QUÉ cambió, no duplica los datos.
      before: before === undefined ? null : stripBlobs(before),
      after: after === undefined ? null : stripBlobs(after),
      userName,
      createdAt: new Date().toISOString(),
    });
    if (db.auditLogs.length > 500) db.auditLogs.length = 500;
  });
}

/** Quita data:URLs (fotos) de un objeto de auditoría, dejando un marcador
 *  ligero con el peso — suficiente para saber que había foto, sin arrastrarla. */
function stripBlobs(value: unknown): unknown {
  const s = JSON.stringify(value);
  if (!s || !s.includes("data:")) return value;
  try {
    const cloned = JSON.parse(s) as unknown;
    const walk = (o: unknown): void => {
      if (typeof o !== "object" || o === null) return;
      for (const k of Object.keys(o as Record<string, unknown>)) {
        const v = (o as Record<string, unknown>)[k];
        if (typeof v === "string" && v.startsWith("data:")) {
          (o as Record<string, unknown>)[k] = `[foto ${(v.length / 1024) | 0} KB]`;
        } else if (typeof v === "object" && v !== null) {
          walk(v);
        }
      }
    };
    walk(cloned);
    return cloned;
  } catch {
    return value;
  }
}

export function pushNotification(
  userId: string,
  type: string,
  title: string,
  message: string
) {
  mutateDB((db) => {
    db.notifications.unshift({
      id: cuid("ntf"),
      type,
      title,
      message,
      userId,
      read: false,
      createdAt: new Date().toISOString(),
    });
    if (db.notifications.length > 400) db.notifications.length = 400;
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("melo:notification", { detail: { userId, type, title, message } }));
  }
}

// ============================================================ SESIÓN
export type SessionUser =
  | { role: "OWNER"; id: "OWNER"; name: string }
  | { role: "BARBER"; id: string; name: string }
  | { role: "CLIENT"; id: string; name: string; phone: string }; // 2.0: cliente en su app

export function getSession(): SessionUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

export function setSession(s: SessionUser | null) {
  if (typeof window === "undefined") return;
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
  window.dispatchEvent(new CustomEvent("melo:session"));
}

/** Login unificado: la clave del propietario o el código único de un barbero. */
/** 2.8.2: nombre de un barbero por id — FUNCIONA TAMBIÉN para eliminados
 *  (tombstone): el historial (agenda, comisiones, liquidaciones, reportes)
 *  sigue mostrando su nombre real en vez de un «—» anónimo. Con prefijo
 *  opcional para distinguir visiblemente quién ya no está en el equipo. */
export function barberNameById(barberId: string, opts?: { removedMark?: boolean }): string {
  if (!barberId) return "—";
  const b = getDB().barbers.find((x) => x.id === barberId);
  if (!b) return "—";
  if (b.removedAt && opts?.removedMark) return `${b.name} (fuera del equipo)`;
  return b.name;
}

export function loginWithCode(code: string): SessionUser | null {
  const c = code.trim().toUpperCase();
  if (!c) return null;
  if (c === OWNER_KEY) {
    const s: SessionUser = { role: "OWNER", id: "OWNER", name: "Propietario" };
    setSession(s);
    return s;
  }
  const db = getDB();
  const barber = db.barbers.find((b) => !b.removedAt && b.code.toUpperCase() === c); // 2.4: eliminado no entra
  if (barber && barber.active) {
    const s: SessionUser = { role: "BARBER", id: barber.id, name: barber.name };
    setSession(s);
    return s;
  }
  return null;
}

export function logout() {
  setSession(null);
}
