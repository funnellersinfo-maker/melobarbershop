// Clic REAL en el botón "Activar" de la tarjeta push del dueño + diagnóstico vivo.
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
    return r.exceptionDetails ? "EXC: " + JSON.stringify(r.exceptionDetails).slice(0, 250) : r.result.value;
  };

  // instalar listener antes de nada
  console.log("listener:", await ev(`(() => {
    window.__pushes = [];
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'melo:push') window.__pushes.push({ t: new Date().toISOString(), title: (e.data.payload||{}).title || '?' });
    });
    return 'ok';
  })()`));

  // clic en el botón ACTIVAR de la tarjeta push (el del texto "con la app cerrada")
  console.log("clic:", await ev(`(async () => {
    const card = [...document.querySelectorAll('div')].filter(d => d.textContent && d.textContent.includes('Avisos push en este celular') && d.textContent.includes('Activar'));
    if (card.length === 0) return 'NO HAY CARD CON BOTON ACTIVAR — estado actual: ' + (document.querySelector('[data-slot=card]') ? 'hay cards' : '?');
    // la card más INTERNA (el botón de esta tarjeta)
    const inner = card[card.length - 1];
    const btn = [...inner.querySelectorAll('button')].find(x => x.textContent.trim() === 'Activar');
    if (!btn) return 'NO BOTON';
    btn.click();
    return 'clic en: ' + btn.className.slice(0, 50);
  })()`));

  await new Promise((r) => setTimeout(r, 9000));
  console.log("estado:", await ev(`(() => ({
    perm: Notification.permission,
    marker: localStorage.getItem('melo.push.user'),
    pushes: window.__pushes,
    toasts: [...document.querySelectorAll('[role=alert],[data-sonner-toast]')].map(x => x.textContent.trim().slice(0, 140)),
    cardTexto: ([...document.querySelectorAll('div')].find(d => d.textContent && d.textContent.includes('Avisos activados en este dispositivo')) || { innerText: 'card no cambió' }).innerText.slice(0, 80),
  }))()`));
  A.ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
