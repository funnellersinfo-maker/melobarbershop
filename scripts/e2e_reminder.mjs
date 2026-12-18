// Reserva una cita del cliente de prueba con hora a ~15–26 min (hora BOGOTÁ)
// y espera a que el CRON dispare el recordatorio push (~20 min antes).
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

  // hora Bogotá objetivo: ahora + ~20 min (los chips del wizard son hora Bogotá)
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
    const bogNow = new Date(Date.now() - 5 * 3600 * 1000);
    const nowMin = bogNow.getUTCHours() * 60 + bogNow.getUTCMinutes();
    // ojo: el reloj del sandbox va atrasado respecto a Cloudflare (~13 min):
    // el primer chip disponible (el más cercano que permite el lead time) es
    // el que queda dentro de la ventana REAL de 15–25 min del worker.
    const parsed = chips.map(t => { const [h, m] = t.split(':').map(Number); return { t, abs: h * 60 + m }; })
      .map(s => ({ ...s, delta: (s.abs - nowMin + 1440) % 1440 }))
      .filter(s => s.delta >= 13 && s.delta <= 45)
      .sort((a, b) => a.delta - b.delta);
    if (parsed.length === 0) return 'SIN HORA EN VENTANA: deltas ' + JSON.stringify(chips.slice(0, 6));
    const pick = parsed[0];
    [...document.querySelectorAll('button')].find(x => x.textContent.trim() === pick.t).click();
    await new Promise(r => setTimeout(r, 1200));
    const conf = [...document.querySelectorAll('button')].find(x => /Confirmar mi cita/.test(x.textContent));
    if (!conf) return 'NO CONFIRMAR ' + pick.t;
    conf.click();
    await new Promise(r => setTimeout(r, 5000));
    const m = document.body.innerText.match(/Tu código: (MB-[A-Z0-9]+)/);
    return { horaBogota: pick.t, deltaMin: pick.delta, codigo: m ? m[1] : null };
  })()`);
  console.log("reserva:", JSON.stringify(booking));
  if (!booking || !booking.codigo) throw new Error("reserva falló: " + JSON.stringify(booking));

  // esperar al CRON: recordatorio al cliente (~1 min tras entrar en ventana)
  let reminder = null, mirror2 = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 480000) { // hasta 8 min
    await sleep(20000);
    const log = await (await fetch(LOG_URL, { headers: { "x-melo-sync": TOKEN } })).json();
    const since = t0 - 60000;
    const list = log.log;
    reminder = list.find((e) => String(e.to).startsWith("CLIENT:") && /Tu cita/.test(e.title) && Date.parse(e.ts) > since) || reminder;
    mirror2 = list.find((e) => e.to === "OWNER" && /Nueva reserva/.test(e.title) && Date.parse(e.ts) > since) || mirror2;
    if (reminder) break;
  }
  console.log("ESPEJO segunda reserva :", JSON.stringify(mirror2));
  console.log("RECORDATORIO CLIENTE  :", JSON.stringify(reminder));
  console.log(reminder ? "RECORDATORIO 20 MIN ✔" : "RECORDATORIO NO LLEGÓ");
  const fs = await import("fs");
  fs.writeFileSync("/tmp/e2e_final.json", JSON.stringify({ booking, reminder, mirror2 }, null, 2));
  B.ws.close();
}
main().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
