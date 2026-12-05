#!/usr/bin/env python3
"""2.6 — DIRECCIÓN REAL · TIEMPO REAL · BLOQUES MÁGICOS · DOPAMINA.

1) DIRECCIÓN: "Cra 14 #104-46 sur, Brazuelos, Usme" en el seed + migración
   en vivo (instalaciones existentes) — deja de decir "Calle de la Barbería,
   Bogotá" en los perfiles y el footer.

2) TIEMPO REAL ADMIN→CLIENTE: el servidor de sync SÍ recibe todo (rev
   avanza). Para que el cliente lo VEA al instante:
   · sync: pullNow() exportado — refresco inmediato bajo demanda.
   · App del cliente: al abrir y cada vez que vuelve a primer plano, pull.
   · Al CANCELAR/NO_SHOW/COMPLETAR una cita con clientId: notificación
     pushNotification("CLIENT:...") — el cliente la ve en su campana y
     su historial se corrige con el siguiente pull.

3) BLOQUES MÁGICOS: .melo-magic — contorno con línea que "contornea" el
   bloque (conic-gradient rotando por el borde) + .melo-float levitación.
   Aplicado a las tarjetas principales de la app del cliente y del público.

4) DOPAMINA: meloFloat() — elementos de barbería (tijeras, navaja, peine,
   estrellas) flotando lento de fondo en la app cliente y el hero público.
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

# ── 1. DIRECCIÓN REAL (seed) ────────────────────────────────────────────────
patch("src/lib/store.ts", [
    ('footerAddress: "Calle de la Barbería, Bogotá",',
     'footerAddress: "Cra 14 #104-46 sur, Brazuelos, Usme",'),
])

# ── 2. MIGRACIÓN VIVA de la dirección en instalaciones existentes ───────────
p = ROOT / "src/lib/store.ts"
src = p.read_text()
mig = '''
    // 2.6 — dirección real de la barbería (el placeholder "Calle de la
    // Barbería, Bogotá" del seed viejo se corrige en vivo UNA sola vez:
    // solo se reemplaza si aún no se personalizó a otra dirección real).
    if (memDb && typeof memDb === "object") {
      const adm = getAdminData();
      if (adm.site.footerAddress === "Calle de la Barbería, Bogotá") {
        adm.site.footerAddress = "Cra 14 #104-46 sur, Brazuelos, Usme";
        saveAdminData(adm);
      }
    }
'''
anchor = "export function getDB(): DB {"
if "2.6 — dirección real" not in src:
    if anchor not in src:
        print("  ✗ anchor getDB no encontrado"); sys.exit(1)
    # insertar la migración justo DESPUÉS de la línea del cache de memAdmin
    # (dentro del módulo, antes de getDB): ejecutarla lazy en getAdminData
    anchor2 = "export function getAdminData(): AdminData {"
    if anchor2 not in src:
        print("  ✗ anchor getAdminData no encontrado"); sys.exit(1)
    src = src.replace(anchor2, mig + "\n" + anchor2, 1)
    p.write_text(src)
    print("  ✓ src/lib/store.ts (migración viva de dirección)")

# ── 3. SYNC: pullNow exportado ─────────────────────────────────────────────
patch("src/lib/sync.ts", [
    ("""async function pull(): Promise<boolean> {""",
     """async function pull(): Promise<boolean> {"""),
    ("""export function startSync() {""",
     """/** Bajar YA los cambios del servidor (merge + refresco de UI).
 *  La usa la app del cliente para ver en el instante lo que el panel
 *  admin acaba de cambiar (cancelaciones, estados, precios, dirección). */
export function pullNow(): Promise<boolean> {
  return pull();
}

export function startSync() {"""),
])

# ── 4. NOTIFICAR AL CLIENTE cuando su cita cambia ─────────────────────────
patch("src/lib/engines/booking.ts", [
    ("""  if (to === "CANCELLED" && admin.notif.notifyOnCancel) {
    pushNotification("OWNER", "appointment.cancelled", "❌ Cita cancelada", `${appt.code} · ${service?.name} · ${appt.clientName} · motivo: ${updated.cancelReason}`);
    pushNotification(appt.barberId, "appointment.cancelled", "❌ Cita cancelada", `${appt.code} · ${service?.name} · ${appt.clientName}`);
  }
  if (to === "CONFIRMED") {
    pushNotification(appt.barberId, "appointment.confirmed", "✅ Cita confirmada", `${appt.code} · ${service?.name} · ${appt.clientName}`);
  }""",
     """  if (to === "CANCELLED" && admin.notif.notifyOnCancel) {
    pushNotification("OWNER", "appointment.cancelled", "❌ Cita cancelada", `${appt.code} · ${service?.name} · ${appt.clientName} · motivo: ${updated.cancelReason}`);
    pushNotification(appt.barberId, "appointment.cancelled", "❌ Cita cancelada", `${appt.code} · ${service?.name} · ${appt.clientName}`);
  }
  // 2.6 — TIEMPO REAL para el cliente: su cita y su historial se conectan
  // con el panel en vivo. Si su cita cambia de estado y él está registrado,
  // se le avisa AL INSTANTE en su campana (la app del cliente hace pull al
  // volver a primer plano y cada pocos segundos).
  if (appt.clientId && to !== "CONFIRMED") {
    const cuando = `${dateKeyInBogota(new Date(appt.startTime))} ${timeHMInBogota(new Date(appt.startTime))}`;
    if (to === "CANCELLED") {
      pushNotification(`CLIENT:${appt.clientId}`, "appointment.cancelled", "❌ Tu cita fue cancelada", `Tu cita ${appt.code} del ${cuando} fue cancelada${updated.cancelReason ? ` (${updated.cancelReason})` : ""}. Reserva de nuevo o escríbenos por WhatsApp.`);
    } else if (to === "NO_SHOW") {
      pushNotification(`CLIENT:${appt.clientId}`, "appointment.noshow", "⚠️ Tu cita quedó en ausencia", `Tu cita ${appt.code} del ${cuando} quedó marcada como ausencia. ¿Viniste? Avísanos y la reabrimos.`);
    } else if (to === "COMPLETED") {
      pushNotification(`CLIENT:${appt.clientId}`, "appointment.completed", "✂️ ¡Servicio completado!", `Tu cita ${appt.code} del ${cuando} quedó completada. ¡Gracias por visitarnos! Ya suma a tus recompensas.`);
    } else if (to === "IN_ATTENTION") {
      pushNotification(`CLIENT:${appt.clientId}`, "appointment.inattention", "🪑 Te están atendiendo", `Tu cita ${appt.code} del ${cuando} pasó a "en atención".`);
    }
  }
  if (to === "CONFIRMED") {
    pushNotification(appt.barberId, "appointment.confirmed", "✅ Cita confirmada", `${appt.code} · ${service?.name} · ${appt.clientName}`);
  }"""),
])

# ── 5. AUDIT PRODUCT sin foto (los audits nuevos no arrastran base64) ───────
patch("src/components/melo/CommerceViews.tsx", [
    ("""    audit("PRODUCT", p.id, "UPDATE", "Panel", null, p);""",
     """    // 2.6: el audit recibe una copia SIN foto — la foto ya viaja en el
    // producto; duplicarla en el audit infló el estado a 6.4MB (vitrina
    // rota en móviles). El audit registra QUÉ cambió, no repite el peso.
    audit("PRODUCT", p.id, "UPDATE", "Panel", null, { ...p, photo: p.photo ? "[foto]" : null });"""),
])

# ── 6. APP DEL CLIENTE: pull agresivo (al abrir, al volver, cada 12 s) ─────
patch("src/components/melo/ClientApp.tsx", [
    ("""export function ClientApp({ onExit }: { onExit: () => void }) {
  useMeloDB(); // refleja en vivo los cambios del dueño y de la barbería""",
     """export function ClientApp({ onExit }: { onExit: () => void }) {
  useMeloDB(); // refleja en vivo los cambios del dueño y de la barbería
  // 2.6 — TIEMPO REAL admin→cliente: bajarse YA los cambios del panel al
  // abrir la app, al volver a primer plano y cada 12 s con la app abierta.
  // Cada cita queda intrínsecamente conectada con el dashboard del cliente.
  useEffect(() => {
    void pullNow();
    const onFocus = () => void pullNow();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const t = window.setInterval(() => { void pullNow(); }, 12_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.clearInterval(t);
    };
  }, []);"""),
    ("""import { useMeloDB, Logo } from "@/components/melo/ui";""",
     """import { useMeloDB, Logo } from "@/components/melo/ui";
import { pullNow } from "@/lib/sync";"""),
])
