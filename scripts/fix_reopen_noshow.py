#!/usr/bin/env python3
"""2.4 — REABRIR UNA AUSENCIA (el caso del barbero olvidadizo).

Escenario real del dueño: el barbero hizo el servicio pero NO lo procesó en
la plataforma. La auto-anulación (30 min de gracia) marcó la cita NO_SHOW y
el motor la bloqueaba para siempre: "La cita ya está cancelada o marcada
como ausencia" — sin botones en la UI, sin completar, sin comisión, sin
cobro. La visita de verdad quedaba enterrada.

Arreglos de raíz:
1. changeStatus (motor): desde NO_SHOW se permite REABRIR a IN_ATTENTION —
   "el cliente sí llegó". Se limpia el cancelReason (la anulación era un
   malentendido, no un hecho) y se reactiva el flujo normal. NO_SHOW →
   cualquier otro destino sigue siendo error, igual que CANCELLED.
2. AgendaView: para ausencias se muestra el bloque "El cliente sí llegó —
   reabrir y procesar" con el botón que la pasa a IN_ATTENTION (y de ahí el
   flujo de siempre: completar + comisión + pago).

Seguridad del flujo tras reabrir:
· El smart tick ya solo auto-anula RESERVED/CONFIRMED vencidas y
  IN_ATTENTION abiertas más del doble de su duración: una cita reabierta
  vence por su endTime original, no al instante.
· registerCompletedVisit cuenta la visita al completarse (dedupe con
  visitCounted) — la ausencia no había sumado nada, no hay doble conteo.
· La unión por id del sync respeta updatedAt: el cambio viaja a todos los
  dispositivos como cualquier edición.
"""
import sys, pathlib

ROOT = pathlib.Path("/home/z/my-project")
def patch(path, pairs):
    p = ROOT / path
    src = p.read_text()
    for old, new in pairs:
        if new in src:
            print(f"  = ya aplicado: {new[:60]}")
            continue
        if old not in src:
            print(f"  ✗ NO ENCONTRADO en {path}: {old[:70]}")
            sys.exit(1)
        src = src.replace(old, new, 1)
        p.write_text(src)
        print(f"  ✓ {path}")

# ── 1. MOTOR: reabrir NO_SHOW ───────────────────────────────────────────────
patch("src/lib/engines/booking.ts", [
    ("""  // 2.3: se cancela desde cualquier estado ACTIVO (reservada, confirmada o en
  // atención) — "siempre que quiera", no solo antes de iniciar el servicio.
  if (appt.status === "CANCELLED" || appt.status === "NO_SHOW" || appt.status === "COMPLETED") {
    if (appt.status === "COMPLETED") fail("Una cita completada no se cancela: edítala o elimínala");
    fail("La cita ya está cancelada o marcada como ausencia");
  }
  const before = { ...appt };

  mutateDB((d) => {
    const a = d.appointments.find((x) => x.id === apptId)!;
    a.status = to;
    if (to === "CANCELLED") a.cancelReason = reason?.trim() || "Sin motivo";
    if (to === "COMPLETED") a.completedAt = new Date().toISOString();
    a.updatedAt = new Date().toISOString(); // sello para sincronizar con otros dispositivos
  });""",
     """  // 2.3: se cancela desde cualquier estado ACTIVO (reservada, confirmada o en
  // atención) — "siempre que quiera", no solo antes de iniciar el servicio.
  if (appt.status === "CANCELLED" || appt.status === "NO_SHOW" || appt.status === "COMPLETED") {
    // 2.4: REABRIR UNA AUSENCIA — el cliente sí llegó y el barbero procesa
    // tarde: desde NO_SHOW se puede volver a IN_ATTENTION (y de ahí el flujo
    // normal: completar, comisión, pago). La anulación era un malentendido,
    // no un hecho; se limpia su motivo. Cualquier otro destino sigue
    // bloqueado, igual que una cita cancelada.
    if (appt.status === "NO_SHOW" && to === "IN_ATTENTION") {
      // permitido: cae al mutateDB de abajo
    } else {
      if (appt.status === "COMPLETED") fail("Una cita completada no se cancela: edítala o elimínala");
      fail("La cita ya está cancelada o marcada como ausencia");
    }
  }
  const before = { ...appt };

  mutateDB((d) => {
    const a = d.appointments.find((x) => x.id === apptId)!;
    a.status = to;
    if (to === "CANCELLED") a.cancelReason = reason?.trim() || "Sin motivo";
    // reabierta la ausencia: el motivo de la anulación automática pierde
    // sentido — era "no inició", pero sí se atendió (aunque sea tarde).
    if (appt.status === "NO_SHOW" && to === "IN_ATTENTION") a.cancelReason = null;
    if (to === "COMPLETED") a.completedAt = new Date().toISOString();
    a.updatedAt = new Date().toISOString(); // sello para sincronizar con otros dispositivos
  });"""),
])

# ── 2. UI: bloque de reapertura para ausencias ──────────────────────────────
patch("src/components/melo/AgendaView.tsx", [
    ("""              {appt.status === "IN_ATTENTION" ? (""",
     """              {appt.status === "NO_SHOW" ? (
                <div className="rounded-xl border border-warn/40 bg-warn/5 p-4">
                  <div className="mb-1 flex items-center gap-2 font-semibold"><Scissors className="h-4 w-4 text-warn" /> El cliente sí llegó</div>
                  <p className="text-xs text-ink-soft">
                    Ausencia marcada {appt.cancelReason ? `(motivo: ${appt.cancelReason})` : ""}. Si el barbero atendió este cliente, reabre la cita y procésala de una vez — cuenta la visita y genera su comisión.
                  </p>
                  <Button
                    disabled={busy}
                    className="mt-3 w-full bg-warn hover:bg-warn/80 text-ivory"
                    onClick={() => act(() => changeStatus(apptId, "IN_ATTENTION", user.name, "Reabierta: el cliente sí llegó"), "Cita reabierta — ya puedes completar el servicio")}
                  >
                    <Scissors className="mr-2 h-4 w-4" /> Reabrir y procesar el servicio
                  </Button>
                </div>
              ) : null}

              {appt.status === "IN_ATTENTION" ? ("""),
])
