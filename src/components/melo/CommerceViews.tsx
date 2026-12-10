"use client";
// ============================================================ PANEL 2.0 — MÓDULOS COMERCIALES
// Vistas del dueño para el nuevo negocio: CRM de clientes, fidelización
// (recompensas), membresías y socios, vitrina de productos, promociones del
// carrusel de la app y campañas de marketing segmentadas.

import type React from "react";
import { useEffect, useState } from "react";
import {
  getDB, mutateDB, audit, cuid, getAdminData, effectiveFooterHours, getSession,
  type Client, type Reward, type MembershipPlan, type Product, type Promo, type Campaign,
} from "@/lib/store";
import { useMeloDB, SectionTitle, EmptyState, Chip } from "@/components/melo/ui";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { cop } from "@/lib/money";
import { fmtDateMedium, partsInBogota, MESES_CORTOS } from "@/lib/time";
import { adjustClientRewards,
  setClientBlocked, deleteClientAccount, setMembershipStatus, updateClientAccount,
} from "@/lib/engines/clients";
import {
  Users, Gift, Crown, ShoppingBag, Megaphone, Plus, Trash2, Eye, EyeOff, Star,
  Phone, TrendingUp, Package, Image as ImageIcon, Video, Send, X, Pencil, Images,
  Ban, Unlock, ShieldAlert, ShieldCheck,
} from "lucide-react";

function useTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const h = () => setTick((n) => n + 1);
    window.addEventListener("melo:db-changed", h);
    return () => window.removeEventListener("melo:db-changed", h);
  }, []);
  return tick;
}

