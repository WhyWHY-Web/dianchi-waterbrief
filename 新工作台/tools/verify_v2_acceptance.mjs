import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.JINSHA_PLAYWRIGHT_MODULE || 'playwright-core')

async function findFreePort() {
  return await new Promise((resolvePort, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const p = typeof addr === 'object' && addr ? addr.port : 18742
      srv.close(() => resolvePort(p))
    })
  })
}

const chromePath = process.env.JINSHA_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const port = Number(process.env.ACCEPTANCE_PORT || (process.env.ACCEPTANCE_ORIGIN ? 0 : await findFreePort()))
const origin = process.env.ACCEPTANCE_ORIGIN || `http://127.0.0.1:${port}`
const shotDir = resolve('..', 'docs', 'v2-upgrade', 'screenshots')
const reportPath = resolve('..', 'docs', 'v2-upgrade', 'acceptance-report.json')

await mkdir(shotDir, { recursive: true })

function percentile(arr, p) {
  if (!arr.length) return 0
  const sorted = [...arr].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))
  return Math.round(sorted[idx])
}

async function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url)
      if (r.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Server did not respond within ${timeoutMs}ms: ${url}`)
}

let serverProc = null
if (!process.env.ACCEPTANCE_ORIGIN) {
  serverProc = spawn(
    process.execPath,
    ['--experimental-strip-types', 'server/index.ts'],
    {
      cwd: process.cwd(),
      env: { ...process.env, JINSHA_WORKBENCH_PORT: String(port) },
      stdio: 'ignore',
    }
  )
  await waitForServer(origin + '/api/recovery/catalog?area=dianchi')
}

const report = {
  measuredAt: new Date().toISOString(),
  origin,
  r12c04Provenance: null,
  p4FourClauseWorkflow: null,
  terrain3d: null,
  imageryReadout: null,
  dprClicks: [],
  viewports: [],
  faultInjection: null,
  consoleErrors: [],
  pageErrors: [],
}

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--no-proxy-server'],
})

try {
  // 1. End-to-End R12C04 provenance + PDF p.4 + 3D + RS interactive tests on 1440x900
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', (e) => report.pageErrors.push(e.message))
    page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(m.text()) })
    await page.route(/^https?:/, (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))

    await page.goto(origin + '/')
    await page.locator('#claim-review-title').waitFor()
    await page.locator('.dc-overview-svg').waitFor()
    await page.screenshot({ path: join(shotDir, '01-home-1440.png') })

    await page.getByRole('button', { name: '试用示例（R12C04）' }).click()
    await page.locator('.dc-samescene-card').waitFor()
    const cardText = await page.locator('.dc-samescene-card').innerText()
    assert.ok(cardText.includes('R46C36') && cardText.includes('0.007133') && cardText.includes('R12C04') && cardText.includes('0.0070173'), 'Same-scene provenance card must show R46C36 and R12C04')
    await page.screenshot({ path: join(shotDir, '02-result-r12c04.png') })

    await page.getByRole('button', { name: '看 20 m 像元' }).click()
    await page.locator('[data-testid="rs-main-canvas"]').waitFor()
    await page.waitForFunction(() => {
      const readout = document.querySelector('[data-testid="rs-point-readout"]')?.textContent || ''
      const res = document.querySelector('[data-testid="rs-px-res"]')?.textContent || ''
      return readout.includes('0.007133') && res.includes('1.25 米 / 屏幕像素')
    })
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(shotDir, '06-rs-magnifier-8x.png') })
    report.r12c04Provenance = { passed: true, pixel: 'R46C36', val: '-0.007133', gridVal: '-0.0070173', zoomPxRes: '1.25 米 / 屏幕像素' }

    // 2. Exact PDF p.4 4-clause compound test + Adopt & Recheck + Single-page sheet
    await page.getByRole('button', { name: '简报核查' }).click()
    await page.getByRole('button', { name: '返回原句' }).click()
    const p4Sentence = '2025年10月滇池全湖水质为良好，草海为轻度富营养，外海为中度富营养，草海和外海均为轻度污染。'
    await page.getByLabel('待审原文').fill(p4Sentence)
    await page.getByTestId('check-claims-btn').click()
    await page.locator('.claim-parts button').first().waitFor()
    const partVerdicts = await page.locator('.claim-parts button').evaluateAll((btns) =>
      btns.map((b) => b.getAttribute('data-verdict'))
    )
    assert.deepEqual(partVerdicts, ['矛盾', '矛盾', '矛盾', '矛盾'])
    await page.getByRole('button', { name: /采用建议并复查/ }).click()
    await page.waitForTimeout(200)
    const afterFirstAdopt = await page.locator('#claim-review-panel').innerText()
    assert.ok(afterFirstAdopt.includes('已应用本句建议并重新核查') || afterFirstAdopt.includes('未签发'), 'Post-adopt recheck notice must show recheck status')
    await page.getByRole('button', { name: '一页核查单' }).first().click()
    const dlg = page.getByRole('dialog', { name: '一页核查单' })
    await dlg.waitFor()
    const sheetText = await dlg.innerText()
    assert.ok(sheetText.includes('改前为什么错') && sheetText.includes('当前复查稿') && sheetText.includes('未签发'))
    await page.screenshot({ path: join(shotDir, '03-result-p4-sheet.png') })
    await page.getByLabel('关闭一页核查单').click()
    report.p4FourClauseWorkflow = { passed: true, initialVerdicts: partVerdicts, postAdoptUnsigned: true }

    // 3. 3D interactive checks: 5 camera presets + drag + 20 rapid month switches + shore/water sync
    await page.getByRole('button', { name: '三维定位' }).click()
    await page.waitForFunction(() => document.querySelector('.dc-obs-canvas')?.getAttribute('data-map-ready') === 'true')
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(shotDir, '04-3d-north.png') })

    await page.getByRole('button', { name: '望西山' }).click()
    await page.waitForFunction(() => (document.querySelector('.dc-obs-telemetry')?.textContent || '').includes('西向透视 · 北在右侧'))
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(shotDir, '05-3d-xishan.png') })

    for (const presetName of ['全湖', '切到俯视 0°', '北岸格网', '当前格']) {
      await page.getByRole('button', { name: presetName, exact: true }).click()
      await page.waitForTimeout(160)
    }
    const canvasBox = await page.locator('.dc-obs-canvas').boundingBox()
    assert.ok(canvasBox && canvasBox.width > 300)
    await page.evaluate(() => {
      const store = { rafTs: [], longTasks: [], running: true, po: null }
      try {
        const po = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) store.longTasks.push(Math.round(e.duration))
        })
        po.observe({ type: 'longtask', buffered: false })
        store.po = po
      } catch {}
      const tick = (ts) => {
        if (!store.running) return
        store.rafTs.push(ts)
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
      globalThis.__dragTelemetry = store
    })
    const dragT0 = performance.now()
    const cx0 = canvasBox.x + canvasBox.width / 2
    const cy0 = canvasBox.y + canvasBox.height / 2
    let cycle = 0
    while (performance.now() - dragT0 < 10000) {
      const dir = cycle % 2 === 0 ? 1 : -1
      await page.mouse.move(cx0, cy0)
      await page.mouse.down()
      for (let s = 1; s <= 10; s++) {
        await page.mouse.move(cx0 + dir * s * 6, cy0 - dir * s * 3, { steps: 3 })
      }
      await page.mouse.up()
      cycle++
    }
    const dragDurationMs = Math.round(performance.now() - dragT0)
    const rawTelemetry = await page.evaluate(() => {
      const store = globalThis.__dragTelemetry
      store.running = false
      try { store.po?.disconnect() } catch {}
      const intervals = []
      for (let i = 1; i < store.rafTs.length; i++) {
        intervals.push(Number((store.rafTs[i] - store.rafTs[i - 1]).toFixed(1)))
      }
      return { intervals, longTasks: store.longTasks }
    })
    const dragTelemetry = {
      dragDurationMs,
      dragFrameCount: rawTelemetry.intervals.length,
      dragFrameIntervalP50Ms: rawTelemetry.intervals.length ? percentile(rawTelemetry.intervals, 0.5) : 0,
      dragFrameIntervalP95Ms: rawTelemetry.intervals.length ? percentile(rawTelemetry.intervals, 0.95) : 0,
      interactionLongTaskCount: rawTelemetry.longTasks.length,
      maxInteractionLongTaskMs: rawTelemetry.longTasks.length ? Math.max(...rawTelemetry.longTasks) : 0,
      environment: 'headless Chrome SwiftShader/ANGLE, not physical GPU',
    }

    const prevMonthBtn = page.getByRole('button', { name: '三维上一期' })
    for (let m = 0; m < 20; m++) await prevMonthBtn.click()

    await page.getByRole('button', { name: '图层与工具' }).click()
    await page.getByLabel('三维数据视图').selectOption('shore')
    await page.waitForFunction(() => document.querySelectorAll('#dc-cell-jump option').length === 63)
    const shoreCellCount = await page.locator('#dc-cell-jump option').count()
    await page.getByLabel('三维数据视图').selectOption('fai')
    await page.waitForFunction(() => document.querySelectorAll('#dc-cell-jump option').length === 281)
    const waterCellCount = await page.locator('#dc-cell-jump option').count()
    await page.keyboard.press('Escape')

    // 4. RS controls & P2-P98 stretch parity
    await page.getByRole('button', { name: '影像对照' }).click()
    await page.locator('[data-testid="rs-main-canvas"]').waitFor()
    const fixedVal = await page.locator('[data-testid="rs-point-readout"]').getAttribute('data-value')
    await page.getByRole('button', { name: '本景拉伸 (P2–P98)' }).click()
    const stretchedVal = await page.locator('[data-testid="rs-point-readout"]').getAttribute('data-value')
    assert.equal(fixedVal, stretchedVal, 'Scene P2-P98 stretch must never alter Float32 readout value')
    await page.getByRole('button', { name: '格网边界' }).click()
    await page.getByRole('button', { name: '格网边界' }).click()

    report.terrain3d = {
      ...(report.terrain3d || {}),
      presetsTested: ['north', 'xishan', 'basin', 'topdown', 'cell'],
      rapidMonthSwitches: 20,
      shoreCellCount,
      waterCellCount,
      dragTelemetry,
    }
    await ctx.close()
  }

  // 5. Cold-start 3D terrain (20 runs) & RS readout (10 runs) latency benchmarks
  {
    const terrainSelectMs = []
    const terrainReadyMs = []
    const rsReadoutMs = []
    for (let i = 0; i < 20; i++) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
      const page = await ctx.newPage()
      await page.route(/^https?:/, (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
      const t0 = performance.now()
      await page.goto(origin + '/?pane=years')
      await page.waitForFunction(() => Boolean(document.querySelector('.dc-obs-canvas')?.getAttribute('data-stage-selection-ready')))
      terrainSelectMs.push(Math.round(performance.now() - t0))
      await page.waitForFunction(() => document.querySelector('.dc-obs-canvas')?.getAttribute('data-map-ready') === 'true')
      terrainReadyMs.push(Math.round(performance.now() - t0))
      if (i < 10) {
        const rsStart = performance.now()
        await page.goto(origin + '/?scene=overview')
        await page.waitForFunction(() => (document.querySelector('[data-testid="rs-point-readout"]')?.textContent || '').includes('0.007133'))
        rsReadoutMs.push(Math.round(performance.now() - rsStart))
      }
      await ctx.close()
    }
    const selP50 = percentile(terrainSelectMs, 0.5), selP95 = percentile(terrainSelectMs, 0.95)
    const rdyP50 = percentile(terrainReadyMs, 0.5), rdyP95 = percentile(terrainReadyMs, 0.95)
    const rsP50 = percentile(rsReadoutMs, 0.5), rsP95 = percentile(rsReadoutMs, 0.95)
    assert.ok(rdyP50 <= 2500 && rdyP95 <= 4000, `3D cold-start exceeded budget: p50=${rdyP50}ms, p95=${rdyP95}ms`)
    assert.ok(rsP50 <= 2000 && rsP95 <= 3000, `RS readout exceeded budget: p50=${rsP50}ms, p95=${rsP95}ms`)
    report.terrain3d = {
      ...report.terrain3d,
      runs: 20,
      selectionReadyMs: terrainSelectMs,
      selectionReadyP50: selP50,
      selectionReadyP95: selP95,
      terrainReadyMs,
      terrainReadyP50: rdyP50,
      terrainReadyP95: rdyP95,
    }
    report.imageryReadout = {
      runs: 10,
      readoutMs: rsReadoutMs,
      p50: rsP50,
      p95: rsP95,
      stretchParityVerified: true,
    }
  }

  // 6. DPR 1 / 1.25 / 2 click readout accuracy
  for (const dpr of [1, 1.25, 2]) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dpr })
    const page = await ctx.newPage()
    await page.route(/^https?:/, (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
    await page.goto(origin + '/?scene=overview')
    await page.locator('[data-testid="rs-main-canvas"]').waitFor()
    await page.waitForFunction(() => (document.querySelector('[data-testid="rs-point-readout"]')?.textContent || '').includes('0.007133'))
    const canvasLoc = page.locator('[data-testid="rs-main-canvas"]')
    await canvasLoc.scrollIntoViewIfNeeded()
    const box = await canvasLoc.boundingBox()
    await canvasLoc.click({ position: { x: Math.round(box.width * 0.58), y: Math.round(box.height * 0.45) } })
    await page.waitForTimeout(150)
    const afterClickText = await page.locator('[data-testid="rs-point-readout"]').innerText()
    assert.ok(afterClickText.includes('拖动卷帘或调整窗宽不改变该像元原值'), `DPR ${dpr} click should update userPicked readout: ${afterClickText}`)
    report.dprClicks.push({ dpr, passed: true })
    await ctx.close()
  }

  // 7. 8-width viewport layout, horizontal overflow & button occlusion check
  for (const [w, h] of [[320, 740], [390, 844], [414, 896], [768, 1024], [834, 1112], [1024, 768], [1280, 800], [1440, 900]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } })
    const page = await ctx.newPage()
    await page.route(/^https?:/, (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
    await page.goto(origin + '/')
    await page.locator('#claim-review-title').waitFor()
    await page.getByTestId('check-claims-btn').waitFor()
    await page.waitForTimeout(250)
    const layoutAudit = await page.evaluate(() => {
      const overflowPx = document.documentElement.scrollWidth - document.documentElement.clientWidth
      const occluded = []
      for (const btn of document.querySelectorAll('button')) {
        const r = btn.getBoundingClientRect()
        if (r.width < 4 || r.height < 4) continue
        if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) continue
        const cx = r.left + r.width / 2
        const cy = r.top + r.height / 2
        const hit = document.elementFromPoint(cx, cy)
        if (hit && hit !== btn && !btn.contains(hit)) {
          occluded.push({ text: btn.innerText.trim().slice(0, 24), hitTag: hit.tagName + '.' + hit.className })
        }
      }
      const ta = document.querySelector('textarea[aria-label="待审原文"]')?.getBoundingClientRect()
      const cta = document.querySelector('[data-testid="check-claims-btn"]')?.getBoundingClientRect()
      return { overflowPx, occluded, taBottom: ta ? Math.round(ta.bottom) : 9999, ctaBottom: cta ? Math.round(cta.bottom) : 9999 }
    })
    assert.ok(layoutAudit.overflowPx <= 1, `${w}x${h} horizontal overflow=${layoutAudit.overflowPx}`)
    assert.equal(layoutAudit.occluded.length, 0, `${w}x${h} occluded buttons: ${JSON.stringify(layoutAudit.occluded)}`)
    if (w === 390) {
      assert.ok(layoutAudit.ctaBottom <= h, `390x844 CTA bottom ${layoutAudit.ctaBottom} exceeds viewport ${h}`)
      await page.screenshot({ path: join(shotDir, '07-mobile-390.png') })
    }
    report.viewports.push({ width: w, height: h, overflowPx: layoutAudit.overflowPx, occludedCount: layoutAudit.occluded.length, ctaBottom: layoutAudit.ctaBottom })
    await ctx.close()
  }

  // 8. Fault injection: broken DEM/imagery retry + WebGL fallback + AI proxy timeout
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await ctx.newPage()
    await page.route(/^https?:/, (r) => {
      const u = new URL(r.request().url())
      if (u.origin !== origin) return r.abort()
      if (u.pathname.includes('dianchi-basin') || u.pathname.includes('dianchi-lake-imagery')) return r.abort()
      return r.continue()
    })
    await page.goto(origin + '/?pane=years')
    await page.getByRole('button', { name: '重试加载底图' }).waitFor({ timeout: 10000 })
    await page.locator('#dc-cell-jump').waitFor()
    await ctx.close()

    const ctxAi = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const pAi = await ctxAi.newPage()
    await pAi.addInitScript(() => { window.__JINSHA_TEST_AI_URL__ = 'https://ai.hicedu.cn/' })
    await pAi.route('https://ai.hicedu.cn/**', (r) => r.abort('timedout'))
    await pAi.route(/^https?:/, (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
    await pAi.goto(origin + '/?demo=ai')
    await pAi.locator('.claim-send-confirm').waitFor()
    await pAi.getByRole('button', { name: '确认执行 AI 结构化解析' }).click()
    await pAi.waitForFunction(() => (document.querySelector('#claim-review-panel')?.textContent || '').includes('实时解析未完成'))
    await ctxAi.close()

    const ctxGl = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const pGl = await ctxGl.newPage()
    await pGl.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null
        return orig.call(this, type, ...args)
      }
    })
    await pGl.route(/^https?:/, (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
    await pGl.goto(origin + '/?pane=years')
    await pGl.locator('[data-testid="terrain-2d-fallback"]').waitFor()
    await pGl.waitForFunction(() => document.querySelectorAll('.dc-obs-2d-svg polygon').length === 281)
    const polyCount = await pGl.locator('.dc-obs-2d-svg polygon').count()
    assert.equal(polyCount, 281)
    await ctxGl.close()

    report.faultInjection = { overviewAbortRetryOk: true, aiAbortFallbackOk: true, webglDisabledFallback281Ok: true }
  }

  assert.deepEqual(report.pageErrors, [], `Unhandled page errors: ${report.pageErrors.join('; ')}`)
  assert.deepEqual(report.consoleErrors, [], `Console errors: ${report.consoleErrors.join('; ')}`)
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
  console.log('verify_v2_acceptance PASS:', JSON.stringify({
    r12c04: report.r12c04Provenance.passed,
    p4: report.p4FourClauseWorkflow.passed,
    terrainP50: report.terrain3d.terrainReadyP50,
    terrainP95: report.terrain3d.terrainReadyP95,
    rsP50: report.imageryReadout.p50,
    rsP95: report.imageryReadout.p95,
    viewports: report.viewports.length,
    faults: report.faultInjection,
  }))
} finally {
  await browser.close()
  if (serverProc && !serverProc.killed) serverProc.kill()
}
