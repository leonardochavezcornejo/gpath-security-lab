// Genera las capturas del laboratorio en security-lab/evidence/screenshots/:
//   - navegador: la interfaz real de GPath antes (8091) y después (8092)
//   - terminal: la salida real de demo.sh (evidence/*.txt), separada en ANTES y DESPUÉS
//   - código: el fragmento vulnerable (lab-before) y el diff de cada parche
//
// Uso (desde la raíz del repositorio, con el laboratorio levantado):
//   node security-lab/capture.mjs            # todo
//   node security-lab/capture.mjs ui         # solo navegador
//   node security-lab/capture.mjs terminal   # solo salidas de demo.sh
//   node security-lab/capture.mjs code       # solo código y parches
//   node security-lab/capture.mjs rate-ui    # 429 en la interfaz (gasta el cupo del minuto)
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const lab = new URL('./', import.meta.url)
const shots = new URL('evidence/screenshots/', lab)
const BEFORE = process.env.BEFORE || 'http://127.0.0.1:8091'
const AFTER = process.env.AFTER || 'http://127.0.0.1:8092'
const TAG = process.env.EVIDENCE_TAG || 'local'
const only = process.argv[2] || 'all'
const shot = (name) => fileURLToPath(new URL(name, shots))

const vulnerabilities = [
  {
    n: 1,
    id: 'xss',
    title: 'XSS',
    snippets: [
      { file: 'src/App.tsx', marker: 'VULNERABLE (XSS)', before: 6, after: 2 },
      { file: 'nginx.conf', marker: 'VULNERABLE (XSS)', before: 4, after: 1 },
    ],
  },
  {
    n: 2,
    id: 'path-traversal',
    title: 'Path Traversal',
    snippets: [{ file: 'server/app.mjs', marker: 'VULNERABLE (Path Traversal)', before: 3, after: 6 }],
  },
  {
    n: 3,
    id: 'broken-access-control',
    title: 'Broken Access Control',
    snippets: [
      { file: 'server/app.mjs', marker: 'VULNERABLE (Broken Access Control)', before: 1, after: 3 },
    ],
  },
  {
    n: 4,
    id: 'rate-limiting',
    title: 'Falta de rate limiting',
    snippets: [
      { file: 'server/index.mjs', marker: 'VULNERABLE (sin rate limiting)', before: 4, after: 4 },
    ],
  },
  {
    n: 5,
    id: 'ssrf',
    title: 'SSRF',
    snippets: [
      { file: 'server/public-offer.mjs', marker: 'VULNERABLE (SSRF): solo', before: 6, after: 5 },
      { file: 'server/public-offer.mjs', marker: 'VULNERABLE (SSRF): no', before: 7, after: 6 },
    ],
  },
]

const git = (...args) =>
  execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' })
const escape = (value) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const style = `
  body { margin: 0; background: #0d1117; font: 14px/1.5 Consolas, 'Cascadia Mono', monospace; }
  .frame { width: 1180px; padding: 0 0 18px; }
  .bar { background: #1f2630; color: #c9d1d9; padding: 10px 18px; font-family: Segoe UI, sans-serif;
         font-size: 15px; display: flex; gap: 12px; align-items: center; }
  .dot { width: 12px; height: 12px; border-radius: 50%; display: inline-block; }
  .tag { padding: 2px 10px; border-radius: 4px; font-weight: 700; color: #fff; }
  .antes { background: #b42318; } .despues { background: #1a7f37; } .codigo { background: #6e40c9; }
  pre { margin: 0; padding: 14px 18px 0; color: #c9d1d9; white-space: pre-wrap; word-break: break-all; }
  .cmd { color: #79c0ff; } .http { color: #f2cc60; font-weight: 700; }
  .add { color: #7ee787; background: #12261e; display: inline-block; width: 100%; }
  .del { color: #ffa198; background: #2d1214; display: inline-block; width: 100%; }
  .hunk { color: #d2a8ff; display: inline-block; width: 100%; } .meta { color: #8b949e; display: inline-block; width: 100%; }
  .vuln { color: #ffa198; font-weight: 700; } .ln { color: #6e7681; user-select: none; }
  h3 { margin: 14px 18px 0; color: #e6edf3; font: 600 14px Segoe UI, sans-serif; }`

