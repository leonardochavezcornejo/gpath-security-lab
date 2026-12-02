import { createServer } from 'node:http'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseRelease } from '../shared/release.mjs'
import { AnalysisInputError, createOfferAnalyzer, parseAnalysisRequest } from './analyzer.mjs'
import { createAnalysisLimits } from './rate-limit.mjs'

const maxAnalysisRequestBytes = 48_000

// LABORATORIO: ofertas de ejemplo que la interfaz puede cargar para probar el analizador.
const samplesDir = fileURLToPath(new URL('./lab/samples/', import.meta.url))

// Compara en tiempo constante para no filtrar el token por diferencias de tiempo.
function sameSecret(received, expected) {
  const digest = (value) => createHash('sha256').update(String(value)).digest()
  return timingSafeEqual(digest(received), digest(expected))
}

// LABORATORIO: datos simulados de un panel administrativo. No son datos reales.
function labAdminStats(startedAt) {
  return {
    panel: 'Administración de GPath (simulado)',
    analysesToday: 1287,
    blockedRequestsToday: 42,
    activeReplicas: 2,
    maintenanceMode: false,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    operators: ['operador-1@lab.invalid', 'operador-2@lab.invalid'],
    internalNote: 'Datos ficticios del laboratorio de seguridad.',
  }
}

function readAnalysisBody(req) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || ''
    if (!/^application\/json(?:;|$)/i.test(contentType)) {
      req.resume()
      return reject(
        new AnalysisInputError('El análisis debe enviarse como JSON.', {
          status: 415,
          code: 'unsupported_content_type',
        }),
      )
    }
    const declaredLength = Number(req.headers['content-length'])
    if (Number.isFinite(declaredLength) && declaredLength > maxAnalysisRequestBytes) {
      req.resume()
      return reject(
        new AnalysisInputError('La información enviada es demasiado extensa.', {
          status: 413,
          code: 'request_too_large',
        }),
      )
    }
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk) => {
      if (tooLarge) return
      size += chunk.length
      if (size > maxAnalysisRequestBytes) {
        tooLarge = true
        return reject(
          new AnalysisInputError('La información enviada es demasiado extensa.', {
            status: 413,
            code: 'request_too_large',
          }),
        )
      }
      chunks.push(chunk)
    })
    req.on('error', () =>
      reject(new AnalysisInputError('No pudimos leer los datos del análisis.', { code: 'request_read_failed' })),
    )
    req.on('end', () => {
      if (tooLarge) return
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new AnalysisInputError('El análisis debe enviarse como JSON válido.', { code: 'invalid_json' }))
      }
    })
  })
}

export function createApi({
  release: metadata,
  environment = 'local',
  analyzer = createOfferAnalyzer(),
  limits = createAnalysisLimits(),
  log = () => {},
  labAdminToken = '',
}) {
  const release = parseRelease(metadata)
  if (!['local', 'container', 'k3s'].includes(environment))
    throw new Error('Invalid runtime environment')
  const startedAt = Date.now()
  return createServer(
    { requestTimeout: 60_000, headersTimeout: 10_000, maxHeaderSize: 8192 },
    async (req, res) => {
      const requestId = randomUUID()
      const start = performance.now()
      const send = (status, payload, { headers = {}, logFields = {} } = {}) => {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Request-Id': requestId,
          'X-GPath-Revision': release.revision,
          ...headers,
        })
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify(payload))
        log({ requestId, status, durationMs: Math.round(performance.now() - start), ...logFields })
      }
      let path
      let query
      try {
        const requestUrl = new URL(req.url, 'http://localhost')
        path = requestUrl.pathname
        query = requestUrl.searchParams
      } catch {
        return send(400, { error: 'Invalid path' })
      }
      if (req.method === 'POST' && path === '/api/analyze') {
        // Admission runs before the body is read or any offer is fetched.
        const admission = limits.admit(req)
        if (!admission.allowed) {
          req.resume()
          return send(
            admission.status,
            { error: admission.message },
            {
              headers: { 'Retry-After': String(admission.retryAfterSeconds) },
              logFields: { limited: admission.reason },
            },
          )
        }
        try {
          const request = parseAnalysisRequest(await readAnalysisBody(req))
          return send(200, await analyzer.analyze(request))
        } catch (error) {
          if (error instanceof AnalysisInputError)
            return send(error.status, { error: error.message })
          if (error?.name === 'OfferReadError')
            return send(error.status || 422, { error: error.message })
          return send(503, {
            error: 'No se pudo completar el análisis. Prueba con el texto de la oferta.',
          })
        } finally {
          admission.release()
        }
      }
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.setHeader('Allow', 'GET, HEAD, POST')
        return send(405, { error: 'Method not allowed' })
      }
      try {
        switch (path) {
          case '/healthz':
          case '/readyz':
            return send(200, { status: 'ok' })
          case '/api/release':
            return send(200, { release, environment })
          case '/api/probe':
            return send(200, {
              requestId,
              receivedAt: new Date().toISOString(),
              service: 'gpath-api',
              environment,
              revision: release.revision,
              uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
            })
          case '/api/lab/samples': {
            const file = query.get('file')
            if (!file) return send(200, { samples: await readdir(samplesDir) })
            // PARCHE (Path Traversal): 1) lista blanca del formato del nombre, sin "/", "\" ni
            // "..". 2) la ruta resuelta debe quedar dentro del directorio raíz autorizado.
            const target = resolve(samplesDir, file)
            if (!/^[a-z0-9-]+\.txt$/.test(file) || !target.startsWith(samplesDir)) {
              log({ requestId, event: 'path_traversal_blocked' })
              return send(400, { error: 'Nombre de archivo no permitido' })
            }
            const content = await readFile(target, 'utf8').catch(() => null)
            if (content === null) return send(404, { error: 'Archivo no encontrado' })
            return send(200, { file, content })
          }
          case '/api/lab/admin/stats': {
            // PARCHE (Broken Access Control): el backend exige un token de administración.
            // Sin token → 401; token incorrecto o servidor sin token configurado → 403.
            const auth = req.headers.authorization || ''
            if (!auth.startsWith('Bearer ')) {
              log({ requestId, event: 'admin_access_denied', reason: 'missing_token' })
              return send(401, { error: 'Se requiere autenticación' }, {
                headers: { 'WWW-Authenticate': 'Bearer' },
              })
            }
            if (!labAdminToken || !sameSecret(auth.slice(7), labAdminToken)) {
              log({ requestId, event: 'admin_access_denied', reason: 'invalid_token' })
              return send(403, { error: 'No tienes permiso para ver este panel' })
            }
            return send(200, labAdminStats(startedAt))
          }
          default:
            return send(404, { error: 'Route not found' })
        }
      } catch {
        return send(500, { error: 'Request failed', requestId })
      }
    },
  )
}
