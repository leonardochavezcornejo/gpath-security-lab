# Laboratorio de seguridad de GPath en K3s

Despliega en el clúster K3s de OCI (`rnz-prod`) la versión **vulnerable** (antes) y la
**parcheada** (después) de GPath. Las imágenes las publica en GHCR el workflow
`.github/workflows/lab-images.yml` de este repositorio y el clúster las descarga de ahí.

## Aislamiento: por qué no afecta a producción

| Medida | Dónde |
|---|---|
| Namespace propio `gpath-lab`, separado de `gpath` | `namespace.yaml` |
| Fuera de Argo CD: se aplica a mano y se borra con un comando | `kustomization.yaml` |
| Sin Ingress, NodePort ni LoadBalancer: no es accesible desde Internet | `quota.yaml` (0 LB/NodePort) |
| Acceso solo con `kubectl port-forward` a través del túnel SSH | este README |
| NetworkPolicy: nada entra desde fuera del namespace; los pods solo salen al propio namespace y al DNS. La SSRF no alcanza Internet, otras apps ni la metadata real de OCI | `network-policy.yaml` |
| ResourceQuota: máximo 6 pods, 1 CPU y 640 Mi de límite | `quota.yaml` |
| Imágenes construidas por CI desde las etiquetas `lab-before`/`lab-after` (trazables al commit) | workflow |
| Pod Security `restricted`, sin root, sistema de archivos de solo lectura | manifiestos |
| Token del panel en un Secret creado a mano; no se versiona | paso 3 |

## 1. Imágenes

El workflow **Imágenes del laboratorio** construye `gpath-lab-api` y `gpath-lab-web`
(`before` y `after`, amd64 + arm64) y las publica en GHCR. Los paquetes deben ser
**públicos** para que el clúster los descargue sin credenciales.

```bash
gh workflow run lab-images.yml   # o desde la pestaña Actions
```

## 2. Acceso al nodo

`OCI_VM` es el alias SSH del nodo K3s. Si se entra a través de la VM pública, en
`~/.ssh/config`:

```text
Host OCI_VM
  HostName 10.0.1.232
  User opc
  ProxyJump opc@<ip-publica-de-la-vm-puente>
```

## 3. Aplicar los manifiestos y crear el Secret

Desde la raíz de este repositorio:

```bash
kubectl kustomize k8s | ssh OCI_VM 'sudo /usr/local/bin/k3s kubectl apply -f -'
ssh OCI_VM 'sudo /usr/local/bin/k3s kubectl -n gpath-lab create secret generic gpath-lab-admin \
  --from-literal=token="$(openssl rand -hex 24)"'
ssh OCI_VM 'sudo /usr/local/bin/k3s kubectl -n gpath-lab rollout status deploy --timeout=120s'
```

`lab-after-api` espera al Secret antes de arrancar; eso es normal.

## 4. Comprobar el aislamiento (evidencia)

```bash
ssh OCI_VM 'sudo /usr/local/bin/k3s kubectl -n gpath-lab get pods,svc,ingress,networkpolicy,resourcequota'
ssh OCI_VM 'sudo /usr/local/bin/k3s kubectl -n argocd get application gpath-prod'
curl -s https://gpath.tech/api/release
```

Debe verse: sin Ingress en `gpath-lab`, `gpath-prod` en *Synced/Healthy* y la revisión
de producción sin cambios.

Prueba de contención de la SSRF: desde la API vulnerable, la metadata real de OCI no es
alcanzable gracias a la NetworkPolicy (defensa en profundidad):

```bash
ssh OCI_VM "sudo /usr/local/bin/k3s kubectl -n gpath-lab exec deploy/lab-before-api -- node -e \"fetch('http://169.254.169.254/opc/v2/instance/',{signal:AbortSignal.timeout(4000)}).then(r=>console.log('ALCANZABLE',r.status)).catch(e=>console.log('BLOQUEADO',e.cause?.code||e.name))\""
# Esperado: BLOQUEADO TimeoutError (o similar). Sin la cabecera de OCI tampoco devolvería datos.
```

## 5. Abrir la demo (port-forward + túnel SSH)

En una terminal (deja las tres conexiones abiertas):

```bash
ssh -L 8091:127.0.0.1:8091 -L 8092:127.0.0.1:8092 OCI_VM \
  'sudo /usr/local/bin/k3s kubectl -n gpath-lab port-forward svc/lab-before-web 8091:8080 &
   sudo /usr/local/bin/k3s kubectl -n gpath-lab port-forward svc/lab-after-web 8092:8080'
```

- Antes (vulnerable): http://127.0.0.1:8091
- Después (parcheada): http://127.0.0.1:8092

## 6. Ejecutar las pruebas y las capturas contra K3s

En otra terminal, desde la raíz de este repositorio:

```bash
export LAB_ADMIN_TOKEN=$(ssh OCI_VM 'sudo /usr/local/bin/k3s kubectl -n gpath-lab get secret gpath-lab-admin -o jsonpath={.data.token}' | base64 -d)
EVIDENCE_TAG=k3s bash security-lab/demo.sh
EVIDENCE_TAG=k3s node security-lab/capture.mjs
EVIDENCE_TAG=k3s node security-lab/capture.mjs rate-ui
ssh OCI_VM 'sudo /usr/local/bin/k3s kubectl -n gpath-lab logs deploy/lab-after-api --tail=40' > security-lab/evidence/logs-despues-k3s.txt
```

Los archivos quedan con el sufijo `-k3s` en `security-lab/evidence/`.

## 7. Eliminar el laboratorio

```bash
ssh OCI_VM 'sudo /usr/local/bin/k3s kubectl delete namespace gpath-lab'
```
