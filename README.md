# GPath Security Lab

Laboratorio académico del curso **Seguridad de Sistemas (2026-2) — Universidad de Lima**.
Tema 7: diseño, implementación y evaluación de controles de seguridad para una aplicación
web desplegada en la nube (Oracle Cloud Infrastructure).

El caso de estudio es [GPath](GPATH.md), una aplicación que analiza ofertas laborales.
Sobre su código real se reproducen **cinco vulnerabilidades** y se demuestra el
**antes y el después** de cada control.

> ⚠️ **Advertencia.** La etiqueta `lab-before` y las imágenes `gpath-lab-*:before` son
> **vulnerables a propósito**. Solo deben ejecutarse en `127.0.0.1` o en el namespace
> aislado de `k8s/`. Nunca las expongas a Internet. Todos los «secretos» son ficticios.

| # | Vulnerabilidad | Control | Documento |
|---|---|---|---|
| 1 | Cross-Site Scripting (XSS) | Codificación de salida + CSP | [01-xss](security-lab/docs/01-xss.md) |
| 2 | Path Traversal | Lista blanca + directorio raíz | [02-path-traversal](security-lab/docs/02-path-traversal.md) |
| 3 | Broken Access Control | Autorización en el backend | [03-broken-access-control](security-lab/docs/03-broken-access-control.md) |
| 4 | Falta de rate limiting | Límite por cliente, global y concurrente | [04-rate-limiting](security-lab/docs/04-rate-limiting.md) |
| 5 | SSRF | Solo HTTPS a IPs públicas + segmentación de red | [05-ssrf](security-lab/docs/05-ssrf.md) |

## Estructura

- `lab-before` → `parche 1/5 … 5/5` → `lab-after`: un commit por control (`git log --oneline lab-before~1..lab-after`).
- [`security-lab/`](security-lab/README.md): compose antes/después, `demo.sh`, capturas, documentación y evidencias.
- [`k8s/`](k8s/README.md): despliegue aislado en K3s (namespace `gpath-lab`, sin Ingress, NetworkPolicy).
- `.github/workflows/lab-images.yml`: publica las imágenes en GHCR (amd64 + arm64).

## Inicio rápido (local)

```bash
npm ci
bash security-lab/build.sh
docker compose -f security-lab/compose.yaml up -d
bash security-lab/demo.sh
```

Antes: http://127.0.0.1:8091 · Después: http://127.0.0.1:8092
