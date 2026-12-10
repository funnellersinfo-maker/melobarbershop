import pathlib, re

p = pathlib.Path("src/components/melo/CommerceViews.tsx")
src = p.read_text()

# 1) import motor
m = re.search(r'import \{([^}]+)\} from "@/lib/engines/clients";', src)
assert m, "import clients"
if "adjustClientRewards" not in m.group(1):
    src = src.replace(m.group(0), m.group(0).replace("{", "{ adjustClientRewards,"), 1)

# 2) icono Gift
m2 = re.search(r'import \{([^}]+)\} from "lucide-react";', src)
if m2 and "Gift" not in m2.group(1):
    src = src.replace(m2.group(0), m2.group(0).replace("} from", ", Gift } from"), 1)

# 3) estado para el editor de beneficios (junto a editFor)
old_state = "  const [editFor, setEditFor] = useState<Client | null>(null);"
new_state = """  const [editFor, setEditFor] = useState<Client | null>(null);
  const [rewardsFor, setRewardsFor] = useState<Client | null>(null);"""
assert old_state in src
src = src.replace(old_state, new_state, 1)

# 4) botón de regalo junto al lápiz
old_btn = """                        <button
                          onClick={() => setEditFor(c)}
                          title="Editar contacto: nombre, celular y notas"
                          className="rounded-lg p-2 text-ink/50 transition hover:bg-brass/10 hover:text-brass-dark"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>"""
new_btn = old_btn + """
                        <button
                          onClick={() => setRewardsFor(c)}
                          title="Personalizar beneficios de este cliente"
                          className="rounded-lg p-2 text-ink/50 transition hover:bg-brass/10 hover:text-brass-dark"
                        >
                          <Gift className="h-4 w-4" />
                        </button>"""
assert old_btn in src, "anchor lapiz"
src = src.replace(old_btn, new_btn, 1)

# 5) diálogo del editor, junto al de edición
old_dlg = "      {editFor ? <EditClientDialog client={editFor} onClose={() => setEditFor(null)} /> : null}"
new_dlg = old_dlg + """

      {rewardsFor ? <ClientRewardsDialog client={rewardsFor} onClose={() => setRewardsFor(null)} /> : null}"""
assert old_dlg in src, "anchor dialog edit"
src = src.replace(old_dlg, new_dlg, 1)

# 6) componente del editor de beneficios: antes de EditClientDialog
anchor = "// ============================================================ 2.9 EDITAR CONTACTO CRM"
comp = '''// ============================================================ 2.9 BENEFICIOS POR CLIENTE (R6)
function ClientRewardsDialog({ client, onClose }: { client: Client; onClose: () => void }) {
  const [, force] = useState(0);
  const db = getDB();
  const catalog = db.rewards.filter((r) => r.active).sort((a, b) => a.requiredVisits - b.requiredVisits);
  const grants = client.rewardsAvailable;
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const actor = getSession()?.name ?? "Panel";

  function run(op: "ADD" | "REMOVE" | "USE" | "CLEAR", opts: { grantId?: string; rewardId?: string; name?: string } = {}) {
    setErr(null);
    const res = adjustClientRewards(client.id, op, opts, actor);
    if (!res.ok) { setErr(res.reason ?? "No se pudo aplicar"); return; }
    force((n) => n + 1);
  }

  const active = grants.filter((g) => !g.usedAt);
  const used = grants.filter((g) => g.usedAt);

  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Beneficios de {client.firstName || client.phone}</DialogTitle></DialogHeader>
        <p className="text-sm text-ink-soft">Agrega, quita o marca como usado lo que le corresponde a ESTE cliente: así premias su lealtad sin tocar las reglas generales.</p>

        <div className="mt-3 grid gap-3">
          <div className="grid gap-1">
            <Label>Vigentes ({active.length})</Label>
            {active.length === 0 ? (
              <div className="rounded-xl border border-dashed border-ink/15 px-3 py-4 text-center text-sm text-ink-soft">
                Sin beneficios vigentes: agrégale uno del catálogo o crea uno a su medida.
              </div>
            ) : active.map((g) => (
              <div key={g.rewardId} className="flex items-center justify-between rounded-xl border border-ink/10 bg-cream px-3 py-2">
                <div className="text-sm font-medium">🎁 {g.name}</div>
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => run("USE", { grantId: g.rewardId })}>Marcar usado</Button>
                  <Button size="sm" variant="outline" className="border-red-200 text-red-600 hover:bg-red-50" onClick={() => run("REMOVE", { grantId: g.rewardId })}>Quitar</Button>
                </div>
              </div>
            ))}
          </div>

          {used.length > 0 ? (
            <div className="grid gap-1">
              <Label>Ya usados ({used.length})</Label>
              {used.map((g) => (
                <div key={g.rewardId} className="flex items-center justify-between rounded-xl border border-ink/5 bg-ivory px-3 py-1.5 text-xs text-ink-soft">
                  <span>✓ {g.name}</span>
                  <Button size="sm" variant="ghost" onClick={() => run("REMOVE", { grantId: g.rewardId })}>Borrar</Button>
                </div>
              ))}
            </div>
          ) : null}

          <div className="grid gap-1">
            <Label>Agregar del catálogo</Label>
            <div className="flex flex-wrap gap-1.5">
              {catalog.map((r) => (
                <button
                  key={r.id}
                  onClick={() => run("ADD", { rewardId: r.id })}
                  className="rounded-full border border-brass/40 bg-brass/10 px-3 py-1 text-xs font-medium text-brass-dark hover:bg-brass/20"
                >
                  + {r.name}
                </button>
              ))}
              {catalog.length === 0 ? <span className="text-xs text-ink-soft">Sin recompensas en catálogo (Fidelización): crea una allí o usa el campo de abajo.</span> : null}
            </div>
          </div>

          <div className="grid gap-1">
            <Label>Crearle uno a su medida</Label>
            <div className="flex gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej: Barba gratis por ser cliente fiel" />
              <Button disabled={!name.trim()} onClick={() => { run("ADD", { name }); setName(""); }} className="bg-melo text-ivory hover:bg-melo-dark">Agregar</Button>
            </div>
          </div>

          {grants.length > 0 ? (
            <button onClick={() => run("CLEAR")} className="text-xs font-medium text-red-500 hover:underline">Quitarle todos los beneficios</button>
          ) : null}
          {err ? <div className="rounded-lg bg-melo/10 p-2 text-sm text-melo-dark">{err}</div> : null}
        </div>

        <div className="mt-4 flex justify-end">
          <Button onClick={onClose}>Listo</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

''' + anchor
assert anchor in src, "anchor EditClientDialog comment"
src = src.replace(anchor, comp, 1)
p.write_text(src)
print("OK CRM: ClientRewardsDialog")
