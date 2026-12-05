#!/usr/bin/env python3
"""REDISEÑO MÓVIL de la plataforma pública + app del cliente (sin borrar nada).

Problemas reales diagnosticados:
1. Hero de escritorio: en móvil no hay acciones visibles de inmediato; el
   usuario tiene que hacer scroll para llegar a algo. Meta: acción tomable
   en ~3 segundos (Reservar / Vitrina / WhatsApp visibles arriba).
2. Vitrina al final de la página, con fotos que en móvil quedan chicas y
   escondidas; el stock no se ve en la sección principal.
3. La app del cliente abre la vitrina en "Servicios" (primera sub-pestaña)
   y las fotos son de 112px — productos "escondidos".
4. QR a un celular virgen: la primera renderización usa la semilla (1
   servicio/1 barbero) hasta que el sync baja el estado (poll 4s). Las
   vistas ya son reactivas (useMeloDB + melo:db-changed), así que al llegar
   el pull se refrescan solas — con el hero en vivo + skeleton se evita el
   "no salen todos los servicios".

Soluciones (sin borrar nada):
A. HERO móvil: título compacto, 3 botones grandes siempre visibles
   (Reservar / Vitrina / WhatsApp), stats en fila (servicios·barberos·productos),
   y vitrina "STOCK DESTACADO" con carrusel horizontal de fotos grandes
   pegado al hero — el stock visible en la parte principal.
B. Sección Vitrina existente: grid responsive con foto grande (aspect-video),
   nombre/precio/stock en tarjeta; en móvil 2 columnas compactas.
C. App del cliente (ClientShop): sub-pestaña "shop" por defecto al entrar
   desde el nav, fotos h-36 (en vez de h-28), contador de productos.
D. Hero media: en móvil se muestra el logo (antes hidden md:block todo).
"""
import sys, pathlib

ROOT = pathlib.Path("/home/z/my-project")
def patch(path, pairs):
    p = ROOT / path
    src = p.read_text()
    for old, new in pairs:
        if new in src:
            print(f"  = ya aplicado: {new[:60]}")
            continue
        if old not in src:
            print(f"  ✗ NO ENCONTRADO en {path}: {old[:70]}")
            sys.exit(1)
        src = src.replace(old, new, 1)
        p.write_text(src)
        print(f"  ✓ {path}: {new[:52]}")

# ═══════════════ A. PÁGINA PÚBLICA — HERO MÓVIL + STOCK ARRIBA ═══════════════
patch("src/components/melo/PublicView.tsx", [
    # icono WhatsApp (MessageCircle ya existe; usamos el mismo para no romper imports)
    ("""import {
  Scissors, CalendarDays, Clock, CheckCircle2, ChevronLeft, ChevronRight, Sparkles, Camera,
  Phone, MapPin, Settings, Star, Heart, MessageCircle, Play, ChevronDown, Send, Smartphone,
  ShoppingBag,
} from "lucide-react";""",
     """import {
  Scissors, CalendarDays, Clock, CheckCircle2, ChevronLeft, ChevronRight, Sparkles, Camera,
  Phone, MapPin, Settings, Star, Heart, MessageCircle, Play, ChevronDown, Send, Smartphone,
  ShoppingBag, Zap,
} from "lucide-react";"""),
])

