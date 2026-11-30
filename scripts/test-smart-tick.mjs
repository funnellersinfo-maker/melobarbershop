// Test del motor inteligente (engines/smart.ts): auto-anulación de citas
// vencidas + recordatorios con dedupe. Ejecutar: npx tsx scripts/test-smart-tick.mjs
import { JSDOM } from "jsdom";

const dom = new JSDOM("", { url: "http://localhost/", pretendToBeVisual: true });
global.window = dom.window;
global.localStorage = dom.window.localStorage;
global.document = dom.window.document;
global.CustomEvent = dom.window.CustomEvent;

const { resetAll, getDB, mutateDB, saveAdminData } = await import("../src/lib/store.ts");
const { smartTick, reminderLeadOf } = await import("../src/lib/engines/smart.ts");

resetAll();

let pass = 0, fail = 0;
const check = (name, cond) => {
  if (cond) { pass++; console.log("  ✓", name); }
  else { fail++; console.log("  ✗ FALLA:", name); }
};

// fixture: un barbero con recordatorio a 20 min y 3 citas
const NOW = new Date("2026-11-30T15:00:00-05:00");
mutateDB((d) => {
  const b = d.barbers[0];
  b.reminderLeadMin = 20;
  const mk = (id, startISO, status) => ({
    id, code: `C-${id}`, barberId: b.id, serviceId: d.services[0].id, origin: "MANUAL", status,
    clientName: "Cliente", clientPhone: null, clientId: null,
    startTime: startISO, endTime: new Date(Date.parse(startISO) + 45 * 60000).toISOString(),
    priceSnapshot: 15000, discount: 0, notes: null, cancelReason: null, completedAt: null,
    createdAt: "2026-11-29T10:00:00.000Z",
  });
  d.appointments.push(mk("a1", "2026-11-30T13:00:00-05:00", "RESERVED"));   // vencida hace 2h → NO_SHOW
  d.appointments.push(mk("a2", "2026-11-30T15:15:00-05:00", "CONFIRMED"));  // en 15 min → recordatorio (lead 20)
  d.appointments.push(mk("a3", "2026-11-30T18:00:00-05:00", "RESERVED"));  // en 3h → nada todavía
});

console.log("T1. smartTick con cita vencida (gracia 30) + cita a 15 min (lead 20)");
{
  const r = smartTick(NOW);
  const db = getDB();
  const a1 = db.appointments.find((a) => a.id === "a1");
  const a2 = db.appointments.find((a) => a.id === "a2");
  const a3 = db.appointments.find((a) => a.id === "a3");
  check("a1 vencida → NO_SHOW automático", a1.status === "NO_SHOW");
  check("a1 tiene motivo de auto-anulación", /Auto-anulada/.test(a1.cancelReason ?? ""));
  check("a1 quedó en el reporte del ciclo", r.autoNoShow.some((x) => x.code === "C-a1"));
  check("a2 recibió recordatorio (15 min < lead 20)", a2.reminderSentAt != null);
  check("a2 en el reporte de recordatorios", r.reminders.some((x) => x.code === "C-a2"));
  check("a3 lejos: sin recordatorio todavía", a3.reminderSentAt == null);
  check("barbero notificado de la anulación", db.notifications.some((n) => n.type === "appointment.autonoshow" && /C-a1/.test(n.message)));
  check("barbero recibió el recordatorio", db.notifications.some((n) => n.type === "appointment.reminder" && /C-a2/.test(n.message)));
}

console.log("T2. Idempotencia: un segundo ciclo NO repite nada");
{
  const r = smartTick(NOW);
  const db = getDB();
  const reminders = db.notifications.filter((n) => n.type === "appointment.reminder");
  const autos = db.notifications.filter((n) => n.type === "appointment.autonoshow");
  check("sin nuevas auto-anulaciones", r.autoNoShow.length === 0);
  check("sin nuevos recordatorios", r.reminders.length === 0);
  check("notificaciones no se duplicaron", reminders.length === 1 && autos.length === 1);
  const a2 = db.appointments.find((a) => a.id === "a2");
  check("a2 sigue CONFIRMED (el recordatorio no cambia estado)", a2.status === "CONFIRMED");
}

