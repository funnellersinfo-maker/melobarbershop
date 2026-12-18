// Lista los targets del Chrome de pruebas con su contexto, y concede el
// permiso de notificaciones al contexto de CADA página abierta.
const DEBUG = "http://localhost:9222";

async function main() {
  const ver = await (await fetch(`${DEBUG}/json/version`)).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}) =>
    new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });

  const { targetInfos } = (await send("Target.getTargets")).result;
  const pages = targetInfos.filter((t) => t.type === "page");
  for (const t of pages) {
    console.log(`página ${t.url.slice(0, 60)} | ctx=${t.browserContextId || "DEFAULT"}`);
  }
  // conceder al contexto de cada página de la barbería (y al default)
  const ctxs = new Set(pages.map((t) => t.browserContextId).filter(Boolean));
  ctxs.add(undefined);
  for (const ctx of ctxs) {
    for (const origin of ["https://melobarbershop.pages.dev"]) {
      const params = { origin, permissions: ["notifications"] };
      if (ctx) params.browserContextId = ctx;
      await send("Browser.grantPermissions", params);
    }
  }
  console.log("concedido a", ctxs.size, "contexto(s)");
  ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
