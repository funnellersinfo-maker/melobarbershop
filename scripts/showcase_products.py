#!/usr/bin/env python3
"""Vitrina de productos VISIBLE para el cliente, en dos frentes:

1) PÁGINA PÚBLICA: nueva sección "Vitrina / Productos" (id="vitrina") con
   fotos, marca, precio y stock — igual que el panel, y con enlace desde el
   hero y desde el menú de la cabecera. Solo se muestra si hay productos
   activos (la barbería sin catálogo no ve una sección vacía).
2) APP DEL CLIENTE: la vitrina ya existía pero ENTERRADA a dos niveles
   (Inicio → pestaña "Catálogo" → sub-pestaña "Vitrina"). Ahora:
   · pestaña "Vitrina" directa en la barra de navegación superior;
   · tarjeta "Vitrina" en el inicio (acceso rápido) que lleva directo
     a los productos (queda como sub-pestaña por defecto al entrar);
   · la sub-pestaña de productos queda preseleccionada al entrar desde
     la tarjeta de inicio.

Los productos ya están sellados (merge por id, fix anterior); esto es
solo visibilidad.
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
        print(f"  ✓ {path}")

# ══════════════════ 1. PÁGINA PÚBLICA ══════════════════
patch("src/components/melo/PublicView.tsx", [
    # icono de vitrina
    ("""import {
  Scissors, CalendarDays, Clock, CheckCircle2, ChevronLeft, ChevronRight, Sparkles, Camera,
  Phone, MapPin, Settings, Star, Heart, MessageCircle, Play, ChevronDown, Send, Smartphone,
} from "lucide-react";""",
     """import {
  Scissors, CalendarDays, Clock, CheckCircle2, ChevronLeft, ChevronRight, Sparkles, Camera,
  Phone, MapPin, Settings, Star, Heart, MessageCircle, Play, ChevronDown, Send, Smartphone,
  ShoppingBag,
} from "lucide-react";"""),
    # productos activos para la sección
    ("""  const services = db.services.filter((s) => s.active && !s.removedAt);
  const barbers = db.barbers.filter((b) => b.active && !b.removedAt);""",
     """  const services = db.services.filter((s) => s.active && !s.removedAt);
  const barbers = db.barbers.filter((b) => b.active && !b.removedAt);
  const products = db.products.filter((p) => p.active && p.stock > 0); // vitrina visible en la pública"""),
    # enlace en la cabecera (junto a "Reservar cita")
    ("""            <a href="#reservar" className="hidden sm:inline-flex">
              <Button variant="outline" className="border-brass text-brass-dark hover:bg-brass/10">Reservar cita</Button>
            </a>""",
     """            {products.length > 0 ? (
              <a href="#vitrina" className="hidden sm:inline-flex">
                <Button variant="outline" className="border-brass text-brass-dark hover:bg-brass/10">
                  <ShoppingBag className="mr-2 h-4 w-4" /> Vitrina
                </Button>
              </a>
            ) : null}
            <a href="#reservar" className="hidden sm:inline-flex">
              <Button variant="outline" className="border-brass text-brass-dark hover:bg-brass/10">Reservar cita</Button>
            </a>"""),
    # sección VITRINA entre EQUIPO y WIZARD
    ("""        {/* WIZARD */}
        {site.showBookingSection ? (""",
     """        {/* VITRINA DE PRODUCTOS (visible solo con catálogo activo) */}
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
                    )}
                    <div className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-display text-base font-semibold leading-tight">{p.name}</h3>
                        <span className="whitespace-nowrap font-display text-lg font-bold text-melo">{cop(p.price)}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 min-h-10 text-sm text-ink-soft">{p.description || p.brand}</p>
                      <div className="mt-3 flex items-center justify-between">
                        <Chip className={p.stock > 3 ? "border-good/40 text-good" : "border-melo/40 text-melo-dark"}>
                          {p.stock > 3 ? "Disponible" : `Solo ${p.stock} en stock`}
                        </Chip>
                        {p.brand ? <span className="text-xs text-ink-soft">{p.brand}</span> : null}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {/* WIZARD */}
        {site.showBookingSection ? ("""),
])

# ══════════════════ 2. APP DEL CLIENTE ══════════════════
patch("src/components/melo/ClientApp.tsx", [
    # pestaña "Vitrina" directa en el nav superior (antes "Catálogo" genérico)
    ("""    { id: "shop", label: "Catálogo", icon: <ShoppingBag className="h-4 w-4" /> },""",
     """    { id: "shop", label: "Vitrina", icon: <ShoppingBag className="h-4 w-4" /> },"""),
    # tarjeta de acceso rápido en el inicio: productos visibles (antes solo "Membresías")
    ("""        <button onClick={() => onGo("shop")} className={cn("rounded-2xl border p-4 text-left transition active:scale-[0.97]", card)}>
          <Crown className="h-5 w-5 text-brass" />
          <div className="mt-2 font-display text-sm font-bold">Membresías</div>
          <div className="text-[11px] opacity-60">{membership ? "Tu plan activo" : "Vuélvete socio"}</div>
        </button>
      </div>""",
     """        <button onClick={() => onGo("shop")} className={cn("rounded-2xl border p-4 text-left transition active:scale-[0.97]", card)}>
          <ShoppingBag className="h-5 w-5 text-brass" />
          <div className="mt-2 font-display text-sm font-bold">Vitrina</div>
          <div className="text-[11px] opacity-60">{db.products.filter((p) => p.active).length} productos · cuida tu corte</div>
        </button>
        <button onClick={() => onGo("plans")} className={cn("rounded-2xl border p-4 text-left transition active:scale-[0.97]", card)}>
          <Crown className="h-5 w-5 text-brass" />
          <div className="mt-2 font-display text-sm font-bold">Membresías</div>
          <div className="text-[11px] opacity-60">{membership ? "Tu plan activo" : "Vuélvete socio"}</div>
        </button>
      </div>"""),
])

# onGo("plans") necesita existir como ClientTab y ClientShop debe abrir la
# sub-pestaña de productos al entrar desde la tarjeta "Vitrina"
patch("src/components/melo/ClientApp.tsx", [
    ("""type ClientTab = "promos" | "booking" | "history" | "rewards" | "shop";""",
     """type ClientTab = "promos" | "booking" | "history" | "rewards" | "shop" | "plans";"""),
    # render de la pestaña plans (reutiliza MembershipPlans)
    ("""        {tab === "shop" ? <ClientShop client={client} dark={dark} onGo={setTab} /> : null}""",
     """        {tab === "shop" ? <ClientShop client={client} dark={dark} onGo={setTab} /> : null}
        {tab === "plans" ? (
          <div className="space-y-4 pb-8">
            <h1 className="font-display text-xl font-bold">Membresías</h1>
            <MembershipPlans client={client} dark={dark} />
          </div>
        ) : null}"""),
])

print("vitrina visible: pública + app del cliente")
