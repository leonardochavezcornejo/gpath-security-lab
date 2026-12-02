#!/usr/bin/env bash
# Ejecuta exactamente las mismas pruebas contra la versión vulnerable (ANTES) y la
# parcheada (DESPUÉS), y guarda la salida en security-lab/evidence/.
#
# Uso:
#   bash security-lab/demo.sh            # las cinco pruebas
#   bash security-lab/demo.sh 3          # solo la prueba 3
#
# Variables opcionales:
#   BEFORE=http://127.0.0.1:8091  AFTER=http://127.0.0.1:8092
#   LAB_ADMIN_TOKEN=...           (token de la versión parcheada)
#   EVIDENCE_TAG=local|k3s        (sufijo de los archivos de evidencia)
set -uo pipefail

cd "$(dirname "$0")"
BEFORE=${BEFORE:-http://127.0.0.1:8091}
AFTER=${AFTER:-http://127.0.0.1:8092}
TOKEN=${LAB_ADMIN_TOKEN:-lab-admin-token-demo}
TAG=${EVIDENCE_TAG:-local}
ONLY=${1:-all}
mkdir -p evidence

# Muestra el comando, lo ejecuta y muestra el código HTTP y el cuerpo.
request() {
  local shown=$1
  shift
  printf '$ %s\n' "$shown"
  curl -s --max-time 30 -w '\n=> HTTP %{http_code}\n' "$@"
  printf '\n'
}

header() {
  printf '\n────────────────────────────────────────────────────────────\n'
  printf '[%s] %s\n' "$1" "$2"
  printf '────────────────────────────────────────────────────────────\n'
}

# 1. XSS: la API devuelve el payload decodificado; lo que cambia es cómo se pinta.
xss() {
  for side in ANTES DESPUES; do
    local base=$BEFORE
    [[ $side == DESPUES ]] && base=$AFTER
    header "$side" "$base"
    printf '$ curl -s -X POST %s/api/analyze -d @payloads/xss.json | jq .alerts\n' "$base"
    curl -s -X POST "$base/api/analyze" -H 'Content-Type: application/json' \
      -d @payloads/xss.json | node -e \
      "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.stringify(JSON.parse(s).alerts,null,2)))"
    printf '\n$ curl -sI %s/ | grep -i content-security-policy\n' "$base"
    curl -sI "$base/" | grep -i 'content-security-policy' || printf '(sin cabecera Content-Security-Policy)\n'
  done
  printf '\nLa ejecución en el navegador se demuestra con las capturas de capture.mjs.\n'
}

# 2. Path Traversal: leer un archivo ficticio fuera del directorio permitido.
traversal() {
  for side in ANTES DESPUES; do
    local base=$BEFORE
    [[ $side == DESPUES ]] && base=$AFTER
    header "$side" "$base"
    request "curl -s \"$base/api/lab/samples?file=analista-datos-junior.txt\"" \
      "$base/api/lab/samples?file=analista-datos-junior.txt"
    request "curl -s \"$base/api/lab/samples?file=../secret-flag.txt\"" \
      "$base/api/lab/samples?file=../secret-flag.txt"
  done
}

# 3. Broken Access Control: panel administrativo sin autorización.
access() {
  header ANTES "$BEFORE"
  request "curl -s $BEFORE/api/lab/admin/stats" "$BEFORE/api/lab/admin/stats"
  header DESPUES "$AFTER"
  request "curl -s $AFTER/api/lab/admin/stats" "$AFTER/api/lab/admin/stats"
  request "curl -s -H 'Authorization: Bearer token-falso' $AFTER/api/lab/admin/stats" \
    -H 'Authorization: Bearer token-falso' "$AFTER/api/lab/admin/stats"
  request "curl -s -H 'Authorization: Bearer \$LAB_ADMIN_TOKEN' $AFTER/api/lab/admin/stats" \
    -H "Authorization: Bearer $TOKEN" "$AFTER/api/lab/admin/stats"
}

# 4. Rate limiting: 15 análisis seguidos desde el mismo cliente.
rate() {
  for side in ANTES DESPUES; do
    local base=$BEFORE
    [[ $side == DESPUES ]] && base=$AFTER
    header "$side" "$base"
    printf '$ for i in $(seq 1 15); do curl -s -o /dev/null -w "%%{http_code} " -X POST %s/api/analyze -d @payloads/analyze.json; done\n' "$base"
    local codes=()
    for i in $(seq 1 15); do
      codes+=("$(curl -s -o /dev/null -w '%{http_code}' -X POST "$base/api/analyze" \
        -H 'Content-Type: application/json' -d @payloads/analyze.json)")
    done
    printf '%s ' "${codes[@]}"
    local ok=0 limited=0
    for c in "${codes[@]}"; do
      [[ $c == 200 ]] && ok=$((ok + 1))
      [[ $c == 429 ]] && limited=$((limited + 1))
    done
    printf '\n=> %d procesadas (200), %d rechazadas (429)\n' "$ok" "$limited"
    printf '\n$ curl -si -X POST %s/api/analyze -d @payloads/analyze.json | grep -iE "^HTTP|retry-after|error"\n' "$base"
    curl -si -X POST "$base/api/analyze" -H 'Content-Type: application/json' \
      -d @payloads/analyze.json | grep -iE '^HTTP|^retry-after|"error"' || true
  done
  printf '\nNota: el límite es de 10 por minuto; espera 60 s antes de repetir la prueba.\n'
}

# 5. SSRF: hacer que la API lea un servicio interno (metadata simulada).
ssrf() {
  for side in ANTES DESPUES; do
    local base=$BEFORE
    [[ $side == DESPUES ]] && base=$AFTER
    header "$side" "$base"
    printf '$ curl -s -X POST %s/api/analyze -d @payloads/ssrf.json   # url: http://lab-internal:8080/latest/meta-data/\n' "$base"
    curl -s -X POST "$base/api/analyze" -H 'Content-Type: application/json' \
      -d @payloads/ssrf.json -w '\n=> HTTP %{http_code}\n' | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
  const [body,status]=s.split('\n=> ');
  const j=JSON.parse(body);
  console.log(JSON.stringify(j.error?j:{input:j.input,offer:j.offer},null,2));
  console.log('=> '+status.trim())})"
  done
}

run() {
  local number=$1 name=$2 fn=$3
  [[ $ONLY != all && $ONLY != "$number" ]] && return
  local file="evidence/0$number-$name-$TAG.txt"
  {
    printf 'Prueba %s: %s\n' "$number" "$name"
    printf 'Fecha: %s\n' "$(date '+%Y-%m-%d %H:%M:%S %z')"
    printf 'ANTES=%s  DESPUES=%s\n' "$BEFORE" "$AFTER"
    $fn
  } 2>&1 | tee "$file"
  printf '\nGuardado en security-lab/%s\n' "$file"
}

run 1 xss xss
run 2 path-traversal traversal
run 3 broken-access-control access
run 5 ssrf ssrf
# El rate limiting va al final: las pruebas 1 y 5 también llaman a /api/analyze y
# consumen el cupo del minuto. Se espera a que la ventana se reinicie.
if [[ $ONLY == all ]]; then
  printf '\nEsperando 61 s para empezar la prueba 4 con el cupo completo...\n'
  sleep 61
fi
run 4 rate-limiting rate
