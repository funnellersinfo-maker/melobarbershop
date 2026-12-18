// ============================================================
// E2E v2 — Notificaciones push reales (barra del celular)
//   Chrome A (9222) = celular del DUEÑO (OWNER)
//   Chrome B (9223) = celular del CLIENTE de prueba
// Corrige v1: el botón "Activar" se busca DENTRO de la tarjeta push
// (no la primera coincidencia de la página) + re-grant previo.
// ============================================================
const ORIGIN = "https://melobarbershop.pages.dev";
const OUT = "/tmp/e2e_state.json";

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

async function newPage(browser, url) {
  const { targetId } = (await browser.send("Target.createTarget", { url })).result;
  const { sessionId } = (await browser.send("Target.attachToTarget", { targetId, flatten: true })).result;
  return sessionId;
}

async function main() {
  const A = await cdp(9222);
  const B = await cdp(9223);

  const grant = (br) => br.send("Browser.grantPermissions", { origin: ORIGIN, permissions: ["notifications"] });

  const ev = async (br, sid, expr) => {
    const r = (await br.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sid)).result;
    if (r.exceptionDetails) throw new Error("page exception: " + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const LISTENER = `(() => {
    window.__pushes = [];
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'melo:push') window.__pushes.push({ t: new Date().toISOString(), title: (e.data.payload||{}).title || '?' });
    });
    return 'listener ok';
  })()`;

  // páginas nuevas (cerrar las viejas para no confundir)
  const sa = await newPage(A, ORIGIN + "/?v=222");
  const sb = await newPage(B, ORIGIN + "/?v=222");
  await sleep(9000);

  // ---------- 1) DUEÑO ----------
  await ev(A, sa, `(() => { localStorage.setItem('melo.session.v1', JSON.stringify({role:'OWNER',id:'OWNER',name:'Propietario'})); location.reload(); return 'login'; })()`);
  await sleep(9000);
  await ev(A, sa, LISTENER);
  await grant(A); // re-grant fresco
  const cfgOk = await ev(A, sa, `(async () => {
    for (let i = 0; i < 8; i++) {
      const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Configuración');
      if (!b) { await new Promise(r => setTimeout(r, 1500)); continue; }
      b.click();
      await new Promise(r => setTimeout(r, 2500));
      // la tarjeta push NUEVA (contiene "Avisos push en este celular")
      const card = [...document.querySelectorAll('div')].find(d => d.className && String(d.className).includes && d.textContent.includes('Avisos push en este celular') && d.textContent.includes('Activar en este celular') === false && d.textContent.includes('Avisos push'));
      const cardBtn = card ? [...card.querySelectorAll('button')].find(x => x.textContent.trim() === 'Activar') : null;
      if (cardBtn) { cardBtn.click(); return 'clic activar dueño (tarjeta push)'; }
      // ¿ya activo o sin botón? diagnosticar
      const anyPushCard = [...document.querySelectorAll('div')].some(d => d.textContent && d.textContent.includes('Avisos push en este celular'));
      if (anyPushCard) return 'CARD SIN BOTON: ' + Notification.permission;
      await new Promise(r => setTimeout(r, 1500));
    }
    return 'NO CONFIG/CARD (permiso=' + Notification.permission + ')';
  })()`);
  console.log("1)", cfgOk);
  await sleep(8000);
  const ownerState = await ev(A, sa, `(() => ({
    perm: Notification.permission,
    marker: localStorage.getItem('melo.push.user'),
    pushes: window.__pushes,
  }))()`);
  console.log("1) dueño:", JSON.stringify(ownerState));
  if (!ownerState.marker || !ownerState.pushes.length) throw new Error("dueño: activación falló " + JSON.stringify(ownerState));

  // ---------- 2) CLIENTE ----------
  await ev(B, sb, `(() => { localStorage.setItem('melo.session.v1', JSON.stringify({role:'CLIENT',id:'cl-mwzulv56x2yq1ap',name:'Cliente'})); location.reload(); return 'login'; })()`);
  await sleep(9000);
  await ev(B, sb, LISTENER);
  await grant(B);
  const ob = await ev(B, sb, `(async () => {
    for (let i = 0; i < 5; i++) {
      if (!document.body.innerText.includes('¿Cómo te llamas?')) return 'sin onboarding';
      const inp = document.querySelector('input');
      if (!inp) { await new Promise(r => setTimeout(r, 1200)); continue; }
      const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      s.call(inp, 'Cliente Prueba');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      const b = [...document.querySelectorAll('button')].find(x => /Entrar a la app/i.test(x.textContent));
      if (!b) { await new Promise(r => setTimeout(r, 1200)); continue; }
      b.click();
      await new Promise(r => setTimeout(r, 2500));
      return 'onboarding ok';
    }
    return 'NO ONBOARDING';
  })()`);
  console.log("2)", ob);
  const cliOk = await ev(B, sb, `(async () => {
    for (let i = 0; i < 8; i++) {
      const bell = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === 'Notificaciones');
      if (!bell) { await new Promise(r => setTimeout(r, 1500)); continue; }
      bell.click();
      await new Promise(r => setTimeout(r, 900));
      const card = [...document.querySelectorAll('div')].find(d => d.textContent && d.textContent.includes('Avisos de tus citas en este celular'));
      if (!card) { await new Promise(r => setTimeout(r, 1500)); continue; }
      const btn = [...card.querySelectorAll('button')].find(x => x.textContent.trim() === 'Activar' || x.textContent.trim() === 'Desactivar');
      if (!btn) { await new Promise(r => setTimeout(r, 1500)); continue; }
      if (btn.textContent.trim() === 'Desactivar') return 'YA ESTABA ACTIVO';
      btn.click();
      return 'clic activar cliente';
    }
    return 'NO CARD CLIENTE';
  })()`);
  console.log("2)", cliOk);
  await sleep(8000);
  const cliState = await ev(B, sb, `(() => ({
    perm: Notification.permission,
    marker: localStorage.getItem('melo.push.user'),
    pushes: window.__pushes,
  }))()`);
  console.log("2) cliente:", JSON.stringify(cliState));
  if (!cliState.marker || !cliState.pushes.length) throw new Error("cliente: activación falló " + JSON.stringify(cliState));

  // ---------- 3) reservar cita a ~20 min ----------
  const booking = await ev(B, sb, `(async () => {
    const tab = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Reservar');
    if (!tab) return 'NO TAB RESERVAR';
    tab.click();
    await new Promise(r => setTimeout(r, 1500));
    const svc = [...document.querySelectorAll('button')].find(x => x.textContent.includes('CORTE TRADICIONAL'));
    if (!svc) return 'NO SERVICIO';
    svc.click();
    await new Promise(r => setTimeout(r, 2000));
    let chips = [...document.querySelectorAll('button')].map(b => b.textContent.trim()).filter(t => /^\\d{1,2}:\\d{2}$/.test(t));
    if (chips.length === 0) {
      const any = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Cualquiera');
      if (any) { any.click(); await new Promise(r => setTimeout(r, 1500)); }
      chips = [...document.querySelectorAll('button')].map(b => b.textContent.trim()).filter(t => /^\\d{1,2}:\\d{2}$/.test(t));
    }
    if (chips.length === 0) return 'NO HORAS';
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const parsed = chips.map(t => { const [h, m] = t.split(':').map(Number); return { t, abs: h * 60 + m }; });
    const inWin = parsed.filter(s => s.abs - nowMin >= 16 && s.abs - nowMin <= 24).sort((a, b) => a.abs - b.abs)[0];
    const pick = inWin || parsed.sort((a, b) => a.abs - b.abs).find(s => s.abs - nowMin >= 5);
    if (!pick) return 'SIN HORA FUTURA';
    const btn = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === pick.t);
    btn.click();
    await new Promise(r => setTimeout(r, 1200));
    const conf = [...document.querySelectorAll('button')].find(x => /Confirmar mi cita/.test(x.textContent));
    if (!conf) return 'NO CONFIRMAR (hora ' + pick.t + ')';
    conf.click();
    await new Promise(r => setTimeout(r, 5000));
    const m = document.body.innerText.match(/MB-[A-Z0-9]+/);
    return { hora: pick.t, enVentana: !!inWin, codigo: m ? m[0] : null, delta: pick.abs - nowMin, horaActual: Math.floor(nowMin / 60) + ':' + (nowMin % 60) };
  })()`);
  console.log("3) reserva:", JSON.stringify(booking));
  if (!booking || !booking.codigo) throw new Error("reserva falló: " + JSON.stringify(booking));

  // ---------- 4) esperar al CRON ----------
  let mirror = null, reminder = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 190000) {
    await sleep(12000);
    const pa = await ev(A, sa, "window.__pushes");
    const pb = await ev(B, sb, "window.__pushes");
    mirror = pa.find((p) => /Nueva reserva/.test(p.title)) || mirror;
    reminder = pb.find((p) => /Tu cita/.test(p.title)) || reminder;
    if (mirror && reminder) break;
  }
  console.log("4) espejo dueño:", JSON.stringify(mirror));
  console.log("5) recordatorio cliente:", JSON.stringify(reminder));

  // ---------- 5) resultado ----------
  const resumen = {
    cuando: new Date().toISOString(),
    reserva: booking,
    espejo_dueño: mirror,
    recordatorio_cliente: reminder,
    pushes_dueño: await ev(A, sa, "window.__pushes"),
    pushes_cliente: await ev(B, sb, "window.__pushes"),
  };
  const fs = await import("fs");
  fs.writeFileSync(OUT, JSON.stringify(resumen, null, 2));
  console.log("RESUMEN →", OUT);
  console.log(mirror && reminder ? "E2E COMPLETO ✔" : `ESPEJO ${mirror ? "OK" : "NO"}, RECORDATORIO ${reminder ? "OK" : "NO"}`);
  A.ws.close(); B.ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