async function render(browser, name, { label, kind, body }) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 400 }, deviceScaleFactor: 1.5 })
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${style}</style>
    <div class="frame"><div class="bar">
      <span class="dot" style="background:#ff5f56"></span><span class="dot" style="background:#ffbd2e"></span>
      <span class="dot" style="background:#27c93f"></span>
      <span class="tag ${kind}">${kind === 'despues' ? 'DESPUÉS' : kind.toUpperCase()}</span>
      <span>${escape(label)}</span></div>${body}</div>`)
  await page.locator('.frame').screenshot({ path: shot(name) })
  await page.close()
  console.log(`  ✓ ${name}`)
}

function terminalHtml(text) {
  return `<pre>${text
    .split('\n')
    .map((line) => {
      const safe = escape(line)
      if (line.startsWith('$ ')) return `<span class="cmd">${safe}</span>`
      if (line.startsWith('=> ')) return `<span class="http">${safe}</span>`
      return safe
    })
    .join('\n')}</pre>`
}

async function terminal(browser) {
  for (const v of vulnerabilities) {
    const file = new URL(`evidence/0${v.n}-${v.id}-${TAG}.txt`, lab)
    if (!existsSync(file)) {
      console.log(`  · falta ${file.pathname}; ejecuta primero demo.sh ${v.n}`)
      continue
    }
    const text = (await readFile(file, 'utf8')).replace(/\r/g, '')
    const date = text.match(/^Fecha: (.*)$/m)?.[1] || ''
    const parts = text.split(/─{20,}\n\[(ANTES|DESPUES)\] (\S+)\n─{20,}\n/)
    for (let i = 1; i < parts.length; i += 3) {
      const side = parts[i]
      const body = parts[i + 2].replace(/\nGuardado en[\s\S]*$/, '').trimEnd()
      await render(browser, `0${v.n}-${v.id}-${side.toLowerCase()}-terminal-${TAG}.png`, {
        kind: side.toLowerCase(),
        label: `Prueba ${v.n} · ${v.title} · ${parts[i + 1]} · salida real de demo.sh · ${date}`,
        body: terminalHtml(body),
      })
    }
  }
}

// Evidencia de infraestructura y logs: un archivo de texto → una captura.
async function extras(browser) {
  const items = [
    ['infra', 'Clúster K3s: nodo, recursos del laboratorio, imágenes y aislamiento de red', 'codigo'],
    ['logs-despues', 'Logs de la API parcheada: intentos bloqueados', 'despues'],
    ['logs-antes', 'Logs de la API vulnerable: todo responde 200', 'antes'],
  ]
  for (const [name, label, kind] of items) {
    const file = new URL(`evidence/${name}-${TAG}.txt`, lab)
    if (!existsSync(file)) continue
    const text = (await readFile(file, 'utf8')).replace(/\r/g, '').trimEnd()
    await render(browser, `00-${name}-${TAG}.png`, {
      kind,
      label: `${label} · ${TAG}`,
      body: terminalHtml(text),
    })
  }
}

function snippetHtml({ file, marker, before, after }) {
  const lines = git('show', `lab-before:${file}`).split('\n')
  const index = lines.findIndex((line) => line.includes(marker))
  if (index < 0) throw new Error(`No se encontró "${marker}" en ${file}`)
  const start = Math.max(0, index - before)
  const rows = lines.slice(start, index + after + 1).map((line, offset) => {
    const number = String(start + offset + 1).padStart(4)
    const safe = escape(line)
    const marked = /VULNERABLE/.test(line) ? `<span class="vuln">${safe}</span>` : safe
    return `<span class="ln">${number}  </span>${marked}`
  })
  return `<h3>${escape(file)} (etiqueta lab-before)</h3><pre>${rows.join('\n')}</pre>`
}

function diffHtml(diff) {
  const rows = diff.split('\n').map((line) => {
    const safe = escape(line)
    if (/^(diff --git|index |--- |\+\+\+ )/.test(line)) return `<span class="meta">${safe}</span>`
    if (line.startsWith('@@')) return `<span class="hunk">${safe}</span>`
    if (line.startsWith('+')) return `<span class="add">${safe}</span>`
    if (line.startsWith('-')) return `<span class="del">${safe}</span>`
    return safe
  })
  return `<pre>${rows.join('\n')}</pre>`
}

async function code(browser) {
  for (const v of vulnerabilities) {
    await render(browser, `0${v.n}-${v.id}-codigo-vulnerable.png`, {
      kind: 'antes',
      label: `Prueba ${v.n} · ${v.title} · código vulnerable`,
      body: v.snippets.map(snippetHtml).join(''),
    })
    const commit = git('log', 'lab-before..lab-after', '--format=%h', `--grep=parche ${v.n}/5`).trim()
    const subject = git('log', '-1', '--format=%s', commit).trim()
    const diff = git('show', commit, '--format=', '-U2').trim()
    await render(browser, `0${v.n}-${v.id}-parche.png`, {
      kind: 'codigo',
      label: `${commit} · ${subject}`,
      body: diffHtml(diff),
    })
  }
}

async function analyzeInUi(page, base, text) {
  await page.goto(base)
  await page.getByRole('button', { name: '¿No abre? Pega la descripción.' }).click()
  await page.locator('#offer-description').fill(text)
  await page.getByRole('button', { name: 'Ver mi ruta' }).click()
}

async function ui(browser) {
  const payload = (await readFile(new URL('payloads/xss-descripcion.txt', lab), 'utf8')).trim()
  const notes = [`Prueba 1: XSS en el navegador (${new Date().toISOString()})`, `Payload: ${payload}`]
  for (const [side, base] of [
    ['antes', BEFORE],
    ['despues', AFTER],
  ]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5 })
    const dialogs = []
    const console_ = []
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message())
      await dialog.accept()
    })
    page.on('console', (message) => console_.push(`${message.type()}: ${message.text()}`))
    await analyzeInUi(page, base, payload)
    const alerts = page.locator('.alerts')
    await alerts.waitFor({ timeout: 20_000 })
    await page.waitForTimeout(800)
    await alerts.scrollIntoViewIfNeeded()
    await alerts.screenshot({ path: shot(`01-xss-${side}-navegador-${TAG}.png`) })
    await page.screenshot({ path: shot(`01-xss-${side}-pagina-${TAG}.png`) })
    const executed = await page.locator('.alerts strong', { hasText: '[XSS ejecutado' }).count()
    const csp = (await page.request.head(base)).headers()['content-security-policy'] || '(ninguna)'
    notes.push(
      '',
      `[${side.toUpperCase()}] ${base}`,
      `  Diálogos alert() mostrados: ${dialogs.length ? dialogs.map((d) => `"${d}"`).join(', ') : 'ninguno'}`,
      `  Elementos inyectados por el script: ${executed}`,
      `  Content-Security-Policy: ${csp}`,
      `  Mensajes de consola: ${console_.length ? console_.join(' | ') : 'ninguno'}`,
    )
    console.log(`  ✓ 01-xss-${side}-navegador-${TAG}.png (alert: ${dialogs.length})`)
    await page.close()
  }
  await writeFile(new URL(`evidence/01-xss-navegador-${TAG}.txt`, lab), `${notes.join('\n')}\n`)
}

async function rateUi(browser) {
  const description = JSON.parse(await readFile(new URL('payloads/analyze.json', lab), 'utf8'))
  for (const [side, base] of [
    ['antes', BEFORE],
    ['despues', AFTER],
  ]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5 })
    for (let i = 0; i < 12; i++) await page.request.post(`${base}/api/analyze`, { data: description })
    await analyzeInUi(page, base, description.description)
    const outcome = page.locator('.form-error, .route-title')
    await outcome.first().waitFor({ timeout: 20_000 })
    await page.screenshot({ path: shot(`04-rate-limiting-${side}-navegador-${TAG}.png`) })
    console.log(`  ✓ 04-rate-limiting-${side}-navegador-${TAG}.png`)
    await page.close()
  }
}

await mkdir(shots, { recursive: true })
const browser = await chromium.launch()
try {
  if (only === 'all' || only === 'code') await code(browser)
  if (only === 'all' || only === 'terminal') await terminal(browser)
  if (only === 'all' || only === 'terminal') await extras(browser)
  if (only === 'all' || only === 'ui') await ui(browser)
  if (only === 'rate-ui') await rateUi(browser)
} finally {
  await browser.close()
}
