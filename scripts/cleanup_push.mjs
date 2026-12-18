// Limpieza como dueño (chrome A 9222): elimina las 2 citas de prueba y
// restaura el nombre del cliente de prueba.
const DEBUG = "http://localhost:9222";
const ORIGIN = "https://melobarbershop.pages.dev";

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
  const send = (method, params = {}, sessionId) =>
    new Promise((res) => { const id = ++seq; pending.set(id, res); const msg = { id, method, params }; if (sessionId) msg.sessionId = sessionId; ws.send(JSON.stringify(msg)); });
  const { targetInfos } = (await send("Target.getTargets")).result;
  const t = targetInfos.filter((x) => x.type === "page" && x.url.includes("melobarbershop")).pop();
  const { sessionId } = (await send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result;
  const ev = async (expr) => {
    const r = (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sessionId)).result;
    return r.exceptionDetails ? "EXC " + JSON.stringify(r.exceptionDetails).slice(0, 150) : r.result.value;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  for (let round = 0; round < 2; round++) {
    console.log(await ev(`(async () => {
      const tab = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Agenda');
      if (!tab) return 'NO AGENDA';
      tab.click();
      await new Promise(r => setTimeout(r, 2000));
      const fila = [...document.querySelectorAll('button,div,tr')].filter(x => x.textContent && x.textContent.includes('Cliente Prueba')).pop();
      if (!fila) return 'sin más filas de prueba';
      fila.click();
      await new Promise(r => setTimeout(r, 1500));
      const del = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Eliminar');
      if (!del) return 'sin botón Eliminar';
      del.click();
      await new Promise(r => setTimeout(r, 700));
      const conf = [...document.querySelectorAll('button')].find(b => /Eliminar definitivamente/.test(b.textContent));
      if (!conf) return 'sin confirmación';
      conf.click();
      await new Promise(r => setTimeout(r, 2500));
      return 'eliminada ronda ' + ${round};
    })()`));
  }

  // restaurar nombre del cliente de prueba
  console.log(await ev(`(async () => {
    const crm = [...document.querySelectorAll('button')].find(x => x.textContent.includes('Clientes (CRM)'));
    if (!crm) return 'NO CRM';
    crm.click();
    await new Promise(r => setTimeout(r, 2000));
    const pencils = [...document.querySelectorAll('button')].filter(b => b.title && b.title.includes('Editar contacto'));
    const row = pencils.find(p => {
      let el = p;
      for (let i = 0; i < 6 && el; i++) { if (el.textContent.includes('Cliente Prueba')) return true; el = el.parentElement; }
      return false;
    });
    if (!row) return 'no encontré la fila';
    row.click();
    await new Promise(r => setTimeout(r, 1500));
    const dlg = document.querySelector('[role=dialog]');
    if (!dlg) return 'sin diálogo';
    const inp = dlg.querySelectorAll('input')[0];
    const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    s.call(inp, '');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    const b = [...dlg.querySelectorAll('button')].find(x => /Guardar cambios/.test(x.textContent));
    b.click();
    await new Promise(r => setTimeout(r, 2000));
    return 'nombre restaurado';
  })()`));
  ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
