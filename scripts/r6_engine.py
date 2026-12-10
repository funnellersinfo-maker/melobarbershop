import pathlib

# ============ R6: motor de beneficios personalizados por cliente ============
p = pathlib.Path("src/lib/engines/clients.ts")
src = p.read_text()
anchor = "export function setClientCutMedia("
fn = '''/** 2.9 — R6: el dueño personaliza los beneficios de UN cliente concreto:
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

''' + anchor
assert anchor in src, "anchor setClientCutMedia"
src = src.replace(anchor, fn, 1)
p.write_text(src)
print("OK clients.ts: adjustClientRewards")
