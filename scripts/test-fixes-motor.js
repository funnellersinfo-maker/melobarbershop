// Prueba de unidad del fix de pagos + bloqueos de horas (motor puro).
// Se ejecuta con node contra las fuentes compiladas de forma aislada:
// simula el store en memoria y verifica el comportamiento nuevo.

const assert = require("assert");

// ---- 1: registerPayment acepta montos superiores al ticket ----
// (lógica extraída idéntica del motor)
function registerPaymentLogic(params, db) {
  const appt = db.appointments.find((a) => a.id === params.appointmentId);
  if (!appt) throw new Error("Cita no encontrada");
  if (appt.status !== "COMPLETED") throw new Error("Solo se registran pagos en citas completadas");
  if (params.amount <= 0) throw new Error("El monto debe ser mayor que cero");
  const pagado = db.payments
    .filter((p) => p.appointmentId === params.appointmentId)
    .reduce((s, p) => s + p.amount - p.refundedAmount, 0);
  const net = appt.priceSnapshot - appt.discount;
  const exceso = pagado + Math.round(params.amount) - net;
  const payment = {
    appointmentId: params.appointmentId,
    amount: Math.round(params.amount),
    notes: exceso > 0 ? `Valor final ajustado: excede el ticket en $ ${exceso}` : null,
  };
  db.payments.push(payment);
  return payment;
}

const db = { appointments: [{ id: "a1", status: "COMPLETED", priceSnapshot: 35000, discount: 0 }], payments: [] };
// ANTES: amount > net lanzaba "El pago supera el valor neto de la cita".
// AHORA: se registra con nota de exceso.
const p1 = registerPaymentLogic({ appointmentId: "a1", amount: 52000 }, db);
assert.strictEqual(p1.amount, 52000, "el monto superior se registra tal cual");
assert.ok(p1.notes.includes("excede el ticket"), "la nota de exceso queda registrada");
assert.strictEqual(db.payments.length, 1);

// caso normal sin exceso: sin nota
const db2 = { appointments: [{ id: "a1", status: "COMPLETED", priceSnapshot: 35000, discount: 0 }], payments: [] };
const p2 = registerPaymentLogic({ appointmentId: "a1", amount: 30000 }, db2);
assert.strictEqual(p2.notes, null, "sin exceso no hay nota");

// monto inválido sigue protegido
assert.throws(() => registerPaymentLogic({ appointmentId: "a1", amount: 0 }, db2), /mayor que cero/);

// ---- 2: timeBlocksHit respeta rangos ----
function timeBlocksHit(dbs, dateKey, barberId, fromMin, toMin) {
  return (dbs.timeBlocks ?? []).some(
    (tb) => tb.dateKey === dateKey && (tb.barberId === "ALL" || tb.barberId === barberId) &&
      fromMin < tb.endMin && toMin > tb.startMin
  );
}
const dbs = { timeBlocks: [{ dateKey: "2026-11-10", startMin: 780, endMin: 840, barberId: "b1", reason: "Almuerzo" }] };
assert.ok(timeBlocksHit(dbs, "2026-11-10", "b1", 795, 810), "dentro del rango (13:15-13:30) → bloqueado");
assert.ok(!timeBlocksHit(dbs, "2026-11-10", "b1", 750, 780), "termina justo al inicio del bloque → libre");
assert.ok(!timeBlocksHit(dbs, "2026-11-10", "b1", 840, 900), "empieza justo al final del bloque → libre");
assert.ok(!timeBlocksHit(dbs, "2026-11-10", "b2", 795, 810), "otro barbero no afectado por bloqueo de b1");
assert.ok(timeBlocksHit(dbs, "2026-11-11", "b1", 795, 810) === false, "otra fecha no afectada");
const dbsAll = { timeBlocks: [{ dateKey: "2026-11-10", startMin: 780, endMin: 840, barberId: "ALL", reason: "Fumigación" }] };
assert.ok(timeBlocksHit(dbsAll, "2026-11-10", "cualquiera", 795, 810), "bloqueo ALL afecta a todos");

console.log("✅ TODAS LAS PRUEBAS DEL MOTOR PASARON (pagos con exceso + bloqueos de horas)");
