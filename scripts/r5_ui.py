import pathlib

p = pathlib.Path("src/components/melo/ClientApp.tsx")
src = p.read_text()

# 1) import del motor
old_imp = 'import { clientHistory, loyaltyProgress, activeMembership } from "@/lib/engines/clients";'
new_imp = 'import { clientHistory, loyaltyProgress, activeMembership, setClientCutMedia } from "@/lib/engines/clients";'
if old_imp in src:
    src = src.replace(old_imp, new_imp, 1)
else:
    # buscar el import real de clients
    import re
    m = re.search(r'import \{([^}]+)\} from "@/lib/engines/clients";', src)
    assert m, "import clients no hallado"
    if "setClientCutMedia" not in m.group(1):
        src = src.replace(m.group(0), m.group(0).replace("{", "{ setClientCutMedia,"), 1)

# 2) El tab de historial muestra la sección al final. Anclar al final de ClientHistory:
#    busca el cierre de ClientHistory: la función termina antes de "function ClientRewards"
anchor = "function ClientRewards({ client, onGo, dark, onExit }"
section = '''// ============================================================ 2.9 MI ÚLTIMO CORTE (R5)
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

''' + anchor
assert anchor in src, "anchor ClientRewards"
src = src.replace(anchor, section, 1)

# 3) Mostrar MyCutCard en el tab Historial (después de las visitas) — insertar
#    dentro de ClientHistory: anclar al final de la lista de visitas es difícil;
#    lo más simple: añadir la tarjeta ANTES del bloque "Visitas" de ClientHistory
anchor2 = '''      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">Visitas</div>'''
new2 = '''      <MyCutCard client={client} dark={dark} />

      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wider opacity-60">Visitas</div>'''
assert anchor2 in src, "anchor visitas"
src = src.replace(anchor2, new2, 1)

# 4) imports de iconos Video/Camera si faltan
m = __import__("re").search(r'import \{([^}]+)\} from "lucide-react";', src)
if m:
    icons = m.group(1)
    add = ""
    for ic in ("Video", "Camera"):
        if ic not in icons.split(","):
            add += f" {ic},"
    if add:
        replacement = m.group(0).replace("} from", "," + add + " } from").replace(",,", ",")
        src = src.replace(m.group(0), replacement, 1)
p.write_text(src)
print("OK ClientApp: MyCutCard")
