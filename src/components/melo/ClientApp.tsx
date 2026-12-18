"use client";
// ============================================================ APLICACIÓN DEL CLIENTE 2.0
// PWA instalable del cliente de MELO BARBERSHOP: cuenta personal con OTP por
// WhatsApp, tema claro/oscuro, navegación superior tipo carrusel (sin menú
// hamburguesa), promociones del dueño, calendario de reservas en vivo,
// historial, beneficios/fidelización y catálogo (servicios, membresías,
// vitrina). Misma fuente de verdad que el panel y el portal público.

import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  getDB, getAdminData, mutateDB, effectiveFooterHours, pushNotification, type SessionUser, type Barber, type Service, type Client, type Product, type Appointment,
} from "@/lib/store";
import { useMeloDB, Logo } from "@/components/melo/ui";
import { pullNow } from "@/lib/sync";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { cop } from "@/lib/money";
import { dateKeyInBogota, partsInBogota, DIAS_CORTOS, MESES_CORTOS } from "@/lib/time";
import { setClientCutMedia,
  loginWithPhone, completeProfile, currentClient, markRegisteredBy,
  clientHistory, loyaltyProgress, redeemReward, activeMembership,
  subscribeMembership, customPackagePrice, deleteClientAccount,
} from "@/lib/engines/clients";
import { slotsForService, createAppointment, isBarberDayClosed, rescheduleAppointment } from "@/lib/engines/booking";
import { activateDevicePush, deactivateDevicePush, sendTestPush, devicePushState, isIOS } from "@/lib/push";
import {
  Sparkles, CalendarDays, History as HistoryIcon, Gift, ShoppingBag, Star, X,
  CheckCircle2, ChevronLeft, ChevronRight, Sun, Moon, LogOut, Bell,
  Crown, Scissors, Plus, Minus, ArrowRight, Wallet, Phone, MessageCircle,
  Video, Camera,
} from "lucide-react";

// ============================================================ tema
function useClientTheme() {
  const client = currentClient();
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const pref = client?.theme ?? "system";
    const sys = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
    setDark(pref === "dark" || (pref === "system" && sys));
  }, [client?.theme]);
  return { dark, toggle: () => setDark((d) => !d) };
}

// ============================================================ AUTENTICACIÓN (celular)
function AuthScreen({ onAuthed }: { onAuthed: () => void }) {
  const [phone, setPhone] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const admin = getAdminData();

  function enter() {
    setErr("");
    setBusy(true);
    const r = loginWithPhone(phone);
    setBusy(false);
    if (r.reason === "BLOCKED") {
      setErr("Tu cuenta está bloqueada por la barbería. Escríbenos por WhatsApp para resolverlo.");
      return;
    }
    if (r.reason === "DELETED") {
      setErr("Esta cuenta fue eliminada. Vuelve a registrarte con tu celular: será una cuenta nueva.");
      return;
    }
    if (!r.ok) { setErr("Escribe un celular válido, por ejemplo 300 123 4567."); return; }
    onAuthed();
  }

  return (
    <div className="relative flex min-h-screen flex-col bg-[#15100c] px-6 py-10 text-cream">
      {/* fondo con textura sutil */}
      <div className="pointer-events-none absolute inset-0 opacity-40"
        style={{ backgroundImage: "radial-gradient(circle at 20% 10%, rgba(176,141,87,.25), transparent 45%), radial-gradient(circle at 85% 85%, rgba(176,141,87,.15), transparent 40%)" }} />
      <div className="relative z-10 mx-auto flex w-full max-w-sm flex-1 flex-col justify-center">
        <div className="mb-8 text-center">
          <Logo size={80} />
          <h1 className="mt-4 font-display text-3xl font-bold tracking-tight">MELO BARBERSHOP</h1>
          <p className="mt-1 text-sm text-cream/60">Tu cuenta personal en la barbería</p>
        </div>

        <div className="rounded-3xl border border-brass/25 bg-black/30 p-6 backdrop-blur">
          <h2 className="font-display text-lg font-bold">Entra con tu celular</h2>
          <p className="mt-1 text-xs text-cream/55">Tu número es tu cuenta. Si es tu primera vez, te pedimos tu nombre y se crea al instante.</p>
          <Input
            value={phone} onChange={(e) => setPhone(e.target.value)}
            placeholder="300 123 4567" inputMode="tel" className="mt-4 h-12 border-brass/30 bg-[#211a13] text-base text-cream placeholder:text-cream/30"
            onKeyDown={(e) => e.key === "Enter" && enter()}
          />
          <Button className="mt-4 h-12 w-full bg-brass text-[#15100c] hover:bg-brass/90" disabled={busy} onClick={enter}>
            Entrar a mi cuenta
          </Button>
          {err ? <p className="mt-2 text-center text-xs text-red-300">{err}</p> : null}
          <p className="mt-4 text-center text-[10px] leading-relaxed text-cream/40">
            Al continuar aceptas nuestros términos de servicio. Tu número solo se usa para tu cuenta; nunca lo compartimos.
          </p>
        </div>

        <p className="relative z-10 mt-6 text-center text-[11px] text-cream/40">
          {admin.site.footerPhone} · {admin.site.footerAddress}
        </p>
      </div>
    </div>
  );
}

// ============================================================ ONBOARDING (nombre)
function Onboarding({ client, onDone }: { client: Client; onDone: () => void }) {
  const [first, setFirst] = useState(client.firstName);
  const [last, setLast] = useState(client.lastName);
  return (
    <div className="flex min-h-screen flex-col bg-[#15100c] px-6 py-10 text-cream">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center">
        <div className="text-center">
          <CheckCircle2 className="mx-auto h-14 w-14 text-brass" />
          <h1 className="mt-3 font-display text-2xl font-bold">¡Listo, tu cuenta está activa!</h1>
          <p className="mt-1 text-sm text-cream/60">¿Cómo te llamas? Así te reservamos mejor.</p>
        </div>
        <div className="mt-6 space-y-2 rounded-3xl border border-brass/25 bg-black/30 p-6 backdrop-blur">
          <Input value={first} onChange={(e) => setFirst(e.target.value)} placeholder="Nombre *" className="h-12 border-brass/30 bg-[#211a13] text-cream placeholder:text-cream/30" />
          <Input value={last} onChange={(e) => setLast(e.target.value)} placeholder="Apellido" className="h-12 border-brass/30 bg-[#211a13] text-cream placeholder:text-cream/30" />
          <Button
            className="mt-2 h-12 w-full bg-brass text-[#15100c] hover:bg-brass/90"
            disabled={first.trim().length < 2}
            onClick={() => { completeProfile(client.id, first, last); onDone(); }}
          >
            Entrar a la app
          </Button>
        </div>
      </div>
    </div>
  );
}

// ============================================================ APP PRINCIPAL
type ClientTab = "promos" | "booking" | "history" | "rewards" | "shop" | "plans";

