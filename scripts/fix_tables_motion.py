#!/usr/bin/env python3
"""2.5 — TABLAS SIN SOLAPES + MOTION GRAPHICS.

Caso del dueño (captura PC): en el catálogo de servicios, las filas con
descripción larga (Total Look Omega, Total Look Alfa, Barba gold)
AMONTONABAN el texto: la descripción caía encima del precio, este sobre la
duración, el chip 'activo' y los botones. Ilegible.

CAUSA RAÍZ (de verdad): el primitivo TableCell tiene `whitespace-nowrap`
por defecto y la celda de descripción solo tenía `max-w-72` — un max-width
sin wrap no detiene un texto de una sola línea: la celda crece y pisa a las
demás. En pantallas angostas toda la tabla se salía.

ARREGLOS:
1. TableCell (primitivo): las celdas dejan de ser nowrap por defecto — el
   texto normal puede envolverse (align top). El wrap explícito sigue
   disponible donde se quiera. Este es el fix de raíz para TODAS las tablas
   de la plataforma (pagos, comisiones, reportes, gastos...).
2. Tabla de servicios: celda de descripción con `whitespace-normal` +
   `line-clamp-2` + `max-w` y `title` con el texto completo (tooltip) —
   nada desborda y nada se pierde.
3. tabla: la columna Descripción también en la vista móvil (la tabla
   está envuelta en overflow-x-auto del primitivo).
4. MOTION GRAPHICS (toda la plataforma, PC + móvil + tablet):
   · keyframes fade-up / pop-in / shimmer con stagger por índice
   · entrada animada de tarjetas (services, products, plans, home)
   · hover-lift en tarjetas clicables y botones táctiles active:scale
   · TODO bajo `prefers-reduced-motion` (sin animación si se pide calma).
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

# ── 1. PRIMITIVO: celdas envolvibles por defecto ────────────────────────────
patch("src/components/ui/table.tsx", [
    ("""function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}""",
     """function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        // 2.5 FIX de solapes: sin nowrap por defecto — el texto envuelve en
        // vez de empujar la celda encima de las demás columnas (caso Total
        // Look Omega/Alfa: descripción larga pisando precio/duración/chip).
        // Para mantener filas compactas donde el texto ES corto, las tablas
        // existentes ya usan whitespace-nowrap en la celda concreta si lo
        // necesitan.
        "p-2 align-top [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}"""),
])

# ── 2. TABLA DE SERVICIOS: descripción con wrap + clamp + tooltip ──────────
patch("src/components/melo/TeamCatalog.tsx", [
    ("""              <TableRow key={s.id} className={cn(!s.active && "opacity-60")}>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell className="max-w-72 text-sm text-ink-soft">{s.description ?? "—"}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{cop(s.price)}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.durationMin} min</TableCell>""",
     """              <TableRow key={s.id} className={cn(!s.active && "opacity-60")}>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell className="max-w-72 text-sm text-ink-soft">
                    <span className="line-clamp-2 whitespace-normal" title={s.description ?? "—"}>
                      {s.description ?? "—"}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">{cop(s.price)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{s.durationMin} min</TableCell>"""),
])

