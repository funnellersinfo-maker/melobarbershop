// Tests del fix de sincronización de horarios/cierres (2.2): el escenario
// EXACTO de producción — una copia vieja intenta revivir un día que el dueño
// abrió, ventanas imposibles, borrado total de ventanas.
// Ejecutar: npx tsx scripts/test-availability-sync.mjs
import { JSDOM } from "jsdom";

const dom = new JSDOM("", { url: "http://localhost/", pretendToBeVisual: true });
global.window = dom.window;
global.localStorage = dom.window.localStorage;
global.document = dom.window.document;
global.CustomEvent = dom.window.CustomEvent;

const store = await import("../src/lib/store.ts");
const { mergeStates } = await import("../src/lib/sync.ts");
const { resetAll, getDB, seedDB } = store;

let pass = 0, fail = 0;
const check = (name, cond) => {
  if (cond) { pass++; console.log("  ✓", name); }
  else { fail++; console.log("  ✗ FALLA:", name); }
};

// base: un DB con un barbero y ventanas válidas
function baseDB() {
  const db = seedDB();
  const b = db.barbers[0];
  db.availability[b.id] = [
    { dayOfWeek: 3, startTime: "10:00", endTime: "21:00", active: true, updatedAt: "2026-12-03T10:00:00.000Z" },
  ];
  return db;
}
const bid = baseDB().barbers[0].id;

console.log("T1. LA RESSURECCIÓN ESTÁ MUERTA: copia vieja con cierre NO revive el día abierto");
{
  // dueño abrió 12-03 a las 16:35 (servidor sano); llega un pull de un
  // dispositivo con copia vieja: tenía el cierre (sin sello) y su apertura no
  const good = baseDB(); // servidor: día abierto (no está en blockedDates)
  const oldCopy = baseDB();
  oldCopy.blockedDates = { "2026-12-03": "Cerrado" }; // cierre VIEJO sin sello
  oldCopy.blockedDatesAt = {}; // nunca abrió aquí: sin sello de apertura
  const merged = mergeStates({ db: oldCopy, admin: { __rev: 1 }, __wins: true }, { db: good, admin: { __rev: 2 }, __wins: false });
  check("el día abierto NO revive como cerrado", !merged.db.blockedDates["2026-12-03"]);
}

console.log("T2. Re-cierre legítimo posterior: SÍ vuelve a cerrar (sello más nuevo)");
{
  const good = baseDB(); // día abierto en el servidor
  const local = baseDB(); // este dispositivo lo cerró DESPUÉS (sello nuevo)
  local.blockedDates = { "2026-12-03": "Cerrado" };
  local.blockedDatesAt = { "2026-12-03": "2026-12-03T18:00:00.000Z" };
  const merged = mergeStates({ db: local, admin: { __rev: 1 }, __wins: true }, { db: good, admin: { __rev: 2 }, __wins: false });
  check("el cierre nuevo persiste", merged.db.blockedDates["2026-12-03"] === "Cerrado");
}

console.log("T3. Apertura del dueño gana a cierre viejo del servidor (sello local más nuevo)");
{
  const server = baseDB(); // servidor tiene el cierre viejo
  server.blockedDates = { "2026-12-04": "Cerrado por el dueño" };
  server.blockedDatesAt = { "2026-12-04": "2026-12-03T15:00:00.000Z" };
  const local = baseDB(); // aquí el dueño lo abrió después
  local.blockedDates = {};
  local.blockedDatesAt = { "2026-12-04": "2026-12-03T16:43:00.000Z" };
  const merged = mergeStates({ db: local, admin: { __rev: 1 }, __wins: true }, { db: server, admin: { __rev: 2 }, __wins: false });
  check("la apertura más nueva gana: día ABIERTO", !merged.db.blockedDates["2026-12-04"]);
}

console.log("T4. Ventanas imposibles se descartan en el merge (el día deja de 'parecer cerrado')");
{
  const server = baseDB();
  server.availability[bid] = [
    { dayOfWeek: 2, startTime: "22:00", endTime: "21:00", active: true, updatedAt: "2026-12-03T15:14:07.562Z" }, // imposible
    { dayOfWeek: 3, startTime: "10:00", endTime: "21:00", active: true, updatedAt: "2026-12-03T15:14:07.562Z" },
  ];
  const local = baseDB();
  const merged = mergeStates({ db: local, admin: { __rev: 1 }, __wins: false }, { db: server, admin: { __rev: 2 }, __wins: false });
  const bad = (merged.db.availability[bid] ?? []).some((w) => w.startTime >= w.endTime || !/^\d{1,2}:\d{2}$/.test(w.startTime));
  check("la ventana 22:00→21:00 se descarta sola", !bad);
  check("la ventana válida se conserva", (merged.db.availability[bid] ?? []).some((w) => w.startTime === "10:00"));
}

