"use client";
// ============================================================ CALENDARIO DE DISPONIBILIDAD (2.0)
// Vista tipo calendario mensual: cada día muestra puntos con su estado. Al
// tocar un día se abre su edición: bloquear TODO el día o rangos de horas
// (almuerzo, diligencia…), para un barbero o para toda la barbería. El dueño
// controla cualquier barbero desde aquí y desde el panel general; el barbero
// solo su propia disponibilidad. Los bloqueos se reflejan de inmediato en la
// agenda pública de reservas.

import { useEffect, useMemo, useState } from "react";
import { getDB, mutateDB, audit, type SessionUser, type TimeBlock } from "@/lib/store";
import { createTimeBlock, deleteTimeBlock, timeBlocksHit, setBarberDayClosed, isBarberDayClosed } from "@/lib/engines/booking";
import { SectionTitle, Chip } from "@/components/melo/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { pushNow } from "@/lib/sync";
import { dateKeyInBogota, DIAS_CORTOS, MESES_CORTOS } from "@/lib/time";
import { ChevronLeft, ChevronRight, Lock, Unlock, Clock, CalendarX2, Sun, Check } from "lucide-react";

function useTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const h = () => setTick((n) => n + 1);
    window.addEventListener("melo:db-changed", h);
    return () => window.removeEventListener("melo:db-changed", h);
  }, []);
  return tick;
}

