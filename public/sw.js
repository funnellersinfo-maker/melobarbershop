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

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow("/");
    })
  );
});
