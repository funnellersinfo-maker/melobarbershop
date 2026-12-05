#!/usr/bin/env python3
"""5. Vitrina tipo CATÁLOGO en el Inicio de la app del cliente:
la tarjeta 'Vitrina' (que solo tenía un icono y '2 productos · cuida tu
corte') pasa a mostrar los productos MISMOS: carrusel horizontal de tarjetas
grandes con FOTO real, nombre, precio y stock — mínimo 3 visibles y
'Ver todo →' para saltar a la pestaña completa. Fotos grandes = dopamine.

(Además: el botón 'Membresías' conserva su lugar en la cuadrícula.)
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

patch("src/components/melo/ClientApp.tsx", [
    # tarjeta Vitrina → sección catálogo con fotos de los productos reales
    ("""        <button onClick={() => onGo("shop")} className={cn("rounded-2xl border p-4 text-left transition active:scale-[0.97]", card)}>
          <ShoppingBag className="h-5 w-5 text-brass" />
          <div className="mt-2 font-display text-sm font-bold">Vitrina</div>
          <div className="text-[11px] opacity-60">{db.products.filter((p) => p.active).length} productos · cuida tu corte</div>
        </button>""",
     """        <button onClick={() => onGo("shop")} className={cn("rounded-2xl border p-4 text-left transition active:scale-[0.97]", card)}>
          <ShoppingBag className="h-5 w-5 text-brass" />
          <div className="mt-2 font-display text-sm font-bold">Vitrina</div>
          <div className="text-[11px] opacity-60">{shopItems.length} productos · cuida tu corte</div>
        </button>"""),
])

# sección catálogo: se inserta DESPUÉS del bloque de accesos rápidos
patch("src/components/melo/ClientApp.tsx", [
    ("""        <button onClick={() => onGo("plans")} className={cn("rounded-2xl border p-4 text-left transition active:scale-[0.97]", card)}>
          <Crown className="h-5 w-5 text-brass" />
          <div className="mt-2 font-display text-sm font-bold">Membresías</div>
          <div className="text-[11px] opacity-60">{membership ? "Tu plan activo" : "Vuélvete socio"}</div>
        </button>
      </div>""",
     """        <button onClick={() => onGo("plans")} className={cn("rounded-2xl border p-4 text-left transition active:scale-[0.97]", card)}>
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
            {shopItems.slice(0, 6).map((p) => {
              const price = membership ? Math.round(p.price * (1 - membership.shopDiscountPct / 100)) : p.price;
              return (
                <button key={p.id} onClick={() => onGo("shop")} className={cn("w-44 shrink-0 overflow-hidden rounded-2xl border text-left transition active:scale-[0.97]", card)}>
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
      ) : null}"""),
])

# shopItems: productos visibles para el cliente (mismo criterio de ClientShop)
patch("src/components/melo/ClientApp.tsx", [
    ("""  const membership = activeMembership(client.id);
  const loyalty = loyaltyProgress(client.id);
  const db = getDB();""",
     """  const membership = activeMembership(client.id);
  const loyalty = loyaltyProgress(client.id);
  const db = getDB();
  // vitrina en casa: mismos productos que la pestaña Vitrina (activos, no
  // exclusivos-socios si no hay membresía)
  const shopItems = db.products.filter((p) => p.active && (!p.memberOnly || membership));"""),
])
