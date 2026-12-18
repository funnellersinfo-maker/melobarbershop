// Depura la activación push en la página del dueño (chrome 9222).
const ORIGIN = "https://melobarbershop.pages.dev";

async function cdp(port) {
  const ver = await (await fetch(`http://localhost:${port}/json/version`)).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((res) => {
      const id = ++seq;
      pending.set(id, res);
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      ws.send(JSON.stringify(msg));
    });
  return { ws, send };
}

async function main() {
  const A = await cdp(9222);
  // buscar la página abierta de la barbería
  const { targetInfos } = (await A.send("Target.getTargets")).result;
  const t = targetInfos.find((x) => x.type === "page" && x.url.includes("melobarbershop"));
  const { sessionId } = (await A.send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result;

  const ev = async (expr) => {
    const r = (await A.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sessionId)).result;
    return r.exceptionDetails ? "EXC: " + JSON.stringify(r.exceptionDetails.exception).slice(0, 200) : r.result.value;
  };

  console.log("permission:", await ev("Notification.permission"));
  console.log("URL:", await ev("location.href"));
  console.log("pushManager:", await ev("'PushManager' in window"));
  console.log("SW:", await ev("navigator.serviceWorker.getRegistration().then(r => r ? r.active.scriptURL : 'no')"));
  console.log("sub:", await ev("navigator.serviceWorker.getRegistration().then(r => r ? r.pushManager.getSubscription() : null).then(s => s ? s.endpoint.slice(0, 60) : 'sin suscripción')"));
  // intentar la suscripción cruda para ver el error exacto
  console.log("subscribe crudo:", await ev(`(async () => {
    try {
      const b64 = "BDIZn-2r0YMY17aQDlbV1XOA_PZDqPg9V--7I1X-k92ZKBF8eK7S0y2p75e6dcsb8JTi4oQ-QrNvCShYHjgbuSg";
      const raw = Uint8Array.from(atob(b64.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
      const reg = await navigator.serviceWorker.ready;
      let s = await reg.pushManager.getSubscription();
      if (!s) s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
      return "OK " + s.endpoint.slice(0, 50);
    } catch (e) { return "ERROR: " + e.name + " — " + e.message; }
  })()`));
  // estado de la tarjeta push
  console.log("tarjeta:", await ev(`(() => {
    const d = [...document.querySelectorAll('div')].find(x => x.textContent && x.textContent.includes('Avisos push en este celular'));
    if (!d) return 'NO CARD VISIBLE';
    return d.innerText.replace(/\n+/g, ' | ').slice(0, 220);
  })()`));
  console.log("marker:", await ev("localStorage.getItem('melo.push.user')"));
  A.ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
