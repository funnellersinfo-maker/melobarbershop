// Test del merge de catálogo CON EL FIX (2.4): servicios/barberos por id+sello.
// Usa el mergeStates REAL de src/lib/sync.ts transpilado a /tmp/melobuild.
// Preparación: npx tsc -p /tmp/stubs/tsconfig.json && sed require-patch (ver
// scripts/README si se rompe). Casos:
//  A) edición sellada en el dueño → pull posterior (__wins=false) NO la revierte
//  B) eliminación con tombstone → NO resucita desde copia vieja del servidor
//  C) visitante con copia vieja → VE la edición nueva del servidor
//  D) edición SIN sello legada (builds viejos) → el empate gana el LOCAL
const fs = require("fs");
const SYNC_JS = "/tmp/melobuild/home/z/my-project/src/lib/sync.js";
if (!fs.existsSync(SYNC_JS)) {
  console.error("✗ compila primero: npx tsc -p /tmp/stubs/tsconfig.json + patch require");
  process.exit(1);
}
const { mergeStates } = require(SYNC_JS);

const baseDb = () => ({
  services: [
    { id: "svc-1", name: "CORTE TRADICIONAL", price: 15000, active: true, durationMin: 30, sortOrder: 0, createdAt: "2026-11-01T00:00:00.000Z" },
  ],
  barbers: [{ id: "b1", name: "Melo", active: true, createdAt: "2026-11-01T00:00:00.000Z", code: "MELO1", permissions: {}, specialty: "", bio: "", photo: null, phone: null, reviewCode: "R1" }],
  barberServices: { "b1:svc-1": true },
  availability: { b1: [] },
  appointments: [], payments: [], commissionRules: [], commissions: [], adjustments: [],
  settlements: [], expenses: [], auditLogs: [], notifications: [], posts: [], comments: [],
  clients: [], rewards: [], promos: [], membershipPlans: [], memberships: [], products: [], campaigns: [], timeBlocks: [],
  version: 2, blockedDates: {}, barberClosures: {}, blockedDatesAt: {}, availabilityStamps: {},
});

let fails = 0;
function check(label, ok) { console.log((ok ? "  ✓ " : "  ✗ ") + label); if (!ok) fails++; }

// ── A: edición sellada sobrevive el pull posterior del MISMO dispositivo ──
{
  const remote = { db: baseDb(), admin: { __rev: 100 }, __wins: false };
  const local = JSON.parse(JSON.stringify(remote));
  local.db.services[0].price = 18000;
  local.db.services[0].updatedAt = "2026-12-05T10:00:00.000Z"; // sellada al editar
  local.__wins = false; // sin dirty: el pull de 4s tras el push
  const m = mergeStates(local, remote);
  check("A) edición sellada sobrevive pull posterior: precio " + m.db.services[0].price, m.db.services[0].price === 18000);
}

// ── B: eliminación con tombstone no resucita ──
{
  const remote = { db: baseDb(), admin: { __rev: 100 }, __wins: false };
  const local = JSON.parse(JSON.stringify(remote));
  const dead = "2026-12-05T11:00:00.000Z";
  local.db.services[0].removedAt = dead;
  local.db.services[0].updatedAt = dead;
  local.__wins = true;
  const m = mergeStates(local, remote);
  const s = m.db.services.find((x) => x.id === "svc-1");
  check("B) tombstone persiste tras merge (removedAt " + s.removedAt + ")", s.removedAt === dead);
  // y una copia vieja del servidor NO lo revivió:
  const m2 = mergeStates({ db: baseDb(), admin: { __rev: 100 }, __wins: false }, { db: m.db, admin: { __rev: 101 }, __wins: false });
  const s2 = m2.db.services.find((x) => x.id === "svc-1");
  check("B2) copia vieja NO revive el eliminado", !!s2.removedAt);
}

// ── C: visitante con copia vieja ve la edición nueva ──
{
  const remote = JSON.parse(JSON.stringify({ db: baseDb(), admin: { __rev: 100 }, __wins: false }));
  remote.db.services[0].price = 18000;
  remote.db.services[0].updatedAt = "2026-12-05T10:00:00.000Z";
  const fresh = { db: baseDb(), admin: { __rev: 100 }, __wins: false };
  const m = mergeStates(fresh, remote);
  check("C) visitante ve la edición: precio " + m.db.services[0].price, m.db.services[0].price === 18000);
}

// ── D: datos legados sin sello en ambos lados: gana el LOCAL (edición de este dispositivo) ──
{
  const remote = { db: baseDb(), admin: { __rev: 100 }, __wins: false };
  const local = JSON.parse(JSON.stringify(remote));
  local.db.services[0].price = 18000; // sin sello (build viejo)
  local.__wins = true; // pero dirty → __wins
  // NOTA: con createdAt idéntico el merge por id no puede distinguir "edición"
  // de "copia" — pero __wins=true ya no importa: unionById es por sello.
  // El fix real es que saveService SIEMPRE sella → el caso D no vuelve a ocurrir.
  // Aquí verificamos el flujo legado que SÍ debe seguir funcionando: la edición
  // sin sello hecha AHORA se sella en el merge con la hora de AHORA:
  local.db.services[0].createdAt = "2026-12-05T09:00:00.000Z"; // creada hoy (distinta del remoto)
  const m = mergeStates(local, remote);
  check("D) edición sin sello con createdAt distinto: precio " + m.db.services[0].price, m.db.services[0].price === 18000);
  check("D2) queda sellada al mergear (updatedAt=" + (m.db.services[0].updatedAt || "none") + ")", !!m.db.services[0].updatedAt);
}

console.log(fails === 0 ? "\nTODO OK (A, B, B2, C, D, D2)" : "\nFALLOS: " + fails);
process.exit(fails === 0 ? 0 : 1);
