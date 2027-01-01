import assert from 'node:assert/strict'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, resolve, sep } from 'node:path'
import { APP_VERSION } from '../src/version.ts'

const require = createRequire(import.meta.url)
const pw = require(process.env.JINSHA_PLAYWRIGHT_MODULE || 'playwright-core')

const siteDir = resolve(process.env.DIANCHI_SITE || '')
if (!process.env.DIANCHI_SITE) {
  throw new Error('请通过 DIANCHI_SITE 指定导出的公开站目录')
}

const release = JSON.parse(await readFile(join(siteDir, 'RELEASE.json'), 'utf8'))
assert.match(release.gitCommit, /^[a-f0-9]{40}$/)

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

const server = createServer(async (req, res) => {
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

await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const viewports = [
  [360, 800],
  [390, 844],
  [768, 1024],
  [1440, 900],
  [1920, 1080],
]
const engines = ['chromium', 'firefox', 'webkit']
const matrix = {}

try {
  for (const engine of engines) {
    const launchOpts =
      engine === 'chromium' && process.env.JINSHA_CHROME
        ? { executablePath: process.env.JINSHA_CHROME, headless: true, args: ['--disable-webgl', '--disable-webgl2'] }
        : { headless: true }
    const browser = await pw[engine].launch(launchOpts)
    matrix[engine] = {}
    try {
      for (const [width, height] of viewports) {
        const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true })
        const page = await context.newPage()
        page.setDefaultTimeout(20000)
        const errors = []
        page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
        page.on('console', (m) => {
          if (m.type() === 'error') errors.push('console: ' + m.text())
        })
        await page.route(/^https?:/, (r) => {
          const u = new URL(r.request().url())
          return u.origin === origin ? r.continue() : r.abort()
        })

        await page.goto(origin + '/')
        await page.locator('#hero-title').waitFor()
        await page.getByLabel('待审原文').waitFor()
        const bodyText = await page.locator('body').innerText()
        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
        assert.equal(scrollWidth, width, `${engine} ${width}x${height} 横向溢出: ${scrollWidth} > ${width}`)
        assert.ok(bodyText.includes('这句话，能写进简报吗？'), `${engine} ${width}x${height} 缺少主标题说明`)
        assert.ok(bodyText.includes(APP_VERSION), `${engine} ${width}x${height} 页脚缺少 ${APP_VERSION}`)

        const record = { scrollWidth, pageErrors: errors.length }

        if (width === 1440) {
          // 1. 3D fallback / chart view
          await page.goto(origin + '/?pane=years')
          await page.waitForFunction(() => document.querySelectorAll('.dc-trends > section.dc-paper svg').length === 4)
          await page.waitForLoadState('networkidle')
          assert.equal(await page.getByRole('alert').count(), 0, `${engine} 三维历年页触发 alert`)
          record.yearsOk = true

          // 2. Delivery exports (while demo=1 public demo state is active)
          await page.goto(origin + '/?scene=methods&demo=1')
          await page.getByText('下载待签发交接包', { exact: true }).waitFor()
          page.once('dialog', (d) => d.accept())
          await page.getByRole('button', { name: '确认签发' }).click()
          await page.waitForSelector('button:has-text("下载签发版交接包")')
          const downloads = []
          for (const btn of ['一页简报 PDF', '下载签发版交接包', /整批台账 XLSX/]) {
            const [dl] = await Promise.all([
              page.waitForEvent('download'),
              page.getByRole('button', { name: btn }).click(),
            ])
            downloads.push(dl.suggestedFilename())
          }
          record.downloads = downloads

          // 3. AI example deep link in an isolated context (matches fresh visitor landing on ?demo=ai)
          const aiCtx = await browser.newContext({ viewport: { width, height } })
          const aiPage = await aiCtx.newPage()
          aiPage.setDefaultTimeout(20000)
          aiPage.on('pageerror', (e) => errors.push('ai pageerror: ' + e.message))
          await aiPage.route(/^https?:/, (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
          await aiPage.goto(origin + '/?demo=ai')
          await aiPage.locator('.claim-send-confirm').waitFor()
          await aiPage.locator('.claim-ai-replay').waitFor()
          assert.equal(await aiPage.getByRole('dialog').count(), 0, `${engine} ?demo=ai 不应弹窗遮挡`)
          record.aiDemoOk = true
          await aiCtx.close()
        }

        assert.deepEqual(errors, [], `${engine} ${width}x${height} 报错: ${errors.join('; ')}`)
        matrix[engine][`${width}x${height}`] = record
        await context.close()
      }
    } finally {
      await browser.close()
    }
  }
  console.log('verify_cross_browser 通过:', JSON.stringify({ gitCommit: release.gitCommit, matrix }))
} finally {
  server.close()
}
