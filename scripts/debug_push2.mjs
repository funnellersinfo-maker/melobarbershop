// Depura paso a paso activateDevicePush en la página del dueño (chrome 9222).
const ORIGIN = "https://melobarbershop.pages.dev";
const PUSH_URL = "https://melo-push.mastershop-funnellers.workers.dev";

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
    new Promise((res, rej) => {
      const id = ++seq;
      pending.set(id, (m) => (m.error ? rej(new Error(method + ": " + JSON.stringify(m.error))) : res(m)));
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      ws.send(JSON.stringify(msg));
    });
  return { ws, send };
}

async function main() {
  const A = await cdp(9222);
  await A.send("Browser.grantPermissions", { origin: ORIGIN, permissions: ["notifications"] });
  const { targetInfos } = (await A.send("Target.getTargets")).result;
  const t = targetInfos.filter((x) => x.type === "page" && x.url.includes("melobarbershop")).pop();
  const { sessionId } = (await A.send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result;
  const ev = async (expr) => {
    const r = (await A.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sessionId)).result;
    return r.exceptionDetails ? "EXC: " + JSON.stringify(r.exceptionDetails).slice(0, 300) : r.result.value;
  };

  console.log("toasts:", await ev(`(() => [...document.querySelectorAll('[role=alert],[data-sonner-toast],[class*=toast]')].map(x => x.textContent.trim().slice(0,120)).join(' /// ') || '(ninguno)')()`));
  // paso a paso, igual que activateDevicePush:
  console.log("perm:", await ev("Notification.permission"));
  console.log("requestPermission:", await ev("new Promise(r => Notification.requestPermission().then(r))"));
  console.log("sw ready:", await ev("navigator.serviceWorker.ready.then(r => 'ok ' + r.active.scriptURL)"));
  console.log("sub:", await ev(`(async () => {
    const reg = await navigator.serviceWorker.ready;
    let s = await reg.pushManager.getSubscription();
    if (!s) {
      const b64 = "BDIZn-2r0YMY17aQDlbV1XOA_PZDqPg9V--7I1X-k92ZKBF8eK7S0y2p75e6dcsb8JTi4oQ-QrNvCShYHjgbuSg";
      const raw = Uint8Array.from(atob(b64.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
      try { s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }); }
      catch (e) { return "SUBSCRIBE ERROR: " + e.name + " — " + e.message; }
    }
    return "sub ok: " + s.endpoint.slice(0, 45) + " keys=" + !!s.toJSON().keys;
  })()`));
  console.log("POST /subscribe:", await ev(`(async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      const s = await reg.pushManager.getSubscription();
      const res = await fetch("${PUSH_URL}/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json", "x-melo-sync": "melo-sync-v1-4f2b" },
        body: JSON.stringify({ userId: "OWNER", role: "OWNER", name: "Dueño", subscription: s.toJSON() }),
      });
      return "HTTP " + res.status + " → " + (await res.text()).slice(0, 140);
    } catch (e) { return "FETCH ERROR: " + e.message; }
  })()`));
  A.ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
