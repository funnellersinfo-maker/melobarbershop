// Extrae la suscripción push real de la página del dueño (chrome 9222).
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
  const { targetInfos } = (await A.send("Target.getTargets")).result;
  const t = targetInfos.filter((x) => x.type === "page" && x.url.includes("melobarbershop")).pop();
  const { sessionId } = (await A.send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result;
  const r = (await A.send("Runtime.evaluate", {
    expression: "navigator.serviceWorker.ready.then(r => r.pushManager.getSubscription()).then(s => s ? JSON.stringify(s.toJSON()) : null)",
    awaitPromise: true, returnByValue: true,
  }, sessionId)).result;
  if (!r.result.value) throw new Error("sin suscripción");
  const fs = await import("fs");
  fs.writeFileSync("/tmp/sub_owner.json", r.result.value);
  console.log("suscripción guardada:", JSON.parse(r.result.value).endpoint.slice(0, 60));
  A.ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
