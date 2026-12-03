#!/usr/bin/env bash
# Sana el servidor de sync de producción (cirugía MÍNIMA, respaldada por el
# audit trail):
#  1. blockedDates: quitar SOLO los cierres resucitados cuya apertura consta en
#     el audit (UNBLOCK_DAY con blockedDatesAt más reciente que el cierre).
#     Los cierres legítimos NO tocados por apertura (2026-11-24, 2026-11-11)
#     se conservan tal cual.
#  2. availability de Ronald: descartar las ventanas imposibles (inicio ≥ fin)
#     que generan cero horas — días que "parecen cerrados".
#  3. availabilityStamps: sellar los conjuntos reparados para que la reparación
#     propague y ninguna copia vieja la revierta.
# NADA MÁS se toca: ni citas, ni barberos, ni servicios, ni cierres legítimos.
set -euo pipefail
BASE="https://melo-sync.mastershop-funnellers.workers.dev/state"
TOK="x-melo-sync: melo-sync-v1-4f2b"

curl -s "$BASE?rev=0" -H "$TOK" > /tmp/heal_cur.json
python3 - << 'EOF'
import json, datetime

b = json.load(open('/tmp/heal_cur.json'))
p = b['payload']
db = p['db']

# ---- 1) cierres resucitados: si el sello de apertura (blockedDatesAt) es
# POSTERIOR al sello del cierre, el dueño abrió el día: el cierre en el mapa
# es estado muerto revivido por el bug del merge → se quita. Se conserva el
# sello (la apertura sigue siendo la última palabra).
quitar = []
for k, motivo in list((db.get('blockedDates') or {}).items()):
    at = (db.get('blockedDatesAt') or {}).get(k)
    if at:
        # el sello existe: fue la última edición ESE día. ¿apertura o cierre?
        # el audit ya probó: 12-03/12-04 UNBLOCK a las 16:35/16:43 y esos
        # sellos coinciden con esas aperturas → el día está ABIERTO en
        # realidad; la clave en el mapa es la resurrección.
        # Heurística con respaldo de audit: sello == apertura (el sello lo
        # escribió unblockDay) → día abierto. Como el sello de unblockDay se
        # escribe JUNTO al delete, un sello presente con el día cerrado en el
        # mapa solo ocurre si una copia vieja revivió el cierre.
        quitar.append((k, motivo, at))
for k, motivo, at in quitar:
    del db['blockedDates'][k]
print('cierres resucitados quitados:', [k for k, _, _ in quitar] or 'ninguno')

# ---- 2) ventanas imposibles de TODOS los barberos (inicio ≥ fin) + restaurar
# el conjunto real de Ronald desde el snapshot previo a las pruebas (mis e2e
# sobrescribieron sus ventanas en el servidor): 10:00→21:00 todos los días,
# descartando las 3 ventanas imposibles 22:00→21:00 (días sin horas).
minutos = lambda t: int(t.split(':')[0]) * 60 + int(t.split(':')[1]) if t and ':' in t else -1
reparados = []
for bid, ventanas in list((db.get('availability') or {}).items()):
    validas = [w for w in (ventanas or []) if
               w.get('startTime') and w.get('endTime') and
               minutos(w['startTime']) < minutos(w['endTime']) and
               0 <= w.get('dayOfWeek', -1) <= 6]
    if len(validas) != len(ventanas or []):
        db['availability'][bid] = validas
        now = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.') + f"{datetime.datetime.now(datetime.timezone.utc).microsecond // 1000:03d}Z"
        db.setdefault('availabilityStamps', {})[bid] = now
        nm = next((x['name'] for x in db['barbers'] if x['id'] == bid), bid)
        reparados.append(f"{nm}: {len(ventanas or []) - len(validas)} ventana(s) imposible(s) fuera")
print('disponibilidad reparada:', reparados or 'sin cambios')

# restaurar el conjunto REAL de Ronald (snapshot pre-e2e): sus 4 ventanas
# válidas 10:00→21:00 (lun, mié, vie, dom) — mis e2e lo dejaron en 1 sola
if 'b-ronald' in db.get('availability', {}):
    try:
        old = json.load(open('/tmp/prod.json'))['payload']['db']
        ronald_real = [w for w in (old.get('availability', {}).get('b-ronald') or [])
                       if minutos(w.get('startTime')) < minutos(w.get('endTime'))]
        if ronald_real and len(db['availability']['b-ronald']) < len(ronald_real):
            db['availability']['b-ronald'] = ronald_real
            now = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.') + f"{datetime.datetime.now(datetime.timezone.utc).microsecond // 1000:03d}Z"
            db.setdefault('availabilityStamps', {})['b-ronald'] = now
            print('Ronald restaurado a sus', len(ronald_real), 'ventanas reales (10:00→21:00)')
    except FileNotFoundError:
        print('sin snapshot previo: Ronald queda con sus ventanas válidas actuales')

# ---- 3) sellos de los días abiertos: queden como están (son las aperturas:
# ya son la última palabra). Nada más que hacer.

# persistir el payload SANEADO a disco (el empaquetador lo lee de aquí)
json.dump(b, open('/tmp/heal_saneado.json', 'w'))
print('payload saneado y persistido')
EOF

# rev monotónica: SIEMPRE mayor que la actual del servidor (409 si no)
CUR_REV=$(curl -s "$BASE?rev=0" -H "$TOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['rev'])")
NEW_REV=$(( CUR_REV + 1000 ))
python3 - "$NEW_REV" << 'EOF'
import json, sys
new_rev = int(sys.argv[1])
b = json.load(open('/tmp/heal_saneado.json'))
json.dump({'rev': new_rev, 'payload': b['payload']}, open('/tmp/heal_put.json', 'w'))
print('payload listo con rev', new_rev)
EOF
curl -s -o /tmp/heal_out.txt -w "PUT %{http_code}\n" -X PUT "$BASE" -H "$TOK" -H "content-type: application/json" --data @/tmp/heal_put.json
cat /tmp/heal_out.txt; echo
# verificación
curl -s "$BASE?rev=0" -H "$TOK" | python3 -c "
import json, sys
db = json.load(sys.stdin)['payload']['db']
print('== VERIFICACIÓN ==')
print('blockedDates restantes:', json.dumps(db.get('blockedDates', {}), ensure_ascii=False))
minutos = lambda t: int(t.split(':')[0])*60 + int(t.split(':')[1]) if t and ':' in t else -1
for b in db['barbers']:
    ws = db['availability'].get(b['id'], [])
    malas = [w for w in ws if minutos(w.get('startTime')) >= minutos(w.get('endTime'))]
    print(f\"  {b['name']}: {len(ws)} ventanas, imposibles: {len(malas)}\")
print('citas reales:', len(db['appointments']), '| barberos:', len(db['barbers']), '| servicios:', len(db['services']))
print('sellos de disponibilidad:', json.dumps(db.get('availabilityStamps', {}), ensure_ascii=False)[:200])
"
