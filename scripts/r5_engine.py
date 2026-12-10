import pathlib

# ============ R5: motor setClientCutMedia ============
p = pathlib.Path("src/lib/engines/clients.ts")
src = p.read_text()
anchor = "export function updateClientAccount("
fn = '''/** 2.9 — R5: el cliente publica el video/foto de su último corte.
 *  Se graba desde la cámara o se elige de la galería; se comprime duro
 *  (los videos a ~12 s y ~480 p) para que el localStorage no explote.
 *  Reemplaza el anterior (siempre queda UNO activo). */
export function setClientCutMedia(
  clientId: string,
  media: { type: "IMAGE" | "VIDEO"; src: string; caption?: string } | null,
  actorName: string,
): { ok: boolean; reason?: string } {
  const db = getDB();
  const c = db.clients.find((x) => x.id === clientId);
  if (!c || c.deletedAt) return { ok: false, reason: "La cuenta no existe o fue eliminada" };
  const before = { myCutMedia: c.myCutMedia ?? null };
  const now = new Date().toISOString();
  const ok = mutateDB((d) => {
    const t = d.clients.find((x) => x.id === clientId);
    if (!t) return;
    t.myCutMedia = media;
    t.updatedAt = now; // sello: viaja al sync y no lo revierte una copia vieja
  });
  if (!ok.saved) return { ok: false, reason: "No se pudo guardar (almacenamiento lleno): graba un video más corto" };
  audit("CLIENT", clientId, "CUT_MEDIA", actorName, before, { myCutMedia: media ? { type: media.type } : null });
  return { ok: true };
}

''' + anchor
assert anchor in src
src = src.replace(anchor, fn, 1)
p.write_text(src)
print("OK clients.ts: setClientCutMedia")
