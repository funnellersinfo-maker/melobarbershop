// ============================================================
// E2E FINAL (chrome B = cliente de prueba):
//   1. Login + activar avisos push (campana → tarjeta) → test push 201
//   2. Reservar cita con hora a 16–24 min (ventana del recordatorio)
//   3. Esperar al cron y verificar en /log del worker:
//      · espejo "🆕 Nueva reserva web" → OWNER (201)
//      · recordatorio "💈 Tu cita... 20 minutos" → CLIENT (201)
// ============================================================
const ORIGIN = "https://melobarbershop.pages.dev";
const LOG_URL = "https://melo-push.mastershop-funnellers.workers.dev/log";
const TOKEN = "melo-sync-v1-4f2b";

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
    new Promise((res) => { const id = ++seq; pending.set(id, res); const msg = { id, method, params }; if (sessionId) msg.sessionId = sessionId; ws.send(JSON.stringify(msg)); });
  return { ws, send };
}

async function main() {
  const B = await cdp(9223);
  await B.send("Browser.grantPermissions", { origin: ORIGIN, permissions: ["notifications"] });

  const ev = async (expr) => {
    const { targetInfos } = (await B.send("Target.getTargets")).result;
    const t = targetInfos.filter((x) => x.type === "page" && x.url.includes("melobarbershop")).pop();
    const { sessionId } = (await B.send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result;
    const r = (await B.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sessionId)).result;
    if (r.exceptionDetails) throw new Error("page: " + JSON.stringify(r.exceptionDetails).slice(0, 250));
    return r.result.value;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // 1) login cliente
  console.log("login:", await ev(`(() => { localStorage.setItem('melo.session.v1', JSON.stringify({role:'CLIENT',id:'cl-mwzulv56x2yq1ap',name:'Cliente'})); location.reload(); return 'ok'; })()`));
  await sleep(9000);
  await B.send("Browser.grantPermissions", { origin: ORIGIN, permissions: ["notifications"] });

  // onboarding si pide nombre
  console.log("onboarding:", await ev(`(async () => {
    for (let i = 0; i < 5; i++) {
      if (!document.body.innerText.includes('¿Cómo te llamas?')) return 'no aplica';
      const inp = document.querySelector('input');
      if (!inp) { await new Promise(r => setTimeout(r, 1200)); continue; }
      const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      s.call(inp, 'Cliente Prueba');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      const b = [...document.querySelectorAll('button')].find(x => /Entrar a la app/i.test(x.textContent));
      if (!b) { await new Promise(r => setTimeout(r, 1200)); continue; }
      b.click();
      await new Promise(r => setTimeout(r, 2500));
      return 'ok';
    }
    return 'fallo';
  })()`));

  // 2) activar push (campana → tarjeta)
  console.log("activar:", await ev(`(async () => {
    for (let i = 0; i < 8; i++) {
      const bell = [...document.querySelectorAll('button')].find(x => x.getAttribute('aria-label') === 'Notificaciones');
      if (!bell) { await new Promise(r => setTimeout(r, 1500)); continue; }
      bell.click();
      await new Promise(r => setTimeout(r, 900));
      const card = [...document.querySelectorAll('div')].find(d => d.textContent && d.textContent.includes('Avisos de tus citas en este celular'));
      if (!card) { await new Promise(r => setTimeout(r, 1500)); continue; }
      const btn = [...card.querySelectorAll('button')].find(x => x.textContent.trim() === 'Activar' || x.textContent.trim() === 'Desactivar');
      if (!btn) { await new Promise(r => setTimeout(r, 1500)); continue; }
      if (btn.textContent.trim() === 'Desactivar') return 'ya activo';
      btn.click();
      return 'clic';
    }
    return 'sin tarjeta';
  })()`));
  await sleep(8000);
  const st = await ev(`(() => ({ perm: Notification.permission, marker: localStorage.getItem('melo.push.user') }))()`);
  console.log("estado cliente:", JSON.stringify(st));
  if (!st.marker) throw new Error("cliente no activado");

  // verificar el push de prueba en /log (el activador manda uno de prueba)
  await sleep(4000);
  const log1 = await (await fetch(LOG_URL, { headers: { "x-melo-sync": TOKEN } })).json();
  const testPush = log1.log.filter((e) => e.to && e.to.startsWith("CLIENT:") && /Avisos activados/.test(e.title)).slice(0, 2);
  console.log("push de prueba cliente:", JSON.stringify(testPush.map((e) => ({ st: e.st, ts: e.ts.slice(11, 19) }))));

  // 3) reservar cita a 16–24 min
  const booking = await ev(`(async () => {
    const tab = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Reservar');
    if (!tab) return 'NO TAB';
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
    if (!pick) return 'SIN HORA';
    [...document.querySelectorAll('button')].find(x => x.textContent.trim() === pick.t).click();
    await new Promise(r => setTimeout(r, 1200));
    const conf = [...document.querySelectorAll('button')].find(x => /Confirmar mi cita/.test(x.textContent));
    if (!conf) return 'NO CONFIRMAR ' + pick.t;
    conf.click();
    await new Promise(r => setTimeout(r, 5000));
    const m = document.body.innerText.match(/MB-[A-Z0-9]+/);
    return { hora: pick.t, enVentana: !!inWin, codigo: m ? m[0] : null, delta: pick.abs - nowMin };
  })()`);
  console.log("reserva:", JSON.stringify(booking));
  if (!booking || !booking.codigo) throw new Error("reserva falló: " + JSON.stringify(booking));

  // 4) esperar cron y verificar en /log
  let mirror = null, reminder = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 200000) {
    await sleep(15000);
    const log = await (await fetch(LOG_URL, { headers: { "x-melo-sync": TOKEN } })).json();
    const list = log.log;
    const since = t0 - 60000;
    mirror = list.find((e) => e.to === "OWNER" && /Nueva reserva/.test(e.title) && Date.parse(e.ts) > since) || mirror;
    reminder = list.find((e) => String(e.to).startsWith("CLIENT:") && /Tu cita/.test(e.title) && Date.parse(e.ts) > since) || reminder;
    if (mirror && reminder) break;
  }
  console.log("ESPEJO dueño   :", JSON.stringify(mirror));
  console.log("RECORDATORIO   :", JSON.stringify(reminder));
  const fs = await import("fs");
  fs.writeFileSync("/tmp/e2e_client.json", JSON.stringify({ booking, mirror, reminder }, null, 2));
  console.log(mirror && reminder ? "E2E CLIENTE COMPLETO ✔" : `ESPEJO ${mirror ? "OK" : "NO"} / RECORDATORIO ${reminder ? "OK" : "NO"}`);
  B.ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
