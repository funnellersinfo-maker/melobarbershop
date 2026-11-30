#!/usr/bin/env python3
"""Limpia del servidor de sync las citas de prueba (TEST-*/T2-*) dejando TODO
el resto intacto: barberos, servicios, citas reales, cierres, sellos…"""
import json, urllib.request, datetime, sys

BASE = "https://melo-sync.mastershop-funnellers.workers.dev/state"
HDR = {"x-melo-sync": "melo-sync-v1-4f2b", "content-type": "application/json"}

def get_state():
    req = urllib.request.Request(f"{BASE}?rev=0", headers=HDR)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)

def put(payload):
    rev = int(datetime.datetime.now(datetime.timezone.utc).timestamp() * 1000)
    req = urllib.request.Request(
        BASE, data=json.dumps({"rev": rev, "payload": payload}).encode(),
        headers=HDR, method="PUT")
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.status, r.read(200).decode(errors="replace")

b = get_state()
p = b["payload"]
db = p["db"]
antes = db["appointments"]
quedan = [a for a in antes if not str(a.get("code", "")).startswith(("TEST-", "T2-"))]
print(f"citas: {len(antes)} → {len(quedan)} (quitadas {len(antes) - len(quedan)})")
db["appointments"] = quedan
# quitar notificaciones de prueba que mencionan esos códigos
db["notifications"] = [
    n for n in db.get("notifications", [])
    if not any(c in str(n.get("message", "")) for c in ("TEST-e2e", "TEST-apag", "T2-vencida", "T2-prox"))
]
status, body = put(p)
print("PUT:", status, body)
b2 = get_state()
t2 = [a["code"] for a in b2["payload"]["db"]["appointments"] if str(a.get("code", "")).startswith(("TEST-", "T2-"))]
print("verificación final:", t2 if t2 else "LIMPIO ✓")
print("citas reales:", len(b2["payload"]["db"]["appointments"]),
      "| barberos:", len(b2["payload"]["db"]["barbers"]),
      "| servicios:", len(b2["payload"]["db"]["services"]))
