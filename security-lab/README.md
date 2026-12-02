# Laboratorio de seguridad de GPath

Proyecto final de **Seguridad de Sistemas (2026-2)**, tema 7: diseño, implementación y
evaluación de controles de seguridad para una aplicación web desplegada en la nube (OCI en
lugar de AWS, con autorización del profesor).

> ⚠️ La etiqueta `lab-before` (y las imágenes `:before`) contiene una versión
> **deliberadamente vulnerable** de GPath. Nunca debe desplegarse en producción ni
> exponerse a Internet. Todos los datos «secretos» del laboratorio son ficticios.

## Las cinco vulnerabilidades

| # | Vulnerabilidad | Riesgo | Antes (8091) | Después (8092) | Control | Norma / guía |
|---|---|---|---|---|---|---|
| 1 | [XSS](docs/01-xss.md) | R1 Código malicioso en el navegador | `alert` ejecutado | Texto escapado, sin `alert` | Codificación de salida + CSP | A.8.28, A.8.26 · OWASP A03 · WSTG-INPV-01 |
| 2 | [Path Traversal](docs/02-path-traversal.md) | R2 Acceso no autorizado a archivos | 200 + archivo ficticio | 400 | Lista blanca + directorio raíz | A.8.28, A.8.3 · OWASP A01 · WSTG-ATHZ-01 |
| 3 | [Broken Access Control](docs/03-broken-access-control.md) | R3 Funciones restringidas | 200 sin token | 401 / 403 / 200 con token | Autorización en el backend | A.5.15, A.8.3, A.8.5 · OWASP A01 · WSTG-ATHZ-02 |
| 4 | [Falta de rate limiting](docs/04-rate-limiting.md) | R4 Indisponibilidad de la API | 15 × 200 | 10 × 200 + 5 × 429 | Límite por cliente, global y concurrente | A.8.6 · OWASP API4:2023 · WSTG-BUSL-05 |
| 5 | [SSRF](docs/05-ssrf.md) | R5 Acceso a servicios internos | 200 + token falso | 400 | Solo HTTPS a IPs públicas + segmentación de red | A.8.28, A.8.20, A.8.22 · OWASP A10 · WSTG-INPV-19 |

El proceso completo (identificar, explotar, corregir y verificar) aplica **A.8.8 Gestión
de vulnerabilidades técnicas**.

## Cómo está organizado

```text
Este repositorio (basado en GPath)
├── lab-before (etiqueta)   versión vulnerable: 1 commit sobre main
├── parche 1/5 … 5/5        un commit por control; su diff es el parche
├── lab-after (etiqueta)    versión parcheada + pruebas de regresión
└── security-lab/
    ├── compose.yaml        antes (127.0.0.1:8091) y después (127.0.0.1:8092) lado a lado
    ├── build.sh            construye las imágenes desde las etiquetas (y arm64 para OCI)
    ├── demo.sh             las mismas solicitudes contra ambas versiones → evidence/*.txt
    ├── capture.mjs         capturas de navegador, terminal y código → evidence/screenshots/
    ├── payloads/           payloads de prueba (JSON y texto)
    ├── lab-internal/       servicio interno ficticio (objetivo de la SSRF)
    ├── nginx/              proxy /api de cada versión
    ├── docs/               documentación de cada prueba y parche
    └── evidence/           salidas reales, logs y capturas
```

Los manifiestos para K3s están en `k8s/` (namespace aislado, sin Ingress, con
NetworkPolicy). Las imágenes las publica en GHCR el workflow `.github/workflows/lab-images.yml`.

Para ver los parches:

```bash
git log --oneline main..lab-after
git show lab-before          # qué se volvió vulnerable
git diff lab-before lab-after   # todos los parches juntos
```

## Ejecutar en local (Docker)

Requisitos: Docker Desktop, Node.js 22 y Git Bash (o macOS/Linux).

```bash
npm ci
bash security-lab/build.sh                 # 4 imágenes: api/web × before/after
docker compose -f security-lab/compose.yaml up -d
bash security-lab/demo.sh                  # las 5 pruebas (~2 min por la espera del rate limit)
node security-lab/capture.mjs              # capturas (la primera vez: npx playwright install chromium)
node security-lab/capture.mjs rate-ui      # captura del 429 en la interfaz
docker compose -f security-lab/compose.yaml down
```

Una sola prueba: `bash security-lab/demo.sh 3`. Para el rate limiting, espera 60 s entre
repeticiones.

## Ejecutar en K3s (OCI)

Ver [`k8s/README.md`](../k8s/README.md). Resumen: el workflow publica las imágenes en GHCR,
se aplican los manifiestos con `kubectl apply -k k8s`, se crea el Secret del token, abrir `kubectl port-forward` por SSH a los mismos puertos 8091 y
8092, y ejecutar `EVIDENCE_TAG=k3s bash security-lab/demo.sh`.

## Pruebas automáticas

```bash
npm test                     # en lab-after: 53/53 pasan
git checkout lab-before && npm test   # 2 pruebas existentes de SSRF fallan: detectan la falla
git checkout security-lab
```

`tests/security-lab.test.mjs` contiene las pruebas de regresión de los parches 2 a 5. El XSS
se verifica en el navegador con `capture.mjs`.

## Demo en vivo (exposición)

1. Abrir http://127.0.0.1:8091 y http://127.0.0.1:8092 en dos pestañas.
2. **XSS:** pegar `payloads/xss-descripcion.txt` en «¿No abre? Pega la descripción» en ambas.
   En 8091 aparece el `alert`; en 8092 se ve el texto escapado.
3. **Path Traversal, BAC y SSRF:** `bash security-lab/demo.sh 2`, `… 3` y `… 5`.
4. **Rate limiting:** `bash security-lab/demo.sh 4` (al final, porque gasta el cupo del minuto).

## Evidencias generadas

| Prueba | Salida real | Capturas (`evidence/screenshots/`) |
|---|---|---|
| 1 XSS | `01-xss-local.txt`, `01-xss-navegador-local.txt` | `01-xss-{codigo-vulnerable,parche}.png`, `01-xss-{antes,despues}-{navegador,pagina,terminal}-local.png` |
| 2 Path Traversal | `02-path-traversal-local.txt` | `02-path-traversal-{codigo-vulnerable,parche}.png`, `…-{antes,despues}-terminal-local.png` |
| 3 BAC | `03-broken-access-control-local.txt` | `03-…-{codigo-vulnerable,parche}.png`, `…-{antes,despues}-terminal-local.png` |
| 4 Rate limiting | `04-rate-limiting-local.txt` | `04-…-{codigo-vulnerable,parche}.png`, `…-{antes,despues}-{terminal,navegador}-local.png` |
| 5 SSRF | `05-ssrf-local.txt` | `05-ssrf-{codigo-vulnerable,parche}.png`, `…-{antes,despues}-terminal-local.png` |
| Logs | `logs-antes-local.txt`, `logs-despues-local.txt` | — |

Las mismas pruebas se ejecutaron en el clúster K3s del laboratorio: archivos con sufijo `-k3s`
(salidas, logs y capturas). `infra-k3s.txt` / `00-infra-k3s.png` muestran el nodo, los recursos
sin Ingress, las imágenes de GHCR por digest y que la API vulnerable no alcanza Internet ni la
metadata de OCI.
