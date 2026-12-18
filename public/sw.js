// MELO BARBERSHOP — service worker mínimo para notificaciones.
// Permite mostrar notificaciones aunque la pestaña esté en segundo plano.
self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});


// 2.7 — AUTO-ACTUALIZACIÓN: cuando el navegador instala una versión nueva del
// SW (porque /sw.js cambió en el servidor), tomamos el control YA de todas
// las pestañas abiertas para que ninguna app vieja siga corriendo.
self.addEventListener("message", (event) => {
  if (event.data === "skipWaiting") self.skipWaiting();
});

// 2.11 — WEB PUSH REAL: el worker melo-push envía los avisos (reservas,
// cancelaciones, recordatorios de cita) aunque la app esté cerrada; el
// service worker los muestra en la barra de notificaciones del celular.
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: String(event.data) }; }
  const title = data.title || "MELO Barbershop";
  event.waitUntil((async () => {
    // avisa a las pestañas abiertas (la app en vivo puede reaccionar)
    try {
      const cs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of cs) c.postMessage({ type: "melo:push", payload: data });
    } catch {}
    await self.registration.showNotification(title, {
      body: data.body || "",
      tag: data.tag || "melo",
      icon: "/melo-logo.png",
      badge: "/melo-logo.png",
      data: { url: data.url || "/" },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
