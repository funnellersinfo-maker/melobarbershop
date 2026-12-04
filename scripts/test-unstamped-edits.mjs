// Test del bug reportado: editar un plan de membresía / recompensa SIN sello
// de tiempo (así son los tipos hoy: MembershipPlan y Reward no tienen updatedAt)
// → el merge del worker DESCARTA la edición y el servidor conserva la copia vieja.
// Esto es exactamente lo que el dueño ve: "no me guarda el cambio".
import { Miniflare } from "miniflare";

const mf = new Miniflare({
  modules: true,
  scriptPath: "/home/z/my-project/worker-sync/index.js",
  bindings: { SYNC_TOKEN: "test-token" },
  durableObjects: { SYNC_DO: "MeloSyncDO" },
});

const H = { "x-melo-sync": "test-token", "content-type": "application/json" };
async function put(rev, payload) {
  const res = await mf.dispatchFetch("https://example.com/state", {
    method: "PUT", headers: H, body: JSON.stringify({ rev, payload }),
  });
  return { status: res.status, body: await res.json() };
}
async function get() {
  const res = await mf.dispatchFetch("https://example.com/state?rev=0", { headers: H });
  return res.json();
}

// estado tal cual lo persiste la app real: planes SIN campos de tiempo
const base = {
  db: {
    membershipPlans: [
      { id: "plan-vip", name: "VIP", monthlyPrice: 60000, perks: ["2 cortes"], active: true },
      { id: "plan-royal", name: "Royal", monthlyPrice: 90000, perks: ["4 cortes"], active: true },
    ],
    rewards: [
      { id: "rew-5", name: "Beneficio 5ª visita", requiredVisits: 5, active: true },
    ],
    barbers: [{ id: "b1", name: "Ronald", active: true }],
    services: [{ id: "s1", name: "Corte", active: true }],
    availability: { b1: [{ dayOfWeek: 1, startTime: "10:00", endTime: "21:00", active: true }] },
  },
  admin: {},
};

console.log("M1. Estado base (sin sellos, como hoy)");
await put(1000, base);

console.log("M2. El dueño EDITA el plan VIP: precio $60.000 → $55.000");
{
  const editado = JSON.parse(JSON.stringify(base));
  editado.db.membershipPlans.find((p) => p.id === "plan-vip").monthlyPrice = 55000;
  const r = await put(2000, editado);
  const g = await get();
  const vip = g.payload.db.membershipPlans.find((p) => p.id === "plan-vip");
  console.log(r.status === 200 ? "  PUT 200" : "  PUT FALLA " + r.status);
  console.log(vip.monthlyPrice === 55000 ? "  ✓ persistió $55.000" : "  ✗ NO GUARDÓ: sigue $" + vip.monthlyPrice + "  ← ESTE ES EL BUG");
  console.log(vip.updatedAt ? "  ✓ quedó sellado (updatedAt)" : "  ✗ sin sello: la próxima ronda re-decide el empate");
}

console.log("M3. El dueño EDITA la recompensa: 5 → 6 visitas");
{
  const editado = JSON.parse(JSON.stringify(base));
  editado.db.rewards.find((r) => r.id === "rew-5").requiredVisits = 6;
  await put(3000, editado);
  const g = await get();
  const rew = g.payload.db.rewards.find((r) => r.id === "rew-5");
  console.log(rew.requiredVisits === 6 ? "  ✓ persistió 6 visitas" : "  ✗ NO GUARDÓ: sigue " + rew.requiredVisits + "  ← ESTE ES EL BUG");
}

console.log("M4. Edición NUEVA con sello NO es revertida por un push viejo sin sello");
{
  // otro dispositivo (build viejo) sube la copia ANTIGUA sin sello del plan
  const viejo = JSON.parse(JSON.stringify(base));
  const r = await put(4000, viejo);
  void r;
  const g = await get();
  const vip = g.payload.db.membershipPlans.find((p) => p.id === "plan-vip");
  const rew = g.payload.db.rewards.find((r) => r.id === "rew-5");
  console.log(vip.monthlyPrice === 55000 ? "  ✓ VIP sigue en $55.000 (el push viejo no lo revirtió)" : "  ✗ VIP revertido a $" + vip.monthlyPrice);
  console.log(rew.requiredVisits === 6 ? "  ✓ recompensa sigue en 6 visitas" : "  ✗ recompensa revertida a " + rew.requiredVisits);
}