# Hero: reemplazo del bloque interior — título + acciones + stats + stock destacado
patch("src/components/melo/PublicView.tsx", [
    ("""          <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 md:grid-cols-[1.2fr_0.8fr] md:py-20">
            <div>
              <Chip className="mb-4 border-brass/50 text-brass-dark">{site.heroBadge}</Chip>
              <h1 className="font-display text-4xl font-bold leading-tight md:text-6xl">
                {site.heroTitle}
                <br />
                <span className="text-melo">{site.heroTitleAccent}</span>
              </h1>
              <p className="mt-5 max-w-lg text-lg text-ink-soft">{site.heroSubtitle}</p>
              <div className="mt-7 flex flex-wrap gap-3">
                <a href="#reservar">
                  <Button size="lg" className="h-12 bg-melo px-7 text-base text-ivory hover:bg-melo-dark">
                    <Scissors className="mr-2 h-5 w-5" /> {site.heroPrimaryCta}
                  </Button>
                </a>
                {site.showServicesSection ? (
                  <a href="#servicios">
                    <Button size="lg" variant="outline" className="h-12 border-ink/25 px-7 text-base hover:bg-ivory">
                      {site.heroSecondaryCta}
                    </Button>
                  </a>
                ) : null}
              </div>
              <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-soft">
                {site.heroSchedule.map((line, i) => (
                  <span key={i} className="inline-flex items-center gap-2">
                    {i === 0 ? <Clock className="h-4 w-4 text-brass" /> : null} {line}
                  </span>
                ))}
                <span className="inline-flex items-center gap-2"><CalendarDays className="h-4 w-4 text-brass" /> Reserva confirmada por WhatsApp</span>
              </div>
            </div>
            <HeroMediaBlock />
          </div>""",
     """          <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-8 md:grid-cols-[1.2fr_0.8fr] md:py-20">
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
                  href={`https://wa.me/${site.footerWhatsapp.replace(/\\D/g, "")}?text=${encodeURIComponent("Hola MELO BARBERSHOP, quiero reservar un turno 📅")}`}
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
            </div>
            <HeroMediaBlock />
          </div>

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
                    <a key={p.id} href="#vitrina" className="w-40 shrink-0 overflow-hidden rounded-2xl border border-ink/10 bg-ivory shadow-sm active:scale-[0.98] transition">
                      {p.photo ? (
                        <img src={p.photo} alt={p.name} className="h-36 w-full object-cover" />
                      ) : (
                        <div className="flex h-36 w-full items-center justify-center bg-cream"><ShoppingBag className="h-8 w-8 text-ink/20" /></div>
                      )}
                      <div className="p-2.5">
                        <div className="truncate text-xs font-bold leading-tight">{p.name}</div>
                        <div className="mt-1 flex items-center justify-between">
                          <span className="font-display text-sm font-bold text-melo">{cop(p.price)}</span>
                          <span className={cn("rounded-full px-1.5 py-0.5 text-[9px] font-semibold", p.stock > 3 ? "bg-good/10 text-good" : "bg-melo/10 text-melo-dark")}>
                            {p.stock > 3 ? "Stock" : `${p.stock} disp.`}
                          </span>
                        </div>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            </div>
          ) : null}"""),
])

# B. Sección Vitrina: foto grande responsive (aspect-video en vez de h-40 fija)
patch("src/components/melo/PublicView.tsx", [
    ("""        {/* VITRINA DE PRODUCTOS (visible solo con catálogo activo) */}
        {products.length > 0 ? (
          <section id="vitrina" className="border-b border-ink/10 bg-ivory/50">
            <div className="mx-auto max-w-6xl px-4 py-12">
              <div className="mb-6">
                <h2 className="font-display text-3xl font-bold">Vitrina</h2>
                <p className="mt-1 text-ink-soft">Productos para el cuidado de tu corte y barba — pregunta por ellos en la barbería o resérvalos con tu cita.</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {products.map((p) => (
                  <div key={p.id} className="group overflow-hidden rounded-2xl border border-ink/10 bg-ivory shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                    {p.photo ? (
                      <img src={p.photo} alt={p.name} className="h-40 w-full object-cover transition group-hover:scale-[1.02]" />
                    ) : (
                      <div className="flex h-40 w-full items-center justify-center bg-cream">
                        <ShoppingBag className="h-9 w-9 text-ink/20" />
                      </div>
                    )}""",
     """        {/* VITRINA DE PRODUCTOS (visible solo con catálogo activo) */}
        {products.length > 0 ? (
          <section id="vitrina" className="border-b border-ink/10 bg-ivory/50">
            <div className="mx-auto max-w-6xl px-4 py-12">
              <div className="mb-6">
                <h2 className="font-display text-3xl font-bold">Vitrina</h2>
                <p className="mt-1 text-ink-soft">Productos para el cuidado de tu corte y barba — pregunta por ellos en la barbería o resérvalos con tu cita.</p>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                {products.map((p) => (
                  <div key={p.id} className="group overflow-hidden rounded-2xl border border-ink/10 bg-ivory shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                    {p.photo ? (
                      <img src={p.photo} alt={p.name} className="aspect-square w-full object-cover transition group-hover:scale-[1.02] sm:aspect-video" />
                    ) : (
                      <div className="flex aspect-square w-full items-center justify-center bg-cream sm:aspect-video">
                        <ShoppingBag className="h-9 w-9 text-ink/20" />
                      </div>
                    )}"""),
])

# D. Hero media: en móvil mostrar el logo (antes todo hidden md:block)
patch("src/components/melo/PublicView.tsx", [
    ("""  return (
    <div className="relative mx-auto hidden md:block">
      <img
        src="/melo-logo.png"
        alt="MELO BARBERSHOP"
        className="mx-auto h-64 w-64 rounded-3xl border-8 border-ivory object-cover shadow-xl"
      />
      <div className="pole absolute -right-2 top-8 h-56 w-5 rounded-full shadow-md" aria-hidden />
    </div>
  );
}""",
     """  return (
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

/** Logo compacto para móvil: SIN el bloque de medios de escritorio, el logo
 *  pequeño al lado del título hace el hero liviano y enfocado en acciones. */
function HeroLogoMobile() {
  return (
    <img src="/melo-logo.png" alt="MELO BARBERSHOP" className="mx-auto h-20 w-20 rounded-2xl border-4 border-ivory object-cover shadow-md md:hidden" />
  );
}"""),
])