function hmOf(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}
function parseHMStr(s: string): number {
  const [h, m] = s.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Meses (viene de dateKey) → grid de 6 semanas alineado por lunes. */
function monthGrid(year: number, month0: number): Array<{ key: string | null }> {
  const first = new Date(Date.UTC(year, month0, 1));
  const dowMon = (first.getUTCDay() + 6) % 7; // lunes=0
  const days: Array<{ key: string | null }> = [];
  for (let i = 0; i < dowMon; i++) days.push({ key: null });
  const dim = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  for (let d = 1; d <= dim; d++) days.push({ key: `${year}-${String(month0 + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}` });
  while (days.length % 7 !== 0) days.push({ key: null });
  return days;
}

export function AvailabilityCalendarView({ user }: { user: SessionUser }) {
  const tick = useTick();
  const db = getDB();
  const isOwner = user.role === "OWNER";
  const todayKey = dateKeyInBogota(new Date());
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month0: d.getMonth() };
  });
  const [dayOpen, setDayOpen] = useState<string | null>(null);
  // barbero cuyo calendario se edita (dueño elige; barbero solo el suyo)
  const [barberScope, setBarberScope] = useState<string>(isOwner ? (db.barbers[0]?.id ?? "") : user.id);
  const barbers = db.barbers.filter((b) => b.active);
  const scopeBarber = barbers.find((b) => b.id === barberScope) ?? barbers[0];

  const grid = useMemo(() => monthGrid(cursor.year, cursor.month0), [cursor]);

  /** Info de un día para pintar el calendario. */
  function dayInfo(key: string) {
    const closed = !!db.blockedDates?.[key]; // cierre de TODA la barbería (solo el dueño)
    const myClosure = isBarberDayClosed(db, barberScope, key); // cierre propio de este barbero
    const blocks = (db.timeBlocks ?? []).filter(
      (tb) => !tb.removedAt && tb.dateKey === key && (tb.barberId === "ALL" || tb.barberId === barberScope)
    );
    // dayOfWeek convención del motor: 0=domingo … 6=sábado (getUTCDay)
    const dow = new Date(`${key}T12:00:00-05:00`).getDay();
    const hasWindows = (db.availability[barberScope] ?? []).some((w) => w.dayOfWeek === dow && w.active);
    const past = key < todayKey;
    return { closed, myClosure, blocks, hasWindows, past };
  }

  return (
    <div>
      <SectionTitle
        title="Calendario de disponibilidad"
        sub="Toca un día para bloquearlo completo o por rangos de horas. Los cambios se reflejan al instante en las reservas del público."
      />

      {/* selector de barbero (solo dueño) */}
      {isOwner ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-ink-soft">Editando el calendario de:</span>
          <Select value={barberScope} onValueChange={setBarberScope}>
            <SelectTrigger className="w-52"><SelectValue /></SelectTrigger>
            <SelectContent>
              {barbers.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Chip className="border-brass/40 text-brass-dark">Desde aquí controlas a cualquier barbero</Chip>
        </div>
      ) : null}

      {/* cabecera del mes */}
      <div className="mb-3 flex items-center justify-between">
        <Button variant="outline" size="icon" aria-label="Mes anterior"
          onClick={() => setCursor((c) => ({ year: c.month0 === 0 ? c.year - 1 : c.year, month0: (c.month0 + 11) % 12 }))}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <div className="font-display text-lg font-bold">
          {MESES_CORTOS[cursor.month0]} {cursor.year} · {scopeBarber?.name ?? "—"}
        </div>
        <Button variant="outline" size="icon" aria-label="Mes siguiente"
          onClick={() => setCursor((c) => ({ year: c.month0 === 11 ? c.year + 1 : c.year, month0: (c.month0 + 1) % 12 }))}>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      {/* grid mensual */}
      <div className="overflow-x-auto">
        <div className="min-w-[340px] rounded-2xl border border-ink/10 bg-ivory p-2">
          <div className="mb-1 grid grid-cols-7 text-center text-[10px] font-semibold uppercase text-ink-soft">
            {["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((d) => <div key={d} className="py-1">{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {grid.map((cell, i) => {
              if (!cell.key) return <div key={i} className="aspect-square rounded-xl bg-cream/50" />;
              const info = dayInfo(cell.key);
              const dayNum = Number(cell.key.slice(8));
              return (
                <button
                  key={cell.key}
                  onClick={() => setDayOpen(cell.key)}
                  className={cn(
                    "relative flex aspect-square flex-col items-center justify-center rounded-xl border text-center transition hover:shadow-md active:scale-95",
                    info.closed
                      ? "border-melo/50 bg-melo/10" // cerrado TODA la barbería
                      : info.myClosure
                        ? "border-red-400/60 bg-red-50" // día cerrado SOLO por este barbero
                        : info.blocks.length > 0
                          ? "border-warn/50 bg-warn/10"
                          : info.hasWindows
                            ? "border-ink/10 bg-white hover:border-brass"
                            : "border-ink/5 bg-cream/60 opacity-70",
                    cell.key === todayKey && "ring-2 ring-brass",
                  )}
                  aria-label={`Día ${dayNum}`}
                >
                  <span className={cn("font-display text-sm font-bold", info.past && "opacity-40")}>{dayNum}</span>
                  {info.closed ? <CalendarX2 className="h-3.5 w-3.5 text-melo-dark" /> : null}
                  {info.myClosure && !info.closed ? <CalendarX2 className="h-3.5 w-3.5 text-red-500" /> : null}
                  {info.blocks.length > 0 ? <Lock className="h-3.5 w-3.5 text-warn" /> : null}
                  {info.blocks.length > 0 ? <span className="text-[9px] text-ink-soft">{info.blocks.length}</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* leyenda */}
      <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-ink-soft">
        <Chip className="border-ink/15">blanco: laborable</Chip>
        <Chip className="border-warn/40 text-warn"><Lock className="h-3 w-3" /> horas bloqueadas</Chip>
        <Chip className="border-melo/40 text-melo-dark"><CalendarX2 className="h-3 w-3" /> día cerrado</Chip>
        <Chip className="border-ink/10 opacity-60">gris: sin horario ese día de semana</Chip>
      </div>

      {/* diálogo de edición del día */}
      {dayOpen ? (
        <DayEditor
          dateKey={dayOpen}
          barberScope={barberScope}
          barberName={scopeBarber?.name ?? ""}
          isOwner={isOwner}
          onClose={() => setDayOpen(null)}
        />
      ) : null}
    </div>
  );
}

// ============================================================ editor de un día
function DayEditor({ dateKey, barberScope, barberName, isOwner, onClose }: {
  dateKey: string; barberScope: string; barberName: string; isOwner: boolean; onClose: () => void;
}) {
  const [, force] = useState(0);
  const db = getDB();
  const blocks = (db.timeBlocks ?? []).filter(
    (tb) => !tb.removedAt && tb.dateKey === dateKey && (tb.barberId === "ALL" || tb.barberId === barberScope)
  );
  const shopClosed = !!db.blockedDates?.[dateKey]; // cierre de toda la barbería
  const myClosure = (() => { // cierre propio VIGENTE (tombstone = abierto)
    const c = db.barberClosures?.[barberScope]?.[dateKey];
    return c && !c.removedAt ? c : null;
  })();
  const [from, setFrom] = useState("13:00");
  const [to, setTo] = useState("14:00");
  const [reason, setReason] = useState("Almuerzo");
  const [scope, setScope] = useState<"SELF" | "ALL">(isOwner ? "SELF" : "SELF");
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [cancelInfo, setCancelInfo] = useState<string | null>(null);

  const d = new Date(`${dateKey}T12:00:00-05:00`);
  const tituloDia = `${DIAS_CORTOS[(d.getDay() + 6) % 7]} ${d.getDate()} de ${MESES_CORTOS[d.getMonth()]}`;

  function addBlock() {
    setErr(null);
    try {
      const s = parseHMStr(from);
      const e = parseHMStr(to);
      const barberId = scope === "ALL" ? "ALL" : barberScope;
      createTimeBlock({ dateKey, startMin: s, endMin: e, barberId, reason, createdBy: isOwner ? "Dueño" : barberName });
      setDone(`Bloqueado ${from}–${to} ${scope === "ALL" ? "para toda la barbería" : `para ${barberName}`}`);
      setTimeout(() => setDone(null), 2200);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "No se pudo bloquear");
    }
  }

  function removeBlock(id: string) {
    try { deleteTimeBlock(id, isOwner ? "Dueño" : barberName); } catch { /* noop */ }
  }

  /** 2.7 — ARREGLO DE RAÍZ: dos acciones EXPLÍCITAS y separadas.
   *  ANTES el botón "Abrir barbería"/"Cerrar día de TODOS" decidía con
   *  `scope` (el selector de ABAJO, para BLOQUES DE HORAS, que inicia en
   *  "SELF"): "Abrir barbería" abría solo el día del BARBERO y la barbería
   *  seguía cerrada para los clientes — el dueño veía verde, el público veía
   *  "cerrada". Ahora cada botón llama a su acción exacta, sin compartir
   *  estado con el selector de bloques. Tras cambiar, el cambio SUBE YA al
   *  servidor (pushNow): los clientes lo ven en su próximo pull (≤12 s o al
   *  volver a primer plano). */
  function toggleShopDay() { // abrir/cerrar TODA la barbería (solo dueño)
    setErr(null);
    setCancelInfo(null);
    try {
      const res = setBarberDayClosed("ALL", dateKey, !shopClosed, "Dueño", "Cerrado por el dueño");
      if (res.cancelled.length > 0) setCancelInfo(`Se cancelaron ${res.cancelled.length} cita(s) de ese día — cada cliente afectado quedó notificado.`);
      setDone(!shopClosed ? "🔴 Barbería cerrada para ese día — ya visible para los clientes" : "🟢 Barbería ABIERTA para ese día — ya visible para los clientes");
      setTimeout(() => setDone(null), 3000);
      void pushNow(); // subir YA: los clientes lo ven al instante
      force((n) => n + 1);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "No se pudo cambiar el día");
    }
  }

  function toggleBarberDay() { // abrir/cerrar el día de ESTE barbero
    setErr(null);
    setCancelInfo(null);
    try {
      const res = setBarberDayClosed(barberScope, dateKey, !myClosure, isOwner ? "Dueño" : barberName, isOwner ? "Cerrado por el dueño" : "Cerrado por el barbero");
      if (res.cancelled.length > 0) setCancelInfo(`Se cancelaron ${res.cancelled.length} cita(s) de ${isOwner ? barberName : "tu agenda"} — cada cliente afectado quedó notificado.`);
      setDone(myClosure ? "🟢 Día del barbero abierto — ya visible para los clientes" : `🔴 Día de ${isOwner ? barberName : "tu agenda"} cerrado — ya visible para los clientes`);
      setTimeout(() => setDone(null), 3000);
      void pushNow(); // subir YA: los clientes lo ven al instante
      force((n) => n + 1);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "No se pudo cambiar el día");
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{tituloDia} · {isOwner ? barberName : "tu agenda"}</DialogTitle>
        </DialogHeader>

        {/* estado del día: dos controles separados —
            · el estado del barbero de este calendario lo abre/cierra él mismo
              (o el dueño): SIEMPRE disponible, aunque la barbería esté cerrada;
            · el cierre de TODA la barbería es exclusivo del dueño. */}
        <div className="space-y-2">
          {isOwner ? (
            <div className={cn("flex items-center justify-between rounded-xl px-3 py-2 text-sm", shopClosed ? "bg-melo/10" : "bg-good/10")}>
              <span>{shopClosed ? "🔴 Barbería cerrada (día completo)" : "🟢 Barbería abierta este día"}</span>
              <Button size="sm" variant="outline" className="h-8 border-good/50 text-good hover:bg-good/10" onClick={toggleShopDay}>
                {shopClosed
                  ? <><Sun className="mr-1 h-3.5 w-3.5" /> Abrir barbería</>
                  : <><CalendarX2 className="mr-1 h-3.5 w-3.5" /> Cerrar barbería</>}
              </Button>
            </div>
          ) : null}
          <div className="flex items-center justify-between rounded-xl bg-cream px-3 py-2 text-sm">
            <span>
              {myClosure ? `🔴 ${isOwner ? barberName : "Tu día"} está cerrado` : `🟢 ${isOwner ? barberName : "Tu día"} laborable`}
              {shopClosed ? <span className="block text-[10px] text-ink-soft">además la barbería está cerrada (solo el dueño la abre)</span> : null}
            </span>
            <Button size="sm" variant="outline" className="h-8" onClick={toggleBarberDay}>
              {myClosure
                ? <><Sun className="mr-1 h-3.5 w-3.5" /> Abrir mi día</>
                : <><CalendarX2 className="mr-1 h-3.5 w-3.5" /> Cerrar mi día completo</>}
            </Button>
          </div>
          {/* un cierre de barbero NO afecta a los demás: se explica aquí */}
          {isOwner && scope !== "ALL" ? (
            <p className="text-[11px] text-ink-soft">
              Este cierre aplica SOLO a {barberName}: los demás barberos siguen atendiendo ese día con sus agendas normales.
            </p>
          ) : null}
          {cancelInfo ? (
            <div className="rounded-xl bg-melo/10 px-3 py-2 text-xs text-melo-dark">{cancelInfo}</div>
          ) : null}
          {err ? <div className="rounded-lg bg-melo/10 p-2 text-xs text-melo-dark">{err}</div> : null}
        </div>

        {/* bloqueos existentes */}
        <div className="mt-3">
          <div className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-ink-soft">Horas bloqueadas</div>
          {blocks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-ink/15 px-3 py-3 text-center text-xs text-ink-soft">
              Ninguna hora bloqueada este día.
            </div>
          ) : (
            <div className="space-y-1.5">
              {blocks.map((tb: TimeBlock) => (
                <div key={tb.id} className="flex items-center justify-between rounded-xl border border-warn/40 bg-warn/5 px-3 py-2 text-sm">
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-warn" />
                    <b className="font-display">{hmOf(tb.startMin)}–{hmOf(tb.endMin)}</b>
                    <span className="text-xs text-ink-soft">{tb.reason}{tb.barberId === "ALL" ? " · toda la barbería" : ""}</span>
                  </div>
                  <Button size="sm" variant="outline" className="h-7 border-ink/20" onClick={() => removeBlock(tb.id)}>
                    <Unlock className="mr-1 h-3 w-3" /> Desbloquear
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* nuevo bloqueo */}
        <div className="mt-4 rounded-xl border border-ink/10 p-3">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-soft">Bloquear horas</div>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label>Desde</Label>
              <Input type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label>Hasta</Label>
              <Input type="time" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
          </div>
          <div className="mt-2 grid gap-1">
            <Label>Motivo</Label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Almuerzo, diligencia…" />
          </div>
          {isOwner ? (
            <div className="mt-2 grid gap-1">
              <Label>Aplica a</Label>
              <Select value={scope} onValueChange={(v) => setScope(v as "SELF" | "ALL")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="SELF">Solo {barberName}</SelectItem>
                  <SelectItem value="ALL">Toda la barbería</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {err ? <div className="mt-2 rounded-lg bg-melo/10 p-2 text-xs text-melo-dark">{err}</div> : null}
          <Button className="mt-3 w-full bg-ink text-ivory hover:bg-ink/80" onClick={addBlock}>
            <Lock className="mr-1 h-4 w-4" /> Bloquear {from}–{to}
          </Button>
          {done ? (
            <div className="mt-2 rounded-lg bg-good/10 p-2 text-center text-xs text-good"><Check className="mr-1 inline h-3.5 w-3.5" />{done}</div>
          ) : null}
        </div>

        <p className="mt-2 text-[11px] text-ink-soft">
          Los bloqueos desaparecen de la agenda pública al instante y ninguna cita puede crearse dentro de esos rangos.
        </p>
      </DialogContent>
    </Dialog>
  );
}
