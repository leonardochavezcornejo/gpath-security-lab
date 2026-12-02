// Pruebas de regresión del laboratorio de seguridad: fallan con la versión
// vulnerable (etiqueta lab-before) y pasan con los parches (lab-after).
import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createApi } from '../server/app.mjs'
import { createAnalysisLimits } from '../server/rate-limit.mjs'
import { parseAnalysisRequest } from '../server/analyzer.mjs'

const release = {
  schemaVersion: 1,
  version: '0.2.0',
  revision: 'b'.repeat(40),
  builtAt: '2026-12-01T00:00:00.000Z',
  dirty: false,
  runId: null,
}

async function lab(t, options = {}) {
  const server = createApi({ release, labAdminToken: 'token-de-prueba', ...options })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      }),
  )
  return `http://127.0.0.1:${server.address().port}`
}

test('Path Traversal: no permite salir del directorio de ejemplos', async (t) => {
  const url = await lab(t)
  const allowed = await fetch(`${url}/api/lab/samples?file=analista-datos-junior.txt`)
  assert.equal(allowed.status, 200)
  for (const file of ['../secret-flag.txt', '..%2Fsecret-flag.txt', '/etc/passwd', '..\\x.txt']) {
    const response = await fetch(`${url}/api/lab/samples?file=${encodeURIComponent(file)}`)
    assert.equal(response.status, 400, file)
    assert.doesNotMatch(await response.text(), /FLAG\{/)
  }
})

test('Broken Access Control: el panel exige un token válido', async (t) => {
  const url = await lab(t)
  const path = `${url}/api/lab/admin/stats`
  assert.equal((await fetch(path)).status, 401)
  assert.equal(
    (await fetch(path, { headers: { Authorization: 'Bearer incorrecto' } })).status,
    403,
  )
  const ok = await fetch(path, { headers: { Authorization: 'Bearer token-de-prueba' } })
  assert.equal(ok.status, 200)
})

test('Broken Access Control: sin token configurado, el panel falla cerrado', async (t) => {
  const url = await lab(t, { labAdminToken: '' })
  const response = await fetch(`${url}/api/lab/admin/stats`, {
    headers: { Authorization: 'Bearer cualquiera' },
  })
  assert.equal(response.status, 403)
})

test('Rate limiting: la solicitud 11 del mismo cliente recibe 429', async (t) => {
  const url = await lab(t, {
    limits: createAnalysisLimits({ perClient: 10 }),
    analyzer: { analyze: async () => ({ ok: true }) },
  })
  const statuses = []
  for (let i = 0; i < 12; i++) {
    const response = await fetch(`${url}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    statuses.push(response.status)
  }
  assert.deepEqual(statuses.slice(10), [429, 429])
})

test('SSRF: rechaza URLs internas antes de hacer cualquier solicitud', () => {
  for (const url of [
    'http://lab-internal:8080/latest/meta-data/',
    'http://169.254.169.254/opc/v2/instance/',
    'https://127.0.0.1/',
    'https://localhost/',
  ]) {
    assert.throws(
      () =>
        parseAnalysisRequest({
          targetRole: 'other',
          profile: { level: 'junior', skills: [] },
          url,
        }),
      /HTTPS público/,
      url,
    )
  }
})
