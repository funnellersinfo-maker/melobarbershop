"use client";
// Página pública de MELO BARBERSHOP: contenido editable desde el panel del dueño
// (hero con imagen/video/carrusel, horarios, membrete, FAQ) + wizard de reserva
// que envía el resumen al WhatsApp del negocio + perfiles públicos de barberos.
import { useEffect, useMemo, useRef, useState } from "react";
import { getAdminData, getDB, deviceId, effectiveFooterHours, mutateDB, type Barber, type Service, type Post, type Comment, type Product } from "@/lib/store";
import { slotsForService, createAppointment, isBarberDayClosed } from "@/lib/engines/booking";
import { pullNow } from "@/lib/sync";
import { cop } from "@/lib/money";
import { DIAS_CORTOS, MESES_CORTOS, dateKeyInBogota, partsInBogota, addDaysKey } from "@/lib/time";
import { BrandLockup, PoleStripe, Chip, Logo, SectionTitle, useMeloDB } from "@/components/melo/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  Scissors, CalendarDays, Clock, CheckCircle2, ChevronLeft, ChevronRight, Sparkles, Camera,
  Phone, MapPin, Settings, Star, Heart, MessageCircle, Play, ChevronDown, Send, Smartphone, X,
  ShoppingBag, Zap, CalendarX2,
} from "lucide-react";

// ============================================================ WIZARD
type Slot = { time: string; startMin: number; barbers: string[] };

function nextDays(count: number): string[] {
  const today = dateKeyInBogota(new Date());
  return Array.from({ length: count }, (_, i) => addDaysKey(today, i));
}

function dayLabel(key: string): { dow: string; day: string; month: string } {
  const d = new Date(`${key}T12:00:00-05:00`);
  const p = partsInBogota(d);
  return { dow: DIAS_CORTOS[p.dow], day: String(p.day), month: MESES_CORTOS[p.month - 1] };
}

/** Resumen listo para WhatsApp en texto plano: sin emojis, así nunca llegan
 * símbolos rotos (rombos negros) en ningún teléfono ni versión de WhatsApp. */
function buildWhatsappMessage(p: {
  service: Service; barberName: string; date: string; time: string; clientName: string; clientPhone: string; code: string;
}): string {
  const lines = [
    "*MELO BARBERSHOP - NUEVA CITA*",
    "",
    `*Cliente:* ${p.clientName}`,
    p.clientPhone ? `*Telefono:* ${p.clientPhone}` : null,
    `*Servicio:* ${p.service.name}`,
    `*Valor:* $${p.service.price.toLocaleString("es-CO")}`,
    `*Duracion:* ${p.service.durationMin} minutos`,
    `*Barbero:* ${p.barberName}`,
    `*Fecha:* ${p.date}`,
    `*Hora:* ${p.time}`,
    `*Codigo de cita:* ${p.code}`,
    "",
    "Por favor confirma mi cita. Gracias!",
  ].filter(Boolean);
  return lines.join("\n");
}

