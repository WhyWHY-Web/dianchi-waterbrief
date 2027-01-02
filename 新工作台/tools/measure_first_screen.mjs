import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.JINSHA_PLAYWRIGHT_MODULE || 'playwright-core')
const root = fileURLToPath(new URL('../', import.meta.url))

const { values } = parseArgs({
  options: {
    site: { type: 'string' },
    url: { type: 'string' },
    chrome: { type: 'string' },
    'max-wire-kib': { type: 'string' },
  },
})

const mime = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
  '.bin': 'application/octet-stream',
  '.gz': 'application/gzip',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
}

async function freePort() {
  const s = createNetServer().listen(0, '127.0.0.1')
  await once(s, 'listening')
  const { port } = s.address()
  await new Promise((r) => s.close(r))
  return port
}

async function buildTempSite(scratch) {
  const port = await freePort()
  const origin = `http://127.0.0.1:${port}`
  const server = spawn(process.execPath, ['--experimental-strip-types', 'server/index.ts'], {
    cwd: root,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      JINSHA_WORKBENCH_PORT: String(port),
      JINSHA_LIVE_UPDATES: 'off',
      JINSHA_AGENT_MODEL: 'off',
      JINSHA_WORKBENCH_STATE: join(scratch, 'workflow.sqlite'),
      JINSHA_WORKBENCH_RUNTIME: join(scratch, 'runtime'),
    },
  })
  let log = ''
  server.stdout.on('data', (c) => (log += c))
  server.stderr.on('data', (c) => (log += c))
  await new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error('Temp server timeout: ' + log)), 20000)
    const check = () => {
      if (log.includes(origin)) {
        clearTimeout(timer)
        resolveReady()
      }
    }
    server.stdout.on('data', check)
    server.once('exit', (code) => {
      clearTimeout(timer)
      rejectReady(new Error('Temp server exited ' + code + ': ' + log))
    })
    check()
  })
  const outSite = join(scratch, 'site')
  try {
    const exp = spawnSync(
      process.execPath,
      ['scripts/export_web.mjs', '--dianchi', '--cloudbase', '--origin', origin, '--output', outSite],
      { cwd: root, encoding: 'utf8', env: { ...process.env } }
    )
    if (exp.status !== 0) throw new Error('export_web 失败: ' + (exp.stderr || exp.stdout))
  } finally {
    if (server.exitCode === null) server.kill()
  }
  return outSite
}

