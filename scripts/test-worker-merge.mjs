// Test del worker de sync con merge defensivo (2.3): reproduce el ataque real
// — un dispositivo con BUILD VIEJO sube un payload envenenado (cierres que ya
// fueron abiertos con sello más nuevo) — y verifica que el servidor lo repele.
// Ejecutar: node --experimental-vm-modules scripts/test-worker-merge.mjs
import { Miniflare } from "miniflare";

const mf = new Miniflare({
  modules: true,
  scriptPath: "/home/z/my-project/worker-sync/index.js",
  bindings: { SYNC_TOKEN: "test-token" },
  // binding del Durable Object: el nombre debe coincidir con env.SYNC_DO
  durableObjects: { SYNC_DO: "MeloSyncDO" },
});

let pass = 0, fail = 0;
const check = (name, cond) => {
  if (cond) { pass++; console.log("  ✓", name); }
  else { fail++; console.log("  ✗ FALLA:", name); }
};

const BASE = "http://localhost:8787/state";
const H = { "x-melo-sync": "test-token", "content-type": "application/json" };

// helpers deDO: usar el fetch del worker global (default export enruta a /state)
async function put(rev, payload) {
  const res = await mf.dispatchFetch("https://example.com/state", {
    method: "PUT",
    headers: H,
    body: JSON.stringify({ rev, payload }),
  });
  return { status: res.status, body: await res.json() };
}
async function get() {
  const res = await mf.dispatchFetch("https://example.com/state?rev=0", { headers: H });
  return res.json();
}

const now = "2026-12-03T18:00:00.000Z";
const later = "2026-12-03T18:30:00.000Z";

// ---------- estado SANO en el servidor (lo que dejó el saneo) ----------
const sano = {
  db: {
    blockedDates: {},
    blockedDatesAt: { "2026-12-03": later, "2026-12-04": later }, // aperturas selladas
    barberClosures: { "b-ronald": { "2026-12-03": { motivo: "x", at: now, removedAt: later } } },
    availability: { "b-ronald": [{ dayOfWeek: 1, startTime: "10:00", endTime: "21:00", active: true, updatedAt: now }] },
    availabilityStamps: { "b-ronald": later },
    appointments: [{ id: "a1", status: "PENDING", updatedAt: now }],
    timeBlocks: [{ id: "t1", dateKey: "2026-12-03", startMin: 780, endMin: 840, removedAt: null, updatedAt: now }],
    barbers: [{ id: "b-ronald", name: "Ronald", active: true }],
    services: [{ id: "s1", name: "Corte", active: true }],
  },
  admin: { __rev: 1 },
};

console.log("W1. Estado sano inicial (como el saneo)");
{
  const r = await put(1000, sano);
  check("PUT inicial 200", r.status === 200);
  const g = await get();
  check("estado guardado", g.payload.db.barbers.length === 1);
}

console.log("W2. PRUEBA DE FUEGO: push envenenado de un BUILD VIEJO (copia pre-fix)");
{
  // el celular del dueño con build viejo: bloqueados 12-03/12-04 (los cierres
  // ya abiertos), barberClosures sin removedAt (cierre vivo), una ventana
  // imposible 22:00→21:00 y el barbero SIN availabilityStamps
  const veneno = {
    db: {
      ...sano.db,
      blockedDates: { "2026-12-03": "Cerrado", "2026-12-04": "Cerrado por el dueño" },
      blockedDatesAt: {}, // build viejo: sin sellos de apertura
      barberClosures: { "b-ronald": { "2026-12-03": { motivo: "x", at: now } } }, // cierre VIVO (sin tombstone)
      availability: { "b-ronald": [{ dayOfWeek: 2, startTime: "22:00", endTime: "21:00", active: true, updatedAt: now }] },
      availabilityStamps: {},
    },
    admin: sano.admin,
  };
  const r = await put(2000, veneno);
  check("PUT envenenado aceptado (200) pero MERGEADO", r.status === 200);
  const g = await get();
  const db = g.payload.db;
  check("los cierres 12-03/12-04 NO revivieron (siguen abiertos)", !db.blockedDates["2026-12-03"] && !db.blockedDates["2026-12-04"]);
  check("la apertura del barbero NO se revirtió (tombstone intacto)", !!db.barberClosures["b-ronald"]["2026-12-03"].removedAt);
  check("la ventana imposible 22:00→21:00 se descarta", (db.availability["b-ronald"] || []).every((w) => w.startTime < w.endTime));
  check("la ventana válida del servidor NO fue pisada", (db.availability["b-ronald"] || []).some((w) => w.startTime === "10:00"));
  check("las citas del servidor NO se pierden", db.appointments.some((a) => a.id === "a1"));
}

console.log("W3. Cierre LEGÍTIMO nuevo (con sello más reciente): SÍ se guarda");
{
  const legit = {
    db: {
      ...sano.db,
      blockedDates: { "2026-12-05": "Fumigación" },
      blockedDatesAt: { "2026-12-05": "2026-12-03T19:00:00.000Z" },
    },
    admin: sano.admin,
  };
  const r = await put(3000, legit);
  check("PUT legítimo 200", r.status === 200);
  const g = await get();
  check("el cierre nuevo 12-05 persiste", g.payload.db.blockedDates["2026-12-05"] === "Fumigación");
  check("los demás días siguen abiertos", !g.payload.db.blockedDates["2026-12-03"]);
}

console.log("W4. Apertura legítima posterior (sello más nuevo que el cierre del servidor)");
{
  // el servidor tiene 12-05 cerrado (W3); otro dispositivo lo abre después
  const apertura = {
    db: {
      ...sano.db,
      blockedDates: {},
      blockedDatesAt: { "2026-12-05": "2026-12-03T20:00:00.000Z" },
    },
    admin: sano.admin,
  };
  await put(4000, apertura);
  const g = await get();
  check("la apertura de 12-05 gana (día abierto)", !g.payload.db.blockedDates["2026-12-05"]);
}

console.log("W5. Colecciones por id: un push viejo no borra citas nuevas del servidor");
{
  const conCita = {
    db: {
      ...sano.db,
      appointments: [...sano.db.appointments, { id: "a2", status: "PENDING", updatedAt: later }],
    },
    admin: sano.admin,
  };
  await put(5000, conCita);
  // push VIEJO: solo conoce a1, pero con updatedAt más nuevo (touch) — no debe borrar a2
  const viejo = {
    db: { ...sano.db, appointments: [{ id: "a1", status: "PENDING", updatedAt: "2026-12-03T21:00:00.000Z" }] },
    admin: sano.admin,
  };
  await put(6000, viejo);
  const g = await get();
  check("la cita a2 del servidor NO se perdió", g.payload.db.appointments.some((a) => a.id === "a2"));
  check("la cita a1 se actualizó (sello más nuevo)", g.payload.db.appointments.find((a) => a.id === "a1").updatedAt === "2026-12-03T21:00:00.000Z");
}

console.log("W6. Rev menor rechazada (409) — protección monotónica intacta");
{
  const r = await put(5999, sano);
  check("PUT con rev vieja → 409", r.status === 409);
}

console.log(`\n${pass} pasan, ${fail} fallan`);
process.exit(fail > 0 ? 1 : 0);
