# Prueba 4 — Falta de rate limiting

| | |
|---|---|
| Riesgo | R4. Degradación o indisponibilidad de la API |
| Activo | `POST /api/analyze` (CPU y memoria de la API, lectura de ofertas externas) |
| Amenaza | Un cliente envía muchas solicitudes seguidas (abuso o script automatizado) |
| Dimensión afectada | Disponibilidad |
| Riesgo inherente (antes) | Probabilidad alta × impacto medio = **alto** |
| Riesgo residual (después) | Probabilidad media × impacto bajo = **bajo** |
| OWASP | API4:2023 Unrestricted Resource Consumption · WSTG-BUSL-05 |
| ISO/IEC 27001:2022 | A.8.6 Gestión de la capacidad · A.8.28 Codificación segura |

## Escenario

Cada análisis consume CPU y, si se envía una URL, abre una conexión hacia otro sitio. La
API tiene un límite de memoria de 128 Mi. Sin límites, un solo cliente puede acaparar la
capacidad que necesitan los demás.

La prueba es pequeña y controlada: **15 solicitudes contra localhost** (o contra el
port-forward del laboratorio). No es una prueba de carga.

## ANTES (versión vulnerable, puerto 8091)

**Configuración vulnerable.** El limitador se reemplazó por uno que siempre admite.

![Código vulnerable](../evidence/screenshots/04-rate-limiting-codigo-vulnerable.png)

**Solicitud y resultado** (`evidence/04-rate-limiting-local.txt`):

```text
$ for i in $(seq 1 15); do curl -s -o /dev/null -w "%{http_code} " -X POST http://127.0.0.1:8091/api/analyze -d @payloads/analyze.json; done
200 200 200 200 200 200 200 200 200 200 200 200 200 200 200
=> 15 procesadas (200), 0 rechazadas (429)
```

![Salida de demo.sh](../evidence/screenshots/04-rate-limiting-antes-terminal-local.png)
![La interfaz sigue aceptando análisis](../evidence/screenshots/04-rate-limiting-antes-navegador-local.png)

**Explicación.** No hay límite por cliente, global ni de análisis simultáneos. Escalar el
número de solicitudes llevaría a saturar la API (indisponibilidad) y a usar GPath como
origen de tráfico hacia sitios de terceros.

## DESPUÉS (versión parcheada, puerto 8092)

**Control implementado** (commit `parche 4/5`): vuelve a usarse el limitador real de GPath
(`server/rate-limit.mjs`). Revisa cada solicitud **antes** de leer el cuerpo o descargar la
oferta:

- 10 análisis por minuto por cliente (IPv6 agrupado por /64);
- 120 por minuto en total;
- 8 análisis simultáneos (503 al superarlo);
- respuesta **429** con `Retry-After` y un mensaje claro en la interfaz.

![Parche](../evidence/screenshots/04-rate-limiting-parche.png)

**Misma solicitud, nuevo resultado:**

```text
200 200 200 200 200 200 200 200 200 200 429 429 429 429 429
=> 10 procesadas (200), 5 rechazadas (429)

HTTP/1.1 429 Too Many Requests
Retry-After: 59
{"error":"Hiciste varios análisis seguidos. Espera 59 segundos y vuelve a intentarlo."}
```

![Salida de demo.sh](../evidence/screenshots/04-rate-limiting-despues-terminal-local.png)
![Mensaje 429 en la interfaz](../evidence/screenshots/04-rate-limiting-despues-navegador-local.png)

Log de la API: `{"status":429,"durationMs":0,"limited":"client"}`. Las solicitudes
rechazadas tardan 0–1 ms porque se cortan antes de hacer trabajo.

**Cómo se reduce el riesgo.** Un cliente ya no puede consumir más que su cuota, y el límite
global protege la capacidad total (A.8.6). Riesgos residuales:

- Los contadores viven en la memoria de cada réplica: con N réplicas, el límite real es
  N × 10. En el laboratorio hay 1 réplica.
- Un ataque distribuido desde muchas IPs solo lo frena el límite global. En producción,
  Cloudflare aporta la capa de borde.
- `CLIENT_IP_HEADER` solo debe configurarse detrás de un proxy de confianza. Si no, un
  cliente podría falsificar la cabecera y cambiar de identidad en cada solicitud.

## Misma prueba en K3s (OCI)

La prueba se repitió sin cambios contra el clúster K3s del laboratorio (imágenes de GHCR
fijadas por digest, acceso por `kubectl port-forward` en los puertos 9091 y 9092), con el
mismo resultado. Salida: `evidence/04-rate-limiting-k3s.txt`.

![04-rate-limiting-antes-terminal-k3s](../evidence/screenshots/04-rate-limiting-antes-terminal-k3s.png)
![04-rate-limiting-despues-terminal-k3s](../evidence/screenshots/04-rate-limiting-despues-terminal-k3s.png)
![04-rate-limiting-despues-navegador-k3s](../evidence/screenshots/04-rate-limiting-despues-navegador-k3s.png)
