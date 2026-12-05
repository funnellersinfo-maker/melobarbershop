#!/usr/bin/env python3
"""LIMPIEZA DEL ESTADO EN PRODUCCIÓN (una sola vez).

El servidor tenía 6.38 MB — más que el límite de localStorage de un móvil
(~5 MB), así que los celulares no podían persistir el pull y la vitrina
cargaba incompleta (2 productos, sin fotos).

Qué hace:
1. Baja el estado vivo del servidor de sync.
2. auditLogs: quita los blobs data: (fotos duplicadas) de before/after →
   '[foto N KB]'; recorta a las últimas 500 entradas.
3. products: comprime cada foto base64 (PIL) a máx 640px JPEG calidad 70
   — igual que hará el panel de ahora en adelante.
4. De-duplica nombres con doble espacio final ('CERA MATE ' vs 'CERA MATE')
   NO: solo se normaliza trim() del nombre/marca/descripción (sin borrar
   productos ni ids).
5. Sube el estado limpio con rev nueva (más alta que la del servidor).
6. Verifica: vuelve a bajar y mide el tamaño final.

Requiere Pillow: pip install Pillow
"""
import base64, io, json, sys, urllib.request

SYNC_URL = "https://melo-sync.mastershop-funnellers.workers.dev/state"
TOKEN = "melo-sync-v1-4f2b"

import subprocess

def req(url, method="GET", body=None):
    """curl como transporte (urllib recibe 403 del edge de Cloudflare)."""
    cmd = ["curl", "-s", "-X", method, url,
           "-H", f"x-melo-sync: {TOKEN}",
           "-H", "content-type: application/json",
           "-w", "\n%{http_code}"]
    if body is not None:
        cmd += ["--data-binary", "@-"]
        proc = subprocess.run(cmd, input=body.encode(), capture_output=True)
    else:
        proc = subprocess.run(cmd, capture_output=True)
    out = proc.stdout.decode()
    lines = out.rsplit("\n", 1)
    status = int(lines[1]) if len(lines) == 2 and lines[1].isdigit() else 0
    return status, lines[0]

def strip_blobs(value, marker):
    """Reemplaza data:URLs por marcador de peso (mismo criterio del código)."""
    s = json.dumps(value, ensure_ascii=False)
    if "data:" not in s:
        return value, 0
    obj = json.loads(s)
    count = [0]
    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if isinstance(v, str) and v.startswith("data:"):
                    o[k] = f"[foto {len(v)//1024} KB]"
                    count[0] += 1
                elif isinstance(v, (dict, list)):
                    walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(obj)
    return obj, count[0]

try:
    from PIL import Image
except ImportError:
    print("ERROR: Pillow no instalado — pip install Pillow"); sys.exit(1)

# 1. bajar estado
status, raw = req(SYNC_URL + "?rev=0")
assert status == 200
state = json.loads(raw)
rev = int(state.get("rev") or 0)
db = state["payload"]["db"]
admin = state["payload"]["admin"]
print(f"estado bajado · rev {rev} · {len(raw)/1e6:.2f} MB")

# 2. auditLogs: sin fotos + tope 500
total_blobs = 0
for a in db.get("auditLogs", []):
    for field in ("before", "after"):
        if a.get(field):
            a[field], n = strip_blobs(a[field], None)
            total_blobs += n
print(f"auditLogs: {len(db['auditLogs'])} entradas · {total_blobs} fotos-blob eliminadas")

# 2b. TOMBSONES para audits con foto fuera del recorte: el merge del worker
# es por id y solo AÑADE — recortar el array local no borra nada del servidor.
# Solución: cada audit que dejamos fuera viaja como tombstone (removedAt
# + sello nuevo) para que el merge por id lo REMPLACE en el servidor.
# (Ningún build viejo los revivirá: removedAt también cuenta como sello.)
import datetime as _dt
_now = _dt.datetime.now(_dt.timezone.utc).isoformat().replace("+00:00", "Z")
db["auditLogs"] = [
    {**a, "updatedAt": _now} if i < 500 else
    {"id": a["id"], "entity": a.get("entity"), "entityId": a.get("entityId"),
     "action": "PURGED", "before": None, "after": None, "userName": "cleanup",
     "createdAt": a.get("createdAt"), "updatedAt": _now}
    for i, a in enumerate(db.get("auditLogs", []))
]  # 500 vivos + tombstones del resto (mismo ids totales: el merge por id
   # REMPLAZA en el servidor; los viejos con foto no sobreviven)

# 3. productos: comprimir fotos
def compress_dataurl(dataurl, max_px=640, quality=70):
    if not dataurl or not dataurl.startswith("data:"):
        return dataurl, False
    try:
        header, b64 = dataurl.split(",", 1)
        raw = base64.b64decode(b64)
        img = Image.open(io.BytesIO(raw))
        img = img.convert("RGB")
        w, h = img.size
        scale = min(1.0, max_px / max(w, h))
        if scale < 1.0:
            img = img.resize((int(w*scale), int(h*scale)), Image.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=quality, optimize=True)
        out = base64.b64encode(buf.getvalue()).decode()
        return f"data:image/jpeg;base64,{out}", True
    except Exception as e:
        print(f"  ! foto no comprimible: {e}")
        return dataurl, False

before_photos = after_photos = 0
for p in db.get("products", []):
    p["name"] = (p.get("name") or "").strip()
    p["brand"] = (p.get("brand") or "").strip()
    p["description"] = (p.get("description") or "").strip()
    if p.get("photo"):
        before_photos += len(p["photo"])
        p["photo"], ok = compress_dataurl(p["photo"])
        after_photos += len(p["photo"])
print(f"fotos de productos: {before_photos/1e3:.0f} KB → {after_photos/1e3:.0f} KB")

# 4. SELLOS NUEVOS: el worker hace merge por updatedAt — una limpieza sin
# sello pierde contra la foto grande que ya está guardada (sello más nuevo).
# Sellar cada producto editado es exactamente como si el dueño re-guardara
# el producto con la foto comprimida: edición deliberada que gana el merge.
import datetime
now = datetime.datetime.utcnow().isoformat() + "Z"
for p_ in db.get("products", []):
    p_["updatedAt"] = now
# auditLogs: los registros limpios también viajan con sello de "edición" para
# no ser pisados por la copia vieja con fotos (mismo merge por id)
for a in db.get("auditLogs", []):
    a["updatedAt"] = now
db["productsAt"] = now  # (si existiera) — no existe, solo extra safety
payload = {"db": db, "admin": admin}
nuevo = json.dumps(payload, ensure_ascii=False)
print(f"estado limpio: {len(nuevo)/1e6:.2f} MB (antes {len(raw)/1e6:.2f} MB)")
if len(nuevo) > 4.5e6:
    print("⚠ aún pesa demasiado; revisar colecciones grandes antes de subir")

new_rev = max(rev + 1, __import__("time").time_ns() // 1_000_000)
status, resp = req(SYNC_URL, "PUT", json.dumps({"rev": new_rev, "payload": payload}))
print("PUT", status, resp[:120])
assert status == 200 or (status == 409 and "mayor" in resp), "PUT rechazado"

# 5. verificar bajando de nuevo
status, raw2 = req(SYNC_URL + "?rev=0")
st2 = json.loads(raw2)
sz = len(json.dumps(st2["payload"], ensure_ascii=False))
print(f"VERIFICADO: rev {st2['rev']} · payload {sz/1e6:.2f} MB · productos con foto: "
      f"{sum(1 for p in st2['payload']['db']['products'] if p.get('photo'))}")
