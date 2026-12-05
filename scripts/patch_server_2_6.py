#!/usr/bin/env python3
"""2.6 — PARCHE DEL ESTADO EN PRODUCCIÓN (una sola vez):
1. Los 2 audits PRODUCT UPDATE guardaron la foto base64 cruda (creados antes
   del fix stripBlobs): se tumban como PURGED — el merge por id los reemplaza.
2. Dirección vieja "Calle de la Barbería, Bogotá" → "Cra 14 #104-46 sur,
   Brazuelos, Usme" en admin.site del servidor.
Sube el estado con merge (PUT) para no perder nada de lo que otros
dispositivos hayan subido entretanto.
"""
import json, urllib.request, sys

URL = "https://melo-sync.mastershop-funnellers.workers.dev/state"
TOKEN = "melo-sync-v1-4f2b"
NUEVA_DIR = "Cra 14 #104-46 sur, Brazuelos, Usme"

def req(method, body=None):
    r = urllib.request.Request(URL, method=method)
    r.add_header("x-melo-sync", TOKEN)
    r.add_header("content-type", "application/json")
    data = json.dumps(body).encode() if body is not None else None
    with urllib.request.urlopen(r, data) as resp:
        return json.loads(resp.read())

# 1) bajar estado vivo
cur = req("GET")
if not cur.get("payload"):
    print("servidor vacío, nada que parchear"); sys.exit(0)
db = cur["payload"]["db"]
admin = cur["payload"].get("admin", {})
rev = int(cur["rev"])

# 2) tumbar audits con foto cruda
audits = db.get("auditLogs", [])
tumbados = 0
for a in audits:
    if a.get("action") == "PURGED":
        continue
    if "data:image" in json.dumps(a):
        a["before"] = None
        a["after"] = None
        a["action"] = "PURGED"
        a["userName"] = "cleanup-2.6"
        a["notes"] = "foto base64 eliminada del log (peso)"
        tumbados += 1
print(f"audits tumbados (foto fuera): {tumbados}")

# 3) dirección real
dir_previa = admin.get("site", {}).get("footerAddress")
if dir_previa == "Calle de la Barbería, Bogotá":
    admin["site"]["footerAddress"] = NUEVA_DIR
    print(f"dirección: '{dir_previa}' → '{NUEVA_DIR}'")
else:
    print(f"dirección ya personalizada ({dir_previa!r}): NO se toca")

# 4) subir con revisión monotónica nueva
payload = {"db": db, "admin": admin}
newrev = max(rev + 1, int(__import__("time").time() * 1000))
out = req("PUT", {"rev": newrev, "payload": payload})
print("PUT:", out)

# 5) verificar
chk = req("GET")
site = chk["payload"]["admin"]["site"]
fotos = sum(1 for a in chk["payload"]["db"]["auditLogs"] if "data:image" in json.dumps(a))
print(f"VERIFICACIÓN — rev {chk['rev']} | dirección: {site['footerAddress']!r} | audits con foto: {fotos}")
assert site["footerAddress"] == NUEVA_DIR, "dirección no quedó"
assert fotos == 0, "aún hay fotos en audits"
print("OK")