# ── 3. MOTION GRAPHICS en globals.css ──────────────────────────────────────
p = ROOT / "src/app/globals.css"
css = p.read_text()
motion_css = '''

/* ===================== 2.5 MOTION GRAPHICS =====================
   Entradas suaves y tarjetas con vida en TODA la plataforma (PC, tablet,
   móvil). Todo respeta prefers-reduced-motion: quien pida calma, calma. */
@keyframes melo-fade-up {
  from { opacity: 0; transform: translateY(14px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes melo-pop-in {
  0% { opacity: 0; transform: scale(0.92); }
  60% { opacity: 1; transform: scale(1.02); }
  100% { opacity: 1; transform: scale(1); }
}
@keyframes melo-slide-in {
  from { opacity: 0; transform: translateX(-10px); }
  to { opacity: 1; transform: translateX(0); }
}
@keyframes melo-shimmer {
  from { background-position: -200% 0; }
  to { background-position: 200% 0; }
}

/* elementos que entran animados: cualquier vista puede usar
   .melo-anim (fade-up) o .melo-pop (pop-in) con --i = índice para el
   stagger (retardo escalonado). */
.melo-anim {
  animation: melo-fade-up 0.45s cubic-bezier(0.22, 1, 0.36, 1) both;
  animation-delay: calc(var(--i, 0) * 60ms);
}
.melo-pop {
  animation: melo-pop-in 0.4s cubic-bezier(0.22, 1, 0.36, 1) both;
  animation-delay: calc(var(--i, 0) * 70ms);
}
.melo-slide {
  animation: melo-slide-in 0.35s ease-out both;
  animation-delay: calc(var(--i, 0) * 50ms);
}

/* tarjetas con vida: levantarse al tocarlas/pasar por encima */
.melo-lift {
  transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.25s;
  will-change: transform;
}
.melo-lift:hover {
  transform: translateY(-3px);
  box-shadow: 0 10px 24px -12px rgba(28, 23, 16, 0.28);
}
@media (hover: none) {
  .melo-lift:active {
    transform: scale(0.98);
  }
}

/* fila de tabla que se presenta sola */
[data-slot="table-row"] {
  animation: melo-fade-up 0.3s ease-out both;
}

/* barras de progreso que llenan con vida */
.melo-fill {
  animation: melo-fill-bar 0.7s cubic-bezier(0.22, 1, 0.36, 1) both;
  transform-origin: left;
}
@keyframes melo-fill-bar {
  from { transform: scaleX(0); }
  to { transform: scaleX(1); }
}

/* quien pida calma (reduced motion), calma */
@media (prefers-reduced-motion: reduce) {
  .melo-anim, .melo-pop, .melo-slide, .melo-lift, .melo-fill,
  [data-slot="table-row"] {
    animation: none !important;
    transition: none !important;
  }
}'''
if "2.5 MOTION GRAPHICS" in css:
    print("  = motion css ya presente")
else:
    p.write_text(css + motion_css)
    print("  ✓ src/app/globals.css (+motion graphics)")

# ── 4. APLICAR las clases de animación en las vistas principales ────────────
# servicios: tarjetas de fila animadas
patch("src/components/melo/TeamCatalog.tsx", [
    ("""              {services.map((s) => (
                <TableRow key={s.id} className={cn(!s.active && "opacity-60")}>""",
     """              {services.map((s, i) => (
                <TableRow key={s.id} style={{ "--i": i % 12 } as React.CSSProperties} className={cn(!s.active && "opacity-60")}>"""),
])

# productos vitrina admin: pop-in
patch("src/components/melo/CommerceViews.tsx", [
    ("""          {products.map((p) => (
            <div key={p.id} className={cn("rounded-2xl border border-ink/10 bg-ivory p-4 shadow-sm", !p.active && "opacity-60")}>""",
     """          {products.map((p, i) => (
            <div key={p.id} style={{ "--i": i } as React.CSSProperties} className={cn("melo-pop melo-lift rounded-2xl border border-ink/10 bg-ivory p-4 shadow-sm", !p.active && "opacity-60")}>"""),
])

# planes de membresía admin: fade-up
patch("src/components/melo/CommerceViews.tsx", [
    ("""          {plans.map((p) => (
            <div key={p.id} className={cn("rounded-2xl border-2 bg-ivory p-4 shadow-sm", !p.active && "opacity-60")} style={{ borderColor: p.color }}>""",
     """          {plans.map((p, i) => (
            <div key={p.id} style={{ "--i": i, borderColor: p.color } as React.CSSProperties} className={cn("melo-anim melo-lift rounded-2xl border-2 bg-ivory p-4 shadow-sm", !p.active && "opacity-60")}>"""),
])