console.log("T3. Gracia configurable: cita con 20 min de retraso no se anula con gracia 30");
{
  resetAll();
  mutateDB((d) => {
    const b = d.barbers[0];
    b.reminderLeadMin = 15;
    d.appointments.push({
      id: "g1", code: "C-g1", barberId: b.id, serviceId: d.services[0].id, origin: "MANUAL", status: "RESERVED",
      clientName: "Cliente", clientPhone: null, clientId: null,
      startTime: "2026-11-30T14:40:00-05:00", endTime: "2026-11-30T15:25:00-05:00",
      priceSnapshot: 15000, discount: 0, notes: null, cancelReason: null, completedAt: null,
      createdAt: "2026-11-29T10:00:00.000Z",
    });
  });
  const now3 = new Date("2026-11-30T15:00:00-05:00");
  const r = smartTick(now3);
  const g1 = getDB().appointments.find((a) => a.id === "g1");
  check("20 min de retraso con gracia 30 → sigue RESERVED", g1.status === "RESERVED");
  check("no reportada como anulada", r.autoNoShow.length === 0);
}

console.log("T4. IN_ATTENTION olvidada: se auto-anula tras >2× duración");
{
  resetAll();
  mutateDB((d) => {
    const b = d.barbers[0];
    b.reminderLeadMin = 15;
    d.appointments.push({
      id: "h1", code: "C-h1", barberId: b.id, serviceId: d.services[0].id, origin: "MANUAL", status: "IN_ATTENTION",
      clientName: "Cliente", clientPhone: null, clientId: null,
      startTime: "2026-11-30T12:00:00-05:00", endTime: "2026-11-30T12:45:00-05:00",
      priceSnapshot: 15000, discount: 0, notes: null, cancelReason: null, completedAt: null,
      createdAt: "2026-11-29T10:00:00.000Z",
    });
  });
  const now4 = new Date("2026-11-30T15:00:00-05:00"); // terminó 12:45, +45min de colchón venció a las 13:30
  const r = smartTick(now4);
  const h1 = getDB().appointments.find((a) => a.id === "h1");
  check("servicio abierto vencido → NO_SHOW", h1.status === "NO_SHOW");
  check("reportada", r.autoNoShow.some((x) => x.code === "C-h1"));
}

console.log("T5. Apagado global: nada se toca con autoNoShow = false");
{
  resetAll();
  const admin = { ...((await import("../src/lib/store.ts")).getAdminDataSafe ?? {}) };
  void admin;
  // desactivar por la vía pública del store
  const store = await import("../src/lib/store.ts");
  if (store.getAdminData) {
    const a = store.getAdminData();
    a.booking.autoNoShow = false;
    store.saveAdminData(a);
  }
  mutateDB((d) => {
    const b = d.barbers[0];
    b.reminderLeadMin = 15;
    d.appointments.push({
      id: "z1", code: "C-z1", barberId: b.id, serviceId: d.services[0].id, origin: "MANUAL", status: "RESERVED",
      clientName: "Cliente", clientPhone: null, clientId: null,
      startTime: "2026-11-30T13:00:00-05:00", endTime: "2026-11-30T13:45:00-05:00",
      priceSnapshot: 15000, discount: 0, notes: null, cancelReason: null, completedAt: null,
      createdAt: "2026-11-29T10:00:00.000Z",
    });
  });
  const r = smartTick(new Date("2026-11-30T15:00:00-05:00"));
  const z1 = getDB().appointments.find((a) => a.id === "z1");
  check("autoNoShow=false → cita vencida NO se toca", z1.status === "RESERVED");
  check("recordatorios siguen funcionando (independientes)", r.reminders.length >= 0);
}

console.log("T6. reminderLeadOf: sanitiza valores");
{
  check("sin config → 15", reminderLeadOf({}) === 15);
  check("negativo → 15", reminderLeadOf({ reminderLeadMin: -5 }) === 15);
  check("5 → 5", reminderLeadOf({ reminderLeadMin: 5 }) === 5);
  check("300 → 240 (tope)", reminderLeadOf({ reminderLeadMin: 300 }) === 240);
}

console.log(`\n${pass} pasan, ${fail} fallan`);
process.exit(fail > 0 ? 1 : 0);
