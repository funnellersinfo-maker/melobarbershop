#!/usr/bin/env python3
"""FIX DE RAÍZ — el móvil no veía las fotos de la vitrina:

CAUSA: el estado compartido pesaba 6.38 MB y el localStorage de un celular
tiene un límite de ~5 MB. Al bajar el pull, la escritura fallaba en silencio
y el celular quedaba con datos viejos/incompletos (2 productos sin foto).
Culpables medidos en producción:
  · auditLogs: 3.86 MB — cada UPDATE de producto guardaba la FOTO COMPLETA
    base64 dentro del registro de auditoría (foto tras foto tras foto).
  · products: 2.37 MB — 11 fotos sin comprimir (120–256 KB c/u).

Arreglos (de raíz, en el código):
1. audit(): jamás persistir blobs base64 — antes/after se "ligan" (se
   reemplazan data:URLs por un marcador de peso). Los logs de auditoría son
   para saber QUÉ cambió, no para almacenar imágenes.
2. audit(): recorte de 800 → 500 entradas.
3. ProductDialog: comprimir la foto al subirla (máx 640px, JPEG 0.7 — el
   mismo tratamiento que ya usa la app para reseñas) → 250 KB → ~40 KB.
4. Horario de la barbería (derivedFooterHours): fusionar ventanas
   solapadas de varios barberos en un rango continuo — antes
   '09:00–21:00 · 10:00–21:00' (3 barberos) se listaban como segmentos.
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

# ── 1+2. audit(): sin blobs base64 + tope 500 ──────────────────────────────
patch("src/lib/store.ts", [
    ("""export function audit(entity: string, entityId: string, action: string, userName: string, before?: unknown, after?: unknown) {
  mutateDB((db) => {
    db.auditLogs.unshift({
      id: cuid("aud"),
      entity,
      entityId,
      action,
      before: before === undefined ? null : before,
      after: after === undefined ? null : after,
      userName,
      createdAt: new Date().toISOString(),
    });
    if (db.auditLogs.length > 800) db.auditLogs.length = 800;
  });
}""",
     """export function audit(entity: string, entityId: string, action: string, userName: string, before?: unknown, after?: unknown) {
  mutateDB((db) => {
    db.auditLogs.unshift({
      id: cuid("aud"),
      entity,
      entityId,
      action,
      // FIX de peso: los logs jamás guardan imágenes base64 (una foto de
      // 250 KB repetida en cientos de audits rompía el límite del
      // localStorage en los celulares → la vitrina no cargaba). La
      // auditoría registra QUÉ cambió, no duplica los datos.
      before: before === undefined ? null : stripBlobs(before),
      after: after === undefined ? null : stripBlobs(after),
      userName,
      createdAt: new Date().toISOString(),
    });
    if (db.auditLogs.length > 500) db.auditLogs.length = 500;
  });
}

/** Quita data:URLs (fotos) de un objeto de auditoría, dejando un marcador
 *  ligero con el peso — suficiente para saber que había foto, sin arrastrarla. */
function stripBlobs(value: unknown): unknown {
  const s = JSON.stringify(value);
  if (!s || !s.includes("data:")) return value;
  try {
    const cloned = JSON.parse(s) as unknown;
    const walk = (o: unknown): void => {
      if (typeof o !== "object" || o === null) return;
      for (const k of Object.keys(o as Record<string, unknown>)) {
        const v = (o as Record<string, unknown>)[k];
        if (typeof v === "string" && v.startsWith("data:")) {
          (o as Record<string, unknown>)[k] = `[foto ${(v.length / 1024) | 0} KB]`;
        } else if (typeof v === "object" && v !== null) {
          walk(v);
        }
      }
    };
    walk(cloned);
    return cloned;
  } catch {
    return value;
  }
}"""),
])

# ── 3. ProductDialog: comprimir la foto al subir ───────────────────────────
patch("src/components/melo/CommerceViews.tsx", [
    ("""              <label className="cursor-pointer rounded-xl border border-dashed border-ink/20 px-3 py-2 text-xs text-ink-soft hover:bg-cream">
                <ImageIcon className="mr-1 inline h-3.5 w-3.5" /> Subir foto
                <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const r = new FileReader();
                  r.onload = () => { const v = String(r.result); setPhoto(v); setP({ ...p, photo: v }); };
                  r.readAsDataURL(f);
                }} />
              </label>""",
     """              <label className="cursor-pointer rounded-xl border border-dashed border-ink/20 px-3 py-2 text-xs text-ink-soft hover:bg-cream">
                <ImageIcon className="mr-1 inline h-3.5 w-3.5" /> Subir foto
                <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const r = new FileReader();
                  r.onload = () => {
                    // FIX: comprimir SIEMPRE (máx 640px, JPEG 0.7) — una foto
                    // cruda de 250 KB por producto rompía el límite del
                    // localStorage en los celulares y la vitrina no cargaba.
                    const src = String(r.result);
                    const img = new Image();
                    img.onload = () => {
                      const max = 640;
                      const scale = Math.min(1, max / Math.max(img.width, img.height));
                      const canvas = document.createElement("canvas");
                      canvas.width = Math.round(img.width * scale);
                      canvas.height = Math.round(img.height * scale);
                      const ctx = canvas.getContext("2d");
                      if (!ctx) { setPhoto(src); setP({ ...p, photo: src }); return; }
                      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                      const v = canvas.toDataURL("image/jpeg", 0.7);
                      setPhoto(v);
                      setP({ ...p, photo: v });
                    };
                    img.onerror = () => { setPhoto(src); setP({ ...p, photo: src }); };
                    img.src = src;
                  };
                  r.readAsDataURL(f);
                }} />
              </label>"""),
])

# ── 4. Horario: fusionar ventanas solapadas ────────────────────────────────
patch("src/lib/store.ts", [
    ("""        if (w.dayOfWeek !== dow || !w.active) continue;
        const seg = `${w.startTime}–${w.endTime}`;
        if (!ventanas.includes(seg)) ventanas.push(seg);
      }
    }""",
     """        if (w.dayOfWeek !== dow || !w.active) continue;
        const seg = `${w.startTime}–${w.endTime}`;
        if (!ventanas.includes(seg)) ventanas.push(seg);
      }
    }
    // FIX: fusionar ventanas solapadas de varios barberos en un rango
    // continuo — antes 3 barberos con 09–21/10–21 listaban 3 segmentos
    // idénticos en el horario visible del cliente.
    ventanas = mergeRanges(ventanas);"""),
])

# mergeRanges helper antes de derivedFooterHours
patch("src/lib/store.ts", [
    ("""export function derivedFooterHours(): string[] {""",
     """/** Fusiona rangos horarios solapados: ['09:00–21:00','10:00–21:00'] → ['09:00–21:00']. */
function mergeRanges(segs: string[]): string[] {
  const toMin = (t: string): number => {
    const [h, m] = t.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const toHHMM = (min: number): string => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  const ranges = segs
    .map((s) => s.split("–"))
    .filter((p) => p.length === 2)
    .map(([a, b]) => [toMin(a), toMin(b)] as [number, number])
    .sort((x, y) => x[0] - y[0]);
  const out: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out.map(([a, b]) => `${toHHMM(a)}–${toHHMM(b)}`);
}

export function derivedFooterHours(): string[] {"""),
])