const scratch = await mkdtemp(join(tmpdir(), 'dianchi-perf-'))
const targetUrl = values.url ? values.url.trim() : null
let siteDir = null
let httpServer = null
let origin = null
try {
  if (targetUrl) {
    origin = new URL(targetUrl).origin
  } else {
    siteDir = values.site ? resolve(values.site) : await buildTempSite(scratch)
    httpServer = createServer(async (req, res) => {
      const path = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
      let file = resolve(siteDir, '.' + path)
      if (!file.startsWith(siteDir + sep) && file !== siteDir) return res.writeHead(403).end()
      if (!(await stat(file).catch(() => null))?.isFile()) {
        if (extname(file)) return res.writeHead(404).end()
        file = join(siteDir, 'index.html')
      }
      res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream')
      createReadStream(file).pipe(res)
    }).listen(0, '127.0.0.1')
    await once(httpServer, 'listening')
    origin = `http://127.0.0.1:${httpServer.address().port}`
  }
  const pageUrl = targetUrl || origin + '/'

  const chromeExe = values.chrome || process.env.JINSHA_CHROME
  const launchOpts = chromeExe
    ? { executablePath: chromeExe, headless: true, args: ['--disable-webgl', '--disable-webgl2'] }
    : { ...(process.platform === 'win32' && !process.env.CI ? { channel: 'chrome' } : {}), headless: true, args: ['--disable-webgl', '--disable-webgl2'] }

  const browser = await chromium.launch(launchOpts)
  try {
    // 1. Full empty-cache 1440x900 resource measurement
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    const responseHeaders = {}
    page.on('response', (resp) => {
      const u = resp.url()
      if (u.startsWith(origin)) {
        const p = new URL(u).pathname
        responseHeaders[p] = {
          status: resp.status(),
          contentEncoding: resp.headers()['content-encoding'] || null,
          contentType: resp.headers()['content-type'] || null,
        }
      }
    })
    await page.route(/^https?:/, (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
    await page.goto(pageUrl)
    await page.locator('#claim-review-title').waitFor()
    await page.getByLabel('待审原文').waitFor()
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(300)

    const resources = await page.evaluate(() => {
      const entries = performance.getEntriesByType('resource')
      return entries.map((e) => {
        const path = new URL(e.name).pathname
        let kind = 'other'
        if (/\.js(\?|$)/.test(path)) kind = 'js'
        else if (/\.css(\?|$)/.test(path)) kind = 'css'
        else if (/\.(webp|png|jpg|jpeg|svg)(\?|$)/.test(path)) kind = 'image'
        else if (/snapshot\/|\.json(\.gz)?(\?|$)/.test(path)) kind = 'data'
        return {
          path,
          kind,
          initiatorType: e.initiatorType,
          transferSize: e.transferSize,
          encodedBodySize: e.encodedBodySize,
          decodedBodySize: e.decodedBodySize,
        }
      })
    })
    for (const r of resources) {
      const hdr = responseHeaders[r.path]
      if (hdr) {
        r.contentEncoding = hdr.contentEncoding
        r.httpStatus = hdr.status
      }
      if (siteDir) {
        const diskPath = resolve(siteDir, '.' + r.path)
        try {
          const bytes = await readFile(diskPath)
          r.diskBytes = bytes.length
          r.gzipBytes = r.path.endsWith('.gz') || r.path.endsWith('.webp') ? bytes.length : gzipSync(bytes).length
        } catch {
          r.diskBytes = r.encodedBodySize
          r.gzipBytes = r.encodedBodySize
        }
      } else {
        r.diskBytes = r.decodedBodySize || r.encodedBodySize
        r.gzipBytes = r.transferSize > 0 ? r.transferSize : r.encodedBodySize
      }
    }
    const sum = (list, key) => list.reduce((a, b) => a + (b[key] || 0), 0)
    const byKind = {}
    for (const k of ['js', 'css', 'image', 'data', 'other']) {
      const list = resources.filter((r) => r.kind === k)
      byKind[k] = {
        count: list.length,
        encodedBytes: sum(list, 'encodedBodySize'),
        transferBytes: sum(list, 'transferSize'),
        gzipOrWireBytes: sum(list, 'gzipBytes'),
      }
    }

    const uncompressedTextAssets = targetUrl
      ? resources
          .filter((r) => /\.(js|mjs|css|html|svg|json)(\?|$)/i.test(r.path) && !r.path.endsWith('.json.gz') && !r.contentEncoding)
          .map((r) => ({ path: r.path, encodedBodySize: r.encodedBodySize, decodedBodySize: r.decodedBodySize }))
      : []

    // 2. Verify Hero renders cleanly even when snapshot data is blocked/slow
    const noDataCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
    const noDataPage = await noDataCtx.newPage()
    noDataPage.setDefaultTimeout(15000)
    await noDataPage.route(/^https?:/, (r) => {
      const u = new URL(r.request().url())
      if (u.origin !== origin || u.pathname.includes('/snapshot/')) return r.abort()
      return r.continue()
    })
    await noDataPage.goto(pageUrl)
    await noDataPage.locator('#claim-review-title').waitFor()
    await noDataPage.locator('.dc-home-copy').waitFor()
    const heroWithoutData = await noDataPage.locator('.dc-home-copy').innerText()
    assert.ok(heroWithoutData.includes('这句话，能写进简报吗？') && heroWithoutData.includes('核对滇池水华简报的数字、地点和月份'))
    await noDataCtx.close()

    const totalWireBytes = sum(resources, 'gzipBytes')
    const maxWireKib = values['max-wire-kib'] ? Number(values['max-wire-kib']) : null
    console.log(
      JSON.stringify(
        {
          target: targetUrl || 'local-site',
          totalCount: resources.length,
          totalEncodedBytes: sum(resources, 'encodedBodySize'),
          totalTransferBytes: sum(resources, 'transferSize'),
          totalGzipOrWireBytes: totalWireBytes,
          totalWireKiB: Number((totalWireBytes / 1024).toFixed(1)),
          heroIndependentOfSnapshot: true,
          ...(targetUrl ? { uncompressedTextAssets } : {}),
          byKind,
          topResources: [...resources].sort((a, b) => (b.gzipBytes || b.encodedBodySize) - (a.gzipBytes || a.encodedBodySize)).slice(0, 12),
        },
        null,
        2
      )
    )
    if (maxWireKib && Number.isFinite(maxWireKib)) {
      assert.ok(
        totalWireBytes <= maxWireKib * 1024,
        `首屏总传输 ${(totalWireBytes / 1024).toFixed(1)} KiB 超过阈值 ${maxWireKib} KiB`
      )
    }
    await context.close()
  } finally {
    await browser.close()
    if (httpServer) httpServer.close()
  }
} finally {
  await rm(scratch, { recursive: true, force: true }).catch(() => {})
}
