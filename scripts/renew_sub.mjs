// Renueva la suscripción push (unsubscribe + subscribe) en la página del
// dueño (chrome 9222) y registra la nueva en el worker melo-push.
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
      pending.set(id, (m) => (m.error ? rej(new Error(method)) : res(m)));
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
  const r = (await A.send("Runtime.evaluate", {
    expression: `(async () => {
      const reg = await navigator.serviceWorker.ready;
      const old = await reg.pushManager.getSubscription();
      if (old) await old.unsubscribe();
      const b64 = "BDIZn-2r0YMY17aQDlbV1XOA_PZDqPg9V--7I1X-k92ZKBF8eK7S0y2p75e6dcsb8JTi4oQ-QrNvCShYHjgbuSg";
      const raw = Uint8Array.from(atob(b64.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
      const j = s.toJSON();
      const res = await fetch("${PUSH_URL}/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json", "x-melo-sync": "melo-sync-v1-4f2b" },
        body: JSON.stringify({ userId: "OWNER", role: "OWNER", name: "Dueño", subscription: j }),
      });
      return JSON.stringify({ sub: j, register: res.status });
    })()`,
    awaitPromise: true, returnByValue: true,
  }, sessionId)).result;
  const fs = await import("fs");
  fs.writeFileSync("/tmp/sub_owner.json", r.result.value);
  const out = JSON.parse(r.result.value);
  console.log("nueva suscripción:", out.sub.endpoint.slice(0, 55), "| registro KV:", out.register);
  A.ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
