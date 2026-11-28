// Test del merge de sync con tombstones: reproduce el revert que reporta el
// usuario (abrir un día y que el sync lo vuelva a cerrar) y verifica el fix.
// Se ejecuta con tsx (node con DOM shim mínimo).
import { JSDOM } from "jsdom";
const dom = new JSDOM("", { url: "http://localhost/", pretendToBeVisual: true });
global.window = dom.window;
global.localStorage = dom.window.localStorage;
global.CustomEvent = dom.window.CustomEvent;
global.document = dom.window.document;

import { mergeStates } from "../src/lib/sync.ts";

function mkDB(over = {}) {
  return {
    barbers: [{ id: "b1", name: "Ana", active: true, permissions: {}, code: "X1", reviewCode: "RV", bio: "", photo: null, phone: null, specialty: "", createdAt: "2026-01-01T00:00:00.000Z" }],
    services: [{ id: "s1", name: "Corte", price: 15000, durationMin: 45, active: true, sortOrder: 1, description: "" }],
    availability: { b1: [{ dayOfWeek: 2, startTime: "10:00", endTime: "13:00", active: true, updatedAt: "2026-11-01T10:00:00.000Z" }] },
    barberServices: {},
    appointments: [], payments: [], commissionRules: [], commissions: [], adjustments: [], settlements: [], expenses: [], auditLogs: [], notifications: [], posts: [], comments: [],
    clients: [], rewards: [], promos: [], membershipPlans: [], memberships: [], products: [], campaigns: [],
    timeBlocks: [], blockedDates: {}, barberClosures: {}, blockedDatesAt: {},
    ...over,
  };
}
function mkAdmin() {
  return { site: { footerTagline: "" }, booking: { slotStepMin: 15, minLeadMin: 15 }, __rev: 1 };
}

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("  ✓", name); }
  else { fail++; console.log("  ✗ FALLA:", name); }
}

// ---------- ESCENARIO 1: el barbero ABRE su día; el servidor tiene el cierre ----------
console.log("E1. Abrir día propio: tombstone local debe vencer al cierre remoto");
{
  const closureAt = "2026-11-27T10:00:00.000Z";
  const openedAt = "2026-11-28T09:00:00.000Z";
  const local = { db: mkDB({ barberClosures: { b1: { "2026-12-01": { motivo: "x", at: closureAt, removedAt: openedAt } } } }), admin: mkAdmin(), __wins: true };
  const remote = { db: mkDB({ barberClosures: { b1: { "2026-12-01": { motivo: "x", at: closureAt } } } }), admin: mkAdmin(), __wins: false };
  const { db } = mergeStates(local, remote);
  const merged = db.barberClosures.b1["2026-12-01"];
  check("el tombstone sobrevive al merge", !!merged && !!merged.removedAt);
  check("el día queda ABIERTO (removedAt presente)", merged?.removedAt === openedAt);
}

// ---------- ESCENARIO 2 (el bug reportado): copia vieja del servidor intenta revivir el cierre ----------
console.log("E2. Copia vieja NO puede revivir un cierre ya abierto");
{
  const closureAt = "2026-11-26T10:00:00.000Z";
  const openedAt = "2026-11-28T09:00:00.000Z";
  // local: día abierto (tombstone)
  const local = { db: mkDB({ barberClosures: { b1: { "2026-12-01": { motivo: "x", at: closureAt, removedAt: openedAt } } } }), admin: mkAdmin(), __wins: true };
  // remote: copia vieja con el cierre vivo (sin removedAt)
  const remote = { db: mkDB({ barberClosures: { b1: { "2026-12-01": { motivo: "x", at: closureAt } } } }), admin: mkAdmin(), __wins: false };
  const { db } = mergeStates(local, remote);
  const merged = db.barberClosures.b1["2026-12-01"];
  check("el tombstone (sello más nuevo) gana", !!merged?.removedAt);
}

// ---------- ESCENARIO 3: cierre NUEVO del local convive con cierres remotos de otros días ----------
console.log("E3. Cierre nuevo local + cierres de otros días remotos: unión");
{
  const local = { db: mkDB({ barberClosures: { b1: { "2026-12-05": { motivo: "m", at: "2026-11-28T09:00:00.000Z" } } } }), admin: mkAdmin(), __wins: true };
  const remote = { db: mkDB({ barberClosures: { b1: { "2026-12-03": { motivo: "r", at: "2026-11-27T08:00:00.000Z" } } } }), admin: mkAdmin(), __wins: false };
  const { db } = mergeStates(local, remote);
  check("cierre local nuevo persiste", !!db.barberClosures.b1["2026-12-05"]);
  check("cierre remoto de otro día no se pierde", !!db.barberClosures.b1["2026-12-03"]);
}

// ---------- ESCENARIO 4: bloqueo de horas ELIMINADO no revivie (tombstone timeBlock) ----------
console.log("E4. Bloqueo de horas eliminado no revive (unionById con removedAt)");
{
  const tb = { id: "tb1", dateKey: "2026-12-01", startMin: 900, endMin: 960, barberId: "b1", reason: "almuerzo", createdAt: "2026-11-26T10:00:00.000Z", createdBy: "Ana" };
  const local = { db: mkDB({ timeBlocks: [{ ...tb, removedAt: "2026-11-28T09:00:00.000Z" }] }), admin: mkAdmin(), __wins: true };
  const remote = { db: mkDB({ timeBlocks: [tb] }), admin: mkAdmin(), __wins: false };
  const { db } = mergeStates(local, remote);
  const merged = db.timeBlocks.find((t) => t.id === "tb1");
  check("tombstone del bloqueo gana", !!merged?.removedAt);
}

// ---------- ESCENARIO 5: dueño ABRE día global; copia vieja con el cierre no lo revivie ----------
console.log("E5. Apertura de día de barbería persiste (blockedDatesAt)");
{
  const closedAt = "2026-11-26T10:00:00.000Z";
  const openedAt = "2026-11-28T09:00:00.000Z";
  // local: día ABIERTO (sin entrada) con sello de apertura reciente
  const local = { db: mkDB({ blockedDates: {}, blockedDatesAt: { "2026-12-04": openedAt } }), admin: mkAdmin(), __wins: true };
  // remote: copia vieja con el cierre
  const remote = { db: mkDB({ blockedDates: { "2026-12-04": "Cerrado por el dueño" }, blockedDatesAt: { "2026-12-04": closedAt } }), admin: mkAdmin(), __wins: false };
  const { db } = mergeStates(local, remote);
  check("el día global queda ABIERTO (apertura local más nueva)", !db.blockedDates["2026-12-04"]);
}

// ---------- ESCENARIO 6: disponibilidad editada por el barbero no es pisada ----------
console.log("E6. mergeAvailability: edición reciente del barbero gana");
{
  const local = { db: mkDB({ availability: { b1: [{ dayOfWeek: 2, startTime: "10:00", endTime: "13:00", active: false, updatedAt: "2026-11-28T09:00:00.000Z" }] } }), admin: mkAdmin(), __wins: true };
  const remote = { db: mkDB({ availability: { b1: [{ dayOfWeek: 2, startTime: "10:00", endTime: "13:00", active: true, updatedAt: "2026-11-20T09:00:00.000Z" }] } }), admin: mkAdmin(), __wins: false };
  const { db } = mergeStates(local, remote);
  check("la ventana desactivada (edición más reciente) persiste", db.availability.b1[0].active === false);
}

console.log(`\n${pass} pasan, ${fail} fallan`);
process.exit(fail > 0 ? 1 : 0);
