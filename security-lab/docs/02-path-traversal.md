# Prueba 2 — Path Traversal

| | |
|---|---|
| Riesgo | R2. Acceso no autorizado a archivos |
| Activo | Archivos del contenedor de la API (código, configuración) |
| Amenaza | Un usuario anónimo manipula el parámetro `file` para leer archivos ajenos |
| Dimensión afectada | Confidencialidad |
| Riesgo inherente (antes) | Probabilidad alta × impacto alto = **alto** |
| Riesgo residual (después) | Probabilidad baja × impacto alto = **bajo** |
| OWASP | A01:2021 Broken Access Control · WSTG-ATHZ-01 |
| ISO/IEC 27001:2022 | A.8.28 Codificación segura · A.8.3 Restricción del acceso a la información |

## Escenario

Endpoint de laboratorio `GET /api/lab/samples?file=<nombre>` que devuelve ofertas de
ejemplo guardadas en `server/lab/samples/`. Fuera de ese directorio existe
`server/lab/secret-flag.txt`, un archivo **ficticio** que representa información que no
debería poder leerse.

## ANTES (versión vulnerable, puerto 8091)

**Configuración vulnerable.** El nombre recibido se une a la ruta con `join()` sin
validarlo.

![Código vulnerable](../evidence/screenshots/02-path-traversal-codigo-vulnerable.png)

**Solicitud.**

```bash
curl -s "http://127.0.0.1:8091/api/lab/samples?file=../secret-flag.txt"
```

**Resultado** (`evidence/02-path-traversal-local.txt`):

```text
{"file":"../secret-flag.txt","content":"ARCHIVO FICTICIO FUERA DEL DIRECTORIO PERMITIDO\nFLAG{gpath-lab-path-traversal}\ndb_password=lab-ficticio-no-real\n..."}
=> HTTP 200
```

![Salida de demo.sh](../evidence/screenshots/02-path-traversal-antes-terminal-local.png)

**Explicación.** `../` sube un nivel y sale del directorio permitido. Con la misma técnica
se podría leer cualquier archivo que el proceso pueda abrir (código fuente, `release.json`,
`/etc/passwd` del contenedor). Que el contenedor no corra como root y tenga el sistema de
archivos de solo lectura limita el daño, pero no evita la lectura.

## DESPUÉS (versión parcheada, puerto 8092)

**Control implementado** (commit `parche 2/5`):

1. **Lista blanca** del nombre: `^[a-z0-9-]+\.txt$` (sin `/`, `\` ni `..`).
2. **Directorio raíz autorizado:** la ruta se resuelve con `path.resolve()` y debe empezar
   por `server/lab/samples/`.
3. El intento bloqueado queda en el log (`path_traversal_blocked`).

![Parche](../evidence/screenshots/02-path-traversal-parche.png)

**Misma solicitud, nuevo resultado:**

```text
$ curl -s "http://127.0.0.1:8092/api/lab/samples?file=../secret-flag.txt"
{"error":"Nombre de archivo no permitido"}
=> HTTP 400
```

La solicitud legítima (`file=analista-datos-junior.txt`) sigue respondiendo 200.

![Salida de demo.sh](../evidence/screenshots/02-path-traversal-despues-terminal-local.png)

Log de la API (`evidence/logs-despues-local.txt`):

```json
{"requestId":"dc0fb850-…","event":"path_traversal_blocked"}
```

**Cómo se reduce el riesgo.** La entrada del usuario ya no decide qué archivo se abre: solo
puede elegir entre nombres válidos dentro del directorio autorizado. Las pruebas
automáticas (`tests/security-lab.test.mjs`) cubren también `..%2F`, rutas absolutas y `\`.

## Misma prueba en K3s (OCI)

La prueba se repitió sin cambios contra el clúster K3s del laboratorio (imágenes de GHCR
fijadas por digest, acceso por `kubectl port-forward` en los puertos 9091 y 9092), con el
mismo resultado. Salida: `evidence/02-path-traversal-k3s.txt`.

![02-path-traversal-antes-terminal-k3s](../evidence/screenshots/02-path-traversal-antes-terminal-k3s.png)
![02-path-traversal-despues-terminal-k3s](../evidence/screenshots/02-path-traversal-despues-terminal-k3s.png)
