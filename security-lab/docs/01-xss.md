# Prueba 1 — Cross-Site Scripting (XSS)

| | |
|---|---|
| Riesgo | R1. Ejecución de código malicioso en el navegador |
| Activo | Navegador y sesión de la persona usuaria; interfaz de GPath |
| Amenaza | Un atacante publica una oferta con un payload que GPath muestra a quien la analiza |
| Dimensión afectada | Integridad y confidencialidad (el script corre con el origen de GPath) |
| Riesgo inherente (antes) | Probabilidad media × impacto alto = **alto** |
| Riesgo residual (después) | Probabilidad baja × impacto alto = **bajo** |
| OWASP | A03:2021 Injection · WSTG-INPV-01 / WSTG-CLNT-01 |
| ISO/IEC 27001:2022 | A.8.28 Codificación segura · A.8.26 Requisitos de seguridad de aplicaciones |

## Escenario

GPath muestra, en la parada «¿Es confiable?», la frase de la oferta que respalda cada
señal de estafa. El servidor elimina las etiquetas HTML del texto, pero **después**
decodifica las entidades (`&lt;` → `<`). Un payload escrito como entidades sobrevive al
filtro y llega a la interfaz como HTML real. Si la interfaz lo inserta como HTML, se
ejecuta.

Payload (`security-lab/payloads/xss-descripcion.txt`, inofensivo: solo muestra un texto
y un `alert`):

```text
Analista de datos junior. Debes pagar S/ 50 de inscripción &lt;img src=x onerror="this.outerHTML='&lt;strong style=color:#b00020&gt;[XSS ejecutado en '+location.host+']&lt;/strong&gt;';alert('XSS en GPath')"&gt; para empezar. Requisitos: SQL, Python y Excel.
```

## ANTES (versión vulnerable, puerto 8091)

**Configuración vulnerable.** La cita se inserta con `dangerouslySetInnerHTML` y nginx no
envía `Content-Security-Policy`.

![Código vulnerable](../evidence/screenshots/01-xss-codigo-vulnerable.png)

**Solicitud.** Pegar el payload en «¿No abre? Pega la descripción» y pulsar «Ver mi ruta»
(o `curl -X POST /api/analyze -d @payloads/xss.json`).

**Resultado.** El navegador muestra el `alert("XSS en GPath")` y el texto rojo
`[XSS ejecutado en 127.0.0.1:8091]`: el script del atacante corrió dentro de GPath.

![XSS ejecutado](../evidence/screenshots/01-xss-antes-navegador-local.png)
![Salida de demo.sh](../evidence/screenshots/01-xss-antes-terminal-local.png)

Registro del navegador (`evidence/01-xss-navegador-local.txt`):

```text
[ANTES] http://127.0.0.1:8091
  Diálogos alert() mostrados: "XSS en GPath"
  Elementos inyectados por el script: 1
  Content-Security-Policy: (ninguna)
```

**Explicación.** El texto de un tercero se trató como código. Con un payload real, el
atacante podría cambiar la página (por ejemplo, ocultar las alertas de estafa o insertar
un enlace falso para pedir datos) o leer lo que la persona escriba en la pestaña.

## DESPUÉS (versión parcheada, puerto 8092)

**Control implementado** (commit `parche 1/5`), en dos capas:

1. **Codificación de salida:** la cita vuelve a pintarse como texto (`{alert.text}`);
   React escapa `<`, `>` y comillas.
2. **Content-Security-Policy** con `script-src 'self'`: aunque algo llegara a inyectarse,
   el navegador bloquea los manejadores en línea como `onerror=`.

![Parche](../evidence/screenshots/01-xss-parche.png)

**Misma solicitud, nuevo resultado.** El payload aparece como texto inofensivo, no hay
`alert` y la cabecera CSP está presente.

![XSS neutralizado](../evidence/screenshots/01-xss-despues-navegador-local.png)
![Salida de demo.sh](../evidence/screenshots/01-xss-despues-terminal-local.png)

```text
[DESPUES] http://127.0.0.1:8092
  Diálogos alert() mostrados: ninguno
  Elementos inyectados por el script: 0
  Content-Security-Policy: default-src 'self'; script-src 'self'; ...
```

**Cómo se reduce el riesgo.** La API sigue devolviendo el texto tal cual (es la evidencia
de la oferta), pero la interfaz nunca lo interpreta como HTML, y la CSP actúa como segunda
barrera. La probabilidad de explotación baja de media a baja.

**Riesgo residual y lección.** El filtro del servidor (quitar etiquetas y luego decodificar)
no es una defensa: la protección real es codificar la salida en el lugar donde se pinta.
Cualquier uso futuro de `dangerouslySetInnerHTML` debe revisarse en code review.

## Misma prueba en K3s (OCI)

La prueba se repitió sin cambios contra el clúster K3s del laboratorio (imágenes de GHCR
fijadas por digest, acceso por `kubectl port-forward` en los puertos 9091 y 9092), con el
mismo resultado. Salida: `evidence/01-xss-k3s.txt`.

![01-xss-antes-navegador-k3s](../evidence/screenshots/01-xss-antes-navegador-k3s.png)
![01-xss-despues-navegador-k3s](../evidence/screenshots/01-xss-despues-navegador-k3s.png)
![01-xss-antes-terminal-k3s](../evidence/screenshots/01-xss-antes-terminal-k3s.png)
![01-xss-despues-terminal-k3s](../evidence/screenshots/01-xss-despues-terminal-k3s.png)
