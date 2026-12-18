"use client";
// 2.11 — WEB PUSH (VAPID): avisos REALES en la barra de notificaciones del
// celular, incluso con la app cerrada. Complementa (no reemplaza) las
// notificaciones internas del panel: el worker melo-push guarda la
// suscripción de CADA dispositivo y le envía:
//   · dueño/barberos: espejo de las notificaciones del panel (reservas,
//     cancelaciones, pagos…) en tiempo real
//   · clientes: recordatorio ~20 minutos antes de su cita
// iOS (Safari): requiere haber agregado la app a la pantalla de inicio;
// en Android/Chrome funciona directo desde el navegador.

const PUSH_URL = "https://melo-push.mastershop-funnellers.workers.dev";
const SYNC_TOKEN = "melo-sync-v1-4f2b"; // mismo token público que usa sync.ts (ya viaja en el bundle)
const LS_KEY = "melo.push.user";

/** Clave pública VAPID del par del worker melo-push (la privada es secreto del worker). */
export const VAPID_PUBLIC_KEY =
  "BDIZn-2r0YMY17aQDlbV1XOA_PZDqPg9V--7I1X-k92ZKBF8eK7S0y2p75e6dcsb8JTi4oQ-QrNvCShYHjgbuSg";

export type PushRole = "OWNER" | "BARBER" | "CLIENT";

function b64urlToBytes(s: string): Uint8Array {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/** ¿iPhone/iPad? (Safari exige "Agregar a pantalla de inicio" para el push) */
export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && ((navigator as { maxTouchPoints?: number }).maxTouchPoints ?? 0) > 1);
}

export type DevicePushState = { supported: boolean; permission: string; active: boolean };

/** Estado del push en ESTE dispositivo para el usuario indicado. */
export function devicePushState(userId: string): DevicePushState {
  if (!pushSupported()) return { supported: false, permission: "unsupported", active: false };
  let active = false;
  try {
    const m = localStorage.getItem(LS_KEY);
    active = !!m && (JSON.parse(m) as { userId?: string }).userId === userId;
  } catch {}
  return { supported: true, permission: Notification.permission, active: active && Notification.permission === "granted" };
}

/** Activa los avisos en este celular: permiso → suscripción push → registro
 *  en el worker. Cada dispositivo queda amarrado al usuario con el que se
 *  activó (el dueño puede activarlo en varios celulares). */
export async function activateDevicePush(
  userId: string,
  role: PushRole,
  name: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!pushSupported()) {
    return { ok: false, error: "Este navegador no soporta avisos push (usa Chrome o Safari actualizado)." };
  }
  if (Notification.permission === "denied") {
    return { ok: false, error: "Notificaciones bloqueadas: ábrelas desde el candado de la barra de direcciones." };
  }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { ok: false, error: "No se dio permiso: tócalo de nuevo y elige 'Permitir'." };
  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: b64urlToBytes(VAPID_PUBLIC_KEY) as BufferSource,
    });
  }
  const j = sub.toJSON();
  if (!j.endpoint || !j.keys?.p256dh || !j.keys?.auth) {
    return { ok: false, error: "El navegador no completó el registro del aviso." };
  }
  const res = await fetch(`${PUSH_URL}/subscribe`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-melo-sync": SYNC_TOKEN },
    body: JSON.stringify({ userId, role, name, subscription: j }),
  });
  if (!res.ok) return { ok: false, error: "No se pudo registrar este celular en la barbería." };
  localStorage.setItem(LS_KEY, JSON.stringify({ userId, at: Date.now() }));
  return { ok: true };
}

/** Retira este celular de los avisos (borra la suscripción aquí y en el worker). */
export async function deactivateDevicePush(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      await fetch(`${PUSH_URL}/unsubscribe`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-melo-sync": SYNC_TOKEN },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => {});
      await sub.unsubscribe();
    }
  } catch {}
  localStorage.removeItem(LS_KEY);
}

/** Envía un aviso de prueba a los celulares activos de un usuario (verificación). */
export async function sendTestPush(userId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${PUSH_URL}/test`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-melo-sync": SYNC_TOKEN },
      body: JSON.stringify({ userId }),
    });
    const d = (await res.json().catch(() => ({}))) as { ok?: boolean; sent?: number };
    if (d.ok && (d.sent ?? 0) > 0) return { ok: true };
    return { ok: false, error: "Este usuario no tiene celulares con avisos activos." };
  } catch {
    return { ok: false, error: "No se pudo enviar la prueba." };
  }
}