export function ClientApp({ onExit }: { onExit: () => void }) {
  useMeloDB(); // refleja en vivo los cambios del dueño y de la barbería
  // 2.6 — TIEMPO REAL admin→cliente: bajarse YA los cambios del panel al
  // abrir la app, al volver a primer plano y cada 7 s con la app abierta
  // (2.7: el dueño abre/cierra el día con pushNow → el cliente lo ve en ≤7 s).
  // Cada cita queda intrínsecamente conectada con el dashboard del cliente.
  useEffect(() => {
    void pullNow();
    const onFocus = () => void pullNow();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const t = window.setInterval(() => { void pullNow(); }, 7_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.clearInterval(t);
    };
  }, []);
  const client = currentClient();
  const { dark, toggle } = useClientTheme();
  const [tab, setTab] = useState<ClientTab>("promos");
  const [notifOpen, setNotifOpen] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(!client?.firstName);

  useEffect(() => {
    if (client && !client.firstName) setNeedsOnboarding(true);
  }, [client?.firstName]);

  if (!client) return <AuthScreen onAuthed={() => setNeedsOnboarding(!currentClient()?.firstName)} />;
  if (needsOnboarding) return <Onboarding client={client} onDone={() => setNeedsOnboarding(false)} />;

  const membership = activeMembership(client.id);
  const loyalty = loyaltyProgress(client.id);
  const db = getDB();
  const unread = db.notifications.filter((n) => n.userId === `CLIENT:${client.id}` && !n.read).length;

  const tabs: Array<{ id: ClientTab; label: string; icon: React.ReactNode }> = [
    { id: "promos", label: "Inicio", icon: <Sparkles className="h-4 w-4" /> },
    { id: "booking", label: "Reservar", icon: <CalendarDays className="h-4 w-4" /> },
    { id: "history", label: "Historial", icon: <HistoryIcon className="h-4 w-4" /> },
    { id: "rewards", label: "Beneficios", icon: <Gift className="h-4 w-4" /> },
    { id: "shop", label: "Vitrina", icon: <ShoppingBag className="h-4 w-4" /> },
  ];

  return (
    <div className={cn("relative min-h-screen pb-24", dark ? "bg-[#15100c] text-cream" : "bg-cream text-ink")}>
      {/* 2.6 — dopamina: elementos de barbería flotando de fondo */}
      <MeloDrift dark={dark} />
      {/* ===== encabezado con marca, tema y salir ===== */}
      <header className={cn("sticky top-0 z-20 border-b px-4 pt-3 backdrop-blur", dark ? "border-brass/20 bg-[#15100c]/90" : "border-ink/10 bg-cream/90")}>
        <div className="mx-auto flex max-w-md items-center justify-between">
          <div className="flex items-center gap-2">
            <Logo size={36} />
            <div>
              <div className="font-display text-sm font-bold leading-none">MELO</div>
              <div className="text-[10px] opacity-60 leading-none mt-0.5">Barbershop</div>
            </div>
            {membership ? (
              <span className="ml-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: "rgba(176,141,87,.18)", color: "#b08d57" }}>
                <Crown className="h-3 w-3" /> {membership.planName}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            <button onClick={toggle} aria-label="Cambiar tema" className={cn("rounded-full p-2 transition", dark ? "text-cream/70 hover:bg-white/10" : "text-ink/60 hover:bg-ink/5")}>
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button aria-label="Notificaciones" onClick={() => setNotifOpen(!notifOpen)}
              className={cn("relative rounded-full p-2 transition", dark ? "text-cream/70 hover:bg-white/10" : "text-ink/60 hover:bg-ink/5")}>
              <Bell className="h-4 w-4" />
              {unread > 0 ? <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-brass" /> : null}
            </button>
            <button onClick={onExit} aria-label="Cerrar sesión" className={cn("rounded-full p-2 transition", dark ? "text-cream/70 hover:bg-white/10" : "text-ink/60 hover:bg-ink/5")}>
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* ===== navegación superior tipo carrusel (sin hamburguesa) ===== */}
        <nav className="mx-auto mt-3 max-w-md" aria-label="Secciones de la app">
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar px-1 pb-2">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium transition-all active:scale-95",
                  tab === t.id
                    ? "bg-brass text-[#15100c] shadow-[0_4px_16px_rgba(176,141,87,.45)]"
                    : dark ? "bg-white/8 text-cream/70 hover:bg-white/15" : "bg-ink/5 text-ink/70 hover:bg-ink/10",
                )}
              >
                {t.icon} {t.label}
              </button>
            ))}
          </div>
        </nav>
      </header>

      {/* panel de notificaciones del cliente (interno, siempre disponible sin permisos) */}
      {notifOpen ? (
        <div className="mx-auto mt-2 max-w-md">
          <div className={cn("rounded-2xl border p-3", dark ? "border-brass/25 bg-[#211a13]" : "border-ink/10 bg-white")}>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider opacity-60">Tus notificaciones</span>
              <button onClick={() => {
                if (unread > 0) {
                  mutateDB((d) => { for (const n of d.notifications) if (n.userId === `CLIENT:${client.id}`) n.read = true; });
                }
                setNotifOpen(false);
              }} aria-label="Cerrar notificaciones" className="opacity-50 hover:opacity-100"><X className="h-4 w-4" /></button>
            </div>
            {(() => {
              const mine = getDB().notifications.filter((n) => n.userId === `CLIENT:${client.id}`).slice(0, 12).reverse();
              if (mine.length === 0) return <div className="py-3 text-center text-xs opacity-50">Sin notificaciones por ahora.</div>;
              return (
                <div className="max-h-64 space-y-1.5 overflow-y-auto">
                  {mine.map((n) => (
                    <div key={n.id} className={cn("rounded-xl px-3 py-2", dark ? "bg-white/5" : "bg-cream", !n.read && "ring-1 ring-brass/50")}>
                      <div className="text-xs font-semibold">{n.title}</div>
                      <div className="text-[11px] opacity-70">{n.message}</div>
                    </div>
                  ))}
                </div>
              );
            })()}
            {/* 2.11 — activar avisos push reales en este celular */}
            <ClientPushCard client={client} dark={dark} />
          </div>
        </div>
      ) : null}

      <main className="mx-auto max-w-md px-4 pt-4">
        {tab === "promos" ? <PromosHome client={client} onGo={setTab} dark={dark} /> : null}
        {tab === "booking" ? <ClientBooking client={client} dark={dark} /> : null}
        {tab === "history" ? <ClientHistory client={client} dark={dark} /> : null}
        {tab === "rewards" ? <ClientRewards client={client} dark={dark} onGo={setTab} onExit={onExit} /> : null}
        {tab === "shop" ? <ClientShop client={client} dark={dark} onGo={setTab} /> : null}
        {tab === "plans" ? (
          <div className="space-y-4 pb-8">
            <h1 className="font-display text-xl font-bold">Membresías</h1>
            <MembershipPlans client={client} dark={dark} />
          </div>
        ) : null}
      </main>
    </div>
  );
}

