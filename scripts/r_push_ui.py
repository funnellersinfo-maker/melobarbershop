import pathlib

# ============================================================
# 2.11 — Notificaciones PUSH reales (barra del celular):
#   · Panel del dueño: tarjeta "Avisos push en este celular" en Configuración
#   · App del cliente: tarjeta de activación en su panel de notificaciones
# Solo aditivo: no se toca lógica existente.
# ============================================================

# ---------- 1) SettingsView.tsx (panel del dueño) ----------
p = pathlib.Path("src/components/melo/SettingsView.tsx")
src = p.read_text()

old = 'import { permissionState, playPreviewSound, setupNotificationPersistence, type NotifPermState } from "@/lib/notify-client";'
new = '''import { permissionState, playPreviewSound, setupNotificationPersistence, type NotifPermState } from "@/lib/notify-client";
import { activateDevicePush, deactivateDevicePush, sendTestPush, devicePushState, isIOS, type DevicePushState } from "@/lib/push";'''
assert old in src, "anchor import notify-client"
src = src.replace(old, new, 1)

anchor = "export function SettingsView() {"
comp = '''// ---------- 2.11 avisos push reales en ESTE celular (web push, app cerrada) ----------
function OwnerPushCard() {
  const [st, setSt] = useState<DevicePushState>({ supported: false, permission: "unsupported", active: false });
  const [busy, setBusy] = useState(false);

  useEffect(() => { setSt(devicePushState("OWNER")); }, []);

  async function activar() {
    setBusy(true);
    try {
      const r = await activateDevicePush("OWNER", "OWNER", "Dueño");
      setSt(devicePushState("OWNER"));
      if (r.ok) {
        await sendTestPush("OWNER");
        toast({ title: "Avisos activados", description: "Este celular recibirá las notificaciones de la barbería aunque la app esté cerrada." });
      } else {
        toast({ title: "No se pudo activar", description: r.error, variant: "destructive" });
      }
    } finally { setBusy(false); }
  }

  async function desactivar() {
    setBusy(true);
    try {
      await deactivateDevicePush();
      setSt(devicePushState("OWNER"));
      toast({ title: "Avisos retirados", description: "Este celular ya no recibirá notificaciones push." });
    } finally { setBusy(false); }
  }

  return (
    <SettingsCard icon={<Smartphone className="h-5 w-5" />} title="Avisos push en este celular (con la app cerrada)" desc="Actívalo en CADA dispositivo que uses (celular, tableta…): las reservas, cancelaciones y pagos llegan a la barra de notificaciones aunque la barbería no esté abierta en el navegador.">
      <div className="grid gap-3">
        {!st.supported ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ink/10 bg-cream p-4">
            <ShieldAlert className="h-6 w-6 text-warn" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Este navegador no soporta avisos push</div>
              <div className="text-xs text-ink-soft">Usa Chrome o Safari actualizado. En computador también funcionan.</div>
            </div>
          </div>
        ) : (
          <div className={cn(
            "flex flex-wrap items-center gap-3 rounded-xl border p-4",
            st.active ? "border-good/40 bg-good/5" : st.permission === "denied" ? "border-melo/40 bg-melo/10" : "border-warn/40 bg-warn/5"
          )}>
            {st.active ? <BellRing className="h-6 w-6 text-good" /> : st.permission === "denied" ? <ShieldAlert className="h-6 w-6 text-melo-dark" /> : <Smartphone className="h-6 w-6 text-warn" />}
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">
                {st.active ? "Avisos activados en este dispositivo ✔" : st.permission === "denied" ? "Notificaciones bloqueadas en este navegador" : "Avisos sin activar en este dispositivo"}
              </div>
              <div className="text-xs text-ink-soft">
                {st.permission === "denied"
                  ? "Desbloquéalas desde el candado de la barra de direcciones y vuelve a intentarlo."
                  : st.active
                    ? "Llegan reservas, cancelaciones y pagos en tiempo real. Los clientes reciben además su recordatorio de cita."
                    : "Un toque y listo: el celular queda registrado en la barbería."}
              </div>
            </div>
            {st.active ? (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={async () => { setBusy(true); try { const r = await sendTestPush("OWNER"); toast(r.ok ? { title: "Aviso enviado", description: "Mira la barra de notificaciones del celular." } : { title: "No se pudo enviar", description: r.error, variant: "destructive" }); } finally { setBusy(false); } }}>
                  Probar
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={desactivar}>Desactivar</Button>
              </div>
            ) : (
              <Button size="sm" className="bg-ink text-ivory" disabled={busy} onClick={activar}>{busy ? "Activando…" : "Activar"}</Button>
            )}
          </div>
        )}
        <div className="text-xs text-ink-soft">
          {isIOS()
            ? "En iPhone/iPad: agrega la barbería a tu pantalla de inicio (botón Compartir → “En pantalla de inicio”) y ábrela desde ahí para recibir los avisos."
            : "En Android/Chrome funciona directo desde el navegador. En iPhone/iPad requiere agregar la app a la pantalla de inicio (regla de Apple)."}
        </div>
      </div>
    </SettingsCard>
  );
}

'''
assert anchor in src, "anchor SettingsView fn"
src = src.replace(anchor, comp + anchor, 1)

