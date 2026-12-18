import pathlib

# ============================================================
# 2.10 — El cliente puede EDITAR su cita agendada (cambiar fecha
# u hora) desde su panel. Reutiliza rescheduleAppointment tal cual
# (mismas validaciones: disponibilidad, cruces, bloqueos, sellos,
# auditoría). Solo añade UI: no toca motores ni estructura.
# ============================================================

p = pathlib.Path("src/components/melo/ClientApp.tsx")
src = p.read_text()

# ---------- 1) imports ----------
old = 'import { slotsForService, createAppointment, isBarberDayClosed } from "@/lib/engines/booking";'
new = 'import { slotsForService, createAppointment, isBarberDayClosed, rescheduleAppointment } from "@/lib/engines/booking";'
assert old in src, "anchor import booking"
src = src.replace(old, new, 1)

old = "  getDB, getAdminData, mutateDB, effectiveFooterHours, type SessionUser, type Barber, type Service, type Client, type Product,"
new = "  getDB, getAdminData, mutateDB, effectiveFooterHours, pushNotification, type SessionUser, type Barber, type Service, type Client, type Product, type Appointment,"
assert old in src, "anchor import store"
src = src.replace(old, new, 1)

# ---------- 2) estado en ClientHistory ----------
old = """function ClientHistory({ client, dark }: { client: Client; dark: boolean }) {
  const { appts, visits } = clientHistory(client.id);
  const db = getDB();"""
new = """function ClientHistory({ client, dark }: { client: Client; dark: boolean }) {
  const { appts, visits } = clientHistory(client.id);
  const db = getDB();
  // 2.10 — cita que el cliente está reprogramando (cambiar fecha u hora)
  const [reschedFor, setReschedFor] = useState<Appointment | null>(null);"""
assert old in src, "anchor ClientHistory head"
src = src.replace(old, new, 1)

# ---------- 3) botón "Cambiar fecha u hora" en cada próxima cita ----------
old = """            {upcoming.map((a) => {
              const p = partsInBogota(new Date(a.startTime));
              return (
                <div key={a.id} className={cn("flex items-center justify-between rounded-2xl border p-3.5", card)}>
                  <div>
                    <div className="font-display text-sm font-bold">{DIAS_CORTOS[p.dow]} {p.day} {MESES_CORTOS[p.month - 1]} · {p.hours}:{String(p.minutes).padStart(2, "0")}</div>
                    <div className="text-xs opacity-70">
                      {db.services.find((s) => s.id === a.serviceId)?.name} · {db.barbers.find((b) => b.id === a.barberId)?.name}
                    </div>
                  </div>
                  <span className="rounded-full bg-brass/15 px-2.5 py-1 text-[10px] font-semibold text-brass">
                    {a.status === "IN_ATTENTION" ? "En atención" : a.status === "CONFIRMED" ? "Confirmada" : "Reservada"}
                  </span>
                </div>
              );
            })}"""
new = """            {upcoming.map((a) => {
              const p = partsInBogota(new Date(a.startTime));
              // 2.10 — editable por el cliente: activa (reservada/confirmada)
              // y todavía no comienza. En atención ya no se mueve.
              const editable =
                (a.status === "RESERVED" || a.status === "CONFIRMED") &&
                Date.parse(a.startTime) > Date.now();
              return (
                <div key={a.id} className={cn("flex items-center justify-between gap-2 rounded-2xl border p-3.5", card)}>
                  <div>
                    <div className="font-display text-sm font-bold">{DIAS_CORTOS[p.dow]} {p.day} {MESES_CORTOS[p.month - 1]} · {p.hours}:{String(p.minutes).padStart(2, "0")}</div>
                    <div className="text-xs opacity-70">
                      {db.services.find((s) => s.id === a.serviceId)?.name} · {db.barbers.find((b) => b.id === a.barberId)?.name}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1.5">
                    <span className="rounded-full bg-brass/15 px-2.5 py-1 text-[10px] font-semibold text-brass">
                      {a.status === "IN_ATTENTION" ? "En atención" : a.status === "CONFIRMED" ? "Confirmada" : "Reservada"}
                    </span>
                    {editable ? (
                      <button
                        onClick={() => setReschedFor(a)}
                        className="inline-flex items-center gap-1 rounded-full border border-brass/50 px-2.5 py-1 text-[10px] font-semibold text-brass transition active:scale-95 hover:bg-brass/10"
                        aria-label={`Cambiar fecha u hora de la cita del ${DIAS_CORTOS[p.dow]} ${p.day}`}
                      >
                        <CalendarDays className="h-3 w-3" /> Cambiar fecha u hora
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}"""
assert old in src, "anchor upcoming card"
src = src.replace(old, new, 1)