console.log("T5. Borrado TOTAL de ventanas propaga (no revive el conjunto viejo)");
{
  const server = baseDB(); // servidor: ventanas viejas del barbero
  const local = baseDB(); // aquí el barbero borró TODO (sello de conjunto nuevo)
  local.availability[bid] = [];
  local.availabilityStamps = { [bid]: "2026-12-03T17:00:00.000Z" };
  const merged = mergeStates({ db: local, admin: { __rev: 1 }, __wins: true }, { db: server, admin: { __rev: 2 }, __wins: false });
  check("el conjunto queda VACÍO (no revive)", (merged.db.availability[bid] ?? []).length === 0);
  check("el sello del conjunto viaja", merged.db.availabilityStamps[bid] === "2026-12-03T17:00:00.000Z");
}

console.log("T6. Sello de apertura JAMÁS se rebaja por una copia vieja (máx por clave)");
{
  const server = baseDB();
  server.blockedDatesAt = { "2026-12-03": "2026-12-03T16:35:32.289Z" };
  const local = baseDB();
  local.blockedDatesAt = { "2026-12-03": "2026-11-28T04:03:48.000Z" }; // copia vieja local
  const merged = mergeStates({ db: local, admin: { __rev: 1 }, __wins: true }, { db: server, admin: { __rev: 2 }, __wins: false });
  check("el sello máximo por clave persiste", merged.db.blockedDatesAt["2026-12-03"] === "2026-12-03T16:35:32.289Z");
}

console.log("T7. Cierre de barbero: abrir (tombstone) vence al cierre viejo del servidor");
{
  const server = baseDB();
  server.barberClosures = { [bid]: { "2026-12-03": { motivo: "Cerrado por el barbero", at: "2026-11-28T18:17:05.959Z" } } };
  const local = baseDB();
  local.barberClosures = { [bid]: { "2026-12-03": { motivo: "Cerrado por el barbero", at: "2026-11-28T18:17:05.959Z", removedAt: "2026-12-03T16:00:00.000Z" } } };
  const merged = mergeStates({ db: local, admin: { __rev: 1 }, __wins: true }, { db: server, admin: { __rev: 2 }, __wins: false });
  const c = merged.db.barberClosures[bid]["2026-12-03"];
  check("el día del barbero queda ABIERTO (tombstone gana)", !!c.removedAt);
}

console.log("T8. getDB autorrepara ventanas imposibles del estado local (y sella)");
{
  resetAll();
  const db = getDB();
  const b = db.barbers[0];
  db.availability[b.id] = [
    { dayOfWeek: 2, startTime: "22:00", endTime: "21:00", active: true }, // imposible
    { dayOfWeek: 4, startTime: "10:00", endTime: "20:00", active: true },
  ];
  // persistir y releer como una recarga de página (resetAll borra el estado:
  // aquí se necesita la ruta de RECARGA, no la de reset)
  global.localStorage.setItem("melo.db.v1", JSON.stringify(db));
  const storeMod = await import("../src/lib/store.ts");
  storeMod.__resetCache(); // fuerza releer de localStorage en el próximo getDB
  const db2 = storeMod.getDB();
  const bad = (db2.availability[b.id] ?? []).some((w) => w.startTime >= w.endTime);
  check("getDB descartó la ventana imposible", !bad);
  check("la válida sigue", (db2.availability[b.id] ?? []).some((w) => w.startTime === "10:00"));
  check("el conjunto quedó sellado", !!db2.availabilityStamps?.[b.id]);
}

console.log("T9. slots reflejan las horas guardadas (el caso del usuario end-to-end)");
{
  resetAll();
  const db = getDB();
  const b = db.barbers[0];
  const s = db.services[0];
  // lunes próximo con ventana 9:00→12:00 debe generar horas 9:00..11:15 (45min)
  const booking = await import("../src/lib/engines/booking.ts");
  db.availability[b.id] = [{ dayOfWeek: 1, startTime: "09:00", endTime: "12:00", active: true, updatedAt: new Date().toISOString() }];
  const slots = booking.slotsForService(db, s.id, "2026-12-07", b.id); // lunes 7-dic-2026
  check("hay horas disponibles el lunes 7", slots.length > 0);
  check("la primera hora es 9:00", slots[0]?.time === "9:00" || slots[0]?.time === "09:00");
  check("no se generan horas fuera de la ventana", slots.every((x) => x.startMin >= 540 && x.startMin + s.durationMin <= 720));
}

console.log(`\n${pass} pasan, ${fail} fallan`);
process.exit(fail > 0 ? 1 : 0);
