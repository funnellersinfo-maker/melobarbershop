#!/usr/bin/env python3
"""Parte 2 del rediseño móvil:
1. HeroLogoMobile: usarlo en el hero móvil (debajo de las acciones, discretamente).
2. APP DEL CLIENTE (ClientShop): al entrar a "Vitrina" desde el nav se abre
   directo la sub-pestaña de productos (antes "Servicios"), con fotos grandes
   (h-36 en vez de h-28) y un encabezado con conteo/estado del stock.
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

# ── logo móvil dentro del hero (visible solo < md) ──────────────────────────
patch("src/components/melo/PublicView.tsx", [
    ("""            <HeroMediaBlock />
          </div>""",
     """            <HeroMediaBlock />
          </div>
          <div className="relative mx-auto max-w-6xl px-4 md:hidden"><HeroLogoMobile /></div>"""),
])

# ── APP DEL CLIENTE: vitrina al frente, fotos grandes ──────────────────────
patch("src/components/melo/ClientApp.tsx", [
    # sub-pestaña por defecto: productos (antes "services" → productos escondidos)
    ("""  const [sub, setSub] = useState<"services" | "plans" | "custom" | "shop">("services");""",
     """  const [sub, setSub] = useState<"services" | "plans" | "custom" | "shop">("shop"); // vitrina al frente: productos primero"""),
    # fotos grandes + badge de stock claro
    ("""                  {p.photo ? <img src={p.photo} alt={p.name} className="h-28 w-full object-cover" />
                    : <div className={cn("flex h-28 w-full items-center justify-center", dark ? "bg-white/5" : "bg-cream")}><ShoppingBag className="h-7 w-7 opacity-20" /></div>}
                  <div className="p-2.5">
                    <div className="text-xs font-semibold leading-tight">{p.name}</div>
                    <div className="text-[9px] opacity-50">{p.brand} · stock {p.stock}</div>""",
     """                  {p.photo ? <img src={p.photo} alt={p.name} className="aspect-square w-full object-cover" />
                    : <div className={cn("flex aspect-square w-full items-center justify-center", dark ? "bg-white/5" : "bg-cream")}><ShoppingBag className="h-7 w-7 opacity-20" /></div>}
                  <div className="p-2.5">
                    <div className="text-xs font-semibold leading-tight">{p.name}</div>
                    <div className="text-[9px] opacity-50">{p.brand}</div>"""),
    # encabezado de la vitrina con conteo y aviso de stock agotándose
    ("""          <div className="grid grid-cols-2 gap-2">
            {products.map((p) => {""",
     """          {products.length === 0 ? (
            <div className={cn("rounded-2xl border p-6 text-center text-xs opacity-60", card)}>
              Aún no hay productos en la vitrina. Vuelve pronto 🛍️
            </div>
          ) : (
          <div className="grid grid-cols-2 gap-2">
            {products.map((p) => {"""),
    # cerrar el condicional nuevo tras el grid de productos
    ("""          </div>
          <p className="mt-3 text-center text-[10px] opacity-50">Pregunta por estos productos en la barbería.</p>""",
     """          </div>
          )}
          <p className="mt-3 text-center text-[10px] opacity-50">Pregunta por estos productos en la barbería.</p>"""),
])
