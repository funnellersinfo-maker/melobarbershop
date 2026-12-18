// Sonda: ¿el permiso concedido por CDP sobrevive un reload?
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
  const { targetInfos } = (await A.send("Target.getTargets")).result;
  const pages = targetInfos.filter((x) => x.type === "page" && x.url.includes("melobarbershop"));
  console.log("páginas:", pages.map((p) => p.url.slice(-14)).join(", "));

  // conceder AHORA
  const g = await A.send("Browser.grantPermissions", { origin: ORIGIN, permissions: ["notifications"] });
  console.log("grant:", JSON.stringify(g.error || g.result));

  for (const t of pages.slice(0, 3)) {
    const { sessionId } = (await A.send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result;
    const ev = async (expr) => {
      const r = (await A.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sessionId)).result;
      return r.exceptionDetails ? "EXC" : r.result.value;
    };
    console.log(`${t.url.slice(-14)} antes-reload:`, await ev("Notification.permission"));
    await ev("location.reload(); 'recargando'");
    await new Promise((r) => setTimeout(r, 6000));
    console.log(`${t.url.slice(-14)} tras-reload:`, await ev("Notification.permission"));
  }
  A.ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