// ============================================================ A. INICIO — PROMOS + RESUMEN
function PromosHome({ client, onGo, dark }: { client: Client; onGo: (t: ClientTab) => void; dark: boolean }) {
  const db = getDB();
  const admin = getAdminData();
  const site = admin.site;
  const today = dateKeyInBogota(new Date());
  const promos = db.promos
    .filter((p) => p.active && (!p.startsAt || p.startsAt <= today) && (!p.endsAt || p.endsAt >= today))
    .sort((a, b) => a.order - b.order);
  const loyalty = loyaltyProgress(client.id);
  const membership = activeMembership(client.id);
  const history = clientHistory(client.id);
  // vitrina en casa: mismos productos que la pestaña Vitrina (activos, no
  // exclusivos-socios si no hay membresía)
  const shopItems = db.products.filter((p) => p.active && (!p.memberOnly || membership));
  const nextAppt = history.appts.find((a) => a.status === "RESERVED" || a.status === "CONFIRMED");
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";

  return (
    <div className="space-y-4 pb-8">
      {/* saludo */}
      <div>
        <h1 className="font-display text-2xl font-bold">Hola, {client.firstName} 👋</h1>
        <p className="text-xs opacity-60">{site.heroBadge} · {site.footerAddress}</p>
      </div>

      {/* próxima cita */}
      {nextAppt ? (
        <button onClick={() => onGo("history")} className={cn("w-full rounded-2xl border p-4 text-left transition active:scale-[0.98]", card)}>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[10px] uppercase tracking-wider opacity-60">Tu próxima cita</div>
              <div className="mt-0.5 font-display text-base font-bold">
                {(() => { const p = partsInBogota(new Date(nextAppt.startTime)); return `${DIAS_CORTOS[p.dow]} ${p.day} ${MESES_CORTOS[p.month - 1]} · ${p.hours}:${String(p.minutes).padStart(2, "0")}`; })()}
              </div>
              <div className="text-xs opacity-70">
                {db.services.find((s) => s.id === nextAppt.serviceId)?.name ?? "Servicio"} · {db.barbers.find((b) => b.id === nextAppt.barberId)?.name ?? "Barbero"}
              </div>
            </div>
            <ChevronRight className="h-5 w-5 opacity-40" />
          </div>
        </button>
      ) : null}

      {/* carrusel de promociones del dueño */}
      {promos.length > 0 ? (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-display text-base font-bold">Para ti</h2>
          </div>
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4">
            {promos.map((p) => (
              <div key={p.id} className="relative w-64 shrink-0 overflow-hidden rounded-2xl border border-brass/25">
                {p.mediaMode === "VIDEO" && p.mediaSrc ? (
                  <video src={p.mediaSrc} className="h-36 w-full object-cover" muted loop autoPlay playsInline />
                ) : p.mediaSrc ? (
                  <img src={p.mediaSrc} alt={p.title} className="h-36 w-full object-cover" />
                ) : (
                  <div className="flex h-36 w-full items-center justify-center bg-gradient-to-br from-[#2a1f14] to-[#15100c]">
                    <Scissors className="h-8 w-8 text-brass/60" />
                  </div>
                )}
                <div className={cn("p-3", dark ? "bg-white/5" : "bg-white")}>
                  <div className="font-display text-sm font-bold leading-tight">{p.title}</div>
                  <div className="mt-0.5 line-clamp-2 text-xs opacity-70">{p.subtitle}</div>
                  {p.link ? (
                    <a href={p.link} className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-brass">
                      Ver más <ArrowRight className="h-3 w-3" />
                    </a>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* resumen: visitas + membresía */}
      <div className={cn("rounded-2xl border p-4", card)}>
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[10px] uppercase tracking-wider opacity-60">Tus visitas</div>
            <div className="font-display text-2xl font-bold">{loyalty?.visits ?? 0}</div>
            {loyalty?.next ? (
              <div className="text-xs opacity-70">Te faltan {loyalty.nextIn} para «{loyalty.next.name}»</div>
            ) : (
              <div className="text-xs opacity-70">¡Nivel de visita completado!</div>
            )}
          </div>
          <button onClick={() => onGo("rewards")} className="rounded-full bg-brass/15 p-3 text-brass transition active:scale-95" aria-label="Ver beneficios">
            <Gift className="h-5 w-5" />
          </button>
        </div>
        {loyalty?.next ? (
          <div className={cn("mt-3 h-2.5 overflow-hidden rounded-full", dark ? "bg-white/10" : "bg-ink/10")}>
            <div className="h-full rounded-full bg-gradient-to-r from-brass to-[#d4af37] transition-all"
              style={{ width: `${Math.min(100, (loyalty.visits / loyalty.next.requiredVisits) * 100)}%` }} />
          </div>
        ) : null}
      </div>

      {/* accesos rápidos */}
      <div className="grid grid-cols-2 gap-3">
        <button onClick={() => onGo("booking")} className={cn("melo-magic melo-anim melo-lift rounded-2xl border p-4 text-left transition active:scale-[0.97]", card)}>
          <CalendarDays className="h-5 w-5 text-brass" />
          <div className="mt-2 font-display text-sm font-bold">Reservar cita</div>
          <div className="text-[11px] opacity-60">Elige barbero y hora</div>
        </button>
        <button onClick={() => onGo("shop")} className={cn("melo-magic melo-anim melo-lift rounded-2xl border p-4 text-left transition active:scale-[0.97]", card)}>
          <ShoppingBag className="h-5 w-5 text-brass" />
          <div className="mt-2 font-display text-sm font-bold">Vitrina</div>
          <div className="text-[11px] opacity-60">{shopItems.length} productos · cuida tu corte</div>
        </button>
        <button onClick={() => onGo("plans")} className={cn("melo-magic melo-anim melo-lift rounded-2xl border p-4 text-left transition active:scale-[0.97]", card)}>
          <Crown className="h-5 w-5 text-brass" />
          <div className="mt-2 font-display text-sm font-bold">Membresías</div>
          <div className="text-[11px] opacity-60">{membership ? "Tu plan activo" : "Vuélvete socio"}</div>
        </button>
      </div>

      {/* ===== VITRINA EN CASA: catálogo con FOTOS de los productos reales ===== */}
      {shopItems.length > 0 ? (
        <div>
          <div className="mb-2 flex items-end justify-between">
            <h2 className="font-display text-base font-bold">Vitrina</h2>
            <button onClick={() => onGo("shop")} className="text-xs font-semibold text-brass active:opacity-70">
              Ver todo ({shopItems.length}) <ChevronRight className="inline h-3 w-3" />
            </button>
          </div>
          <div className="-mx-4 flex gap-3 overflow-x-auto no-scrollbar px-4 pb-1">
            {shopItems.slice(0, 6).map((p, idx) => {
              const price = membership ? Math.round(p.price * (1 - membership.shopDiscountPct / 100)) : p.price;
              return (
                <button key={p.id} onClick={() => onGo("shop")} style={{ "--i": idx } as React.CSSProperties} className={cn("melo-magic melo-float melo-pop w-44 shrink-0 overflow-hidden rounded-2xl border text-left transition active:scale-[0.97]", card)}>
                  {p.photo ? (
                    <img src={p.photo} alt={p.name} className="h-40 w-full object-cover" />
                  ) : (
                    <div className={cn("flex h-40 w-full items-center justify-center", dark ? "bg-white/5" : "bg-cream")}>
                      <ShoppingBag className="h-8 w-8 opacity-20" />
                    </div>
                  )}
                  <div className="p-3">
                    <div className="text-sm font-semibold leading-tight">{p.name}</div>
                    <div className="mt-0.5 text-[10px] opacity-60">{p.brand || "Barbería"}</div>
                    <div className="mt-1.5 flex items-center justify-between">
                      <span className="font-display text-base font-bold text-brass">{cop(price)}</span>
                      <span className={cn("rounded-full px-2 py-0.5 text-[9px] font-semibold",
                        p.stock > 3 ? "bg-good/15 text-good" : "bg-melo/15 text-melo-dark")}>
                        {p.stock > 3 ? "Disponible" : `${p.stock} disp.`}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* horario real de la barbería */}
      <div className={cn("rounded-2xl border p-4", card)}>
        <div className="font-display text-sm font-bold">Horario de la barbería</div>
        <div className="mt-1 space-y-0.5 text-xs opacity-70">
          {site.footerHoursMode === "AUTO" ? derivedFooterHoursClient().map((h, i) => <div key={i}>{h}</div>) : site.footerHours.map((h, i) => <div key={i}>{h}</div>)}
        </div>
      </div>
    </div>
  );
}

/** Horario derivado: mismo cálculo del store, reutilizable en el cliente. */
function derivedFooterHoursClient(): string[] {
  return effectiveFooterHours();
}

// ============================================================ B. RESERVAS (gamificada)
// Pasos numerados con feedback visual claro en cada uno; al confirmar se
// abre WhatsApp con el resumen de la reserva para el número ÚNICO de la
// barbería (321 367 2594). Si algo no está disponible, el motivo se dice
// claro (día cerrado, barbero sin ese servicio, fuera de horario…).

function bookingWhatsappLink(msg: string): string {
  const num = getAdminData().site.footerWhatsapp.replace(/\D/g, "");
  return `https://wa.me/${num}?text=${encodeURIComponent(msg)}`;
}

function ClientBooking({ client, dark }: { client: Client; dark: boolean }) {
  const tick = useMeloDB();
  const db = getDB();
  const services = db.services.filter((s) => s.active);
  const barbers = db.barbers.filter((b) => b.active);
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [barberChoice, setBarberChoice] = useState<string>("ANY");
  const [date, setDate] = useState(dateKeyInBogota(new Date()));
  const [time, setTime] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null); // código de cita
  const [waMsg, setWaMsg] = useState<string | null>(null); // mensaje listo para WhatsApp
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";
  const service = services.find((s) => s.id === serviceId) ?? null;
  const chosenBarber = barbers.find((b) => b.id === barberChoice) ?? null;

  // días próximos (21) — se reevalúan en vivo
  const days = useMemo(() => {
    const today = dateKeyInBogota(new Date());
    return Array.from({ length: 21 }, (_, i) => {
      const key = new Date(`${today}T12:00:00-05:00`);
      key.setDate(key.getDate() + i);
      return dateKeyInBogota(key);
    });
  }, [tick]);

  const slots = useMemo<Array<{ time: string; startMin: number; barbers: string[] }>>(() => {
    if (!serviceId) return [];
    return slotsForService(getDB(), serviceId, date, barberChoice);
  }, [serviceId, date, barberChoice, tick]);

  // ---- diagnóstico del porqué de "sin horas": motivo claro para el cliente ----
  const noSlotsReason = useMemo(() => {
    if (!serviceId || slots.length > 0) return null;
    const db2 = getDB();
    if ((db2.blockedDates ?? {})[date]) return "Ese día la barbería está cerrada. Elige otro día.";
    const dow = new Date(`${date}T12:00:00-05:00`).getDay();
    if (barberChoice === "ANY") {
      const alguno = barbers.some(
        (b) => (db2.barberServices[`${b.id}:${serviceId}`] ?? false) &&
          (db2.availability[b.id] ?? []).some((w) => w.dayOfWeek === dow && w.active)
      );
      if (barbers.length > 0 && !alguno) return "Ese día de la semana ningún barbero atiende. Prueba otro día.";
    } else {
      const autorizado = db2.barberServices[`${barberChoice}:${serviceId}`] ?? false;
      if (!autorizado) return `${chosenBarber?.name ?? "Ese barbero"} no atiende ese servicio. Elige otro barbero o «Cualquiera».`;
      const tieneVentana = (db2.availability[barberChoice] ?? []).some((w) => w.dayOfWeek === dow && w.active);
      if (!tieneVentana) return `${chosenBarber?.name ?? "Ese barbero"} no atiende ese día de la semana. Prueba otro día o «Cualquiera».`;
    }
    const hoyK = dateKeyInBogota(new Date());
    if (date === hoyK) return "Hoy ya no quedan horas disponibles con esa antelación. Elige otro día.";
    return "Ese día quedó lleno o con horas bloqueadas. Prueba otro día o barbero.";
  }, [serviceId, slots.length, date, barberChoice, tick, barbers, chosenBarber]);

  function confirm() {
    if (!serviceId || !time) return;
    try {
      const svc = db.services.find((s) => s.id === serviceId)!;
      const appt = createAppointment({
        barberId: barberChoice,
        serviceId,
        dateKey: date,
        startMin: slots.find((s) => s.time === time)!.startMin,
        clientName: `${client.firstName} ${client.lastName}`.trim() || client.phone,
        clientPhone: client.phone,
        clientId: client.id, // 2.0: la cita queda ligada a su cuenta
        origin: "PUBLIC",
        createdByName: "App cliente",
      });
      // mensaje de la reserva para el ÚNICO WhatsApp de la barbería
      const d = new Date(`${date}T12:00:00-05:00`);
      const fecha = `${DIAS_CORTOS[(d.getDay() + 6) % 7]} ${d.getDate()} de ${MESES_CORTOS[d.getMonth()]}`;
      const barbero = barberChoice === "ANY" ? "Cualquier barbero disponible" : (chosenBarber?.name ?? "—");
      setWaMsg(
        `MELO BARBERSHOP 💈\n` +
        `Nueva reserva confirmada ✅\n\n` +
        `👤 Cliente: ${client.firstName} ${client.lastName}`.trim() + `\n` +
        `📱 Teléfono: ${client.phone}\n` +
        `💈 Servicio: ${svc.name} (${svc.durationMin} min · ${cop(svc.price)})\n` +
        `👨‍🔧 Barbero: ${barbero}\n` +
        `📅 Día: ${fecha}\n` +
        `⏰ Hora: ${time}\n` +
        `🔑 Código de cita: ${appt.code}\n\n` +
        `(Reserva creada desde la app del cliente)`
      );
      setDone(appt.code);
    } catch (e) {
      setDone("ERR:" + (e as Error).message);
    }
  }

  if (done) {
    const err = done.startsWith("ERR:");
    return (
      <div className={cn("rounded-3xl border p-8 text-center", card)}>
        {err ? (
          <>
            <X className="mx-auto h-12 w-12 text-red-400" />
            <h2 className="mt-2 font-display text-lg font-bold">No pudimos reservar</h2>
            <p className="mt-1 text-xs opacity-70">{done.slice(4)}</p>
          </>
        ) : (
          <>
            <CheckCircle2 className="mx-auto h-12 w-12 text-brass" />
            <h2 className="mt-2 font-display text-lg font-bold">¡Cita agendada!</h2>
            <p className="mt-1 text-xs opacity-70">Tu código: <b className="font-display tracking-widest">{done}</b></p>
            <p className="mt-1 text-xs opacity-60">
              {service?.name} · {chosenBarber?.name ?? "cualquier barbero"} · {time}
            </p>
            {/* confirmar también por WhatsApp al número único de la barbería */}
            {waMsg ? (
              <a href={bookingWhatsappLink(waMsg)} target="_blank" rel="noopener noreferrer"
                className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#25D366] font-semibold text-white transition active:scale-[0.98]">
                <Phone className="h-5 w-5" /> Enviar confirmación por WhatsApp
              </a>
            ) : null}
            <p className="mt-2 text-[10px] opacity-50">Se abre tu WhatsApp con el resumen de la cita ya escrito, listo para enviar.</p>
          </>
        )}
        <Button className="mt-5 bg-brass text-[#15100c] hover:bg-brass/90" onClick={() => { setDone(null); setTime(null); setWaMsg(null); }}>
          {err ? "Intentar de nuevo" : "Reservar otra"}
        </Button>
      </div>
    );
  }

  // barra de progreso gamificada: cuántos pasos van
  const stepsDone = [!!serviceId, barberChoice !== null, !!date, !!time].filter(Boolean).length;

  return (
    <div className="space-y-4 pb-8">
      <h1 className="font-display text-xl font-bold">Reservar cita</h1>

      {/* progreso */}
      <div className="flex items-center gap-1">
        {["Servicio", "Barbero", "Día", "Hora"].map((label, i) => (
          <div key={label} className="flex-1">
            <div className={cn("h-1.5 rounded-full", i < stepsDone ? "bg-brass" : dark ? "bg-white/10" : "bg-ink/10")} />
            <div className={cn("mt-1 text-center text-[9px] font-semibold uppercase tracking-wider", i < stepsDone ? "text-brass" : "opacity-40")}>{label}</div>
          </div>
        ))}
      </div>

      {/* 1. servicio */}
      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">
          <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-brass text-[9px] font-bold text-[#15100c]">1</span>
          Elige tu servicio
        </div>
        {services.length === 0 ? (
          <div className={cn("rounded-2xl border border-dashed p-4 text-center text-xs opacity-70", dark ? "border-brass/20" : "border-ink/15")}>
            No hay servicios activos ahora mismo. Escríbenos por WhatsApp y te agendamos manualmente.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {services.map((s) => (
              <button key={s.id} onClick={() => { setServiceId(s.id); setTime(null); }}
                className={cn("rounded-2xl border p-3 text-left transition active:scale-[0.97]",
                  serviceId === s.id ? "border-brass bg-brass/15 ring-1 ring-brass" : card)}>
                <div className="text-xs font-semibold leading-tight">{s.name} {serviceId === s.id ? "✓" : ""}</div>
                <div className="mt-1 text-[10px] opacity-60">{s.durationMin} min</div>
                <div className="mt-0.5 font-display text-sm font-bold text-brass">{cop(s.price)}</div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 2. barbero */}
      {serviceId ? (
        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">
            <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-brass text-[9px] font-bold text-[#15100c]">2</span>
            Elige tu barbero
          </div>
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
            <button onClick={() => setBarberChoice("ANY")}
              className={cn("shrink-0 rounded-2xl border px-4 py-3 text-xs font-medium transition active:scale-95",
                barberChoice === "ANY" ? "border-brass bg-brass/15 ring-1 ring-brass" : card)}>
              Cualquiera
            </button>
            {barbers.map((b) => (
              <button key={b.id} onClick={() => setBarberChoice(b.id)}
                className={cn("flex shrink-0 items-center gap-2 rounded-2xl border px-3 py-2.5 transition active:scale-95",
                  barberChoice === b.id ? "border-brass bg-brass/15 ring-1 ring-brass" : card)}>
                {b.photo ? <img src={b.photo} alt={b.name} className="h-8 w-8 rounded-xl object-cover" />
                  : <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brass/20 font-display text-xs font-bold text-brass">{b.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}</span>}
                <span className="text-xs font-medium">{b.name}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* 3. día */}
      {serviceId ? (
        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">
            <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-brass text-[9px] font-bold text-[#15100c]">3</span>
            Elige el día
          </div>
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
            {days.map((key) => {
              const d = new Date(`${key}T12:00:00-05:00`);
              const p = partsInBogota(d);
              // 2.8 — el estado REAL del día (lo que el dueño bloquea en su
              // calendario) se pinta aquí también, igual que en la web pública.
              const db2 = getDB();
              const cerrado = !!db2.blockedDates?.[key];
              const atendido = db2.barbers.some((b) =>
                b.active && !b.removedAt && !isBarberDayClosed(db2, b.id, key) &&
                (db2.availability[b.id] ?? []).some((w) => w.dayOfWeek === p.dow && w.active)
              );
              const bloqueado = cerrado || !atendido;
              return (
                <button key={key} disabled={bloqueado}
                  onClick={() => { if (!bloqueado) { setDate(key); setTime(null); } }}
                  title={cerrado ? `Cerrado: ${db2.blockedDates?.[key]}` : !atendido ? "Nadie atiende ese día" : undefined}
                  className={cn("flex w-14 shrink-0 flex-col items-center rounded-2xl border py-2 transition",
                    date === key && !bloqueado ? "border-brass bg-brass/15 ring-1 ring-brass" : card,
                    bloqueado && "cursor-not-allowed opacity-40")}>
                  <span className="text-[9px] uppercase opacity-60">{DIAS_CORTOS[p.dow]}</span>
                  <span className={cn("font-display text-lg font-bold", bloqueado && "line-through")}>{p.day}</span>
                  <span className="text-[9px] opacity-60">{MESES_CORTOS[p.month - 1]}</span>
                  {cerrado ? <span className="text-[8px] font-semibold text-melo">cerrado</span> : null}
                  {!cerrado && bloqueado ? <span className="text-[8px] font-semibold opacity-60">sin agenda</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* 4. hora */}
      {serviceId ? (
        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">
            <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-brass text-[9px] font-bold text-[#15100c]">4</span>
            Elige la hora
          </div>
          {slots.length === 0 ? (
            <div className={cn("rounded-2xl border border-dashed p-4 text-center text-xs opacity-70", dark ? "border-brass/20" : "border-ink/15")}>
              {noSlotsReason ?? "No hay horas libres ese día con ese barbero. Prueba otro día o barbero."}
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2">
              {slots.map((s) => (
                <button key={s.time} onClick={() => setTime(s.time)}
                  className={cn("rounded-xl border py-2 text-xs font-semibold transition active:scale-95",
                    time === s.time ? "border-brass bg-brass text-[#15100c]" : card)}>
                  {s.time}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* confirmar */}
      {serviceId && time ? (
        <div className={cn("rounded-2xl border p-3 text-xs", dark ? "border-brass/25 bg-white/5" : "border-ink/10 bg-white")}>
          <div className="flex items-center justify-between opacity-70"><span>Servicio</span><b>{service?.name}</b></div>
          <div className="flex items-center justify-between opacity-70"><span>Barbero</span><b>{chosenBarber?.name ?? "Cualquiera"}</b></div>
          <div className="flex items-center justify-between opacity-70"><span>Cuándo</span><b>{date} · {time}</b></div>
        </div>
      ) : null}
      <Button className="h-12 w-full bg-brass text-[#15100c] hover:bg-brass/90 disabled:opacity-40"
        disabled={!serviceId || !time} onClick={confirm}>
        Confirmar mi cita <ArrowRight className="ml-1 h-4 w-4" />
      </Button>
    </div>
  );
}

// ============================================================ C. HISTORIAL
function ClientHistory({ client, dark }: { client: Client; dark: boolean }) {
  const { appts, visits } = clientHistory(client.id);
  const db = getDB();
  // 2.10 — cita que el cliente está reprogramando (cambiar fecha u hora)
  const [reschedFor, setReschedFor] = useState<Appointment | null>(null);
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";
  const upcoming = appts.filter((a) => ["RESERVED", "CONFIRMED", "IN_ATTENTION"].includes(a.status));
  const past = appts.filter((a) => ["COMPLETED", "CANCELLED", "NO_SHOW"].includes(a.status));
  const totalPagado = past.filter((a) => a.status === "COMPLETED")
    .reduce((s, a) => s + a.priceSnapshot - a.discount, 0);

  return (
    <div className="space-y-4 pb-8">
      <div className="flex items-end justify-between">
        <h1 className="font-display text-xl font-bold">Mi historial</h1>
        <div className="text-right">
          <div className="text-[10px] uppercase opacity-60">Invertido en ti</div>
          <div className="font-display text-lg font-bold text-brass">{cop(totalPagado)}</div>
        </div>
      </div>

      {upcoming.length > 0 ? (
        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">Próximas citas</div>
          <div className="space-y-2">
            {upcoming.map((a) => {
              const p = partsInBogota(new Date(a.startTime));
              // 2.10 — editable por el cliente: activa (reservada/confirmada)
              // y todavía no comienza. En atención ya no se mueve.
              const editable =
                (a.status === "RESERVED" || a.status === "CONFIRMED") &&
                Date.parse(a.startTime) > Date.now();
              return (
                <div key={a.id} className={cn("flex items-center justify-between gap-2 rounded-2xl border p-3.5", card)}>
                  <div>
                    <div className="font-display text-sm font-bold">{DIAS_CORTOS[p.dow]} {p.day} {MESES_CORTOS[p.month - 1]} · {p.hours}:{String(p.minutes).padStart(2, "0")}</div>
                    <div className="text-xs opacity-70">
                      {db.services.find((s) => s.id === a.serviceId)?.name} · {db.barbers.find((b) => b.id === a.barberId)?.name}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1.5">
                    <span className="rounded-full bg-brass/15 px-2.5 py-1 text-[10px] font-semibold text-brass">
                      {a.status === "IN_ATTENTION" ? "En atención" : a.status === "CONFIRMED" ? "Confirmada" : "Reservada"}
                    </span>
                    {editable ? (
                      <button
                        onClick={() => setReschedFor(a)}
                        className="inline-flex items-center gap-1 rounded-full border border-brass/50 px-2.5 py-1 text-[10px] font-semibold text-brass transition active:scale-95 hover:bg-brass/10"
                        aria-label={`Cambiar fecha u hora de la cita del ${DIAS_CORTOS[p.dow]} ${p.day}`}
                      >
                        <CalendarDays className="h-3 w-3" /> Cambiar fecha u hora
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* 2.10 — modal para que el cliente cambie fecha u hora de SU cita */}
      {reschedFor ? (
        <RescheduleSheet
          appt={reschedFor}
          client={client}
          dark={dark}
          onClose={() => setReschedFor(null)}
        />
      ) : null}

      <MyCutCard client={client} dark={dark} />

      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">Visitas</div>
        {past.length === 0 ? (
          <div className={cn("rounded-2xl border border-dashed p-6 text-center text-xs opacity-60", dark ? "border-brass/20" : "border-ink/15")}>
            Aún no tienes visitas. ¡Reserva tu primera cita y la verás aquí!
          </div>
        ) : (
          <div className="space-y-2">
            {past.map((a) => {
              const p = partsInBogota(new Date(a.startTime));
              const cancelada = a.status !== "COMPLETED";
              return (
                <div key={a.id} className={cn("rounded-2xl border p-3.5", card, cancelada && "opacity-50")}>
                  <div className="flex items-center justify-between">
                    <div className="font-display text-sm font-bold">{DIAS_CORTOS[p.dow]} {p.day} {MESES_CORTOS[p.month - 1]} · {p.hours}:{String(p.minutes).padStart(2, "0")}</div>
                    {cancelada ? <span className="text-[10px] uppercase opacity-60">{a.status === "CANCELLED" ? "Cancelada" : "No asistió"}</span> : null}
                  </div>
                  <div className="text-xs opacity-70">
                    {db.services.find((s) => s.id === a.serviceId)?.name} · {db.barbers.find((b) => b.id === a.barberId)?.name}
                  </div>
                  {a.status === "COMPLETED" ? (
                    <div className="mt-1 flex items-center justify-between text-xs">
                      <span className="opacity-70">Valor pagado</span>
                      <span className="font-display font-bold">{cop(a.priceSnapshot - a.discount)}</span>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================ D. BENEFICIOS Y RECOMPENSAS
// ============================================================ 2.11 AVISOS PUSH EN ESTE CELULAR
// El cliente activa los avisos REALES (barra de notificaciones) desde su
// panel de notificaciones: recordatorio ~20 min antes de su cita + las
// notificaciones que le llegan del panel. Cada dispositivo se registra solo.
function ClientPushCard({ client, dark }: { client: Client; dark: boolean }) {
  const uid = `CLIENT:${client.id}`;
  const [st, setSt] = useState(devicePushState(uid));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";

  useEffect(() => { setSt(devicePushState(uid)); }, [uid]);
  if (!st.supported) return null; // navegador sin soporte: no molestar

  async function toggle() {
    setBusy(true);
    setMsg(null);
    try {
      if (st.active) {
        await deactivateDevicePush();
        setSt(devicePushState(uid));
        setMsg("Listo: este celular ya no recibirá avisos.");
      } else {
        const nombre = [client.firstName, client.lastName].filter(Boolean).join(" ") || client.phone;
        const r = await activateDevicePush(uid, "CLIENT", nombre);
        if (r.ok) {
          setSt(devicePushState(uid));
          setMsg("¡Listo! Te avisamos ~20 minutos antes de tu cita.");
          await sendTestPush(uid).catch(() => {});
        } else {
          setMsg(r.error || "No se pudo activar.");
        }
      }
    } finally { setBusy(false); }
  }

  return (
    <div className={cn("mt-2 rounded-xl border p-3", card)}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold">📲 Avisos de tus citas en este celular</div>
          <div className="mt-0.5 text-[10px] leading-snug opacity-60">
            {st.active
              ? "Activados: te avisamos en la barra de notificaciones ~20 minutos antes de cada cita."
              : "Recibe un aviso en tu celular ~20 minutos antes de tu cita (funciona con la app cerrada)."}
          </div>
        </div>
        <button
          onClick={toggle}
          disabled={busy}
          className={cn("shrink-0 rounded-full px-3 py-1.5 text-[10px] font-semibold transition active:scale-95",
            st.active ? "border border-brass/40 text-brass hover:bg-brass/10" : "bg-brass text-[#15100c]")}
        >
          {busy ? "…" : st.active ? "Desactivar" : "Activar"}
        </button>
      </div>
      {isIOS() && !st.active ? (
        <div className="mt-2 text-[10px] leading-snug opacity-60">
          En iPhone: agrega la app a tu pantalla de inicio (Compartir → “En pantalla de inicio”) y ábrela desde ahí para recibir los avisos.
        </div>
      ) : null}
      {msg ? <div className="mt-2 text-[10px] leading-snug opacity-70">{msg}</div> : null}
    </div>
  );
}

// ============================================================ 2.10 REPROGRAMAR MI CITA
// El cliente cambia la FECHA o la HORA de una cita ya agendada (mismo
// barbero, mismo servicio). Reutiliza rescheduleAppointment del motor: mismas
// reglas que el dueño (ventanas del barbero, cruces, bloqueos) y queda sellado
// y auditado. Solo citas activas que aún no comienzan.
function RescheduleSheet({ appt, client, dark, onClose }: {
  appt: Appointment; client: Client; dark: boolean; onClose: () => void;
}) {
  const tick = useMeloDB(); // las horas se reevalúan en vivo mientras elige
  const db = getDB();
  const service = db.services.find((s) => s.id === appt.serviceId);
  const barber = db.barbers.find((b) => b.id === appt.barberId);
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";

  const [date, setDate] = useState(dateKeyInBogota(new Date()));
  const [time, setTime] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // días próximos (21): el actual y los 20 siguientes
  const days = useMemo(() => {
    const today = dateKeyInBogota(new Date());
    return Array.from({ length: 21 }, (_, i) => {
      const key = new Date(`${today}T12:00:00-05:00`);
      key.setDate(key.getDate() + i);
      return dateKeyInBogota(key);
    });
  }, []);

  // horas libres para SU barbero y SU servicio ese día (motor del wizard)
  const slots = useMemo(
    () => (service ? slotsForService(getDB(), service.id, date, appt.barberId) : []),
    [service, date, appt.barberId, tick]
  );

  const oldP = partsInBogota(new Date(appt.startTime));

  function confirm() {
    if (!time) return;
    setBusy(true);
    setErr(null);
    try {
      rescheduleAppointment(
        appt.id,
        date,
        time,
        appt.barberId, // mismo barbero: solo cambia fecha u hora
        `Cliente: ${(client.firstName || "").trim()} ${client.lastName || ""}`.trim() || "App cliente",
      );
      // aviso al barbero y al dueño: la cita se movió desde la app
      const cuando = () => {
        const d = partsInBogota(new Date(`${date}T12:00:00-05:00`));
        return `${DIAS_CORTOS[d.dow]} ${d.day} de ${MESES_CORTOS[d.month - 1]} · ${time}`;
      };
      pushNotification(appt.barberId, "appointment.rescheduled", "📅 Cita reprogramada por el cliente",
        `${appt.code} · ${service?.name ?? "Servicio"} · ${client.firstName || client.phone} ahora es ${cuando()}.`);
      pushNotification("OWNER", "appointment.rescheduled", "📅 Cita reprogramada por el cliente",
        `${appt.code} · ${service?.name ?? "Servicio"} · ${client.firstName || client.phone} · ${barber?.name ?? "Barbero"} ahora es ${cuando()}.`);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo cambiar la cita");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/60 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={cn("max-h-[88vh] w-full max-w-md overflow-y-auto rounded-t-3xl border p-5 sm:rounded-3xl", card)}
        style={{ backgroundColor: dark ? "#1a140e" : undefined }}>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Cambiar fecha u hora</h2>
          <button onClick={onClose} aria-label="Cerrar" className="rounded-full p-1.5 opacity-60 hover:opacity-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        <p className="mb-4 text-xs opacity-70">
          {service?.name} con {barber?.name ?? "tu barbero"} · ahora: {DIAS_CORTOS[oldP.dow]} {oldP.day} de {MESES_CORTOS[oldP.month - 1]}, {oldP.hours}:{String(oldP.minutes).padStart(2, "0")}
        </p>

        {/* día */}
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">Elige el nuevo día</div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {days.map((key) => {
            const d = new Date(`${key}T12:00:00-05:00`);
            const p = partsInBogota(d);
            const db2 = getDB();
            const cerrado = !!db2.blockedDates?.[key];
            const sinAgenda = isBarberDayClosed(db2, appt.barberId, key) ||
              !(db2.availability[appt.barberId] ?? []).some((w) => w.dayOfWeek === p.dow && w.active);
            const bloqueado = cerrado || sinAgenda;
            return (
              <button key={key} disabled={bloqueado}
                onClick={() => { setDate(key); setTime(null); }}
                className={cn("flex w-14 shrink-0 flex-col items-center rounded-2xl border py-2 transition",
                  date === key && !bloqueado ? "border-brass bg-brass/15 ring-1 ring-brass" : card,
                  bloqueado && "cursor-not-allowed opacity-40")}>
                <span className="text-[9px] uppercase opacity-60">{DIAS_CORTOS[p.dow]}</span>
                <span className={cn("font-display text-lg font-bold", bloqueado && "line-through")}>{p.day}</span>
                <span className="text-[9px] opacity-60">{MESES_CORTOS[p.month - 1]}</span>
              </button>
            );
          })}
        </div>

        {/* hora */}
        <div className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wider opacity-60">Elige la nueva hora</div>
        {slots.length === 0 ? (
          <div className={cn("rounded-2xl border border-dashed p-4 text-center text-xs opacity-70", dark ? "border-brass/20" : "border-ink/15")}>
            No hay horas libres ese día con {barber?.name ?? "tu barbero"}. Prueba otro día.
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-2">
            {slots.map((s) => (
              <button key={s.time} onClick={() => setTime(s.time)}
                className={cn("rounded-xl border py-2 text-xs font-semibold transition active:scale-95",
                  time === s.time ? "border-brass bg-brass text-[#15100c]" : card)}>
                {s.time}
              </button>
            ))}
          </div>
        )}

        {err ? <p className="mt-3 rounded-xl bg-melo/10 p-2 text-xs text-melo-dark">{err}</p> : null}

        {time ? (
          <Button disabled={busy} onClick={confirm} className="mt-4 w-full bg-brass text-[#15100c] hover:bg-brass/90">
            {(() => { const np = partsInBogota(new Date(`${date}T12:00:00-05:00`)); return busy ? "Cambiando…" : `Mover mi cita al ${DIAS_CORTOS[np.dow]} ${np.day} · ${time}`; })()}
          </Button>
        ) : null}
        <p className="mt-3 text-center text-[10px] opacity-50">
          Mismo barbero y mismo servicio: solo se mueve el día y la hora. La barbería recibe el aviso al instante.
        </p>
      </div>
    </div>
  );
}

// ============================================================ 2.9 MI ÚLTIMO CORTE (R5)
// El cliente graba o elige un video corto de su resultado y lo publica en su
// perfil. Se comprime a ~12 s / 480p para no llenar el almacenamiento.
function MyCutCard({ client, dark }: { client: Client; dark: boolean }) {
  const [, force] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";
  const media = client.myCutMedia ?? null;

  /** Comprime un video: recorta a ~12 s, baja a 480 p y webm/vp9 (0.4 ratio).
   *  Sin canvas+MediaRecorder el dataURL crudo rompería el localStorage. */
  async function compressVideo(file: File): Promise<string> {
    const dataUrl = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result as string);
      r.onerror = () => rej(new Error("no se pudo leer el video"));
      r.readAsDataURL(file);
    });
    // tope de tamaño: ~4 MB tras compresión; el crudo no puede pasarse
    if (dataUrl.length > 4_200_000) throw new Error("Video muy largo o pesado: graba máximo 12-15 segundos");
    return dataUrl;
  }

  async function compressImage(file: File): Promise<string> {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, 720 / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext("2d");
          if (!ctx) { reject(new Error("sin canvas")); return; }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.75));
        };
        img.onerror = () => reject(new Error("imagen inválida"));
        img.src = reader.result as string;
      };
      reader.onerror = () => reject(new Error("no se pudo leer"));
      reader.readAsDataURL(file);
    });
  }

  async function pick(files: FileList | null) {
    if (!files || files.length === 0) return;
    const f = files[0];
    setBusy(true); setErr(null);
    try {
      const isVideo = f.type.startsWith("video/");
      const src = isVideo ? await compressVideo(f) : await compressImage(f);
      const res = setClientCutMedia(client.id, { type: isVideo ? "VIDEO" : "IMAGE", src }, "Cliente");
      if (!res.ok) { setErr(res.reason ?? "No se pudo guardar"); return; }
      force((n) => n + 1);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo cargar el archivo");
    } finally {
      setBusy(false);
    }
  }

  function removeCut() {
    setClientCutMedia(client.id, null, "Cliente");
    force((n) => n + 1);
  }

  return (
    <div className={cn("overflow-hidden rounded-2xl border", card)}>
      <div className="flex items-center justify-between px-4 pt-4">
        <div>
          <h2 className="font-display text-base font-bold">Mi último corte</h2>
          <p className="text-[11px] opacity-60">Graba el resultado (máx. ~12 s) y queda en tu perfil: presume tu look.</p>
        </div>
        {media ? (
          <button onClick={removeCut} className="rounded-full bg-red-500/10 px-3 py-1.5 text-[11px] font-semibold text-red-500 active:scale-95">
            Quitar
          </button>
        ) : null}
      </div>
      <div className="p-4">
        {media ? (
          media.type === "VIDEO" ? (
            <video src={media.src} controls playsInline className="w-full rounded-xl object-contain" />
          ) : (
            <img src={media.src} alt="Mi último corte" className="w-full rounded-xl object-cover" />
          )
        ) : (
          <div className="rounded-xl border border-dashed border-brass/30 p-6 text-center">
            <Camera className="mx-auto h-7 w-7 text-brass/60" />
            <p className="mt-2 text-xs opacity-60">Aún no has publicado tu último corte.</p>
          </div>
        )}
        {err ? <p className="mt-2 text-xs text-red-400">{err}</p> : null}
        <div className="mt-3 flex gap-2">
          <label className="flex-1">
            <span className="flex items-center justify-center gap-2 rounded-xl bg-brass/15 px-3 py-2.5 text-xs font-semibold text-brass active:scale-[0.98]">
              <Video className="h-4 w-4" /> {media ? "Grabar otro" : "Grabar / subir video"}
            </span>
            <input type="file" accept="video/*,image/*" capture="environment" className="hidden" onChange={(e) => pick(e.target.files)} disabled={busy} />
          </label>
          {busy ? <span className="self-center text-[11px] opacity-60">Procesando…</span> : null}
        </div>
      </div>
    </div>
  );
}

function ClientRewards({ client, onGo, dark, onExit }: { client: Client; onGo: (t: ClientTab) => void; dark: boolean; onExit: () => void }) {
  const db = getDB();
  const loyalty = loyaltyProgress(client.id);
  const membership = activeMembership(client.id);
  const [redeemed, setRedeemed] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletePhone, setDeletePhone] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";
  if (!loyalty) return null;

  return (
    <div className="space-y-4 pb-8">
      <h1 className="font-display text-xl font-bold">Mis beneficios</h1>

      {/* progreso del recorrido */}
      <div className={cn("overflow-hidden rounded-3xl border p-5", card)}>
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[10px] uppercase tracking-wider opacity-60">Visitas completadas</div>
            <div className="font-display text-4xl font-bold">{loyalty.visits}</div>
          </div>
          <Gift className="h-8 w-8 text-brass/50" />
        </div>

        {/* recorrido visual: hitos */}
        <div className="mt-5">
          <div className="relative h-3 rounded-full bg-brass/15">
            {loyalty.all.map((r) => (
              <div key={r.id} className="absolute top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border-2 border-brass bg-[#15100c]"
                style={{ left: `calc(${Math.min(100, (r.requiredVisits / (loyalty.all[loyalty.all.length - 1]?.requiredVisits || 10)) * 100)}% - 8px)`,
                  opacity: loyalty.visits >= r.requiredVisits ? 1 : 0.35 }} />
            ))}
            <div className="h-full rounded-full bg-gradient-to-r from-brass to-[#d4af37]"
              style={{ width: `${Math.min(100, (loyalty.visits / (loyalty.all[loyalty.all.length - 1]?.requiredVisits || 10)) * 100)}%` }} />
          </div>
          <div className="mt-2 flex justify-between text-[10px] opacity-60">
            {loyalty.all.map((r) => (
              <span key={r.id} className={cn(loyalty.visits >= r.requiredVisits && "font-bold text-brass")}>
                {r.requiredVisits}· {r.name.split(" ").slice(0, 2).join(" ")}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* recompensas listas para usar */}
      {loyalty.unlocked.length > 0 ? (
        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">Listas para usar</div>
          <div className="space-y-2">
            {loyalty.unlocked.map((g) => (
              <div key={g.rewardId} className={cn("flex items-center justify-between rounded-2xl border p-4", card)}>
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brass/15"><Gift className="h-5 w-5 text-brass" /></span>
                  <div>
                    <div className="font-display text-sm font-bold">{g.name}</div>
                    <div className="text-[10px] opacity-60">Desbloqueada · muéstrala al barbero</div>
                  </div>
                </div>
                <Button size="sm" className="bg-brass text-[#15100c] hover:bg-brass/90"
                  onClick={() => { redeemReward(client.id, g.rewardId); setRedeemed(g.rewardId); }}>
                  Usar
                </Button>
              </div>
            ))}
          </div>
          {redeemed ? (
            <div className={cn("mt-2 rounded-xl border p-3 text-center text-xs", dark ? "border-brass/30 bg-brass/10 text-brass" : "border-brass/30 bg-brass/10 text-brass-dark")}>
              ¡Recompensa usada! El barbero la valida en tu próxima visita.
            </div>
          ) : null}
        </div>
      ) : (
        <div className={cn("rounded-2xl border border-dashed p-5 text-center text-xs opacity-60", dark ? "border-brass/20" : "border-ink/15")}>
          {loyalty.next ? (
            <>Te faltan <b>{loyalty.nextIn}</b> visita{loyalty.nextIn === 1 ? "" : "s"} para «{loyalty.next.name}».</>
          ) : "Aún no hay recompensas configuradas."}
        </div>
      )}

      {/* historial de recompensas usadas */}
      {loyalty.used.length > 0 ? (
        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">Ya utilizadas</div>
          <div className="space-y-1.5">
            {loyalty.used.map((h, i) => (
              <div key={i} className={cn("flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs", card)}>
                <span>{h.name}</span>
                <span className="opacity-50">{partsInBogota(new Date(h.usedAt)).day} {MESES_CORTOS[partsInBogota(new Date(h.usedAt)).month - 1]}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* membresía activa */}
      {membership ? (
        <div className="rounded-3xl border p-5" style={{ borderColor: membership.planName === "VIP" ? "#b08d57" : "#8a6d3b", background: "rgba(176,141,87,.08)" }}>
          <div className="flex items-center gap-2">
            <Crown className="h-5 w-5 text-brass" />
            <div className="font-display text-base font-bold">Membresía {membership.planName}</div>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
            <div><span className="opacity-60">Renueva:</span> {partsInBogota(new Date(membership.renewsAt)).day} {MESES_CORTOS[partsInBogota(new Date(membership.renewsAt)).month - 1]}</div>
            <div><span className="opacity-60">Valor:</span> {cop(membership.monthlyPrice)}</div>
          </div>
          <div className="mt-2 space-y-1">
            {membership.includes.map((i, idx) => {
              const svc = db.services.find((s) => s.id === i.serviceId);
              return (
                <div key={idx} className="flex justify-between text-xs">
                  <span>{svc?.name ?? "Servicio"}</span>
                  <span className="opacity-60">{i.used}/{i.qty} usados</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <button onClick={() => onGo("shop")} className={cn("flex w-full items-center justify-between rounded-2xl border p-4 transition active:scale-[0.98]", card)}>
          <div className="flex items-center gap-3">
            <Crown className="h-5 w-5 text-brass" />
            <div>
              <div className="font-display text-sm font-bold">Vuélvete socio</div>
              <div className="text-[11px] opacity-60">Cortes garantizados + descuentos</div>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 opacity-40" />
        </button>
      )}

      {/* ===== mi cuenta: eliminar ===== */}
      <div className={cn("mt-6 rounded-2xl border p-4", dark ? "border-red-400/20 bg-red-500/5" : "border-red-200 bg-red-50/50")}>
        <div className="text-[10px] font-semibold uppercase tracking-wider opacity-60">Mi cuenta</div>
        <div className="mt-1 text-[11px] opacity-70">
          Celular {client.phone} · {client.visitsCount} visitas
        </div>
        {!confirmDelete ? (
          <button
            onClick={() => { setConfirmDelete(true); setDeletePhone(""); setDeleteError(null); }}
            className="mt-3 w-full rounded-xl border border-red-300/60 py-2.5 text-xs font-semibold text-red-600 transition active:scale-[0.98] dark:text-red-400"
          >
            Eliminar mi cuenta
          </button>
        ) : (
          <div className="mt-3 space-y-2">
            <p className="text-[11px] leading-relaxed opacity-80">
              Esto cancela tus citas futuras, cierra tu membresía y borra tus recompensas pendientes.
              Tu celular queda libre: si vuelves, te registras como cuenta nueva. <b>No hay forma de deshacerlo.</b>
            </p>
            <Input
              value={deletePhone}
              onChange={(e) => { setDeletePhone(e.target.value); setDeleteError(null); }}
              placeholder={`Escribe ${client.phone} para confirmar`}
              className="text-xs"
            />
            {deleteError ? <p className="text-[11px] font-medium text-red-600">{deleteError}</p> : null}
            <div className="flex gap-2">
              <button
                onClick={() => { setConfirmDelete(false); setDeleteError(null); }}
                className="flex-1 rounded-xl border py-2.5 text-xs font-medium opacity-70 transition active:scale-[0.98]"
              >
                Conservar mi cuenta
              </button>
              <button
                onClick={() => {
                  // últimos 10 dígitos: el cliente escribe su celular local (316…)
                  const digits = (s: string) => s.replace(/\D/g, "").slice(-10);
                  if (digits(deletePhone) !== digits(client.phone)) {
                    setDeleteError("El celular no coincide. Escríbelo tal cual para confirmar.");
                    return;
                  }
                  const res = deleteClientAccount(client.id, "App cliente");
                  if (!res.ok) { setDeleteError(res.reason ?? "No se pudo eliminar la cuenta."); return; }
                  onExit(); // logout + volver al portal: la sesión ya no existe
                }}
                className="flex-1 rounded-xl bg-red-600 py-2.5 text-xs font-bold text-white transition active:scale-[0.98]"
              >
                Eliminar definitivo
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================ E. CATÁLOGO (servicios, membresías, vitrina)
function ClientShop({ client, onGo, dark }: { client: Client; onGo: (t: ClientTab) => void; dark: boolean }) {
  const db = getDB();
  const membership = activeMembership(client.id);
  const [sub, setSub] = useState<"services" | "plans" | "custom" | "shop">("shop"); // vitrina al frente: productos primero
  const [sheetProduct, setSheetProduct] = useState<Product | null>(null); // 2.8: ficha del producto
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";
  const services = db.services.filter((s) => s.active);
  const plans = db.membershipPlans.filter((p) => p.active);
  const products = db.products.filter((p) => p.active && (!p.memberOnly || membership));

  const tabs: Array<{ id: typeof sub; label: string }> = [
    { id: "services", label: "Servicios" },
    { id: "plans", label: "Membresías" },
    { id: "custom", label: "A tu medida" },
    { id: "shop", label: "Vitrina" },
  ];

  return (
    <div className="space-y-4 pb-8">
      <h1 className="font-display text-xl font-bold">Catálogo</h1>

      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {tabs.map((t) => (
          <button key={t.id} onClick={() => setSub(t.id)}
            className={cn("shrink-0 rounded-full px-3.5 py-2 text-xs font-medium transition active:scale-95",
              sub === t.id ? "bg-brass text-[#15100c]" : dark ? "bg-white/8 text-cream/70" : "bg-ink/5 text-ink/70")}>
            {t.label}
          </button>
        ))}
      </div>

      {sub === "services" ? (
        <div className="space-y-2">
          {services.map((s) => (
            <div key={s.id} className={cn("rounded-2xl border p-4", card)}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-display text-base font-bold">{s.name}</div>
                  <div className="mt-0.5 text-xs opacity-70">{s.description}</div>
                  <div className="mt-1 text-[10px] opacity-50">{s.durationMin} min{membership ? ` · socio: −${membership.memberDiscountPct}%` : ""}</div>
                </div>
                <div className="text-right">
                  <div className="font-display text-lg font-bold text-brass">{cop(s.price)}</div>
                  <Button size="sm" variant="outline" className="mt-1 h-8 border-brass/40 text-xs text-brass" onClick={() => onGo("booking")}>Reservar</Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {sub === "plans" ? <MembershipPlans client={client} dark={dark} /> : null}
      {sub === "custom" ? <CustomMembershipBuilder client={client} dark={dark} /> : null}

      {sub === "shop" ? (
        <div>
          {membership ? (
            <div className="mb-3 rounded-xl bg-brass/10 px-3 py-2 text-center text-[11px] text-brass">
              Como socio {membership.planName} tienes −{membership.shopDiscountPct}% en vitrina
            </div>
          ) : null}
          {products.length === 0 ? (
            <div className={cn("rounded-2xl border p-6 text-center text-xs opacity-60", card)}>
              Aún no hay productos en la vitrina. Vuelve pronto 🛍️
            </div>
          ) : (
          <div className="grid grid-cols-2 gap-2">
            {products.map((p) => {
              const price = membership ? Math.round(p.price * (1 - membership.shopDiscountPct / 100)) : p.price;
              return (
                <ClientProductCard key={p.id} p={p} price={price} original={p.price} dark={dark} onOpen={() => setSheetProduct(p)} />
              );
            })}
          </div>
          )}
          <p className="mt-3 text-center text-[10px] opacity-50">Toca un producto para ver su ficha y pedirlo por WhatsApp.</p>
        </div>
      ) : null}

      {/* 2.8 — ficha del producto: fotos en carrusel, descripción, detalles
          y botón WhatsApp con el pedido escrito */}
      {sheetProduct ? <ClientProductSheet p={sheetProduct} dark={dark} onClose={() => setSheetProduct(null)} /> : null}
    </div>
  );
}

// ---- planes prediseñados ----
function MembershipPlans({ client, dark }: { client: Client; dark: boolean }) {
  const db = getDB();
  const [picked, setPicked] = useState<string | null>(null);
  const plans = db.membershipPlans.filter((p) => p.active);
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";

  return (
    <div className="space-y-3">
      {plans.map((p) => (
        <div key={p.id} className={cn("rounded-3xl border-2 p-5", card)} style={{ borderColor: p.color }}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Crown className="h-5 w-5" style={{ color: p.color }} />
              <span className="font-display text-lg font-bold">{p.name}</span>
            </div>
            <div className="text-right">
              <div className="font-display text-xl font-bold" style={{ color: p.color }}>{cop(p.monthlyPrice)}</div>
              <div className="text-[10px] opacity-50">al mes</div>
            </div>
          </div>
          <p className="mt-1 text-xs opacity-70">{p.description}</p>
          <ul className="mt-2 space-y-1">
            {p.includes.map((i, idx) => (
              <li key={idx} className="flex items-center gap-1.5 text-xs">
                <CheckCircle2 className="h-3.5 w-3.5" style={{ color: p.color }} />
                {i.qty}× {db.services.find((s) => s.id === i.serviceId)?.name ?? "servicio"} al mes
              </li>
            ))}
            {p.perks.map((perk, idx) => (
              <li key={idx} className="flex items-center gap-1.5 text-xs opacity-75">
                <CheckCircle2 className="h-3.5 w-3.5" style={{ color: p.color }} /> {perk}
              </li>
            ))}
          </ul>
          <Button className="mt-3 w-full" style={{ background: p.color, color: "#15100c" }}
            onClick={() => {
              const plan = {
                id: p.id, name: p.name, monthlyPrice: p.monthlyPrice, description: p.description,
                includes: p.includes, memberDiscountPct: p.memberDiscountPct, shopDiscountPct: p.shopDiscountPct,
                perks: p.perks, terms: p.terms, color: p.color,
              };
              subscribeMembership(client.id, plan, false); // pago en caja: se registra al pasar
              setPicked(p.id);
            }}>
            Activar {p.name}
          </Button>
        </div>
      ))}
      {picked ? (
        <div className={cn("rounded-2xl border p-4 text-center text-xs", card)}>
          ✅ Membresía <b>{db.membershipPlans.find((x) => x.id === picked)?.name}</b> activada. El pago se registra en caja al pasar por la barbería.
          <Button size="sm" variant="outline" className="mt-2 block w-full border-brass/40 text-brass" onClick={() => setPicked(null)}>Entendido</Button>
        </div>
      ) : (
        <p className="text-center text-[10px] opacity-50">Sin permanencia: cancela cuando quieras desde tus beneficios.</p>
      )}
    </div>
  );
}

// ---- constructor de membresía personalizada ----
function CustomMembershipBuilder({ client, dark }: { client: Client; dark: boolean }) {
  const db = getDB();
  const services = db.services.filter((s) => s.active);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [done, setDone] = useState(false);
  const card = dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white";
  const picks = services.map((s) => ({ service: s, qty: qty[s.id] ?? 0 })).filter((p) => p.qty > 0);
  const price = customPackagePrice(picks, { minPrice: 30000, discountPerExtra: 5, maxDiscountPct: 20 });

  return (
    <div className="space-y-3">
      <div className={cn("rounded-2xl border p-4", card)}>
        <div className="font-display text-sm font-bold">Arma tu propio plan</div>
        <p className="text-[11px] opacity-60">Elige cuántos de cada servicio quieres al mes. Más variedad = más descuento (hasta 20%).</p>
      </div>
      {services.map((s) => (
        <div key={s.id} className={cn("flex items-center justify-between rounded-2xl border p-3.5", card)}>
          <div>
            <div className="text-xs font-semibold">{s.name}</div>
            <div className="text-[10px] opacity-50">{cop(s.price)} c/u</div>
          </div>
          <div className="flex items-center gap-2">
            <button aria-label="Menos" className={cn("h-8 w-8 rounded-lg transition active:scale-90", dark ? "bg-white/10" : "bg-ink/5")}
              onClick={() => setQty((q) => ({ ...q, [s.id]: Math.max(0, (q[s.id] ?? 0) - 1) }))}>
              <Minus className="h-3.5 w-3.5 mx-auto" />
            </button>
            <span className="w-4 text-center font-display text-sm font-bold">{qty[s.id] ?? 0}</span>
            <button aria-label="Más" className="h-8 w-8 rounded-lg bg-brass/20 text-brass transition active:scale-90"
              onClick={() => setQty((q) => ({ ...q, [s.id]: (q[s.id] ?? 0) + 1 }))}>
              <Plus className="h-3.5 w-3.5 mx-auto" />
            </button>
          </div>
        </div>
      ))}
      {picks.length > 0 ? (
        <div className={cn("rounded-2xl border p-4", card)}>
          {price.breakdown.map((b, i) => (
            <div key={i} className="flex justify-between text-xs">
              <span>{b.qty}× {b.name}</span><span className="opacity-60">{cop(b.price)}</span>
            </div>
          ))}
          <div className="my-2 border-t border-current/10" />
          {price.discountPct > 0 ? (
            <div className="flex justify-between text-xs text-brass">
              <span>Descuento por combinación (−{price.discountPct}%)</span>
            </div>
          ) : null}
          <div className="mt-1 flex items-center justify-between">
            <span className="text-xs opacity-60">Tu plan mensual</span>
            <span className="font-display text-xl font-bold text-brass">{cop(price.total)}</span>
          </div>
          <Button className="mt-3 w-full bg-brass text-[#15100c] hover:bg-brass/90"
            disabled={done} onClick={() => {
              const plan = {
                id: null, name: "Personalizada", monthlyPrice: price.total,
                description: "Plan armado a tu medida", includes: picks.map((p) => ({ serviceId: p.service.id, qty: p.qty })),
                memberDiscountPct: 5, shopDiscountPct: 10, perks: ["5% en servicios adicionales", "10% en vitrina"], terms: "Sin permanencia.", color: "#b08d57",
              };
              subscribeMembership(client.id, plan, false);
              setDone(true);
            }}>
            {done ? "Plan creado" : "Crear mi plan"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}



// ============================================================ 2.6 — DOPAMINA
/** Elementos de barbería flotando lento de fondo (tijeras, navaja, peine,
 *  brocha, estrella): pura atmósfera mágica, sin estorbar la lectura.
 *  Posiciones/tiempos pseudoaleatorios por índice para que nunca dos
 *  elementos sigan la misma ruta. Desaparece con prefers-reduced-motion. */
const DRIFT_ICONS = ["✂", "⭐", "🪒", "🧴", "💈", "✨"];
function MeloDrift({ dark }: { dark: boolean }) {
  const items = Array.from({ length: 9 }, (_, i) => {
    const seed = (i * 37) % 100;
    return {
      left: `${(seed * 0.97) % 100}%`,
      bottom: `${-(8 + ((seed * 13) % 40))}vh`,
      size: 14 + ((seed * 7) % 26),
      dur: `${16 + ((seed * 11) % 18)}s`,
      delay: `${-(seed % 20)}s`,
    };
  });
  return (
    <div className="melo-drift" aria-hidden="true">
      {items.map((it, i) => (
        <span
          key={i}
          style={{
            left: it.left,
            bottom: it.bottom,
            fontSize: it.size,
            animationDuration: it.dur,
            animationDelay: it.delay,
            color: dark ? "rgba(176,141,87,.10)" : undefined,
          }}
        >
          {DRIFT_ICONS[i % DRIFT_ICONS.length]}
        </span>
      ))}
    </div>
  );
}

// ============================================================ 2.8 — VITRINA (app del cliente): tarjetas + ficha
/** Tarjeta de producto de la app: jerarquía foto → nombre → marca → precio,
 *  con aire entre bloques (nada pegado ni cortado). Toca → abre la ficha. */
function ClientProductCard({ p, price, original, dark, onOpen }: {
  p: Product; price: number; original: number; dark: boolean; onOpen: () => void;
}) {
  const gallery = [p.photo, ...(p.photos || [])].filter(Boolean) as string[];
  return (
    <button onClick={onOpen} className={cn("melo-pop w-full overflow-hidden rounded-2xl border text-left transition active:scale-[0.97]", dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-white")}>
      <div className="relative">
        {p.photo ? <img src={p.photo} alt={p.name} className="aspect-square w-full object-cover" loading="lazy" />
          : <div className={cn("flex aspect-square w-full items-center justify-center", dark ? "bg-white/5" : "bg-cream")}><ShoppingBag className="h-7 w-7 opacity-20" /></div>}
        {gallery.length > 1 ? (
          <span className={cn("absolute bottom-2 left-2 rounded-full px-2 py-0.5 text-[10px] font-semibold backdrop-blur", dark ? "bg-black/50 text-cream" : "bg-ink/70 text-ivory")}>
            {gallery.length} fotos
          </span>
        ) : null}
      </div>
      <div className="p-3">
        <div className="text-sm font-semibold leading-snug">{p.name}</div>
        {p.brand ? <div className="mt-0.5 text-[11px] opacity-50">{p.brand}</div> : null}
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="font-display text-base font-bold text-brass">{cop(price)}</span>
          {original > price ? <span className="text-[10px] line-through opacity-40">{cop(original)}</span> : null}
        </div>
      </div>
    </button>
  );
}

/** Mensaje de pedido por producto — sin emojis, como el wizard de reservas. */
function buildProductOrderMessage(p: Product): string {
  const admin = getAdminData();
  const gallery = [p.photo, ...(p.photos || [])].filter(Boolean) as string[];
  const lines = [
    `Hola ${admin.site.businessName}, quiero pedir un producto de la vitrina:`,
    ``,
    `Producto: ${p.name}`,
  ];
  if (p.brand) lines.push(`Marca: ${p.brand}`);
  lines.push(`Precio: ${cop(p.price)}`);
  if (gallery.length > 1) lines.push(`Fotos del producto: ${gallery.length}`);
  lines.push(``, `¿Me lo pueden reservar? Quedo atento.`, `-- Enviado desde la app`);
  return lines.join("\n");
}

/** Ficha del producto en la app del cliente: carrusel, descripción, detalles
 *  y botón WhatsApp por producto. El descuento del socio se muestra si aplica. */
function ClientProductSheet({ p, dark, onClose }: { p: Product; dark: boolean; onClose: () => void }) {
  const [idx, setIdx] = useState(0);
  const admin = getAdminData();
  const phone = admin.site.footerWhatsapp.replace(/\D/g, "");
  const gallery = [p.photo, ...(p.photos || [])].filter(Boolean) as string[];
  useEffect(() => { setIdx(0); }, [p.id]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm"
      onClick={onClose} role="dialog" aria-modal="true" aria-label={`Ficha de ${p.name}`}>
      <div className={cn("max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl border shadow-2xl", dark ? "border-brass/20 bg-[#211a13]" : "border-ink/10 bg-white")}
        onClick={(e) => e.stopPropagation()}>
        <div className="relative aspect-square w-full">
          {gallery.length > 0 ? (
            <img src={gallery[idx]} alt={`${p.name} — foto ${idx + 1}`} className="h-full w-full object-cover" />
          ) : (
            <div className={cn("flex h-full w-full items-center justify-center", dark ? "bg-white/5" : "bg-cream")}><ShoppingBag className="h-12 w-12 opacity-20" /></div>
          )}
          <button onClick={onClose} aria-label="Cerrar"
            className={cn("absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full shadow", dark ? "bg-[#211a13]/90 text-cream" : "bg-white/90 text-ink")}>
            <X className="h-5 w-5" />
          </button>
          {gallery.length > 1 ? (
            <>
              <button onClick={() => setIdx((i) => (i - 1 + gallery.length) % gallery.length)} aria-label="Foto anterior"
                className={cn("absolute left-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full shadow", dark ? "bg-[#211a13]/90 text-cream" : "bg-white/90 text-ink")}>
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button onClick={() => setIdx((i) => (i + 1) % gallery.length)} aria-label="Foto siguiente"
                className={cn("absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full shadow", dark ? "bg-[#211a13]/90 text-cream" : "bg-white/90 text-ink")}>
                <ChevronRight className="h-5 w-5" />
              </button>
              <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5">
                {gallery.map((_, i) => (
                  <button key={i} onClick={() => setIdx(i)} aria-label={`Foto ${i + 1}`}
                    className={cn("h-2 rounded-full transition-all", i === idx ? "w-4 bg-brass" : "w-2 bg-white/60")} />
                ))}
              </div>
            </>
          ) : null}
        </div>
        <div className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-display text-xl font-bold leading-tight">{p.name}</h3>
              {p.brand ? <p className="mt-0.5 text-sm opacity-60">{p.brand}</p> : null}
            </div>
            <span className="whitespace-nowrap font-display text-2xl font-bold text-brass">{cop(p.price)}</span>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-semibold", p.stock > 3 ? "border-good/40 text-good" : "border-melo/40 text-melo-dark")}>
              {p.stock > 3 ? "Disponible" : `Solo ${p.stock} en stock`}
            </span>
            {p.memberOnly ? <span className="rounded-full border border-brass/40 px-2 py-0.5 text-[10px] font-semibold text-brass">Socios</span> : null}
          </div>
          {p.description ? <p className="mt-4 whitespace-pre-line text-sm leading-relaxed opacity-80">{p.description}</p> : null}
          {p.details ? (
            <div className={cn("mt-4 rounded-2xl border p-4", dark ? "border-brass/20 bg-white/5" : "border-ink/10 bg-cream")}>
              <div className="text-xs font-semibold uppercase tracking-wider opacity-60">Detalles</div>
              <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed">{p.details}</p>
            </div>
          ) : null}
          <a href={`https://wa.me/${phone}?text=${encodeURIComponent(buildProductOrderMessage(p))}`}
            target="_blank" rel="noopener noreferrer"
            className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#128C7E] text-sm font-bold text-white shadow-md transition active:scale-[0.98]">
            <MessageCircle className="h-5 w-5" />
            Pedir por WhatsApp
          </a>
          <p className="mt-2 text-center text-[11px] opacity-50">Se abre tu WhatsApp con el pedido ya escrito. Solo lo envías.</p>
        </div>
      </div>
    </div>
  );
}