// ============================================================ CRM DE CLIENTES
export function CrmView() {
  const tick = useTick();
  const db = getDB();
  // cuentas vivas vs eliminadas (tombstone): las eliminadas se listan aparte
  const alive = db.clients.filter((c) => !c.deletedAt);
  const deleted = db.clients.filter((c) => c.deletedAt);
  const clients = [...alive].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const members = db.memberships.filter((m) => m.status === "ACTIVE");
  const [q, setQ] = useState("");
  const [editFor, setEditFor] = useState<Client | null>(null);
  const [rewardsFor, setRewardsFor] = useState<Client | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Client | null>(null);
  const [deletePhone, setDeletePhone] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteDone, setDeleteDone] = useState<{ cancelled: number; memberships: number } | null>(null);
  const actorName = getSession()?.name ?? "Panel";

  const filtered = clients.filter((c) => {
    if (!q.trim()) return true;
    const t = q.toLowerCase();
    return c.firstName.toLowerCase().includes(t) || c.lastName.toLowerCase().includes(t) || c.phone.includes(q);
  });

  function toggleBlocked(c: Client) {
    setClientBlocked(c.id, !c.blocked, actorName);
  }

  function confirmDeletion() {
    if (!confirmDelete) return;
    // comparación de dígitos significativos: la cuenta guarda E.164 (+57…) pero
    // el dueño escribe el celular local (316…): valen los últimos 10 dígitos
    const digits = (s: string) => s.replace(/\D/g, "").slice(-10);
    if (digits(deletePhone) !== digits(confirmDelete.phone)) {
      setDeleteError("El celular no coincide con la cuenta. Revísalo para confirmar.");
      return;
    }
    const res = deleteClientAccount(confirmDelete.id, actorName);
    if (!res.ok) {
      setDeleteError(res.reason ?? "No se pudo eliminar la cuenta.");
      return;
    }
    setConfirmDelete(null);
    setDeletePhone("");
    setDeleteError(null);
    setDeleteDone({ cancelled: res.cancelledAppointments, memberships: res.closedMemberships });
  }

  return (
    <div>
      <SectionTitle title="Clientes (CRM)" sub="Todos los clientes de la app: visitas, recompensas, membresía y quién lo registró. Bloquea o elimina cuentas cuando lo necesites." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o celular…" className="max-w-xs" />
        <Chip className="border-brass/40 text-brass-dark"><Users className="h-3.5 w-3.5" /> {clients.length} clientes</Chip>
        <Chip className="border-melo/40 text-melo-dark"><Crown className="h-3.5 w-3.5" /> {members.length} socios activos</Chip>
        {clients.some((c) => c.blocked) ? <Chip className="border-red-300 text-red-700"><Ban className="h-3.5 w-3.5" /> {clients.filter((c) => c.blocked).length} bloqueados</Chip> : null}
        {deleted.length > 0 ? <Chip className="border-ink/15 text-ink-soft"><Trash2 className="h-3.5 w-3.5" /> {deleted.length} eliminados</Chip> : null}
      </div>

      {deleteDone ? (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <span>
            Cuenta eliminada. {deleteDone.cancelled} cita(s) activa(s) cancelada(s)
            {deleteDone.memberships > 0 ? ` y ${deleteDone.memberships} membresía(s) cerrada(s)` : ""}. El celular quedó libre para un re-registro futuro.
          </span>
          <button onClick={() => setDeleteDone(null)} className="rounded-full p-1 hover:bg-amber-100" aria-label="Cerrar aviso"><X className="h-4 w-4" /></button>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <EmptyState title="Sin clientes todavía" sub="Cuando alguien escanee el QR de la plataforma y se registre, aparecerá aquí." />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-ink/10 bg-ivory">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink/10 text-left text-xs text-ink-soft">
                <th className="p-3 font-semibold">Cliente</th>
                <th className="p-3 font-semibold">Celular</th>
                <th className="p-3 font-semibold">Visitas</th>
                <th className="p-3 font-semibold">Recompensas</th>
                <th className="p-3 font-semibold">Membresía</th>
                <th className="p-3 font-semibold">Registró</th>
                <th className="p-3 font-semibold">Desde</th>
                <th className="p-3 font-semibold text-right">Cuenta</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => {
                const m = db.memberships.find((x) => x.clientId === c.id && x.status === "ACTIVE");
                const barber = c.registeredByBarberId ? db.barbers.find((b) => b.id === c.registeredByBarberId) : null;
                return (
                  <tr key={c.id} className={cn("border-b border-ink/5 last:border-0", c.blocked && "bg-red-50/60")}>
                    <td className="p-3 font-medium">
                      {c.firstName || "(sin nombre)"} {c.lastName}
                      {c.blocked ? <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-red-700"><Ban className="h-3 w-3" /> Bloqueado</span> : null}
                    </td>
                    <td className="p-3"><a href={`tel:${c.phone}`} className="inline-flex items-center gap-1 text-brass-dark hover:underline"><Phone className="h-3 w-3" /> {c.phone}</a></td>
                    <td className="p-3 font-display font-bold">{c.visitsCount}</td>
                    <td className="p-3">{c.rewardsAvailable.filter((r) => !r.usedAt).length} sin usar</td>
                    <td className="p-3">{m ? <Chip className="border-brass/40 text-brass-dark"><Crown className="h-3 w-3" /> {m.planName}</Chip> : <span className="text-ink/40">—</span>}</td>
                    <td className="p-3 text-xs text-ink-soft">{barber?.name ?? (c.registeredByBarberId ? "—" : "solo")}</td>
                    <td className="p-3 text-xs text-ink-soft">{fmtDateMedium(new Date(c.createdAt))}</td>
                    <td className="p-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => setEditFor(c)}
                          title="Editar contacto: nombre, celular y notas"
                          className="rounded-lg p-2 text-ink/50 transition hover:bg-brass/10 hover:text-brass-dark"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => setRewardsFor(c)}
                          title="Personalizar beneficios de este cliente"
                          className="rounded-lg p-2 text-ink/50 transition hover:bg-brass/10 hover:text-brass-dark"
                        >
                          <Gift className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => toggleBlocked(c)}
                          title={c.blocked ? "Desbloquear: el cliente vuelve a poder entrar a la app y reservar" : "Bloquear: el cliente no podrá entrar a la app ni reservar (su historial queda intacto)"}
                          className={cn(
                            "rounded-lg p-2 transition",
                            c.blocked ? "text-emerald-700 hover:bg-emerald-100" : "text-ink/50 hover:bg-red-50 hover:text-red-600",
                          )}
                        >
                          {c.blocked ? <Unlock className="h-4 w-4" /> : <Ban className="h-4 w-4" />}
                        </button>
                        <button
                          onClick={() => { setConfirmDelete(c); setDeletePhone(""); setDeleteError(null); }}
                          title="Eliminar cuenta: cancela sus citas futuras, cierra membresías y libera su celular"
                          className="rounded-lg p-2 text-ink/50 transition hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editFor ? <EditClientDialog client={editFor} onClose={() => setEditFor(null)} /> : null}

      {rewardsFor ? <ClientRewardsDialog client={rewardsFor} onClose={() => setRewardsFor(null)} /> : null}

      {deleted.length > 0 ? (
        <div className="mt-5">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-soft">
            <Trash2 className="h-3.5 w-3.5" /> Cuentas eliminadas ({deleted.length}) — conservadas por trazabilidad
          </div>
          <div className="overflow-x-auto rounded-2xl border border-ink/10 bg-ivory/60">
            <table className="w-full text-sm">
              <tbody>
                {deleted.map((c) => (
                  <tr key={c.id} className="border-b border-ink/5 last:border-0 text-ink-soft">
                    <td className="p-3 text-xs">Eliminada el {fmtDateMedium(new Date(c.deletedAt!))}</td>
                    <td className="p-3 text-xs">Visitas históricas: {c.visitsCount}</td>
                    <td className="p-3 text-xs">Celular liberado para re-registro</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <p className="mt-3 text-xs text-ink-soft">
        Conversiones por barbero: {(() => {
          const byBarber: Record<string, number> = {};
          for (const c of clients) { if (c.registeredByBarberId) byBarber[c.registeredByBarberId] = (byBarber[c.registeredByBarberId] ?? 0) + 1; }
          const entries = Object.entries(byBarber).map(([id, n]) => `${db.barbers.find((b) => b.id === id)?.name ?? "?"}: ${n}`);
          return entries.length ? entries.join(" · ") : "aún sin registros por QR de barbero";
        })()}
      </p>

      {confirmDelete ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-3 flex items-center gap-2 text-red-700"><ShieldAlert className="h-5 w-5" /> <span className="font-display font-bold">Eliminar cuenta de cliente</span></div>
            <p className="text-sm text-ink-soft">
              Se eliminará la cuenta de <b>{confirmDelete.firstName || "(sin nombre)"} {confirmDelete.lastName}</b> ({confirmDelete.phone}).
              Esta acción <b>cancela sus citas futuras</b>, cierra sus membresías activas y <b>borra sus recompensas pendientes</b>.
              Su historial de servicios completados se conserva por trazabilidad (dinero y comisiones no se tocan).
              El celular queda libre: si vuelve, se registra como cuenta nueva y limpia.
            </p>
            <div className="mt-4">
              <Label className="text-xs">Escribe el celular <b>{confirmDelete.phone}</b> para confirmar</Label>
              <Input value={deletePhone} onChange={(e) => { setDeletePhone(e.target.value); setDeleteError(null); }} placeholder="300 123 4567" className="mt-1" />
            </div>
            {deleteError ? <p className="mt-2 text-xs font-medium text-red-700">{deleteError}</p> : null}
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => { setConfirmDelete(null); setDeleteError(null); }}>Cancelar</Button>
              <Button className="bg-red-600 text-white hover:bg-red-700" onClick={confirmDeletion}>
                <Trash2 className="mr-1 h-4 w-4" /> Eliminar definitivamente
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ============================================================ FIDELIZACIÓN (RECOMPENSAS)
// ============================================================ 2.9 BENEFICIOS POR CLIENTE (R6)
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

// ============================================================ 2.9 EDITAR CONTACTO CRM
function EditClientDialog({ client, onClose }: { client: Client; onClose: () => void }) {
  const [firstName, setFirstName] = useState(client.firstName);
  const [lastName, setLastName] = useState(client.lastName);
  const [phone, setPhone] = useState(client.phone);
  const [notes, setNotes] = useState(client.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const actor = getSession()?.name ?? "Panel";

  function save() {
    setErr(null);
    if (!firstName.trim() && !lastName.trim()) { setErr("Escribe al menos un nombre o apellido."); return; }
    setBusy(true);
    try {
      const res = updateClientAccount(client.id, { firstName, lastName, phone, notes }, actor);
      if (!res.ok) { setErr(res.reason ?? "No se pudo guardar."); return; }
      toast({ title: "Contacto actualizado", description: `${firstName.trim() || lastName.trim()} · cambios visibles en todos los dispositivos.` });
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Editar contacto</DialogTitle></DialogHeader>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1"><Label>Nombre</Label><Input value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="Ej: Juan" /></div>
            <div className="grid gap-1"><Label>Apellido</Label><Input value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="Ej: Pérez" /></div>
          </div>
          <div className="grid gap-1">
            <Label>Celular (su llave para entrar a la app)</Label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+57 3XX XXX XXXX" />
            <p className="text-xs text-ink-soft">Si lo cambias, el cliente entrará con el celular nuevo. No puede repetirse con otra cuenta.</p>
          </div>
          <div className="grid gap-1">
            <Label>Notas internas (solo tu equipo las ve)</Label>
            <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Preferencias, alergias, recomendaciones…" />
          </div>
          {err ? <div className="rounded-lg bg-melo/10 p-2 text-sm text-melo-dark">{err}</div> : null}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={busy} onClick={save} className="bg-melo hover:bg-melo-dark text-ivory">{busy ? "Guardando…" : "Guardar cambios"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}


export function LoyaltyView() {
  const tick = useTick();
  const db = getDB();
  const [editing, setEditing] = useState<Reward | null>(null);

  function saveReward(r: Reward) {
    const now = new Date().toISOString(); // sello de edición: SIN esto el merge descarta el cambio (bug "no me guarda")
    mutateDB((d) => {
      const i = d.rewards.findIndex((x) => x.id === r.id);
      if (i >= 0) d.rewards[i] = { ...r, updatedAt: now };
      else d.rewards.push({ ...r, updatedAt: now });
    });
    audit("REWARD", r.id, editing ? "UPDATE" : "CREATE", "Panel", null, r);
    setEditing(null);
  }

  return (
    <div>
      <SectionTitle title="Fidelización y recompensas" sub="Las visitas completadas suman automáticamente. Configura qué gana el cliente y cuándo." />
      <div className="mb-4 flex items-center justify-between">
        <Chip className="border-brass/40 text-brass-dark"><Gift className="h-3.5 w-3.5" /> {db.rewards.length} recompensas</Chip>
        <Button size="sm" className="bg-ink text-ivory hover:bg-ink/80" onClick={() => setEditing({
          id: cuid("rwd"), name: "", description: "", requiredVisits: 5, serviceId: db.services[0]?.id ?? null, discountPct: 0, active: true,
        })}>
          <Plus className="mr-1 h-4 w-4" /> Nueva recompensa
        </Button>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {db.rewards.map((r) => (
          <div key={r.id} className={cn("rounded-2xl border border-ink/10 bg-ivory p-4 shadow-sm", !r.active && "opacity-60")}>
            <div className="flex items-start justify-between">
              <div className="font-display text-base font-bold">{r.name}</div>
              <Chip className={r.active ? "border-good/40 text-good" : "border-ink/20 text-ink-soft"}>{r.active ? "Activa" : "Pausada"}</Chip>
            </div>
            <p className="mt-1 text-xs text-ink-soft">{r.description}</p>
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
              <Chip><Star className="h-3 w-3" /> A las {r.requiredVisits} visitas</Chip>
              {r.serviceId ? <Chip>{db.services.find((s) => s.id === r.serviceId)?.name ?? "?"}</Chip> : null}
              {r.discountPct > 0 ? <Chip>−{r.discountPct}%</Chip> : null}
            </div>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="outline" className="h-8 border-ink/20" onClick={() => setEditing(r)}><Pencil className="mr-1 h-3.5 w-3.5" /> Editar</Button>
              <Button size="sm" variant="outline" className="h-8 border-ink/20" onClick={() => { mutateDB((d) => { const x = d.rewards.find((y) => y.id === r.id); if (x) { x.active = !x.active; x.updatedAt = new Date().toISOString(); } }); }}>
                {r.active ? <><EyeOff className="mr-1 h-3.5 w-3.5" /> Pausar</> : <><Eye className="mr-1 h-3.5 w-3.5" /> Activar</>}
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* estadísticas de canjes */}
      <div className="mt-6 rounded-2xl border border-brass/30 bg-brass/5 p-4">
        <div className="font-display text-sm font-bold">Recompensas desbloqueadas</div>
        <div className="mt-2 grid gap-2 text-sm md:grid-cols-3">
          <div>Sin usar: <b>{db.clients.reduce((s, c) => s + c.rewardsAvailable.filter((r) => !r.usedAt).length, 0)}</b></div>
          <div>Usadas: <b>{db.clients.reduce((s, c) => s + c.rewardsHistory.length, 0)}</b></div>
          <div>Clientes con 1+ visita: <b>{db.clients.filter((c) => c.visitsCount > 0).length}</b></div>
        </div>
      </div>

      {editing ? (
        <RewardDialog reward={editing} onSave={saveReward} onClose={() => setEditing(null)} />
      ) : null}
    </div>
  );
}

function RewardDialog({ reward, onSave, onClose }: { reward: Reward; onSave: (r: Reward) => void; onClose: () => void }) {
  const [r, setR] = useState<Reward>(reward);
  const db = getDB();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{r.name ? `Editar «${r.name}»` : "Nueva recompensa"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-2">
            <Label>Nombre *</Label>
            <Input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder="Corte gratis" />
          </div>
          <div className="grid gap-2">
            <Label>Descripción</Label>
            <Textarea value={r.description} onChange={(e) => setR({ ...r, description: e.target.value })} rows={2} placeholder="Qué gana exactamente el cliente" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Visitas para desbloquear</Label>
              <Input type="number" min={1} max={100} value={r.requiredVisits} onChange={(e) => setR({ ...r, requiredVisits: Math.max(1, Number(e.target.value) || 1) })} />
            </div>
            <div className="grid gap-2">
              <Label>Servicio otorgado</Label>
              <Select value={r.serviceId ?? "none"} onValueChange={(v) => setR({ ...r, serviceId: v === "none" ? null : v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Beneficio libre / descuento</SelectItem>
                  {db.services.filter((s) => s.active).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-2">
            <Label>Descuento aplicable (%)</Label>
            <Input type="number" min={0} max={100} value={r.discountPct} onChange={(e) => setR({ ...r, discountPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} />
          </div>
          <div className="flex items-center gap-2">
            <Switch checked={r.active} onCheckedChange={(c) => setR({ ...r, active: c })} id="rwd-active" />
            <Label htmlFor="rwd-active">Activa</Label>
          </div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button className="bg-ink text-ivory hover:bg-ink/80" disabled={!r.name.trim()} onClick={() => onSave(r)}>Guardar</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================ MEMBRESÍAS
export function MembershipsView() {
  const tick = useTick();
  const db = getDB();
  const plans = db.membershipPlans;
  const memberships = [...db.memberships].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const active = memberships.filter((m) => m.status === "ACTIVE");
  const monthlyRevenue = active.reduce((s, m) => s + m.monthlyPrice, 0);
  const [editing, setEditing] = useState<MembershipPlan | null>(null);

  function savePlan(p: MembershipPlan) {
    const now = new Date().toISOString(); // sello de edición: SIN esto el merge descarta el cambio (bug "no me guarda")
    mutateDB((d) => {
      const i = d.membershipPlans.findIndex((x) => x.id === p.id);
      if (i >= 0) d.membershipPlans[i] = { ...p, updatedAt: now };
      else d.membershipPlans.push({ ...p, updatedAt: now });
    });
    audit("MEMBERSHIP_PLAN", p.id, editing ? "UPDATE" : "CREATE", "Panel", null, p);
    setEditing(null);
  }

  return (
    <div>
      <SectionTitle title="Membresías y socios" sub="Planes prediseñados, socios activos y control financiero del programa." />

      {/* métricas */}
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-ink/10 bg-ivory p-4">
          <div className="text-xs text-ink-soft">Socios activos</div>
          <div className="font-display text-2xl font-bold">{active.length}</div>
        </div>
        <div className="rounded-2xl border border-ink/10 bg-ivory p-4">
          <div className="text-xs text-ink-soft">Ingreso mensual recurrente</div>
          <div className="font-display text-2xl font-bold text-brass-dark">{cop(monthlyRevenue)}</div>
        </div>
        <div className="rounded-2xl border border-ink/10 bg-ivory p-4">
          <div className="text-xs text-ink-soft">Membresías totales creadas</div>
          <div className="font-display text-2xl font-bold">{memberships.length}</div>
        </div>
      </div>

      {/* planes */}
      <div className="mb-6">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-display text-lg font-bold">Planes</h3>
          <Button size="sm" className="bg-ink text-ivory hover:bg-ink/80" onClick={() => setEditing({
            id: cuid("plan"), name: "", monthlyPrice: 50000, description: "", includes: [],
            memberDiscountPct: 10, shopDiscountPct: 10, perks: [], terms: "Sin permanencia.", active: true, color: "#b08d57",
          })}>
            <Plus className="mr-1 h-4 w-4" /> Nuevo plan
          </Button>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {plans.map((p, i) => (
            <div key={p.id} style={{ "--i": i, borderColor: p.color } as React.CSSProperties} className={cn("melo-anim melo-lift rounded-2xl border-2 bg-ivory p-4 shadow-sm", !p.active && "opacity-60")}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Crown className="h-5 w-5" style={{ color: p.color }} />
                  <span className="font-display text-base font-bold">{p.name}</span>
                </div>
                <div className="font-display text-lg font-bold" style={{ color: p.color }}>{cop(p.monthlyPrice)}</div>
              </div>
              <p className="mt-1 text-xs text-ink-soft">{p.description}</p>
              <ul className="mt-2 space-y-0.5 text-xs text-ink-soft">
                {p.includes.map((i, idx) => <li key={idx}>• {i.qty}× {db.services.find((s) => s.id === i.serviceId)?.name ?? "?"}</li>)}
                {p.perks.slice(0, 2).map((perk, idx) => <li key={idx} className="opacity-70">• {perk}</li>)}
              </ul>
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="outline" className="h-8 border-ink/20" onClick={() => setEditing(p)}><Pencil className="mr-1 h-3.5 w-3.5" /> Editar</Button>
                <Button size="sm" variant="outline" className="h-8 border-ink/20" onClick={() => mutateDB((d) => { const x = d.membershipPlans.find((y) => y.id === p.id); if (x) { x.active = !x.active; x.updatedAt = new Date().toISOString(); } })}>
                  {p.active ? "Pausar" : "Activar"}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* socios */}
      <div>
        <h3 className="mb-3 font-display text-lg font-bold">Socios</h3>
        {memberships.length === 0 ? (
          <EmptyState title="Sin membresías" sub="Los clientes activan su plan desde la app; aparecerán aquí." />
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-ink/10 bg-ivory">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ink/10 text-left text-xs text-ink-soft">
                  <th className="p-3 font-semibold">Cliente</th>
                  <th className="p-3 font-semibold">Plan</th>
                  <th className="p-3 font-semibold">Valor</th>
                  <th className="p-3 font-semibold">Usos</th>
                  <th className="p-3 font-semibold">Renueva</th>
                  <th className="p-3 font-semibold">Estado</th>
                  <th className="p-3 font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {memberships.map((m) => {
                  const c = db.clients.find((x) => x.id === m.clientId);
                  const uses = m.includes.reduce((s, i) => s + i.used, 0);
                  const total = m.includes.reduce((s, i) => s + i.qty, 0);
                  return (
                    <tr key={m.id} className="border-b border-ink/5 last:border-0">
                      <td className="p-3 font-medium">{c ? `${c.firstName} ${c.lastName}`.trim() || c.phone : "?"}</td>
                      <td className="p-3">{m.planName}</td>
                      <td className="p-3">{cop(m.monthlyPrice)}</td>
                      <td className="p-3 text-xs">{uses}/{total} usados</td>
                      <td className="p-3 text-xs">{fmtDateMedium(new Date(m.renewsAt))}</td>
                      <td className="p-3"><Chip className={m.status === "ACTIVE" ? "border-good/40 text-good" : m.status === "PAUSED" ? "border-ink/20 text-ink-soft" : "border-melo/40 text-melo-dark"}>{m.status === "ACTIVE" ? "Activa" : m.status === "PAUSED" ? "Pausada" : "Cancelada"}</Chip></td>
                      <td className="p-3">
                        <div className="flex gap-1.5">
                          {m.status !== "ACTIVE" ? (
                            <Button size="sm" variant="outline" className="h-7 border-good/40 text-good text-xs" onClick={() => setMembershipStatus(m.id, "ACTIVE")}>Reactivar</Button>
                          ) : (
                            <Button size="sm" variant="outline" className="h-7 border-ink/20 text-xs" onClick={() => setMembershipStatus(m.id, "PAUSED")}>Pausar</Button>
                          )}
                          <Button size="sm" variant="outline" className="h-7 border-melo/40 text-melo-dark text-xs" onClick={() => setMembershipStatus(m.id, "CANCELLED")}>Cancelar</Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-ink-soft">
          ⚠️ Financiero: la mensualidad cobrada no es utilidad — son servicios pendientes de ejecutar. El margen real se mide en Reportes al ejecutar los servicios.
        </p>
      </div>

      {editing ? <PlanDialog plan={editing} onSave={savePlan} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function PlanDialog({ plan, onSave, onClose }: { plan: MembershipPlan; onSave: (p: MembershipPlan) => void; onClose: () => void }) {
  const [p, setP] = useState<MembershipPlan>(plan);
  const db = getDB();
  const [perkInput, setPerkInput] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>{p.name ? `Editar plan «${p.name}»` : "Nuevo plan"}</DialogTitle></DialogHeader>
        <div className="max-h-[70vh] space-y-3 overflow-y-auto pr-1 nice-scrollbar">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2"><Label>Nombre *</Label><Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} placeholder="VIP / Royal / Black…" /></div>
            <div className="grid gap-2"><Label>Precio mensual *</Label><Input type="number" min={0} value={p.monthlyPrice} onChange={(e) => setP({ ...p, monthlyPrice: Math.max(0, Number(e.target.value) || 0) })} /></div>
          </div>
          <div className="grid gap-2"><Label>Descripción</Label><Input value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></div>
          <div className="grid gap-2">
            <Label>Servicios incluidos al mes</Label>
            {db.services.filter((s) => s.active).map((s) => {
              const qty = p.includes.find((i) => i.serviceId === s.id)?.qty ?? 0;
              return (
                <div key={s.id} className="flex items-center justify-between rounded-xl border border-ink/10 px-3 py-2">
                  <span className="text-sm">{s.name}</span>
                  <Input type="number" min={0} max={30} className="h-8 w-20" value={qty}
                    onChange={(e) => {
                      const v = Math.max(0, Math.min(30, Number(e.target.value) || 0));
                      setP({ ...p, includes: v === 0 ? p.includes.filter((i) => i.serviceId !== s.id) : [...p.includes.filter((i) => i.serviceId !== s.id), { serviceId: s.id, qty: v }] });
                    }} />
                </div>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2"><Label>Descuento en servicios (%)</Label><Input type="number" min={0} max={100} value={p.memberDiscountPct} onChange={(e) => setP({ ...p, memberDiscountPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} /></div>
            <div className="grid gap-2"><Label>Descuento en vitrina (%)</Label><Input type="number" min={0} max={100} value={p.shopDiscountPct} onChange={(e) => setP({ ...p, shopDiscountPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} /></div>
          </div>
          <div className="grid gap-2">
            <Label>Beneficios (perks)</Label>
            {p.perks.map((perk, i) => (
              <div key={i} className="flex gap-2">
                <Input value={perk} onChange={(e) => setP({ ...p, perks: p.perks.map((x, j) => j === i ? e.target.value : x) })} />
                <Button variant="ghost" size="icon" className="text-melo-dark" onClick={() => setP({ ...p, perks: p.perks.filter((_, j) => j !== i) })}><X className="h-4 w-4" /></Button>
              </div>
            ))}
            <div className="flex gap-2">
              <Input value={perkInput} onChange={(e) => setPerkInput(e.target.value)} placeholder="Ej: mini producto de regalo" />
              <Button variant="outline" onClick={() => { if (perkInput.trim()) { setP({ ...p, perks: [...p.perks, perkInput.trim()] }); setPerkInput(""); } }}><Plus className="h-4 w-4" /></Button>
            </div>
          </div>
          <div className="grid gap-2"><Label>Condiciones</Label><Textarea value={p.terms} onChange={(e) => setP({ ...p, terms: e.target.value })} rows={2} /></div>
          <div className="flex items-center gap-2"><Switch checked={p.active} onCheckedChange={(c) => setP({ ...p, active: c })} id="plan-active" /><Label htmlFor="plan-active">Activo</Label></div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button className="bg-ink text-ivory hover:bg-ink/80" disabled={!p.name.trim()} onClick={() => onSave(p)}>Guardar plan</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================ VITRINA DE PRODUCTOS
export function ProductsView() {
  const tick = useTick();
  const db = getDB();
  const products = db.products;
  const [editing, setEditing] = useState<Product | null>(null);
  const inventoryValue = products.reduce((s, p) => s + p.cost * p.stock, 0);
  const potentialMargin = products.reduce((s, p) => s + (p.price - p.cost) * p.stock, 0);

  function saveProduct(p: Product) {
    const now = new Date().toISOString(); // sello de edición: SIN esto el merge descarta el cambio
    mutateDB((d) => {
      const i = d.products.findIndex((x) => x.id === p.id);
      if (i >= 0) d.products[i] = { ...p, updatedAt: now };
      else d.products.push({ ...p, updatedAt: now });
    });
    // 2.6: el audit recibe una copia SIN foto — la foto ya viaja en el
    // producto; duplicarla en el audit infló el estado a 6.4MB (vitrina
    // rota en móviles). El audit registra QUÉ cambió, no repite el peso.
    audit("PRODUCT", p.id, "UPDATE", "Panel", null, { ...p, photo: p.photo ? "[foto]" : null });
    setEditing(null);
  }

  return (
    <div>
      <SectionTitle title="Vitrina de productos" sub="Catálogo con inventario, costos y margen. Los socios ven los descuentos aplicables." />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-ink/10 bg-ivory p-4"><div className="text-xs text-ink-soft">Productos activos</div><div className="font-display text-2xl font-bold">{products.filter((p) => p.active).length}</div></div>
        <div className="rounded-2xl border border-ink/10 bg-ivory p-4"><div className="text-xs text-ink-soft">Valor inventario (costo)</div><div className="font-display text-2xl font-bold">{cop(inventoryValue)}</div></div>
        <div className="rounded-2xl border border-ink/10 bg-ivory p-4"><div className="text-xs text-ink-soft">Margen potencial</div><div className="font-display text-2xl font-bold text-brass-dark">{cop(potentialMargin)}</div></div>
      </div>
      <div className="mb-3 flex justify-end">
        <Button size="sm" className="bg-ink text-ivory hover:bg-ink/80" onClick={() => setEditing({
          id: cuid("prd"), name: "", brand: "", description: "", photo: null, price: 25000, cost: 15000, stock: 5, memberOnly: false, active: true,
        })}><Plus className="mr-1 h-4 w-4" /> Nuevo producto</Button>
      </div>

      {products.length === 0 ? (
        <EmptyState title="Vitrina vacía" sub="Agrega productos para que los clientes los vean en su app." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {products.map((p, i) => (
            <div key={p.id} style={{ "--i": i } as React.CSSProperties} className={cn("melo-pop melo-lift rounded-2xl border border-ink/10 bg-ivory p-4 shadow-sm", !p.active && "opacity-60")}>
              <div className="flex gap-3">
                {p.photo ? <img src={p.photo} alt={p.name} className="h-20 w-20 rounded-xl object-cover" />
                  : <div className="flex h-20 w-20 items-center justify-center rounded-xl bg-cream"><Package className="h-7 w-7 text-ink/20" /></div>}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-display text-sm font-bold">{p.name}</span>
                    {p.memberOnly ? <Chip className="border-brass/40 text-brass-dark text-[10px]">Socios</Chip> : null}
                  </div>
                  <div className="text-xs text-ink-soft">{p.brand}</div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="font-display text-base font-bold text-brass-dark">{cop(p.price)}</span>
                    <span className="text-[10px] text-ink-soft">costo {cop(p.cost)} · margen {cop(p.price - p.cost)}</span>
                  </div>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <Chip className={p.stock > 3 ? "border-good/40 text-good" : "border-melo/40 text-melo-dark"}><TrendingUp className="h-3 w-3" /> stock {p.stock}</Chip>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" className="h-8 border-ink/20" onClick={() => setEditing(p)}><Pencil className="h-3.5 w-3.5" /></Button>
                  <Button size="sm" variant="outline" className="h-8 border-ink/20" onClick={() => mutateDB((d) => { const x = d.products.find((y) => y.id === p.id); if (x) { x.active = !x.active; x.updatedAt = new Date().toISOString(); } })}>
                    {p.active ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {editing ? <ProductDialog product={editing} onSave={saveProduct} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function ProductDialog({ product, onSave, onClose }: { product: Product; onSave: (p: Product) => void; onClose: () => void }) {
  const [p, setP] = useState<Product>(product);
  const [photo, setPhoto] = useState<string | null>(product.photo);
  const [gallery, setGallery] = useState<string[]>(product.photos || []); // 2.8: fotos extra
  const [details, setDetails] = useState<string>(product.details || ""); // 2.8: detalles de la ficha

  /** Comprime y devuelve dataURL (máx 640px JPEG .7) — mismo fix del estado. */
  const compressImage = (f: File, cb: (dataUrl: string) => void) => {
    const r = new FileReader();
    r.onload = () => {
      const src = String(r.result);
      const img = new Image();
      img.onload = () => {
        const max = 640;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) { cb(src); return; }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        cb(canvas.toDataURL("image/jpeg", 0.7));
      };
      img.onerror = () => cb(src);
      img.src = src;
    };
    r.readAsDataURL(f);
  };

  function build(): Product {
    return { ...p, photos: gallery.length ? gallery : undefined, details: details.trim() ? details : undefined };
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-lg">
        <DialogHeader><DialogTitle>{p.name ? `Editar «${p.name}»` : "Nuevo producto"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2"><Label>Nombre *</Label><Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></div>
            <div className="grid gap-2"><Label>Marca</Label><Input value={p.brand} onChange={(e) => setP({ ...p, brand: e.target.value })} /></div>
          </div>
          <div className="grid gap-2"><Label>Descripción (se muestra completa en la ficha)</Label><Textarea rows={3} value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></div>
          <div className="grid gap-2"><Label>Detalles de la ficha (presentación, contenido, tamaño…)</Label><Textarea rows={3} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Ej: Presentación 150 ml. Uso diario, no engrasa. Ideal para barba corta." /></div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-2"><Label>Precio</Label><Input type="number" min={0} value={p.price} onChange={(e) => setP({ ...p, price: Math.max(0, Number(e.target.value) || 0) })} /></div>
            <div className="grid gap-2"><Label>Costo</Label><Input type="number" min={0} value={p.cost} onChange={(e) => setP({ ...p, cost: Math.max(0, Number(e.target.value) || 0) })} /></div>
            <div className="grid gap-2"><Label>Stock</Label><Input type="number" min={0} value={p.stock} onChange={(e) => setP({ ...p, stock: Math.max(0, Math.round(Number(e.target.value) || 0)) })} /></div>
          </div>
          <div className="grid gap-2">
            <Label>Foto de portada</Label>
            <div className="flex items-center gap-3">
              {photo ? <img src={photo} alt="" className="h-16 w-16 rounded-xl object-cover" /> : null}
              <label className="cursor-pointer rounded-xl border border-dashed border-ink/20 px-3 py-2 text-xs text-ink-soft hover:bg-cream">
                <ImageIcon className="mr-1 inline h-3.5 w-3.5" /> Subir portada
                <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  compressImage(f, (v) => { setPhoto(v); setP({ ...p, photo: v }); });
                }} />
              </label>
              {photo ? <Button size="sm" variant="outline" className="h-8 border-ink/20" onClick={() => { setPhoto(null); setP({ ...p, photo: null }); }}><Trash2 className="h-3.5 w-3.5" /></Button> : null}
            </div>
          </div>

          {/* 2.8 — GALERÍA del producto: fotos extra para el carrusel de la
              ficha pública. Todo se edita aquí y se muestra en la vitrina. */}
          <div className="grid gap-2">
            <Label>Galería de fotos (carrusel de la ficha)</Label>
            {gallery.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {gallery.map((g, i) => (
                  <div key={i} className="group relative">
                    <img src={g} alt={`Foto ${i + 1}`} className="h-16 w-16 rounded-xl object-cover" />
                    <button type="button" onClick={() => setGallery((g2) => g2.filter((_, j) => j !== i))}
                      className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-ink text-ivory shadow transition hover:bg-melo"
                      aria-label={`Quitar foto ${i + 1}`}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <label className="cursor-pointer rounded-xl border border-dashed border-ink/20 px-3 py-2 text-xs text-ink-soft hover:bg-cream">
              <Images className="mr-1 inline h-3.5 w-3.5" /> Agregar foto a la galería
              <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => {
                const fs = Array.from(e.target.files || []);
                if (!fs.length) return;
                let pending = fs.length;
                const acc: string[] = [];
                fs.forEach((f) => compressImage(f, (v) => {
                  acc.push(v);
                  if (--pending === 0) setGallery((g) => [...g, ...acc].slice(0, 12));
                }));
              }} />
            </label>
            <p className="text-[11px] text-ink-soft">Hasta 12 fotos. La portada va primero; con una sola foto adicional la ficha muestra carrusel con flechas y puntos.</p>
          </div>

          <div className="flex items-center gap-2"><Switch checked={p.memberOnly} onCheckedChange={(c) => setP({ ...p, memberOnly: c })} id="prd-member" /><Label htmlFor="prd-member">Exclusivo para socios</Label></div>
          <div className="flex items-center gap-2"><Switch checked={p.active} onCheckedChange={(c) => setP({ ...p, active: c })} id="prd-active" /><Label htmlFor="prd-active">Activo</Label></div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button className="bg-ink text-ivory hover:bg-ink/80" disabled={!p.name.trim()} onClick={() => onSave(build())}>Guardar</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================ PROMOCIONES (carrusel de la app)
export function PromosView() {
  const tick = useTick();
  const db = getDB();
  const promos = [...db.promos].filter((p) => !p.removedAt).sort((a, b) => a.order - b.order); // las borradas (tombstone) no se muestran ni se editan
  const [editing, setEditing] = useState<Promo | null>(null);

  function savePromo(p: Promo) {
    const now = new Date().toISOString(); // sello de edición: SIN esto el merge descarta el cambio
    mutateDB((d) => {
      const i = d.promos.findIndex((x) => x.id === p.id);
      if (i >= 0) d.promos[i] = { ...p, updatedAt: now };
      else d.promos.push({ ...p, updatedAt: now });
    });
    audit("PROMO", p.id, "UPDATE", "Panel", null, p);
    setEditing(null);
  }

  return (
    <div>
      <SectionTitle title="Promociones de la app" sub="Hasta 3 promociones activas se muestran en el carrusel de inicio de la app del cliente. Ordena su aparición." />
      <div className="mb-3 flex justify-end">
        <Button size="sm" className="bg-ink text-ivory hover:bg-ink/80" onClick={() => setEditing({
          id: cuid("prm"), title: "", subtitle: "", mediaMode: "IMAGE", mediaSrc: null, link: null,
          startsAt: null, endsAt: null, order: promos.length + 1, active: true,
        })}><Plus className="mr-1 h-4 w-4" /> Nueva promoción</Button>
      </div>
      {promos.length === 0 ? (
        <EmptyState title="Sin promociones" sub="Crea contenido para el carrusel de la app: fotos, videos y fechas de publicación." />
      ) : (
        <div className="space-y-3">
          {promos.map((p, i) => (
            <div key={p.id} className={cn("flex flex-wrap items-center gap-4 rounded-2xl border border-ink/10 bg-ivory p-4 shadow-sm", !p.active && "opacity-60")}>
              <div className="flex flex-col gap-1">
                <span className="text-[10px] uppercase text-ink-soft">Orden</span>
                <div className="flex items-center gap-1">
                  {i > 0 ? <Button size="icon" variant="outline" className="h-7 w-7 border-ink/20" onClick={() => mutateDB((d) => { const now = new Date().toISOString(); const x = d.promos.find((y) => y.id === p.id); const prev = [...d.promos].sort((a, b) => a.order - b.order)[i - 1]; if (x) { x.order--; x.updatedAt = now; } if (prev) { prev.order++; prev.updatedAt = now; } })}><X className="hidden" /><span className="text-xs">↑</span></Button> : null}
                  <Chip>{p.order}</Chip>
                  {i < promos.length - 1 ? <Button size="icon" variant="outline" className="h-7 w-7 border-ink/20" onClick={() => mutateDB((d) => { const now = new Date().toISOString(); const x = d.promos.find((y) => y.id === p.id); const next = [...d.promos].sort((a, b) => a.order - b.order)[i + 1]; if (x) { x.order++; x.updatedAt = now; } if (next) { next.order--; next.updatedAt = now; } })}><span className="text-xs">↓</span></Button> : null}
                </div>
              </div>
              {p.mediaSrc ? (
                p.mediaMode === "VIDEO" ? <video src={p.mediaSrc} className="h-16 w-28 rounded-lg object-cover" muted /> : <img src={p.mediaSrc} alt="" className="h-16 w-28 rounded-lg object-cover" />
              ) : <div className="flex h-16 w-28 items-center justify-center rounded-lg bg-cream"><ImageIcon className="h-5 w-5 text-ink/20" /></div>}
              <div className="min-w-0 flex-1">
                <div className="font-display text-base font-bold">{p.title || "(sin título)"}</div>
                <div className="truncate text-xs text-ink-soft">{p.subtitle}</div>
                <div className="mt-1 flex flex-wrap gap-1.5 text-[10px]">
                  <Chip className={p.active ? "border-good/40 text-good" : "border-ink/20 text-ink-soft"}>{p.active ? "Activa" : "Pausada"}</Chip>
                  {p.startsAt ? <Chip>desde {p.startsAt}</Chip> : null}
                  {p.endsAt ? <Chip>hasta {p.endsAt}</Chip> : null}
                </div>
              </div>
              <div className="flex gap-1.5">
                <Button size="sm" variant="outline" className="h-8 border-ink/20" onClick={() => setEditing(p)}><Pencil className="mr-1 h-3.5 w-3.5" /> Editar</Button>
                <Button size="sm" variant="outline" className="h-8 border-ink/20" onClick={() => mutateDB((d) => { const x = d.promos.find((y) => y.id === p.id); if (x) { x.active = !x.active; x.updatedAt = new Date().toISOString(); } })}>{p.active ? "Pausar" : "Activar"}</Button>
                <Button size="sm" variant="outline" className="h-8 border-melo/40 text-melo-dark" onClick={() => { if (confirm(`¿Eliminar la promoción «${p.title}»?`)) mutateDB((d) => { const dead = new Date().toISOString(); d.promos = d.promos.filter((y) => y.id !== p.id); // tombstone: sin esto la unión por id del servidor RESUCITA la promo borrada
                  d.promos.push({ id: p.id, title: "", subtitle: "", mediaMode: "IMAGE", mediaSrc: null, link: null, startsAt: null, endsAt: null, order: p.order, active: false, updatedAt: dead, removedAt: dead });
                }); }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="mt-4 rounded-xl bg-brass/10 px-4 py-3 text-xs text-brass-dark">
        En la app se muestran máximo 3 promociones activas (por orden). Las fechas de publicación controlan cuándo aparecen.
      </div>
      {editing ? <PromoDialog promo={editing} onSave={savePromo} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function PromoDialog({ promo, onSave, onClose }: { promo: Promo; onSave: (p: Promo) => void; onClose: () => void }) {
  const [p, setP] = useState<Promo>(promo);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{p.title ? `Editar «${p.title}»` : "Nueva promoción"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-2"><Label>Título *</Label><Input value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} placeholder="Corte + barba por $60.000" /></div>
          <div className="grid gap-2"><Label>Subtítulo</Label><Input value={p.subtitle} onChange={(e) => setP({ ...p, subtitle: e.target.value })} placeholder="Solo este mes" /></div>
          <div className="grid gap-2">
            <Label>Contenido</Label>
            <div className="flex items-center gap-3">
              {p.mediaSrc ? (p.mediaMode === "VIDEO" ? <video src={p.mediaSrc} className="h-16 w-28 rounded-lg object-cover" muted /> : <img src={p.mediaSrc} alt="" className="h-16 w-28 rounded-lg object-cover" />) : null}
              <label className="cursor-pointer rounded-xl border border-dashed border-ink/20 px-3 py-2 text-xs text-ink-soft hover:bg-cream">
                <ImageIcon className="mr-1 inline h-3.5 w-3.5" /> Imagen
                <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                  const f = e.target.files?.[0]; if (!f) return;
                  const r = new FileReader(); r.onload = () => setP({ ...p, mediaSrc: String(r.result), mediaMode: "IMAGE" }); r.readAsDataURL(f);
                }} />
              </label>
              <label className="cursor-pointer rounded-xl border border-dashed border-ink/20 px-3 py-2 text-xs text-ink-soft hover:bg-cream">
                <Video className="mr-1 inline h-3.5 w-3.5" /> Video
                <input type="file" accept="video/*" className="hidden" onChange={(e) => {
                  const f = e.target.files?.[0]; if (!f) return;
                  const r = new FileReader(); r.onload = () => setP({ ...p, mediaSrc: String(r.result), mediaMode: "VIDEO" }); r.readAsDataURL(f);
                }} />
              </label>
            </div>
          </div>
          <div className="grid gap-2"><Label>Link (opcional)</Label><Input value={p.link ?? ""} onChange={(e) => setP({ ...p, link: e.target.value || null })} placeholder="reservar, membresías…" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2"><Label>Publicar desde</Label><Input type="date" value={p.startsAt ?? ""} onChange={(e) => setP({ ...p, startsAt: e.target.value || null })} /></div>
            <div className="grid gap-2"><Label>Hasta</Label><Input type="date" value={p.endsAt ?? ""} onChange={(e) => setP({ ...p, endsAt: e.target.value || null })} /></div>
          </div>
          <div className="flex items-center gap-2"><Switch checked={p.active} onCheckedChange={(c) => setP({ ...p, active: c })} id="prm-active" /><Label htmlFor="prm-active">Activa</Label></div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button className="bg-ink text-ivory hover:bg-ink/80" disabled={!p.title.trim()} onClick={() => onSave(p)}>Guardar</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================ MARKETING (CAMPAÑAS)
export function MarketingView() {
  const tick = useTick();
  const db = getDB();
  const campaigns = [...db.campaigns].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  /** Segmento → clientes objetivo (misma lógica que evalúa la app). */
  function segmentClients(seg: Campaign["segment"], param: number): Client[] {
    const clients = db.clients;
    const now = Date.now();
    switch (seg) {
      case "ALL": return clients;
      case "NEW": return clients.filter((c) => now - new Date(c.createdAt).getTime() < 30 * 86400000);
      case "RECURRENT": return clients.filter((c) => c.visitsCount >= 2);
      case "INACTIVE": return clients.filter((c) => c.lastVisitAt ? now - new Date(c.lastVisitAt).getTime() > 45 * 86400000 : c.visitsCount === 0 && now - new Date(c.createdAt).getTime() > 30 * 86400000);
      case "VISITS_N": return clients.filter((c) => c.visitsCount >= param);
      case "NO_MEMBERSHIP": return clients.filter((c) => !db.memberships.some((m) => m.clientId === c.id && m.status === "ACTIVE"));
      case "MEMBERS_ACTIVE": return clients.filter((c) => db.memberships.some((m) => m.clientId === c.id && m.status === "ACTIVE"));
      case "MEMBERS_EXPIRING": return clients.filter((c) => {
        const m = db.memberships.find((x) => x.clientId === c.id && x.status === "ACTIVE");
        return m ? new Date(m.renewsAt).getTime() - now < 7 * 86400000 : false;
      });
      case "REWARD_UNLOCKED": return clients.filter((c) => c.rewardsAvailable.some((r) => !r.usedAt));
    }
  }

  function send(c: Campaign) {
    const targets = segmentClients(c.segment, c.segmentParam);
    mutateDB((d) => {
      for (const t of targets) {
        d.notifications.push({
          id: cuid("ntf"), type: "campaign", title: c.title, message: c.body,
          userId: `CLIENT:${t.id}`, read: false, createdAt: new Date().toISOString(),
        });
      }
      const x = d.campaigns.find((y) => y.id === c.id);
      if (x) { x.sentAt = new Date().toISOString(); x.sentCount = targets.length; }
    });
    audit("CAMPAIGN", c.id, "SEND", "Panel", null, { targets: targets.length });
  }

  return (
    <div>
      <SectionTitle title="Marketing y campañas" sub="Mensajes segmentados a los clientes: llegan como notificación interna en su app (push donde el navegador lo permita)." />
      <NewCampaignCard onCreated={() => undefined} segmentClients={(s, p) => segmentClients(s, p).length} />

      {campaigns.length === 0 ? (
        <EmptyState title="Sin campañas" sub="Crea tu primera campaña segmentada arriba." />
      ) : (
        <div className="mt-5 space-y-3">
          {campaigns.map((c) => (
            <div key={c.id} className="rounded-2xl border border-ink/10 bg-ivory p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Megaphone className="h-4 w-4 text-brass-dark" />
                  <span className="font-display text-base font-bold">{c.name}</span>
                  <Chip className="border-brass/40 text-brass-dark text-[10px]">{segmentLabel(c.segment, c.segmentParam)}</Chip>
                </div>
                <div className="flex items-center gap-2">
                  {c.sentAt ? (
                    <Chip className="border-good/40 text-good text-[10px]"><Send className="h-3 w-3" /> {c.sentCount} enviadas · {fmtDateMedium(new Date(c.sentAt))}</Chip>
                  ) : (
                    <Button size="sm" className="h-8 bg-ink text-ivory hover:bg-ink/80" onClick={() => send(c)}>
                      <Send className="mr-1 h-3.5 w-3.5" /> Enviar ahora
                    </Button>
                  )}
                </div>
              </div>
              <div className="mt-2 rounded-xl bg-cream px-3 py-2">
                <div className="text-sm font-semibold">{c.title}</div>
                <div className="text-xs text-ink-soft">{c.body}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function segmentLabel(seg: Campaign["segment"], param: number): string {
  const map: Record<Campaign["segment"], string> = {
    ALL: "Todos los clientes", NEW: "Clientes nuevos (30 días)", RECURRENT: "Recurrentes (2+ visitas)",
    INACTIVE: "Inactivos (45 días)", VISITS_N: `${param}+ visitas`, NO_MEMBERSHIP: "Sin membresía",
    MEMBERS_ACTIVE: "Socios activos", MEMBERS_EXPIRING: "Por vencer (7 días)", REWARD_UNLOCKED: "Con recompensa pendiente",
  };
  return map[seg];
}

function NewCampaignCard({ onCreated, segmentClients }: { onCreated: () => void; segmentClients: (s: Campaign["segment"], p: number) => number }) {
  const [seg, setSeg] = useState<Campaign["segment"]>("ALL");
  const [param, setParam] = useState(5);
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [ok, setOk] = useState(false);

  function create() {
    if (!name.trim() || !title.trim()) return;
    mutateDB((d) => {
      d.campaigns.push({
        id: cuid("cmp"), name: name.trim(), segment: seg, segmentParam: param,
        title: title.trim(), body: body.trim(), createdAt: new Date().toISOString(), sentAt: null, sentCount: 0,
      });
    });
    setOk(true);
    setTimeout(() => { setOk(false); setName(""); setTitle(""); setBody(""); onCreated(); }, 1200);
  }

  return (
    <div className="rounded-2xl border border-ink/10 bg-ivory p-4 shadow-sm">
      <div className="font-display text-base font-bold">Nueva campaña</div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="grid gap-2">
          <Label>Nombre interno *</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Reactivación noviembre" />
        </div>
        <div className="grid gap-2">
          <Label>Segmento</Label>
          <Select value={seg} onValueChange={(v) => setSeg(v as Campaign["segment"])}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Todos</SelectItem>
              <SelectItem value="NEW">Nuevos (30 días)</SelectItem>
              <SelectItem value="RECURRENT">Recurrentes</SelectItem>
              <SelectItem value="INACTIVE">Inactivos</SelectItem>
              <SelectItem value="VISITS_N">N+ visitas</SelectItem>
              <SelectItem value="NO_MEMBERSHIP">Sin membresía</SelectItem>
              <SelectItem value="MEMBERS_ACTIVE">Socios activos</SelectItem>
              <SelectItem value="MEMBERS_EXPIRING">Por vencer</SelectItem>
              <SelectItem value="REWARD_UNLOCKED">Recompensa pendiente</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {seg === "VISITS_N" ? (
          <div className="grid gap-2"><Label>Visitas mínimas</Label><Input type="number" min={1} value={param} onChange={(e) => setParam(Math.max(1, Number(e.target.value) || 1))} /></div>
        ) : null}
        <div className="grid gap-2"><Label>Título de la notificación *</Label><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="¡Te extrañamos!" /></div>
        <div className="grid gap-2 md:col-span-2"><Label>Mensaje</Label><Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={2} placeholder="Vuelve este mes y estrena corte con 15% de descuento…" /></div>
      </div>
      <div className="mt-3 flex items-center justify-between">
        <span className="text-xs text-ink-soft">Llegará a <b>{segmentClients(seg, param)}</b> cliente(s)</span>
        <Button className="bg-ink text-ivory hover:bg-ink/80" disabled={!name.trim() || !title.trim()} onClick={create}>
          {ok ? "Creada ✓" : "Crear campaña"}
        </Button>
      </div>
    </div>
  );
}