function BookingWizard({ onHome }: { onHome: () => void }) {
  const [step, setStep] = useState(1);
  const tick = useMeloDB(); // reacciona al instante si el dueño guarda barberos/servicios mientras el cliente elige
  const db = getDB();
  const admin = getAdminData();
  // deps completas: un cambio de precio/nombre sin cambiar la cantidad TAMBIÉN
  // debe refrescar (fix de auditoría: antes solo se recalculaba si cambiaba el total)
  const services = useMemo(() => getDB().services.filter((s) => s.active && !s.removedAt), [tick]); // 2.4: eliminados fuera del sitio público
  const barbers = useMemo(() => getDB().barbers.filter((b) => b.active && !b.removedAt), [tick]);

  const [serviceId, setServiceId] = useState<string | null>(null);
  const [barberChoice, setBarberChoice] = useState<string>("ANY");
  const [date, setDate] = useState<string>(dateKeyInBogota(new Date()));
  const [time, setTime] = useState<string | null>(null);
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [sent, setSent] = useState(false);

  const days = useMemo(() => nextDays(21), [tick]); // si cambia la disponibilidad, los días se reevalúan
  const service = services.find((s) => s.id === serviceId) ?? null;

  // Si el dueño desactivó/eliminó el servicio elegido mientras el cliente reservaba, se vuelve al paso 1
  useEffect(() => {
    if (serviceId && !service) {
      setServiceId(null);
      setStep(1);
    }
  }, [serviceId, service]);

  // Si la hora elegida dejó de ser válida tras un cambio en vivo (duración, intervalo, horarios), se re-selecciona.
  // Nunca después de confirmar (sent): la propia reserva bloquea esa hora y el usuario debe ver el paso 5.
  useEffect(() => {
    if (!sent && step >= 4 && time && !slots.some((s) => s.time === time)) {
      setTime(null);
      setStep(3);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  const slots = useMemo<Slot[]>(() => {
    if (!serviceId) return [];
    return slotsForService(getDB(), serviceId, date, barberChoice);
    // tick: si el dueño cambia duración, intervalo entre cortes o rango de horas, los slots se recalculan al instante
  }, [serviceId, date, barberChoice, step, tick]);

  // helpers de slots por barbero (se recalculan al cambiar selección)
  function slotsFor(choice: string): Slot[] {
    if (!serviceId) return [];
    return slotsForService(getDB(), serviceId, date, choice);
  }

  const result = useMemo(() => {
    if (!sent || !service || !time) return null;
    return { code: (window as unknown as { __meloLastCode?: string }).__meloLastCode ?? "" };
  }, [sent, service, time]);

  function confirmAndSend() {
    if (!service || !time) return;
    const barberName =
      barberChoice === "ANY"
        ? "El primero disponible"
        : barbers.find((b) => b.id === barberChoice)?.name ?? "El primero disponible";
    let code = "";
    try {
      const appt = createAppointment({
        barberId: barberChoice,
        serviceId: service.id,
        dateKey: date,
        startMin: slots.find((s) => s.time === time)?.startMin ?? 0,
        clientName,
        clientPhone: clientPhone || null,
        origin: "PUBLIC",
        createdByName: "Reserva web",
      });
      code = appt.code;
      (window as unknown as { __meloLastCode?: string }).__meloLastCode = code;
    } catch {
      /* si falla la reserva local, igual enviamos el resumen por WhatsApp */
    }
    const msg = buildWhatsappMessage({
      service,
      barberName: barberChoice === "ANY" ? "Cualquiera disponible" : barberName,
      date,
      time,
      clientName,
      clientPhone,
      code,
    });
    const phone = admin.site.footerWhatsapp.replace(/\D/g, "");
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, "_blank", "noopener");
    setSent(true);
    setStep(5);
  }

  function reset() {
    setStep(1); setServiceId(null); setBarberChoice("ANY"); setTime(null);
    setClientName(""); setClientPhone(""); setSent(false);
  }

  const stepTitles = ["Servicio", "Barbero", "Fecha y hora", "Tus datos", "Listo"];

  return (
    <div className="rounded-3xl border border-ink/10 bg-ivory p-6 shadow-sm md:p-8">
      <ol className="mb-6 flex items-center gap-2 text-xs">
        {stepTitles.map((t, i) => {
          const n = i + 1;
          const active = step === n;
          const done = step > n;
          return (
            <li key={t} className="flex items-center gap-2">
              <span className={cn(
                "flex h-6 w-6 items-center justify-center rounded-full border text-[11px] font-bold",
                done ? "border-good bg-good text-ivory" : active ? "border-melo bg-melo text-ivory" : "border-ink/20 text-ink/50"
              )}>
                {done ? <CheckCircle2 className="h-4 w-4" /> : n}
              </span>
              <span className={cn("hidden sm:inline", active ? "font-semibold text-ink" : "text-ink/50")}>{t}</span>
              {n < 5 ? <span className="mx-1 h-px w-4 bg-ink/20 sm:w-8" /> : null}
            </li>
          );
        })}
      </ol>

      {step === 1 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {services.map((s) => (
            <button
              key={s.id}
              onClick={() => { setServiceId(s.id); setStep(2); }}
              className="rounded-2xl border border-ink/15 bg-ivory p-4 text-left transition hover:-translate-y-0.5 hover:shadow-md"
            >
              <div className="flex justify-between gap-2 font-semibold">{s.name} <span className="text-melo">{cop(s.price)}</span></div>
              <div className="mt-1 text-sm text-ink-soft">{s.durationMin} min · {s.description}</div>
            </button>
          ))}
        </div>
      ) : null}

      {step === 2 && service ? (
        <div>
          <div className="mb-3 text-sm text-ink-soft">Servicio elegido: <b className="text-ink">{service.name}</b> · {cop(service.price)} · {service.durationMin} min</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              onClick={() => { setBarberChoice("ANY"); setStep(3); }}
              className="rounded-2xl border border-brass/50 bg-brass/10 p-4 text-left hover:shadow-md"
            >
              <div className="flex items-center gap-2 font-semibold"><Sparkles className="h-4 w-4 text-brass-dark" /> Cualquier barbero</div>
              <div className="mt-1 text-sm text-ink-soft">Asignamos el primer barbero disponible.</div>
            </button>
            {barbers.map((b) => (
              <button
                key={b.id}
                onClick={() => { setBarberChoice(b.id); setStep(3); }}
                className="flex items-center gap-3 rounded-2xl border border-ink/15 bg-ivory p-4 text-left hover:shadow-md"
              >
                {b.photo ? (
                  <img src={b.photo} alt={b.name} className="h-11 w-11 rounded-full object-cover ring-2 ring-brass/40" />
                ) : (
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brass/15 font-display font-bold text-brass-dark">
                    {b.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
                  </span>
                )}
                <span>
                  <span className="block font-semibold">{b.name}</span>
                  <span className="text-sm text-ink-soft">{b.specialty || "Barbero profesional"}</span>
                </span>
              </button>
            ))}
          </div>
          <StepBack onClick={() => setStep(1)} />
        </div>
      ) : null}

      {step === 3 && service ? (
        <div>
          <div className="mb-3 flex items-center justify-between">
            <div className="text-sm text-ink-soft">Elige el día:</div>
          </div>
          <div className="mb-5 flex gap-2 overflow-x-auto pb-2 nice-scroll">
            {days.map((k) => {
              const l = dayLabel(k);
              const selected = k === date;
              // 2.8 — estado REAL del día en el calendario del cliente: lo que
              // el dueño bloquea en su panel se pinta aquí de una (no hay que
              // adivinarlo tocando día por día).
              const cerrado = !!db.blockedDates?.[k];
              const motivo = db.blockedDates?.[k];
              const atendido = db.barbers.some((b) =>
                b.active && !b.removedAt && !isBarberDayClosed(db, b.id, k) &&
                (db.availability[b.id] ?? []).some((w) => w.dayOfWeek === new Date(`${k}T12:00:00-05:00`).getDay() && w.active)
              );
              const bloqueado = cerrado || !atendido;
              return (
                <button
                  key={k}
                  onClick={() => !bloqueado && setDate(k)}
                  disabled={bloqueado}
                  title={cerrado ? `Cerrado: ${motivo}` : !atendido ? "Nadie atiende ese día" : undefined}
                  className={cn(
                    "min-w-16 rounded-xl border px-3 py-2 text-center transition",
                    selected && !bloqueado ? "border-melo bg-melo text-ivory" : "border-ink/15 bg-ivory hover:border-brass",
                    bloqueado && "cursor-not-allowed border-ink/10 bg-cream/60 opacity-45 hover:border-ink/10"
                  )}
                >
                  <div className="text-[10px] uppercase opacity-70">{l.dow}</div>
                  <div className={cn("font-display text-xl font-bold", bloqueado && "line-through decoration-ink/40")}>{l.day}</div>
                  <div className="text-[10px] opacity-70">{l.month}</div>
                  {cerrado ? <div className="mt-0.5 text-[9px] font-semibold text-melo-dark">cerrado</div> : null}
                  {!cerrado && bloqueado ? <div className="mt-0.5 text-[9px] font-semibold text-ink-soft">sin agenda</div> : null}
                </button>
              );
            })}
          </div>
          {slots.length === 0 ? (
            <div className="rounded-xl border border-dashed border-ink/20 bg-cream px-4 py-8 text-center text-ink-soft">
              No hay horarios disponibles para este día con esta selección. Prueba otro día u otro barbero.
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {slots.map((s) => (
                <button
                  key={s.time}
                  onClick={() => { setTime(s.time); setStep(4); }}
                  className={cn(
                    "rounded-lg border py-2 text-sm font-medium tabular-nums transition",
                    time === s.time ? "border-melo bg-melo text-ivory" : "border-ink/15 bg-ivory hover:border-brass hover:bg-brass/10"
                  )}
                >
                  {s.time}
                </button>
              ))}
            </div>
          )}
          <StepBack onClick={() => setStep(2)} />
        </div>
      ) : null}

      {step === 4 && service && time ? (
        <div className="mx-auto max-w-md">
          <div className="mb-4 rounded-xl bg-cream p-4 text-sm">
            <div className="font-semibold">{service.name} · {cop(service.price)}</div>
            <div className="mt-1 text-ink-soft">
              {barberChoice === "ANY" ? "Cualquier barbero disponible" : barbers.find((b) => b.id === barberChoice)?.name} ·{" "}
              {date} a las {time} · {service.durationMin} min
            </div>
          </div>
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="r-name">Nombre completo *</Label>
              <Input id="r-name" value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="Ej: María Gómez" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="r-phone">WhatsApp / teléfono (opcional)</Label>
              <Input id="r-phone" inputMode="tel" value={clientPhone} onChange={(e) => setClientPhone(e.target.value)} placeholder="+57 300 000 0000" />
            </div>
          </div>
          <div className="mt-6 flex items-center justify-between">
            <StepBack onClick={() => setStep(3)} bare />
            <Button disabled={clientName.trim().length < 2} onClick={confirmAndSend} className="bg-[#25D366] px-6 text-ink hover:bg-[#1fb857]">
              <Send className="mr-2 h-4 w-4" /> Confirmar cita por WhatsApp
            </Button>
          </div>
        </div>
      ) : null}

      {step === 5 && result ? (
        <div className="text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-good/15">
            <CheckCircle2 className="h-9 w-9 text-good" />
          </div>
          <h3 className="font-display text-2xl font-bold">¡Tu cita quedó agendada!</h3>
          {result.code ? (
            <p className="mt-2 text-ink-soft">Tu código de cita es <b className="font-display tracking-widest text-melo">{result.code}</b>. Guárdalo para cambios o cancelaciones.</p>
          ) : (
            <p className="mt-2 text-ink-soft">Te esperamos puntual.</p>
          )}
          <p className="mt-1 text-sm text-ink-soft">Si no se abrió WhatsApp, revisa que tu navegador permita ventanas emergentes.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button variant="outline" className="border-ink/25" onClick={reset}>Reservar otra cita</Button>
            <Button variant="outline" className="border-ink/25" onClick={onHome}>Volver al inicio</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function StepBack({ onClick, bare = false }: { onClick: () => void; bare?: boolean }) {
  if (bare) return null;
  return (
    <button onClick={onClick} className="mt-6 inline-flex items-center gap-1 text-sm font-medium text-ink-soft hover:text-ink">
      <ChevronLeft className="h-4 w-4" /> Volver
    </button>
  );
}

// ============================================================ CARRUSEL HERO
function HeroCarousel({ items }: { items: Array<{ src: string; src2?: string; src3?: string }> }) {
  const [idx, setIdx] = useState(0);
  const all = useMemo(() => {
    const out: string[] = [];
    for (const it of items) {
      out.push(it.src);
      if (it.src2) out.push(it.src2);
      if (it.src3) out.push(it.src3);
    }
    return out;
  }, [items]);
  useEffect(() => {
    if (all.length < 2) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % all.length), 3500);
    return () => clearInterval(t);
  }, [all.length]);
  if (all.length === 0) return null;
  return (
    <div className="relative mx-auto h-72 w-72 md:h-80 md:w-80">
      {all.map((src, i) => (
        <img
          key={`${src.slice(-24)}-${i}`}
          src={src}
          alt={`Trabajo de MELO BARBERSHOP ${i + 1}`}
          loading="lazy"
          className={cn(
            "absolute inset-0 h-full w-full rounded-3xl border-8 border-ivory object-cover shadow-xl transition-opacity duration-700",
            i === idx ? "opacity-100" : "opacity-0"
          )}
        />
      ))}
      {all.length > 1 ? (
        <>
          <button onClick={() => setIdx((i) => (i - 1 + all.length) % all.length)} aria-label="Anterior"
            className="absolute -left-3 top-1/2 z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-ivory/90 shadow">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button onClick={() => setIdx((i) => (i + 1) % all.length)} aria-label="Siguiente"
            className="absolute -right-3 top-1/2 z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-ivory/90 shadow">
            <ChevronRight className="h-5 w-5" />
          </button>
          <div className="absolute -bottom-3 left-1/2 z-10 flex -translate-x-1/2 gap-1.5">
            {all.map((_, i) => (
              <button key={i} onClick={() => setIdx(i)} aria-label={`Ir a ${i + 1}`}
                className={cn("h-2 w-2 rounded-full transition", i === idx ? "bg-ink" : "bg-ink/25")} />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

function HeroMediaBlock() {
  const admin = getAdminData();
  const mode = admin.site.heroMediaMode;
  const media = admin.site.heroMedia;
  if (mode === "VIDEO" && media[0]?.src) {
    return (
      <div className="relative mx-auto hidden md:block">
        <video
          src={media[0].src}
          className="h-72 w-80 rounded-3xl border-8 border-ivory object-cover shadow-xl"
          autoPlay muted loop playsInline preload="none" poster="/melo-logo.png"
          aria-label="Video de MELO BARBERSHOP"
        />
        <div className="pole absolute -right-2 top-8 h-56 w-5 rounded-full shadow-md" aria-hidden />
      </div>
    );
  }
  if ((mode === "IMAGE" || mode === "CAROUSEL") && media.length > 0) {
    return (
      <div className="relative mx-auto hidden md:block">
        <HeroCarousel items={media} />
        <div className="pole absolute -right-2 top-8 h-56 w-5 rounded-full shadow-md" aria-hidden />
      </div>
    );
  }
  return (
    <div className="relative mx-auto hidden md:block">
      <img
        src="/melo-logo.png"
        alt="MELO BARBERSHOP"
        className="mx-auto h-64 w-64 rounded-3xl border-8 border-ivory object-cover shadow-xl"
      />
      <div className="pole absolute -right-2 top-8 h-56 w-5 rounded-full shadow-md" aria-hidden />
    </div>
  );
}

// ============================================================ PERFIL PÚBLICO DE BARBERO
function BarberPublicProfile({ barber, onBack }: { barber: Barber; onBack: () => void }) {
  const [, force] = useState(0);
  // 2.9 — lightbox navegable: lista de fotos + índice actual; flechas ◀ ▶,
  // teclado (←/→/Esc) y swipe táctil izquierda/derecha.
  const [zoom, setZoom] = useState<{ list: Array<{ src: string; type: string }>; i: number } | null>(null);
  const step = (d: number) =>
    setZoom((z) => (z ? { ...z, i: (z.i + d + z.list.length) % z.list.length } : z));
  const db = getDB();
  const posts = db.posts.filter((p) => p.barberId === barber.id && !p.hidden && !p.removedAt);
  // 2.7 — GALERÍA: TODAS las fotos de sus trabajos (sin límite) en un mosaico
  const gallery = posts.flatMap((p) => p.media.map((m) => ({ src: m.src, type: m.type })));
  const reviews = db.comments.filter((c) => c.barberId === barber.id && c.postId === null && !c.hidden && c.rating);
  const avg = reviews.length ? reviews.reduce((s, c) => s + (c.rating ?? 0), 0) / reviews.length : 0;
  const stars = avg ? Math.round(avg * 10) / 10 : 0;
  const dev = deviceId();

  function toggleLike(post: Post) {
    
    mutateDB((d) => {
      const p = d.posts.find((x) => x.id === post.id);
      if (!p) return;
      const i = p.likes.indexOf(dev);
      if (i >= 0) p.likes.splice(i, 1);
      else p.likes.push(dev);
    });
    force((n) => n + 1);
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-cream/98 backdrop-blur-sm">
      <div className="mx-auto max-w-3xl px-4 py-6">
        <button onClick={onBack} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-ink-soft hover:text-ink">
          <ChevronLeft className="h-4 w-4" /> Volver a la reserva
        </button>

        {/* cabecera del perfil */}
        <div className="rounded-3xl border border-ink/10 bg-ivory p-6 shadow-sm">
          <div className="flex flex-wrap items-center gap-5">
            {barber.photo ? (
              <img src={barber.photo} alt={barber.name} className="h-24 w-24 rounded-2xl object-cover ring-4 ring-brass/30" />
            ) : (
              <div className="flex h-24 w-24 items-center justify-center rounded-2xl bg-brass/15 font-display text-3xl font-bold text-brass-dark">
                {barber.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <h3 className="font-display text-2xl font-bold">{barber.name}</h3>
              <div className="text-sm text-ink-soft">{barber.specialty || "Barbero profesional"}</div>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1 rounded-full border border-brass/40 bg-brass/10 px-3 py-1 text-sm font-semibold text-brass-dark">
                  <Star className="h-4 w-4 fill-brass text-brass" /> {stars || "—"} / 5
                </span>
                <span className="text-sm text-ink-soft">{reviews.length} reseña(s)</span>
                <span className="text-sm text-ink-soft">❤️ {posts.reduce((s, p) => s + p.likes.length, 0)} me gusta</span>
              </div>
            </div>
          </div>
          {barber.bio ? <p className="mt-4 text-sm leading-relaxed text-ink-soft">{barber.bio}</p> : null}
        </div>

        {/* 2.7 — GALERÍA DISRUPTIVA: mosaico con TODAS las fotos de sus cortes */}
        {gallery.length > 0 ? (
          <div className="mt-6">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="font-display text-xl font-bold">Galería de cortes</h4>
              <span className="rounded-full border border-brass/40 bg-brass/10 px-3 py-1 text-xs font-semibold text-brass-dark">
                ✨ {gallery.length} {gallery.length === 1 ? "corte" : "cortes"}
              </span>
            </div>
            {/* mosaico masonry: columnas CSS — cada foto conserva su forma real */}
            <div className="[column-count:2] gap-2 [column-fill:balance] sm:[column-count:3]">
              {gallery.map((m, i) => (
                <button
                  key={i}
                  onClick={() => setZoom({ list: gallery, i })}
                  className="group relative mb-2 block w-full overflow-hidden rounded-2xl ring-1 ring-brass/20 transition hover:ring-brass/60"
                  aria-label={`Ver foto ${i + 1} de ${gallery.length}`}
                >
                  {m.type === "VIDEO" ? (
                    <video src={m.src} muted playsInline preload="metadata" className="w-full object-cover" />
                  ) : (
                    <img src={m.src} alt={`Corte ${i + 1}`} loading="lazy" className="w-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                  )}
                  <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/25 via-transparent to-transparent opacity-0 transition group-hover:opacity-100" />
                  <span className="pointer-events-none absolute bottom-1.5 right-2 rounded-full bg-ink/70 px-2 py-0.5 text-[10px] font-medium text-ivory opacity-0 transition group-hover:opacity-100">
                    {m.type === "VIDEO" ? "▶ video" : "🔍 ver"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* publicaciones */}
        <div className="mt-6">
          <h4 className="mb-3 font-display text-xl font-bold">Sus trabajos</h4>
          {posts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-ink/15 bg-ivory/60 px-6 py-10 text-center text-sm text-ink-soft">
              Aún no hay publicaciones. ¡Vuelve pronto!
            </div>
          ) : (
            <div className="grid gap-4">
              {posts.map((post) => (
                <div key={post.id} className="overflow-hidden rounded-2xl border border-ink/10 bg-ivory shadow-sm">
                  {/* el post muestra TODAS sus fotos en carrusel simple */}
                  {post.media.length > 0 ? (
                    <div className={"flex snap-x snap-mandatory overflow-x-auto" + (post.media[0]?.type === "VIDEO" ? "" : "")}>
                      {post.media.map((m, i) => (
                        <div key={i} className="relative w-full shrink-0 snap-center">
                          {m.type === "VIDEO" ? (
                            <video src={m.src} controls playsInline preload="none" className="max-h-96 w-full bg-ink object-contain" />
                          ) : (
                            <img src={m.src} alt={`${post.caption || "Trabajo"} — foto ${i + 1}`} loading="lazy" className="max-h-96 w-full object-cover" onClick={() => setZoom({ list: post.media.map((x) => ({ src: x.src, type: x.type })), i: post.media.findIndex((x) => x.src === m.src) })} />
                          )}
                        </div>
                      ))}
                      {post.media.length > 1 ? (
                        <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-ink/70 px-2 py-0.5 text-[10px] font-medium text-ivory">
                          ↔ {post.media.length} fotos — desliza
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="p-4">
                    {post.caption ? <p className="text-sm text-ink">{post.caption}</p> : null}
                    <div className="mt-3 flex items-center gap-4">
                      <button
                        onClick={() => toggleLike(post)}
                        className={cn("inline-flex items-center gap-1.5 text-sm font-medium transition", post.likes.includes(dev) ? "text-melo" : "text-ink-soft hover:text-melo")}
                        aria-label="Me gusta"
                      >
                        <Heart className={cn("h-5 w-5", post.likes.includes(dev) && "fill-melo")} /> {post.likes.length}
                      </button>
                      <span className="inline-flex items-center gap-1.5 text-sm text-ink-soft">
                        <MessageCircle className="h-4 w-4" /> {db.comments.filter((c) => c.postId === post.id && !c.hidden).length}
                      </span>
                    </div>
                    <PostComments post={post} onReload={() => force((n) => n + 1)} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* reseñas */}
        <div className="mt-6">
          <h4 className="mb-3 font-display text-xl font-bold">Reseñas ({reviews.length})</h4>
          <ReviewForm barberId={barber.id} onDone={() => force((n) => n + 1)} />
          <div className="mt-4 grid gap-3">
            {reviews.slice(0, 20).map((c) => (
              <div key={c.id} className="rounded-2xl border border-ink/10 bg-ivory p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{c.authorName}</span>
                  <span className="inline-flex items-center gap-0.5">
                    {Array.from({ length: 5 }, (_, i) => (
                      <Star key={i} className={cn("h-3.5 w-3.5", i < (c.rating ?? 0) ? "fill-brass text-brass" : "text-ink/20")} />
                    ))}
                  </span>
                </div>
                {c.text ? <p className="mt-1 text-sm text-ink-soft">{c.text}</p> : null}
                {c.photo ? (
                  <img src={c.photo} alt="Foto de la reseña" className="mt-2 max-h-44 rounded-xl object-cover" loading="lazy" />
                ) : null}
              </div>
            ))}
          </div>
        </div>

        {/* 2.9 — LIGHTBOX NAVEGABLE: flechas, teclado y swipe táctil */}
        {zoom ? (
          <Lightbox
            list={zoom.list}
            index={zoom.i}
            onClose={() => setZoom(null)}
            onStep={(d) => step(d)}
          />
        ) : null}
      </div>
    </div>
  );
}

// ============================================================ 2.9 LIGHTBOX NAVEGABLE
// Foto a pantalla completa con navegación real: flechas ◀ ▶ (clic), teclado
// (← → Esc) y deslizamiento táctil izquierda/derecha (swipe). Funciona con
// la galería mosaico y con las fotos de cada publicación.
function Lightbox({ list, index, onClose, onStep }: {
  list: Array<{ src: string; type: string }>; index: number; onClose: () => void; onStep: (d: number) => void;
}) {
  // teclado: ← → para hojear, Esc para cerrar
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") onStep(-1);
      else if (e.key === "ArrowRight") onStep(1);
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onStep, onClose]);

  // swipe táctil: arrastrar >40px cambia de foto; un toque corto cierra
  const touch = useRef<{ x: number; y: number } | null>(null);
  const current = list[index] ?? list[0];
  if (!current) return null;
  const multi = list.length > 1;

  return (
    <div
      className="fixed inset-0 z-[60] flex select-none items-center justify-center bg-ink/95 p-4 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onTouchStart={(e) => { const t = e.touches[0]; touch.current = { x: t.clientX, y: t.clientY }; }}
      onTouchMove={(e) => {
        if (!touch.current || !multi) return;
        const t = e.touches[0];
        const dx = t.clientX - touch.current.x;
        if (Math.abs(dx) > 40) { onStep(dx < 0 ? 1 : -1); touch.current = { x: t.clientX, y: t.clientY }; }
      }}
      onTouchEnd={(e) => {
        const t = e.changedTouches[0];
        // un TOQUE corto (sin arrastre) cierra el visor — igual que antes
        if (touch.current && Math.abs(t.clientX - touch.current.x) < 10 && Math.abs(t.clientY - touch.current.y) < 10) onClose();
        touch.current = null;
      }}
    >
      {current.type === "VIDEO" ? (
        <video src={current.src} controls autoPlay playsInline className="max-h-[88vh] max-w-full rounded-2xl object-contain shadow-2xl ring-1 ring-brass/30" />
      ) : (
        <img src={current.src} alt={`Foto ${index + 1} de ${list.length}`} className="max-h-[88vh] max-w-full rounded-2xl object-contain shadow-2xl ring-1 ring-brass/30" />
      )}

      {/* flechas ◀ ▶ */}
      {multi ? (
        <>
          <button
            className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-3 text-ivory transition hover:bg-white/25 active:scale-95"
            onClick={(e) => { e.stopPropagation(); onStep(-1); }}
            aria-label="Foto anterior"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-3 text-ivory transition hover:bg-white/25 active:scale-95"
            onClick={(e) => { e.stopPropagation(); onStep(1); }}
            aria-label="Foto siguiente"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        </>
      ) : null}

      <button
        className="absolute right-4 top-4 rounded-full bg-white/10 px-3 py-1.5 text-sm font-medium text-ivory hover:bg-white/20"
        onClick={() => onClose()}
        aria-label="Cerrar"
      >
        ✕
      </button>
      <span className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-white/10 px-4 py-1.5 text-xs font-medium text-ivory/90">
        {multi ? `foto ${index + 1} / ${list.length} — desliza o usa las flechas` : "toca para cerrar"}
      </span>
    </div>
  );
}

function PostComments({ post, onReload }: { post: Post; onReload: () => void }) {
  const db = getDB();
  const comments = db.comments.filter((c) => c.postId === post.id && !c.hidden);
  const [text, setText] = useState("");
  const [name, setName] = useState("");

  function send() {
    if (!text.trim()) return;
    
    mutateDB((d) => {
      d.comments.push({
        id: `cmt-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
        postId: post.id,
        barberId: post.barberId,
        authorName: name.trim() || "Cliente",
        deviceId: deviceId(),
        rating: null,
        text: text.trim().slice(0, 400),
        createdAt: new Date().toISOString(),
      });
    });
    setText("");
    onReload();
  }

  return (
    <div className="mt-3 border-t border-ink/10 pt-3">
      {comments.length > 0 ? (
        <div className="mb-3 grid gap-1.5">
          {comments.slice(-6).map((c: Comment) => (
            <div key={c.id} className="text-sm">
              <b className="text-ink">{c.authorName}</b> <span className="text-ink-soft">{c.text}</span>
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tu nombre" className="h-9 w-32 text-xs" />
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          placeholder="Escribe un comentario…"
          className="h-9 flex-1 text-xs"
        />
        <Button size="sm" variant="outline" className="h-9 border-brass/50 text-brass-dark" onClick={send} disabled={!text.trim()}>
          <Send className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

function ReviewForm({ barberId, onDone }: { barberId: string; onDone: () => void }) {
  const [name, setName] = useState("");
  const [rating, setRating] = useState(5);
  const [text, setText] = useState("");
  const [done, setDone] = useState(false);

  function send() {
    if (name.trim().length < 2) return;
    
    mutateDB((d) => {
      d.comments.push({
        id: `cmt-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
        postId: null,
        barberId,
        authorName: name.trim().slice(0, 60),
        deviceId: deviceId(),
        rating,
        text: text.trim().slice(0, 600),
        createdAt: new Date().toISOString(),
      });
    });
    setDone(true);
    onDone();
  }

  if (done) {
    return (
      <div className="rounded-2xl border border-good/40 bg-good/5 px-4 py-3 text-sm text-good">
        ¡Gracias por tu reseña! Ya es visible en el perfil.
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-ink/10 bg-ivory p-4">
      <div className="text-sm font-semibold">Deja tu reseña</div>
      <div className="mt-3 grid gap-2 sm:grid-cols-[12rem_auto]">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tu nombre *" />
        <div className="flex items-center gap-1">
          {Array.from({ length: 5 }, (_, i) => (
            <button key={i} onClick={() => setRating(i + 1)} aria-label={`${i + 1} estrellas`}>
              <Star className={cn("h-6 w-6 transition", i < rating ? "fill-brass text-brass" : "text-ink/25 hover:text-brass")} />
            </button>
          ))}
        </div>
      </div>
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Cuéntanos cómo te fue (opcional)" className="mt-2" />
      <Button size="sm" className="mt-3 bg-ink text-ivory hover:bg-ink/80" onClick={send} disabled={name.trim().length < 2}>
        Publicar reseña
      </Button>
    </div>
  );
}

// ============================================================ RESEÑA DIRECTA (link/QR del barbero)
/** Pantalla pública de reseña rápida: llega por ?r=CODIGO (QR o link del
 * barbero). El cliente califica sin pasar por el wizard de reservas. */
function ReviewDirectView({ barber, onExit }: { barber: Barber; onExit: () => void }) {
  const [, force] = useState(0);
  const [name, setName] = useState("");
  const [rating, setRating] = useState(0);
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<string | null>(null); // 2.0: foto opcional comprimida
  const [done, setDone] = useState(false);
  const db = getDB();
  const reviews = db.comments.filter((c) => c.barberId === barber.id && c.postId === null && !c.hidden && c.rating);
  const avg = reviews.length ? reviews.reduce((s, c) => s + (c.rating ?? 0), 0) / reviews.length : 0;

  /** Lee la foto, la reescala a máx 640px y la comprime a JPEG ~0.7 (peso controlado). */
  function pickPhoto(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      const src = String(reader.result);
      const img = new Image();
      img.onload = () => {
        const max = 640;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        setPhoto(canvas.toDataURL("image/jpeg", 0.7));
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  }

  function send() {
    if (name.trim().length < 2 || rating < 1) return;
    
    mutateDB((d) => {
      d.comments.push({
        id: `cmt-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
        postId: null,
        barberId: barber.id,
        authorName: name.trim().slice(0, 60),
        deviceId: deviceId(),
        rating,
        text: text.trim().slice(0, 600),
        createdAt: new Date().toISOString(),
        photo, // 2.0: foto opcional adjunta
      });
    });
    setDone(true);
  }

  return (
    <div className="min-h-screen bg-cream px-4 py-8">
      <div className="mx-auto max-w-md">
        <div className="mb-4 text-center">
          <BrandLockup compact />
        </div>

        {done ? (
          <div className="rounded-3xl border border-good/40 bg-ivory p-8 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-good/15">
              <CheckCircle2 className="h-9 w-9 text-good" />
            </div>
            <h2 className="font-display text-2xl font-bold">¡Gracias por tu reseña!</h2>
            <p className="mt-2 text-sm text-ink-soft">Tu calificación de {barber.name} ya quedó registrada.</p>
            <Button className="mt-6 bg-ink text-ivory hover:bg-ink/80" onClick={onExit}>
              Volver a la barbería
            </Button>
          </div>
        ) : (
          <div className="rounded-3xl border border-ink/10 bg-ivory p-6 shadow-sm">
            <div className="flex flex-col items-center text-center">
              {barber.photo ? (
                <img src={barber.photo} alt={barber.name} className="h-20 w-20 rounded-2xl object-cover ring-4 ring-brass/30" />
              ) : (
                <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-brass/15 font-display text-2xl font-bold text-brass-dark">
                  {barber.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
                </div>
              )}
              <h2 className="mt-3 font-display text-xl font-bold">¿Cómo te fue con {barber.name}?</h2>
              <p className="mt-1 text-sm text-ink-soft">Tu reseña ayuda a otros clientes a elegirlo.</p>
              {reviews.length > 0 ? (
                <div className="mt-2 inline-flex items-center gap-1 text-sm text-ink-soft">
                  <Star className="h-4 w-4 fill-brass text-brass" /> {Math.round(avg * 10) / 10} / 5 · {reviews.length} reseña{reviews.length === 1 ? "" : "s"}
                </div>
              ) : null}
            </div>

            <div className="mt-6 flex justify-center gap-2" role="radiogroup" aria-label="Calificación">
              {Array.from({ length: 5 }, (_, i) => (
                <button
                  key={i}
                  onClick={() => setRating(i + 1)}
                  aria-label={`${i + 1} estrella${i === 0 ? "" : "s"}`}
                  className="transition hover:scale-110"
                >
                  <Star className={cn("h-10 w-10", i < rating ? "fill-brass text-brass" : "text-ink/20 hover:text-brass")} />
                </button>
              ))}
            </div>

            <div className="mt-5 space-y-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tu nombre *" />
              <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Cuéntale cómo te fue (opcional)" />
              {/* 2.0: foto opcional */}
              <div className="flex items-center gap-3 rounded-xl border border-ink/10 px-3 py-2">
                <label className="cursor-pointer text-xs text-brass-dark hover:underline">
                  <Camera className="mr-1 inline h-3.5 w-3.5" /> {photo ? "Cambiar foto" : "Agregar foto (opcional)"}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) pickPhoto(f); }} />
                </label>
                {photo ? (
                  <span className="flex items-center gap-2">
                    <img src={photo} alt="" className="h-10 w-10 rounded-lg object-cover" />
                    <button onClick={() => setPhoto(null)} aria-label="Quitar foto" className="text-xs text-ink-soft hover:text-melo-dark">(quitar)</button>
                  </span>
                ) : null}
              </div>
            </div>

            <Button
              className="mt-4 w-full bg-ink text-ivory hover:bg-ink/80"
              onClick={send}
              disabled={name.trim().length < 2 || rating < 1}
            >
              Enviar reseña
            </Button>
            <button onClick={onExit} className="mt-3 block w-full text-center text-xs text-ink-soft hover:text-ink hover:underline">
              Volver a la barbería
            </button>
            <div className="mt-2 text-center text-[10px] text-ink/35" onClick={() => force((n) => n + 1)}>
              {reviews.length} reseña{reviews.length === 1 ? "" : "s"} registrada{reviews.length === 1 ? "" : "s"}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================ VISTA PÚBLICA
export function PublicView({ onLogin, onOpenClientApp }: { onLogin: () => void; onOpenClientApp?: () => void }) {
  useMeloDB(); // el sitio público refleja en vivo los barberos/servicios que el dueño guarda
  // 2.7 — TIEMPO REAL dueño→público: bajarse los cambios al montar, al
  // volver a primer plano y cada 10 s: si el dueño abre/cierra un día, el
  // wizard de reservas lo refleja sin que nadie recargue la página.
  useEffect(() => {
    void pullNow();
    const onFocus = () => void pullNow();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const t = window.setInterval(() => { void pullNow(); }, 10_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      window.clearInterval(t);
    };
  }, []);
  const admin = getAdminData();
  const db = getDB();
  const site = admin.site;
  const [wizardOpen, setWizardOpen] = useState(false);
  const [profileFor, setProfileFor] = useState<Barber | null>(null);
  const [faqOpen, setFaqOpen] = useState<number | null>(0);
  const [socialOpen, setSocialOpen] = useState(false);
  // reseña directa por link/QR del barbero (?r=CODIGO) — se limpia la URL para
  // que al compartir la página no se reabra la reseña
  const [reviewFor, setReviewFor] = useState<Barber | null>(null);
  // 2.8 — ficha de producto: carrusel, descripción, detalles y botón WhatsApp
  const [productOpen, setProductOpen] = useState<Product | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const r = params.get("r")?.trim().toUpperCase();
    if (r) {
      const b = getDB().barbers.find((x) => x.reviewCode?.toUpperCase() === r || x.code.toUpperCase() === r);
      if (b) setReviewFor(b);
      window.history.replaceState({}, "", window.location.pathname); // limpiar el link
    }
    if (params.get("reservar") === "1") {
      setWizardOpen(true);
      window.history.replaceState({}, "", window.location.pathname);
      setTimeout(() => document.getElementById("reservar")?.scrollIntoView({ behavior: "smooth" }), 150);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const services = db.services.filter((s) => s.active && !s.removedAt);
  const barbers = db.barbers.filter((b) => b.active && !b.removedAt);
  const products = db.products.filter((p) => p.active && p.stock > 0); // vitrina visible en la pública
  // 2.8 — cierres globales próximos (los que el dueño cerró desde su
  // calendario): visibles en el hero con motivo, no solo en el wizard
  const todayK = dateKeyInBogota(new Date());
  const upcomingClosures = Object.entries(db.blockedDates ?? {})
    .filter(([k]) => k >= todayK)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, m]) => [k, String(m)] as [string, string]);

  // pantalla de reseña directa: ocupa toda la vista (sin el sitio detrás)
  if (reviewFor) {
    return <ReviewDirectView barber={reviewFor} onExit={() => setReviewFor(null)} />;
  }

  return (
    <div className="min-h-screen flex flex-col bg-cream text-ink">
      <header className="sticky top-0 z-30 border-b border-ink/10 bg-cream/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <BrandLockup />
          <div className="flex items-center gap-2">
            {onOpenClientApp ? (
              <Button variant="outline" className="border-brass text-brass-dark hover:bg-brass/10" onClick={onOpenClientApp}>
                <Smartphone className="mr-2 h-4 w-4" /> Mi cuenta
              </Button>
            ) : null}
            {site.showSocialHero ? (
              <Button variant="outline" className="border-brass text-brass-dark hover:bg-brass/10" onClick={() => setSocialOpen(!socialOpen)}>
                <Sparkles className="mr-2 h-4 w-4" /> {socialOpen ? "Ver reservas" : "Ver comunidad"}
              </Button>
            ) : null}
            {products.length > 0 ? (
              <a href="#vitrina" className="hidden sm:inline-flex">
                <Button variant="outline" className="border-brass text-brass-dark hover:bg-brass/10">
                  <ShoppingBag className="mr-2 h-4 w-4" /> Vitrina
                </Button>
              </a>
            ) : null}
            <a href="#reservar" className="hidden sm:inline-flex">
              <Button variant="outline" className="border-brass text-brass-dark hover:bg-brass/10">Reservar cita</Button>
            </a>
          </div>
        </div>
        <PoleStripe className="rounded-none" />
      </header>

      <main className="flex-1">
        {/* HERO */}
        <section className="relative overflow-hidden border-b border-ink/10">
          {/* 2.6 — dopamina: barbería mágica flotando en el hero */}
          <div className="melo-drift" aria-hidden="true">
            {Array.from({ length: 10 }, (_, i) => {
              const seed = (i * 53) % 100;
              return (
                <span
                  key={i}
                  style={{
                    left: `${(seed * 0.93) % 100}%`,
                    bottom: `${-(10 + ((seed * 17) % 50))}vh`,
                    fontSize: 16 + ((seed * 7) % 30),
                    animationDuration: `${18 + ((seed * 13) % 20)}s`,
                    animationDelay: `${-(seed % 22)}s`,
                  }}
                >
                  {["✂", "⭐", "🪒", "🧴", "💈", "✨"][i % 6]}
                </span>
              );
            })}
          </div>
          {site.heroMediaMode === "VIDEO" && site.heroMedia[0]?.src ? (
            <video
              src={site.heroMedia[0].src}
              className="absolute inset-0 h-full w-full object-cover opacity-25"
              autoPlay muted loop playsInline preload="none" poster="/melo-logo.png"
              aria-hidden
            />
          ) : null}
          {(site.heroMediaMode === "IMAGE" || site.heroMediaMode === "CAROUSEL") && site.heroMedia[0]?.src ? (
            <img src={site.heroMedia[0].src} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover opacity-20" loading="eager" />
          ) : null}
          <div className="absolute inset-0 bg-gradient-to-r from-cream via-cream/85 to-cream/40" aria-hidden />
          <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-8 md:grid-cols-[1.2fr_0.8fr] md:py-20">
            <div>
              <Chip className="mb-3 border-brass/50 text-brass-dark">{site.heroBadge}</Chip>
              <h1 className="font-display text-4xl font-bold leading-tight md:text-6xl">
                {site.heroTitle}
                <br />
                <span className="text-melo">{site.heroTitleAccent}</span>
              </h1>
              <p className="mt-4 max-w-lg text-base text-ink-soft md:mt-5 md:text-lg">{site.heroSubtitle}</p>

              {/* ===== ACCIONES RÁPIDAS: siempre visibles, móvil primero ===== */}
              <div className="mt-5 grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:gap-3 md:mt-7">
                <a href="#reservar" className="col-span-2 sm:col-auto">
                  <Button size="lg" className="h-12 w-full bg-melo px-6 text-base text-ivory hover:bg-melo-dark sm:w-auto sm:px-7">
                    <Zap className="mr-2 h-5 w-5" /> {site.heroPrimaryCta}
                  </Button>
                </a>
                {products.length > 0 ? (
                  <a href="#vitrina" className="col-span-2 sm:col-auto">
                    <Button size="lg" variant="outline" className="h-12 w-full border-brass/60 px-6 text-base text-brass-dark hover:bg-brass/10 sm:w-auto sm:px-7">
                      <ShoppingBag className="mr-2 h-5 w-5" /> Ver vitrina
                    </Button>
                  </a>
                ) : null}
                <a
                  href={`https://wa.me/${site.footerWhatsapp.replace(/\D/g, "")}?text=${encodeURIComponent("Hola MELO BARBERSHOP, quiero reservar un turno 📅")}`}
                  target="_blank" rel="noopener noreferrer"
                  className="col-span-2 sm:col-auto"
                >
                  <Button size="lg" variant="outline" className="h-12 w-full border-ink/25 px-6 text-base hover:bg-ivory sm:w-auto sm:px-7">
                    <MessageCircle className="mr-2 h-5 w-5" /> WhatsApp directo
                  </Button>
                </a>
              </div>

              {/* ===== STATS en fila: lo que hay, visible de un vistazo ===== */}
              <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-ink-soft">
                <span className="inline-flex items-center gap-1.5 font-medium text-ink"><Scissors className="h-4 w-4 text-brass" /> {services.length} servicios</span>
                {barbers.length > 0 ? <span className="inline-flex items-center gap-1.5 font-medium text-ink"><Star className="h-4 w-4 text-brass" /> {barbers.length} barberos</span> : null}
                {products.length > 0 ? <span className="inline-flex items-center gap-1.5 font-medium text-ink"><ShoppingBag className="h-4 w-4 text-brass" /> {products.length} productos</span> : null}
              </div>

              <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-soft md:mt-8">
                {site.heroSchedule.map((line, i) => (
                  <span key={i} className="inline-flex items-center gap-2">
                    {i === 0 ? <Clock className="h-4 w-4 text-brass" /> : null} {line}
                  </span>
                ))}
                <span className="inline-flex items-center gap-2"><CalendarDays className="h-4 w-4 text-brass" /> Reserva confirmada por WhatsApp</span>
              </div>

              {/* 2.8 — cierres próximos: lo que el dueño bloquea en su
                  calendario aparece aquí (motivo y fecha), a la vista */}
              {upcomingClosures.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {upcomingClosures.slice(0, 3).map(([k, motivo]) => {
                    const l = dayLabel(k);
                    return (
                      <span key={k} className="inline-flex items-center gap-1.5 rounded-full border border-melo/30 bg-melo/5 px-3 py-1 text-xs font-medium text-melo-dark">
                        <CalendarX2 className="h-3.5 w-3.5" /> Cerrado {l.dow} {l.day} {l.month} · {motivo}
                      </span>
                    );
                  })}
                  {upcomingClosures.length > 3 ? (
                    <span className="inline-flex items-center rounded-full border border-melo/30 bg-melo/5 px-3 py-1 text-xs text-melo-dark">
                      +{upcomingClosures.length - 3} más
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
            <HeroMediaBlock />
          </div>
          {/* 2.8 — el logo móvil suelto que flotaba aquí (aislado entre el hero
              y el stock destacado) se QUITÓ: el título del hero ya marca la
              marca arriba; la vitrina entra limpia, sin elemento intermedio. */}

          {/* ===== STOCK DESTACADO: la vitrina visible ARRIBA, en móvil primero ===== */}
          {products.length > 0 ? (
            <div className="relative border-t border-ink/10 bg-ivory/70 md:hidden">
              <div className="px-4 py-5">
                <div className="mb-3 flex items-end justify-between">
                  <div>
                    <h2 className="font-display text-xl font-bold">Stock destacado</h2>
                    <p className="text-xs text-ink-soft">Ceras, aceites y más — pregunta por ellos en tu visita.</p>
                  </div>
                  <a href="#vitrina" className="text-xs font-semibold text-brass-dark underline-offset-2 hover:underline">Ver todo</a>
                </div>
                <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                  {products.map((p) => (
                    <button key={p.id} onClick={() => setProductOpen(p)}
                      className="w-40 shrink-0 overflow-hidden rounded-2xl border border-ink/10 bg-ivory text-left shadow-sm active:scale-[0.98] transition">
                      {p.photo ? (
                        <img src={p.photo} alt={p.name} className="h-36 w-full object-cover" loading="lazy" />
                      ) : (
                        <div className="flex h-36 w-full items-center justify-center bg-cream"><ShoppingBag className="h-8 w-8 text-ink/20" /></div>
                      )}
                      <div className="p-3">
                        {/* 2.8: dos líneas completas garantizadas (min-h) —
                            nada de nombres truncados con … */}
                        <div className="line-clamp-2 min-h-[2rem] text-xs font-bold leading-normal">{p.name}</div>
                        <div className="mt-2 flex items-center justify-between gap-1.5">
                          <span className="font-display text-sm font-bold text-melo">{cop(p.price)}</span>
                          <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold", p.stock > 3 ? "bg-good/10 text-good" : "bg-melo/10 text-melo-dark")}>
                            {p.stock > 3 ? "Stock" : `${p.stock} disp.`}
                          </span>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </section>

        {/* MODO SOCIAL PÚBLICO (opcional) */}
        {site.showSocialHero && socialOpen ? (
          <section className="border-b border-ink/10 bg-ivory/50">
            <div className="mx-auto max-w-6xl px-4 py-12">
              <SectionTitle title="La comunidad MELO" sub="Conoce a los barberos, sus trabajos y sus reseñas reales." />
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {barbers.map((b) => {
                  const reviews = db.comments.filter((c) => c.barberId === b.id && c.postId === null && !c.hidden && c.rating);
                  const avg = reviews.length ? reviews.reduce((s, c) => s + (c.rating ?? 0), 0) / reviews.length : 0;
                  return (
                    <button key={b.id} onClick={() => setProfileFor(b)} className="rounded-2xl border border-ink/10 bg-ivory p-5 text-left transition hover:-translate-y-0.5 hover:shadow-md">
                      <div className="flex items-center gap-4">
                        {b.photo ? (
                          <img src={b.photo} alt={b.name} className="h-16 w-16 rounded-full object-cover ring-2 ring-brass/40" />
                        ) : (
                          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brass/15 font-display text-xl font-bold text-brass-dark">
                            {b.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
                          </span>
                        )}
                        <div>
                          <div className="font-semibold">{b.name}</div>
                          <div className="text-xs text-ink-soft">{b.specialty}</div>
                          <div className="mt-1 inline-flex items-center gap-1 text-sm">
                            <Star className="h-3.5 w-3.5 fill-brass text-brass" />
                            <b>{avg ? Math.round(avg * 10) / 10 : "—"}</b>
                            <span className="text-ink-soft">({reviews.length})</span>
                          </div>
                        </div>
                      </div>
                      {b.bio ? <p className="mt-3 line-clamp-2 text-sm text-ink-soft">{b.bio}</p> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        ) : null}

        {/* SERVICIOS */}
        {site.showServicesSection ? (
          <section id="servicios" className="border-b border-ink/10 bg-ivory/50">
            <div className="mx-auto max-w-6xl px-4 py-12">
              <div className="mb-6">
                <h2 className="font-display text-3xl font-bold">{site.servicesTitle}</h2>
                <p className="mt-1 text-ink-soft">{site.servicesSubtitle}</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {services.map((s) => (
                  <div key={s.id} className="rounded-2xl border border-ink/10 bg-ivory p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-display text-lg font-semibold">{s.name}</h3>
                      <span className="whitespace-nowrap font-display text-lg font-bold text-melo">{cop(s.price)}</span>
                    </div>
                    <p className="mt-2 min-h-10 text-sm text-ink-soft">{s.description}</p>
                    <div className="mt-3 flex items-center justify-between">
                      <Chip><Clock className="h-3.5 w-3.5" /> {s.durationMin} min</Chip>
                      <button
                        className="text-sm font-medium text-brass-dark underline-offset-2 hover:underline"
                        onClick={() => { setWizardOpen(true); window.scrollTo({ top: document.getElementById("reservar")?.offsetTop, behavior: "smooth" }); }}
                      >
                        Reservar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {/* EQUIPO (con perfiles visibles) */}
        {site.showTeamSection ? (
          <section className="border-b border-ink/10">
            <div className="mx-auto max-w-6xl px-4 py-12">
              <div className="mb-6">
                <h2 className="font-display text-3xl font-bold">{site.teamTitle}</h2>
                <p className="mt-1 text-ink-soft">{site.teamSubtitle}</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                {barbers.map((b) => {
                  const reviews = db.comments.filter((c) => c.barberId === b.id && c.postId === null && !c.hidden && c.rating);
                  const avg = reviews.length ? reviews.reduce((s, c) => s + (c.rating ?? 0), 0) / reviews.length : 0;
                  const postsCount = db.posts.filter((p) => p.barberId === b.id && !p.hidden && !p.removedAt).length;
                  return (
                    <button
                      key={b.id}
                      onClick={() => setProfileFor(b)}
                      className="group flex items-start gap-4 rounded-2xl border border-ink/10 bg-ivory p-5 text-left transition hover:-translate-y-0.5 hover:shadow-md"
                    >
                      {b.photo ? (
                        <img src={b.photo} alt={b.name} className="h-14 w-14 rounded-full object-cover ring-2 ring-brass/40" />
                      ) : (
                        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brass/15 font-display text-xl font-bold text-brass-dark">
                          {b.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold">{b.name}</div>
                        <div className="text-sm text-ink-soft">{b.specialty || "Barbero profesional"}</div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                          <span className="inline-flex items-center gap-1">
                            <Star className="h-3.5 w-3.5 fill-brass text-brass" />
                            <b>{avg ? Math.round(avg * 10) / 10 : "—"}</b>
                            <span className="text-ink-soft">({reviews.length})</span>
                          </span>
                          {postsCount > 0 ? <Chip className="text-[10px]">📸 {postsCount} trabajos</Chip> : null}
                        </div>
                      </div>
                      <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-ink/30 transition group-hover:text-brass" />
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        ) : null}

        {/* VITRINA DE PRODUCTOS (visible solo con catálogo activo) */}
        {products.length > 0 ? (
          <section id="vitrina" className="border-b border-ink/10 bg-ivory/50">
            <div className="mx-auto max-w-6xl px-4 py-12">
              <div className="mb-6">
                <h2 className="font-display text-3xl font-bold">Vitrina</h2>
                <p className="mt-1 text-ink-soft">Productos para el cuidado de tu corte y barba — pregunta por ellos en la barbería o resérvalos con tu cita.</p>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                {products.map((p) => (
                  <ProductCard key={p.id} p={p} onOpen={() => setProductOpen(p)} />
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {/* WIZARD */}
        {site.showBookingSection ? (
          <section id="reservar" className="border-b border-ink/10 bg-ivory/50">
            <div className="mx-auto max-w-3xl px-4 py-12">
              <div className="mb-6 text-center">
                <Chip className="mb-3 border-melo/40 text-melo-dark"><Sparkles className="h-3.5 w-3.5" /> 4 pasos</Chip>
                <h2 className="font-display text-3xl font-bold">{site.bookingTitle}</h2>
                <p className="mt-1 text-ink-soft">{site.bookingSubtitle}</p>
              </div>
              {services.length > 0 ? (
                <BookingWizard onHome={() => { setWizardOpen(false); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
              ) : (
                <div className="rounded-2xl border border-dashed border-ink/15 px-6 py-10 text-center text-ink-soft">
                  El catálogo aún no tiene servicios activos.
                </div>
              )}
            </div>
          </section>
        ) : null}

        {/* FAQ */}
        {site.showFaqSection ? (
          <section className="border-b border-ink/10">
            <div className="mx-auto max-w-3xl px-4 py-12">
              <div className="mb-6 text-center">
                <h2 className="font-display text-3xl font-bold">{site.faqTitle}</h2>
                <p className="mt-1 text-ink-soft">{site.faqSubtitle}</p>
              </div>
              <div className="grid gap-2">
                {site.faq.map((item, i) => {
                  const open = faqOpen === i;
                  return (
                    <div key={i} className={cn("rounded-2xl border bg-ivory transition", open ? "border-brass/50 shadow-sm" : "border-ink/10")}>
                      <button
                        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left font-medium"
                        onClick={() => setFaqOpen(open ? null : i)}
                        aria-expanded={open}
                      >
                        {item.q}
                        <ChevronDown className={cn("h-4 w-4 shrink-0 text-ink-soft transition-transform", open && "rotate-180")} />
                      </button>
                      <div className={cn("grid transition-all duration-200", open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
                        <div className="overflow-hidden">
                          <p className="px-5 pb-4 text-sm leading-relaxed text-ink-soft">{item.a}</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        ) : null}
      </main>

      {/* FOOTER / MEMBRETE */}
      <footer className="mt-auto bg-ink text-cream/90">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-3">
          <div>
            <div className="flex items-center gap-3">
              <Logo size={40} />
              <div className="leading-tight">
                <div className="font-display text-lg font-bold tracking-[0.18em] text-cream">MELO</div>
                <div className="text-[10px] uppercase tracking-[0.3em] text-cream/60">Barbershop</div>
              </div>
            </div>
            <p className="mt-3 max-w-xs text-sm text-cream/70">{site.footerTagline}</p>
            <div className="mt-3 flex gap-3 text-sm">
              {site.socialInstagram ? <a href={site.socialInstagram} target="_blank" rel="noopener noreferrer" className="text-cream/70 hover:text-cream" aria-label="Instagram">Instagram</a> : null}
              {site.socialFacebook ? <a href={site.socialFacebook} target="_blank" rel="noopener noreferrer" className="text-cream/70 hover:text-cream" aria-label="Facebook">Facebook</a> : null}
              {site.socialTiktok ? <a href={site.socialTiktok} target="_blank" rel="noopener noreferrer" className="text-cream/70 hover:text-cream" aria-label="TikTok">TikTok</a> : null}
            </div>
          </div>
          <div className="text-sm">
            <div className="mb-2 font-display text-base text-cream">Horario</div>
            {/* 2.0: fuente única de verdad — se deriva de la disponibilidad real salvo modo MANUAL */}
            {effectiveFooterHours().map((h, i) => (
              <div key={i} className="text-cream/70">{h}</div>
            ))}
          </div>
          <div className="text-sm">
            <div className="mb-2 font-display text-base text-cream">Contacto</div>
            <div className="flex items-center gap-2 text-cream/70"><Phone className="h-4 w-4" /> {site.footerPhone}</div>
            {site.footerEmail ? <div className="mt-1 flex items-center gap-2 text-cream/70"><span className="break-all">{site.footerEmail}</span></div> : null}
            {site.footerAddress ? <div className="mt-1 flex items-center gap-2 text-cream/70"><MapPin className="h-4 w-4" /> {site.footerAddress}</div> : null}
          </div>
        </div>
        <div className="pole h-1.5" aria-hidden />
        <div className="flex items-center justify-center gap-4 py-3 text-xs text-cream/50">
          <span>© {new Date().getFullYear()} {site.businessName}</span>
          <button
            onClick={onLogin}
            aria-label="Configuración de la barbería"
            title="Configuración"
            className="rounded-full p-1.5 text-cream/35 transition hover:bg-cream/10 hover:text-cream/70"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </footer>

      {profileFor ? <BarberPublicProfile barber={profileFor} onBack={() => setProfileFor(null)} /> : null}

      {/* 2.8 — FICHA DE PRODUCTO: al abrir cualquier producto de la vitrina
          (pública o del stock destacado móvil) se muestran sus fotos en
          carrusel, descripción, detalles y el botón WhatsApp por producto. */}
      {productOpen ? <ProductSheet p={productOpen} onClose={() => setProductOpen(null)} /> : null}
    </div>
  );
}

// ============================================================ 2.8 — VITRINA: FICHA DE PRODUCTO
// Tarjeta de la vitrina: jerarquía clara (foto → nombre → marca → precio →
// stock) con ESPACIO entre bloques. Nada de textos pegados ni truncados:
// el nombre usa line-clamp con min-height fija (las líneas completas siempre
// caben) y el precio va SOLO en su línea, jamás aplastado contra el nombre.
function ProductCard({ p, onOpen }: { p: Product; onOpen: () => void }) {
  const gallery = [p.photo, ...(p.photos || [])].filter(Boolean) as string[];
  const photosBadge = gallery.length > 1 ? `${gallery.length} fotos` : null;
  return (
    <div onClick={onOpen} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}
      className="group cursor-pointer overflow-hidden rounded-2xl border border-ink/10 bg-ivory shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brass">
      <div className="relative">
        {p.photo ? (
          <img src={p.photo} alt={p.name} className="aspect-square w-full object-cover transition group-hover:scale-[1.02] sm:aspect-square" loading="lazy" />
        ) : (
          <div className="flex aspect-square w-full items-center justify-center bg-cream">
            <ShoppingBag className="h-9 w-9 text-ink/20" />
          </div>
        )}
        {photosBadge ? (
          <span className="absolute bottom-2 left-2 rounded-full bg-ink/70 px-2 py-0.5 text-[10px] font-semibold text-ivory backdrop-blur">
            {photosBadge}
          </span>
        ) : null}
      </div>
      <div className="p-4">
        <h3 className="font-display text-sm font-semibold leading-snug text-ink">{p.name}</h3>
        {p.brand ? <p className="mt-0.5 text-xs text-ink-soft">{p.brand}</p> : null}
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="font-display text-lg font-bold text-melo">{cop(p.price)}</span>
          <Chip className={p.stock > 3 ? "border-good/40 text-good" : "border-melo/40 text-melo-dark"}>
            {p.stock > 3 ? "Disponible" : `Solo ${p.stock}`}
          </Chip>
        </div>
      </div>
    </div>
  );
}

/** Texto del pedido por producto para WhatsApp: SIN emojis (compatibilidad
 *  con cualquier teléfono, como el wizard de reservas). */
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
  lines.push(``, `¿Me lo pueden reservar? Quedo atento.`, `-- Enviado desde la vitrina web`);
  return lines.join("\n");
}

/** Ficha pública del producto: carrusel de fotos (manual, con flechas y
 *  puntos), descripción completa, detalles y botón WhatsApp por producto.
 *  Todo lo editable vive en el panel admin (ProductDialog). */
function ProductSheet({ p, onClose }: { p: Product; onClose: () => void }) {
  const [idx, setIdx] = useState(0);
  const admin = getAdminData();
  const site = admin.site;
  const gallery = [p.photo, ...(p.photos || [])].filter(Boolean) as string[];
  const phone = site.footerWhatsapp.replace(/\D/g, "");
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  useEffect(() => { setIdx(0); }, [p.id]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/60 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose} role="dialog" aria-modal="true" aria-label={`Ficha de ${p.name}`}>
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-ink/10 bg-ivory shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}>
        {/* carrusel de fotos del producto */}
        <div className="relative aspect-square w-full bg-cream">
          {gallery.length > 0 ? (
            <img src={gallery[idx]} alt={`${p.name} — foto ${idx + 1}`} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-cream">
              <ShoppingBag className="h-12 w-12 text-ink/20" />
            </div>
          )}
          <button onClick={onClose} aria-label="Cerrar ficha"
            className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-ivory/90 shadow transition hover:bg-ivory">
            <X className="h-5 w-5" />
          </button>
          {gallery.length > 1 ? (
            <>
              <button onClick={() => setIdx((i) => (i - 1 + gallery.length) % gallery.length)} aria-label="Foto anterior"
                className="absolute left-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-ivory/90 shadow transition hover:bg-ivory">
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button onClick={() => setIdx((i) => (i + 1) % gallery.length)} aria-label="Foto siguiente"
                className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-ivory/90 shadow transition hover:bg-ivory">
                <ChevronRight className="h-5 w-5" />
              </button>
              <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5">
                {gallery.map((_, i) => (
                  <button key={i} onClick={() => setIdx(i)} aria-label={`Foto ${i + 1}`}
                    className={cn("h-2 rounded-full transition-all", i === idx ? "w-4 bg-ink" : "w-2 bg-ink/30")} />
                ))}
              </div>
            </>
          ) : null}
        </div>

        {/* cuerpo de la ficha */}
        <div className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-display text-xl font-bold leading-tight text-ink">{p.name}</h3>
              {p.brand ? <p className="mt-0.5 text-sm text-ink-soft">{p.brand}</p> : null}
            </div>
            <span className="whitespace-nowrap font-display text-2xl font-bold text-melo">{cop(p.price)}</span>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <Chip className={p.stock > 3 ? "border-good/40 text-good" : "border-melo/40 text-melo-dark"}>
              {p.stock > 3 ? "Disponible" : `Solo ${p.stock} en stock`}
            </Chip>
            {p.memberOnly ? <Chip className="border-brass/40 text-brass-dark">Exclusivo socios</Chip> : null}
          </div>

          {p.description ? (
            <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-ink-soft">{p.description}</p>
          ) : null}

          {p.details ? (
            <div className="mt-4 rounded-2xl border border-ink/10 bg-cream p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-ink-soft">Detalles</div>
              <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-ink">{p.details}</p>
            </div>
          ) : null}

          {/* botón inteligente: WhatsApp con el pedido del producto ya escrito */}
          <a href={`https://wa.me/${phone}?text=${encodeURIComponent(buildProductOrderMessage(p))}`}
            target="_blank" rel="noopener noreferrer"
            className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#128C7E] text-sm font-bold text-white shadow-md transition hover:bg-[#0d7263] active:scale-[0.98]"
            aria-label={`Pedir ${p.name} por WhatsApp`}>
            <MessageCircle className="h-5 w-5" />
            Pedir por WhatsApp
          </a>
          <p className="mt-2 text-center text-xs text-ink-soft">
            Se abre tu WhatsApp con el pedido de «{p.name}» ya escrito: {cop(p.price)}. Solo lo envías.
          </p>
        </div>
      </div>
    </div>
  );
}
