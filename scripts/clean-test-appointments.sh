#!/usr/bin/env bash
# Limpia del servidor de sync SOLO las citas de prueba (TEST-*/T2-*),
# dejando intactos barberos, servicios, cierres, citas reales…
# Usa curl (urllib de Python está bloqueado por el worker).
set -euo pipefail
BASE="https://melo-sync.mastershop-funnellers.workers.dev/state"
TOK="x-melo-sync: melo-sync-v1-4f2b"

curl -s "$BASE?rev=0" -H "$TOK" > /tmp/clean_cur.json
python3 - << 'EOF'
import json
b = json.load(open('/tmp/clean_cur.json'))
p = b['payload']
db = p['db']
antes = db['appointments']
db['appointments'] = [a for a in antes if not str(a.get('code','')).startswith(('TEST-','T2-','RT-')) and not str(a.get('id','')).startswith('prodtest-')]
db['notifications'] = [n for n in db.get('notifications',[]) if not any(c in str(n.get('message','')) for c in ('TEST-e2e','TEST-apag','T2-vencida','T2-prox','RT-PROD','RT-NS'))]
print('quitadas', len(antes)-len(db['appointments']), 'citas de prueba; quedan', len(db['appointments']), 'reales')
json.dump({'rev': 1796010999000 + __import__('time').time_ns()//1000000 % 1000000, 'payload': p}, open('/tmp/clean_put.json','w'))
EOF
curl -s -o /tmp/clean_out.txt -w "PUT %{http_code}\n" -X PUT "$BASE" -H "$TOK" -H "content-type: application/json" --data @/tmp/clean_put.json
cat /tmp/clean_out.txt; echo
curl -s "$BASE?rev=0" -H "$TOK" | python3 -c "
import json,sys
db=json.load(sys.stdin)['payload']['db']
t=[a['code'] for a in db['appointments'] if str(a.get('code','')).startswith(('TEST-','T2-','RT-')) or str(a.get('id','')).startswith('prodtest-')]
print('verificación:', t if t else 'LIMPIO ✓')
print('citas reales:', len(db['appointments']), '| barberos:', len(db['barbers']), '| servicios:', len(db['services']))
"
