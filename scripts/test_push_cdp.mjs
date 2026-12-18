// Prueba directa por CDP: abre la app en el Chrome de pruebas (puerto 9222),
// con permiso de notificaciones concedido, y evalúa el estado del permiso +
// si pushManager.subscribe funciona (suscripción real de FCM).
const DEBUG = "http://localhost:9222";
const ORIGIN = "https://melobarbershop.pages.dev";

async function main() {
  const ver = await (await fetch(`${DEBUG}/json/version`)).json();
  const bws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { bws.onopen = res; bws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  bws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((res) => {
      const id = ++seq;
      pending.set(id, res);
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      bws.send(JSON.stringify(msg));
    });

  // 1) conceder permiso de notificaciones para el origen
  console.log("grant:", JSON.stringify((await send("Browser.grantPermissions", { origin: ORIGIN, permissions: ["notifications"] })).result));

  // 2) crear página y navegar
  const { targetId } = (await send("Target.createTarget", { url: ORIGIN + "/?v=219" })).result;
  const { sessionId } = (await send("Target.attachToTarget", { targetId, flatten: true })).result;
  await new Promise((r) => setTimeout(r, 9000)); // cargar la SPA

  const ev = async (expr) => {
    const r = (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sessionId)).result;
    return r.exceptionDetails ? "EXC:" + JSON.stringify(r.exceptionDetails).slice(0, 200) : r.result.value;
  };

  console.log("permission:", await ev("Notification.permission"));
  console.log("requestPermission:", await ev("new Promise(r => Notification.requestPermission().then(r))"));
  console.log("sw ready:", await ev("navigator.serviceWorker.ready.then(r => r.active ? 'ok' : 'no')"));
  console.log("pushSupported:", await ev("'PushManager' in window"));

  // 3) suscripción push REAL con la clave VAPID de melo-push
  const sub = await ev(`(async () => {
    const b64 = "BDIZn-2r0YMY17aQDlbV1XOA_PZDqPg9V--7I1X-k92ZKBF8eK7S0y2p75e6dcsb8JTi4oQ-QrNvCShYHjgbuSg";
    const raw = Uint8Array.from(atob(b64.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
    const reg = await navigator.serviceWorker.ready;
    let s = await reg.pushManager.getSubscription();
    if (!s) s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    return JSON.stringify(s.toJSON());
  })()`);
  console.log("subscription:", String(sub).slice(0, 140));
  require("fs").writeFileSync("/tmp/sub.json", typeof sub === "string" ? sub : "");
  bws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
