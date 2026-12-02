# Prueba 5 — Server-Side Request Forgery (SSRF)

| | |
|---|---|
| Riesgo | R5. Acceso a servicios internos de la infraestructura desde la API |
| Activo | Red interna del clúster, servicios internos y metadata de la nube (OCI) |
| Amenaza | Un usuario anónimo envía una URL interna para que la API la lea por él |
| Dimensión afectada | Confidencialidad (credenciales de la nube) e integridad de la infraestructura |
| Riesgo inherente (antes) | Probabilidad media × impacto muy alto = **crítico** |
| Riesgo residual (después) | Probabilidad baja × impacto muy alto = **bajo** |
| OWASP | A10:2021 Server-Side Request Forgery · WSTG-INPV-19 |
| ISO/IEC 27001:2022 | A.8.28 Codificación segura · A.8.20 Seguridad de redes · A.8.22 Segregación de redes |

## Escenario

GPath descarga la página de la oferta cuando la persona pega un enlace. Si la API acepta
cualquier URL, un atacante puede pedirle que lea direcciones que solo son accesibles
**desde dentro** del servidor, como la metadata de la nube (`169.254.169.254`), donde
suelen estar las credenciales de la instancia.

El laboratorio usa un servicio interno **ficticio**, `lab-internal`, que imita esa
metadata con un token falso (`FAKE-OCI-TOKEN-1234`). La interfaz de GPath solo acepta
`https://`, pero esa validación del navegador no protege: el atacante llama a la API
directamente con curl o Postman.

## ANTES (versión vulnerable, puerto 8091)

**Configuración vulnerable.** Solo se revisa que el esquema sea `http` o `https`. No se
comprueba que la IP resuelta sea pública.

![Código vulnerable](../evidence/screenshots/05-ssrf-codigo-vulnerable.png)

**Solicitud** (`payloads/ssrf.json`):

```bash
curl -s -X POST http://127.0.0.1:8091/api/analyze -H 'Content-Type: application/json' -d @payloads/ssrf.json
# {"targetRole":"other","profile":{...},"url":"http://lab-internal:8080/latest/meta-data/"}
```

**Resultado** (`evidence/05-ssrf-local.txt`):

```json
{
  "input": { "type": "url", "originalUrl": "http://lab-internal:8080/latest/meta-data/" },
  "offer": { "title": "LAB-SECRETO: token=FAKE-OCI-TOKEN-1234" }
}
=> HTTP 200
```

![Salida de demo.sh](../evidence/screenshots/05-ssrf-antes-terminal-local.png)

**Explicación.** La API actuó como intermediaria: leyó un servicio interno al que el
atacante no tiene acceso y le devolvió su contenido en el título de la «oferta». En una
nube real, la misma técnica contra `169.254.169.254` puede exponer credenciales de la
instancia.

## DESPUÉS (versión parcheada, puerto 8092)

**Control implementado** (commit `parche 5/5`): se restaura la validación real de GPath
(`server/public-offer.mjs`).

- Solo `https:` en el puerto estándar, sin usuario ni contraseña en la URL.
- Sin `localhost`, `.local` ni IPs escritas directamente.
- **Cada** IP resuelta por DNS debe ser pública: se bloquean 10/8, 127/8, 169.254/16,
  172.16/12, 192.168/16, 100.64/10 y equivalentes IPv6. La conexión se fija a la IP ya
  validada, lo que evita *DNS rebinding*.
- Se valida otra vez en **cada redirección** (máximo 3).

![Parche](../evidence/screenshots/05-ssrf-parche.png)

**Misma solicitud, nuevo resultado:**

```json
{ "error": "Usa un enlace HTTPS público de la oferta." }
=> HTTP 400
```

La API rechaza la URL antes de abrir cualquier conexión.

![Salida de demo.sh](../evidence/screenshots/05-ssrf-despues-terminal-local.png)

**Defensa en profundidad (infraestructura).** Además del código, el laboratorio aísla la red:

- **Docker:** la red `lab` es `internal: true`.
- **K3s:** una NetworkPolicy solo permite salir al propio namespace y al DNS. Ni siquiera la
  versión vulnerable alcanza Internet ni la metadata real de OCI (ver la prueba en
  [`k8s/README.md`](../../k8s/README.md), paso 4).

**Cómo se reduce el riesgo.** La entrada del usuario ya no puede dirigir conexiones hacia
la red interna (A.8.28), y la segmentación de red (A.8.20/A.8.22) limita el daño si
apareciera otra falla. Riesgo residual: GPath sigue leyendo sitios públicos arbitrarios,
algo inherente a su función. El límite de tamaño (1 MB), el tiempo máximo (20 s) y el rate
limiting lo acotan.

## Misma prueba en K3s (OCI)

La prueba se repitió sin cambios contra el clúster K3s del laboratorio (imágenes de GHCR
fijadas por digest, acceso por `kubectl port-forward` en los puertos 9091 y 9092), con el
mismo resultado. Salida: `evidence/05-ssrf-k3s.txt`.

![05-ssrf-antes-terminal-k3s](../evidence/screenshots/05-ssrf-antes-terminal-k3s.png)
![05-ssrf-despues-terminal-k3s](../evidence/screenshots/05-ssrf-despues-terminal-k3s.png)
![00-infra-k3s](../evidence/screenshots/00-infra-k3s.png)
