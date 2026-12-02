# Laboratorio de seguridad de GPath en K3s

Despliega en un clúster K3s propio del laboratorio (una VM ARM de OCI, instalado desde cero
con `k8s/cluster/`, independiente de cualquier clúster de producción) la versión **vulnerable** (antes) y la
**parcheada** (después) de GPath. Las imágenes las publica en GHCR el workflow
`.github/workflows/lab-images.yml` de este repositorio y el clúster las descarga de ahí.

## Aislamiento: por qué no afecta a producción

| Medida | Dónde |
|---|---|
| Namespace propio `gpath-lab`, separado de `gpath` | `namespace.yaml` |
| Clúster propio del laboratorio, separado de producción | `cluster/` |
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

## 2. Crear el clúster (una sola vez)

`LAB_VM` es el alias SSH de la VM del laboratorio. En `~/.ssh/config`:

```text
Host LAB_VM
  HostName <IP_PUBLICA_DE_LA_VM>
  User opc
  IdentityFile ~/.ssh/<llave>.key
```

```bash
scp -r k8s/cluster LAB_VM:~/gpath-lab-k3s
ssh LAB_VM 'sudo bash ~/gpath-lab-k3s/install-k3s.sh'
```

K3s v1.36.4 de un nodo, con SELinux, Secrets cifrados y **sin Traefik ni balanceador**:
no abre los puertos 80/443 y el API (6443) queda cerrado hacia Internet por firewalld.
La NetworkPolicy la aplica el controlador integrado de K3s.

## 3. Aplicar los manifiestos y crear el Secret

Desde la raíz de este repositorio:

```bash
kubectl kustomize k8s | ssh LAB_VM 'sudo /usr/local/bin/k3s kubectl apply -f -'
ssh LAB_VM 'sudo /usr/local/bin/k3s kubectl -n gpath-lab create secret generic gpath-lab-admin \
  --from-literal=token="$(openssl rand -hex 24)"'
ssh LAB_VM 'sudo /usr/local/bin/k3s kubectl -n gpath-lab rollout status deploy --timeout=120s'
```

`lab-after-api` espera al Secret antes de arrancar; eso es normal.

## 4. Comprobar el aislamiento (evidencia)

```bash
ssh LAB_VM 'sudo /usr/local/bin/k3s kubectl -n gpath-lab get pods,svc,ingress,networkpolicy,resourcequota'
curl -sk --max-time 5 https://<IP_PUBLICA_DE_LA_VM>:6443 || echo "API de Kubernetes no accesible desde Internet"
```

Debe verse: sin Ingress en `gpath-lab` y el API de Kubernetes cerrado desde fuera.

Prueba de contención de la SSRF: desde la API vulnerable, la metadata real de OCI no es
alcanzable gracias a la NetworkPolicy (defensa en profundidad):

```bash
ssh LAB_VM "sudo /usr/local/bin/k3s kubectl -n gpath-lab exec deploy/lab-before-api -- node -e \"fetch('http://169.254.169.254/opc/v2/instance/',{signal:AbortSignal.timeout(4000)}).then(r=>console.log('ALCANZABLE',r.status)).catch(e=>console.log('BLOQUEADO',e.cause?.code||e.name))\""
# Esperado: BLOQUEADO TimeoutError (o similar). Sin la cabecera de OCI tampoco devolvería datos.
```

## 5. Abrir la demo (port-forward + túnel SSH)

En una terminal (deja las tres conexiones abiertas):

```bash
ssh -L 8091:127.0.0.1:8091 -L 8092:127.0.0.1:8092 LAB_VM \
  'sudo /usr/local/bin/k3s kubectl -n gpath-lab port-forward svc/lab-before-web 8091:8080 &
   sudo /usr/local/bin/k3s kubectl -n gpath-lab port-forward svc/lab-after-web 8092:8080'
```

- Antes (vulnerable): http://127.0.0.1:8091
- Después (parcheada): http://127.0.0.1:8092

## 6. Ejecutar las pruebas y las capturas contra K3s

En otra terminal, desde la raíz de este repositorio:

```bash
export LAB_ADMIN_TOKEN=$(ssh LAB_VM 'sudo /usr/local/bin/k3s kubectl -n gpath-lab get secret gpath-lab-admin -o jsonpath={.data.token}' | base64 -d)
EVIDENCE_TAG=k3s bash security-lab/demo.sh
EVIDENCE_TAG=k3s node security-lab/capture.mjs
EVIDENCE_TAG=k3s node security-lab/capture.mjs rate-ui
ssh LAB_VM 'sudo /usr/local/bin/k3s kubectl -n gpath-lab logs deploy/lab-after-api --tail=40' > security-lab/evidence/logs-despues-k3s.txt
```

Los archivos quedan con el sufijo `-k3s` en `security-lab/evidence/`.

## 7. Eliminar el laboratorio

```bash
ssh LAB_VM 'sudo /usr/local/bin/k3s kubectl delete namespace gpath-lab'
```