old = """      </SettingsCard>

      <div className="mt-4 flex justify-end">"""
new = """      </SettingsCard>

      {/* 2.11 — avisos push reales en ESTE dispositivo */}
      <OwnerPushCard />

      <div className="mt-4 flex justify-end">"""
assert old in src, "anchor fin tarjeta notif"
src = src.replace(old, new, 1)
p.write_text(src)
print("OK SettingsView")

# ---------- 2) ClientApp.tsx (app del cliente) ----------
p = pathlib.Path("src/components/melo/ClientApp.tsx")
src = p.read_text()

old = 'import { slotsForService, createAppointment, isBarberDayClosed, rescheduleAppointment } from "@/lib/engines/booking";'
new = '''import { slotsForService, createAppointment, isBarberDayClosed, rescheduleAppointment } from "@/lib/engines/booking";
import { activateDevicePush, deactivateDevicePush, sendTestPush, devicePushState, isIOS } from "@/lib/push";'''
assert old in src, "anchor import booking ClientApp"
src = src.replace(old, new, 1)

anchor = "// ============================================================ 2.10 REPROGRAMAR MI CITA"
comp = '''// ============================================================ 2.11 AVISOS PUSH EN ESTE CELULAR
// El cliente activa los avisos REALES (barra de notificaciones) desde su
// panel de notificaciones: recordatorio ~20 min antes de su cita + las
// notificaciones que le llegan del panel. Cada dispositivo se registra solo.
function ClientPushCard({ client, dark }: { client: Client; dark: boolean }) {
  const uid = `CLIENT:${client.id}`;
  const [st, setSt] = useState(devicePushState(uid));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";

  useEffect(() => { setSt(devicePushState(uid)); }, [uid]);
  if (!st.supported) return null; // navegador sin soporte: no molestar

  async function toggle() {
    setBusy(true);
    setMsg(null);
    try {
      if (st.active) {
        await deactivateDevicePush();
        setSt(devicePushState(uid));
        setMsg("Listo: este celular ya no recibirá avisos.");
      } else {
        const nombre = [client.firstName, client.lastName].filter(Boolean).join(" ") || client.phone;
        const r = await activateDevicePush(uid, "CLIENT", nombre);
        if (r.ok) {
          setSt(devicePushState(uid));
          setMsg("¡Listo! Te avisamos ~20 minutos antes de tu cita.");
          await sendTestPush(uid).catch(() => {});
        } else {
          setMsg(r.error || "No se pudo activar.");
        }
      }
    } finally { setBusy(false); }
  }

  return (
    <div className={cn("mt-2 rounded-xl border p-3", card)}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold">📲 Avisos de tus citas en este celular</div>
          <div className="mt-0.5 text-[10px] leading-snug opacity-60">
            {st.active
              ? "Activados: te avisamos en la barra de notificaciones ~20 minutos antes de cada cita."
              : "Recibe un aviso en tu celular ~20 minutos antes de tu cita (funciona con la app cerrada)."}
          </div>
        </div>
        <button
          onClick={toggle}
          disabled={busy}
          className={cn("shrink-0 rounded-full px-3 py-1.5 text-[10px] font-semibold transition active:scale-95",
            st.active ? "border border-brass/40 text-brass hover:bg-brass/10" : "bg-brass text-[#15100c]")}
        >
          {busy ? "…" : st.active ? "Desactivar" : "Activar"}
        </button>
      </div>
      {isIOS() && !st.active ? (
        <div className="mt-2 text-[10px] leading-snug opacity-60">
          En iPhone: agrega la app a tu pantalla de inicio (Compartir → “En pantalla de inicio”) y ábrela desde ahí para recibir los avisos.
        </div>
      ) : null}
      {msg ? <div className="mt-2 text-[10px] leading-snug opacity-70">{msg}</div> : null}
    </div>
  );
}

''' + anchor
assert anchor in src, "anchor RescheduleSheet comment"
src = src.replace(anchor, comp, 1)

old = """              );
            })()}
          </div>
        </div>
      ) : null}"""
new = """              );
            })()}
            {/* 2.11 — activar avisos push reales en este celular */}
            <ClientPushCard client={client} dark={dark} />
          </div>
        </div>
      ) : null}"""
assert old in src, "anchor notif panel cliente"
src = src.replace(old, new, 1)
p.write_text(src)
print("OK ClientApp")
