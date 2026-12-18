// Verifica el handler push del service worker: entrega simulada por CDP
// (ServiceWorker.deliverPushMessage) → debe mostrar notificación Y avisar
// a la página (window.__pushes vía postMessage del SW).
const ORIGIN = "https://melobarbershop.pages.dev";

async function main() {
  const ver = await (await fetch("http://localhost:9222/json/version")).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method) events.push(m);
  });
  const send = (method, params = {}) =>
    new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });

  // habilitar dominio ServiceWorker (nivel navegador) y capturar registros
  await send("ServiceWorker.enable");
  await new Promise((r) => setTimeout(r, 1500));
  const regs = events
    .filter((e) => e.method === "ServiceWorker.workerRegistrationUpdated")
    .flatMap((e) => e.params.registrations);
  console.log("registros SW:", regs.map((r) => `${r.scopeURL} → ${r.registrationId.slice(0, 12)}`).join(", "));
  const reg = regs.find((r) => r.scopeURL.startsWith(ORIGIN));
  if (!reg) throw new Error("sin registro SW de " + ORIGIN);

  // entregar un push simulado con el MISMO formato que envía melo-push
  const payload = JSON.stringify({ title: "🧪 Entrega CDP", body: "handler del SW verificado", tag: "cdp-test", url: "/" });
  await send("ServiceWorker.deliverPushMessage", { origin: ORIGIN, registrationId: reg.registrationId, data: payload });
  console.log("push simulado entregado al SW");

  await new Promise((r) => setTimeout(r, 2500));

  // leer en la página: __pushes + notificaciones mostradas
  const { targetInfos } = (await send("Target.getTargets")).result;
  const t = targetInfos.filter((x) => x.type === "page" && x.url.includes("melobarbershop")).pop();
  const { sessionId } = (await send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result;
  const r = (await send("Runtime.evaluate", {
    expression: `(async () => ({
      pushes: window.__pushes || [],
      notificaciones: (await (await navigator.serviceWorker.getRegistration()).getNotifications()).map(n => n.title),
    }))()`,
    awaitPromise: true, returnByValue: true,
  }, sessionId)).result;
  console.log("resultado página:", JSON.stringify(r.result.value, null, 1));
  ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
