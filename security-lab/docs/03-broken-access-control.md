# Prueba 3 — Broken Access Control

| | |
|---|---|
| Riesgo | R3. Acceso indebido a funcionalidades restringidas |
| Activo | Panel administrativo (métricas y datos de operación, simulados) |
| Amenaza | Un usuario anónimo descubre la URL del panel y la llama directamente |
| Dimensión afectada | Confidencialidad (y, en un panel real con acciones, integridad) |
| Riesgo inherente (antes) | Probabilidad alta × impacto medio = **alto** |
| Riesgo residual (después) | Probabilidad baja × impacto medio = **bajo** |
| OWASP | A01:2021 Broken Access Control · WSTG-ATHZ-02 |
| ISO/IEC 27001:2022 | A.5.15 Control de acceso · A.8.3 Restricción del acceso a la información · A.8.5 Autenticación segura |

## Escenario

Endpoint ficticio `GET /api/lab/admin/stats` que devuelve datos **simulados** de un panel
de administración (análisis del día, réplicas, operadores `@lab.invalid`). La interfaz no
muestra ningún enlace a él: la única «protección» es que la URL no es visible.

## ANTES (versión vulnerable, puerto 8091)

**Configuración vulnerable.** El backend responde sin comprobar quién llama.

![Código vulnerable](../evidence/screenshots/03-broken-access-control-codigo-vulnerable.png)

**Solicitud y resultado** (`evidence/03-broken-access-control-local.txt`):

```text
$ curl -s http://127.0.0.1:8091/api/lab/admin/stats
{"panel":"Administración de GPath (simulado)","analysesToday":1287,"blockedRequestsToday":42,
 "activeReplicas":2,"maintenanceMode":false,...,"operators":["operador-1@lab.invalid",...]}
=> HTTP 200
```

![Salida de demo.sh](../evidence/screenshots/03-broken-access-control-antes-terminal-local.png)

**Explicación.** Ocultar un enlace no es control de acceso: cualquiera que adivine o
encuentre la URL (en el código JavaScript, en un log o probando rutas comunes) obtiene la
información.

## DESPUÉS (versión parcheada, puerto 8092)

**Control implementado** (commit `parche 3/5`), en el backend y sin construir un sistema
de usuarios:

- Se exige `Authorization: Bearer <token>`.
- Sin token → **401** con `WWW-Authenticate: Bearer`.
- Token incorrecto → **403**.
- Si el servidor no tiene token configurado, **falla cerrado** (403).
- Comparación en tiempo constante (`timingSafeEqual`).
- El token llega por `LAB_ADMIN_TOKEN`: en K3s es un Secret creado a mano y no se versiona.
- Cada intento denegado queda en el log.

![Parche](../evidence/screenshots/03-broken-access-control-parche.png)

**Misma solicitud, nuevo resultado:**

```text
$ curl -s http://127.0.0.1:8092/api/lab/admin/stats
{"error":"Se requiere autenticación"}
=> HTTP 401

$ curl -s -H 'Authorization: Bearer token-falso' http://127.0.0.1:8092/api/lab/admin/stats
{"error":"No tienes permiso para ver este panel"}
=> HTTP 403

$ curl -s -H 'Authorization: Bearer $LAB_ADMIN_TOKEN' http://127.0.0.1:8092/api/lab/admin/stats
{"panel":"Administración de GPath (simulado)", ...}
=> HTTP 200
```

![Salida de demo.sh](../evidence/screenshots/03-broken-access-control-despues-terminal-local.png)

Log de la API:

```json
{"event":"admin_access_denied","reason":"missing_token"}
{"event":"admin_access_denied","reason":"invalid_token"}
```

**Cómo se reduce el riesgo.** La decisión de acceso se toma en el servidor, con un secreto
que el atacante no conoce, y la solicitud autorizada sigue funcionando. Riesgo residual:
un token compartido no identifica a cada persona; en un sistema real se usaría
autenticación individual con roles (por ejemplo, OIDC), que queda fuera del alcance.

## Misma prueba en K3s (OCI)

La prueba se repitió sin cambios contra el clúster K3s del laboratorio (imágenes de GHCR
fijadas por digest, acceso por `kubectl port-forward` en los puertos 9091 y 9092), con el
mismo resultado. Salida: `evidence/03-broken-access-control-k3s.txt`.

![03-broken-access-control-antes-terminal-k3s](../evidence/screenshots/03-broken-access-control-antes-terminal-k3s.png)
![03-broken-access-control-despues-terminal-k3s](../evidence/screenshots/03-broken-access-control-despues-terminal-k3s.png)
