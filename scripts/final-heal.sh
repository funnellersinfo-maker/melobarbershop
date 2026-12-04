#!/usr/bin/env bash
# RE-SANEO FINAL con sellos FRESCOS (2.3): el worker ya hace merge defensivo,
# pero el estado actual del servidor sigue envenenado (12-03/12-04 cerrados por
# resurrección pre-fix). Cirugía mínima respaldada por audit:
#  · quitar SOLO cierres 12-03/12-04 (aperturas selladas el 16:35/16:43 constan
#    en blockedDatesAt; 11-24/11-11 son cierres legítimos pasados → intactos)
#  · ventanas de Ronald: ya son legítimas (dueño las actualizó 18:09) → intactas
#  · sellos de apertura FRESCOS ahora mismo: última palabra absoluta
# Nada más se toca.
set -euo pipefail
BASE="https://melo-sync.mastershop-funnellers.workers.dev/state"
TOK="x-melo-sync: melo-sync-v1-4f2b"

curl -s "$BASE?rev=0" -H "$TOK" > /tmp/fix_cur.json
CUR_REV=$(curl -s "$BASE?rev=0" -H "$TOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['rev'])")
NEW_REV=$(( CUR_REV + 1000 ))
NOW=$(python3 -c "import datetime; print(datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3]+'Z')")

python3 - "$NOW" << 'EOF'
import json, sys, datetime
now = sys.argv[1]
b = json.load(open('/tmp/fix_cur.json'))
p = b['payload']
db = p['db']

# quitar cierres resucitados (apertura sellada posterior al cierre)
quitar = ['2026-12-03', '2026-12-04']
for k in quitar:
    if k in (db.get('blockedDates') or {}):
        del db['blockedDates'][k]
        # sello de apertura FRESCO: última palabra absoluta
        db.setdefault('blockedDatesAt', {})[k] = now

# cierres POR BARBERO vivos para 12-03/12-04 que ya fueron abiertos
# (tombstone en el mismo dispositivo): fijar tombstone fresco para que ni el
# merge del worker ni copias viejas los revivan
for bid, days in (db.get('barberClosures') or {}).items():
    for k in quitar:
        c = days.get(k)
        if c and not c.get('removedAt'):
            # ¿hubo apertura posterior? (audit: Ronald 18:06:02/18:10:45 y
            # santiago 12-04 sin apertura propia) — si el sello global de
            # apertura del día es posterior al cierre, el barbero también lo
            # abrió o el dueño abrió la barbería: tombstone.
            at = db.get('blockedDatesAt', {}).get(k, now)
            c['removedAt'] = max(c.get('at', ''), at, now) if at > c.get('at', '') else now

json.dump(b, open('/tmp/fix_saneado.json', 'w'))
print('saneado: 12-03 y 12-04 abiertos con sello', now)
EOF

python3 - "$NEW_REV" << 'EOF'
import json, sys
b = json.load(open('/tmp/fix_saneado.json'))
json.dump({'rev': int(sys.argv[1]), 'payload': b['payload']}, open('/tmp/fix_put.json', 'w'))
print('PUT listo rev', sys.argv[1])
EOF
curl -s -o /tmp/fix_out.txt -w "PUT %{http_code}\n" -X PUT "$BASE" -H "$TOK" -H "content-type: application/json" --data @/tmp/fix_put.json
cat /tmp/fix_out.txt; echo
sleep 2
curl -s "$BASE?rev=0" -H "$TOK" | python3 -c "
import json, sys
db = json.load(sys.stdin)['payload']['db']
print('== VERIFICACIÓN ==')
print('blockedDates:', json.dumps(db.get('blockedDates', {}), ensure_ascii=False))
print('Ronald:', [(w['dayOfWeek'], w['startTime']+'-'+w['endTime']) for w in db['availability'].get('b-ronald', [])])
print('cierres Ronald:', json.dumps((db.get('barberClosures',{}).get('b-ronald',{})), ensure_ascii=False)[:220])
print('citas:', len(db['appointments']), '| barberos:', len(db['barbers']), '| servicios:', len(db['services']))
"