# ---------- 4) render del modal (antes de MyCutCard) ----------
old = """      <MyCutCard client={client} dark={dark} />"""
new = """      {/* 2.10 — modal para que el cliente cambie fecha u hora de SU cita */}
      {reschedFor ? (
        <RescheduleSheet
          appt={reschedFor}
          client={client}
          dark={dark}
          onClose={() => setReschedFor(null)}
        />
      ) : null}

      <MyCutCard client={client} dark={dark} />"""
assert old in src, "anchor MyCutCard render"
src = src.replace(old, new, 1)

# ---------- 5) componente RescheduleSheet (antes del comentario de MyCutCard) ----------
anchor = "// ============================================================ 2.9 MI ÚLTIMO CORTE (R5)"
comp = '''// ============================================================ 2.10 REPROGRAMAR MI CITA
// El cliente cambia la FECHA o la HORA de una cita ya agendada (mismo
// barbero, mismo servicio). Reutiliza rescheduleAppointment del motor: mismas
// reglas que el dueño (ventanas del barbero, cruces, bloqueos) y queda sellado
// y auditado. Solo citas activas que aún no comienzan.
function RescheduleSheet({ appt, client, dark, onClose }: {
  appt: Appointment; client: Client; dark: boolean; onClose: () => void;
}) {
  const tick = useMeloDB(); // las horas se reevalúan en vivo mientras elige
  const db = getDB();
  const service = db.services.find((s) => s.id === appt.serviceId);
  const barber = db.barbers.find((b) => b.id === appt.barberId);
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";

  const [date, setDate] = useState(dateKeyInBogota(new Date()));
  const [time, setTime] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // días próximos (21): el actual y los 20 siguientes
  const days = useMemo(() => {
    const today = dateKeyInBogota(new Date());
    return Array.from({ length: 21 }, (_, i) => {
      const key = new Date(`${today}T12:00:00-05:00`);
      key.setDate(key.getDate() + i);
      return dateKeyInBogota(key);
    });
  }, []);

  // horas libres para SU barbero y SU servicio ese día (motor del wizard)
  const slots = useMemo(
    () => (service ? slotsForService(getDB(), service.id, date, appt.barberId) : []),
    [service, date, appt.barberId, tick]
  );

  const oldP = partsInBogota(new Date(appt.startTime));

  function confirm() {
    if (!time) return;
    setBusy(true);
    setErr(null);
    try {
      rescheduleAppointment(
        appt.id,
        date,
        time,
        appt.barberId, // mismo barbero: solo cambia fecha u hora
        `Cliente: ${(client.firstName || "").trim()} ${client.lastName || ""}`.trim() || "App cliente",
      );
      // aviso al barbero y al dueño: la cita se movió desde la app
      const cuando = () => {
        const d = new Date(`${date}T12:00:00-05:00`);
        return `${DIAS_CORTOS[(d.getDay() + 6) % 7]} ${d.getDate()} de ${MESES_CORTOS[d.getMonth()]} · ${time}`;
      };
      pushNotification(appt.barberId, "appointment.rescheduled", "📅 Cita reprogramada por el cliente",
        `${appt.code} · ${service?.name ?? "Servicio"} · ${client.firstName || client.phone} ahora es ${cuando()}.`);
      pushNotification("OWNER", "appointment.rescheduled", "📅 Cita reprogramada por el cliente",
        `${appt.code} · ${service?.name ?? "Servicio"} · ${client.firstName || client.phone} · ${barber?.name ?? "Barbero"} ahora es ${cuando()}.`);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo cambiar la cita");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/60 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={cn("max-h-[88vh] w-full max-w-md overflow-y-auto rounded-t-3xl border p-5 sm:rounded-3xl", card)}
        style={{ backgroundColor: dark ? "#1a140e" : undefined }}>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Cambiar fecha u hora</h2>
          <button onClick={onClose} aria-label="Cerrar" className="rounded-full p-1.5 opacity-60 hover:opacity-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        <p className="mb-4 text-xs opacity-70">
          {service?.name} con {barber?.name ?? "tu barbero"} · ahora: {DIAS_CORTOS[oldP.dow]} {oldP.day} de {MESES_CORTOS[oldP.month - 1]}, {oldP.hours}:{String(oldP.minutes).padStart(2, "0")}
        </p>

        {/* día */}
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">Elige el nuevo día</div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {days.map((key) => {
            const d = new Date(`${key}T12:00:00-05:00`);
            const p = partsInBogota(d);
            const db2 = getDB();
            const cerrado = !!db2.blockedDates?.[key];
            const sinAgenda = isBarberDayClosed(db2, appt.barberId, key) ||
              !(db2.availability[appt.barberId] ?? []).some((w) => w.dayOfWeek === p.dow && w.active);
            const bloqueado = cerrado || sinAgenda;
            return (
              <button key={key} disabled={bloqueado}
                onClick={() => { setDate(key); setTime(null); }}
                className={cn("flex w-14 shrink-0 flex-col items-center rounded-2xl border py-2 transition",
                  date === key && !bloqueado ? "border-brass bg-brass/15 ring-1 ring-brass" : card,
                  bloqueado && "cursor-not-allowed opacity-40")}>
                <span className="text-[9px] uppercase opacity-60">{DIAS_CORTOS[p.dow]}</span>
                <span className={cn("font-display text-lg font-bold", bloqueado && "line-through")}>{p.day}</span>
                <span className="text-[9px] opacity-60">{MESES_CORTOS[p.month - 1]}</span>
              </button>
            );
          })}
        </div>

        {/* hora */}
        <div className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wider opacity-60">Elige la nueva hora</div>
        {slots.length === 0 ? (
          <div className={cn("rounded-2xl border border-dashed p-4 text-center text-xs opacity-70", dark ? "border-brass/20" : "border-ink/15")}>
            No hay horas libres ese día con {barber?.name ?? "tu barbero"}. Prueba otro día.
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-2">
            {slots.map((s) => (
              <button key={s.time} onClick={() => setTime(s.time)}
                className={cn("rounded-xl border py-2 text-xs font-semibold transition active:scale-95",
                  time === s.time ? "border-brass bg-brass text-[#15100c]" : card)}>
                {s.time}
              </button>
            ))}
          </div>
        )}

        {err ? <p className="mt-3 rounded-xl bg-melo/10 p-2 text-xs text-melo-dark">{err}</p> : null}

        {time ? (
          <Button disabled={busy} onClick={confirm} className="mt-4 w-full bg-brass text-[#15100c] hover:bg-brass/90">
            {busy ? "Cambiando…" : `Mover mi cita al ${DIAS_CORTOS[(new Date(`${date}T12:00:00-05:00`).getDay() + 6) % 7]} ${partsInBogota(new Date(`${date}T12:00:00-05:00`)).day} · ${time}`}
          </Button>
        ) : null}
        <p className="mt-3 text-center text-[10px] opacity-50">
          Mismo barbero y mismo servicio: solo se mueve el día y la hora. La barbería recibe el aviso al instante.
        </p>
      </div>
    </div>
  );
}

''' + anchor
assert anchor in src, "anchor MyCutCard comment"
src = src.replace(anchor, comp, 1)

p.write_text(src)
print("OK ClientApp: cliente puede reprogramar su cita")
