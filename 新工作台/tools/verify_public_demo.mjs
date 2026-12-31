import assert from 'node:assert/strict'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, resolve, sep } from 'node:path'
import { promptVersion } from '../server/ai-evidence.ts'
import { APP_VERSION } from '../src/version.ts'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.JINSHA_PLAYWRIGHT_MODULE || 'playwright-core')

const siteDir = resolve(process.env.DIANCHI_SITE || '')
if (!process.env.DIANCHI_SITE) {
  throw new Error('请通过 DIANCHI_SITE 指定导出的公开站目录')
}
const shotDir = resolve(process.env.DIANCHI_AFTER_SHOTS || resolve('..', 'docs', 'screenshots', 'after'))
await mkdir(shotDir, { recursive: true })

const release = JSON.parse(await readFile(join(siteDir, 'RELEASE.json'), 'utf8'))
assert.match(release.gitCommit, /^[a-f0-9]{40}$/)

const mime = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
  '.gz': 'application/gzip',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
}

const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname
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
const chromePath = process.env.JINSHA_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const forbiddenText = /0\/231|0\/4|已导入真实资料\s*·\s*0\s*条|暂无有效的滇池风温预报|试用记录为空表|仅本地规则|输出未通过证据校验|部分地形未能加载/

const report = {
  gitCommit: release.gitCommit,
  viewports: {},
  mobileNoWrapVerified: {},
  tab0TrimmedPayloadVerified: false,
  lightThemeWcagVerified: false,
  longBriefSplitVerified: false,
  tab3ForestLeaksZero: false,
  cell3DInspectorVerified: false,
  paginationSearchVerified: false,
  practicalActionsVerified: false,
  strangerChaosVerified: false,
  assistantPracticalVerified: false,
  tab1ReportWindVerified: false,
  tab2WaterQualityFieldVerified: false,
  aiSupplementalVerified: false,
  aiDemoDeepLinkVerified: false,
  ai502FriendlyVerified: false,
  webglFallbackVerified: false,
  z18Verified: false,
  downloadsVerified: [],
  auditAppendixCollapsed: false,
  errors: [],
}

try {
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
  })
  try {
    for (const [width, height] of [
      [1440, 900],
      [1920, 1080],
      [390, 844],
      [360, 800],
    ]) {
      const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true })
      const page = await context.newPage()
      page.setDefaultTimeout(15000)
      const pageErrors = []
      let expectMock502 = false
      let requestedBasinWebpOnTab0 = false
      page.on('request', req => {
        if (width === 1440 && req.url().includes('dianchi-lake-imagery.webp') && new URL(page.url()).searchParams.get('pane') !== 'years') {
          requestedBasinWebpOnTab0 = true
        }
      })
      page.on('pageerror', e => pageErrors.push('pageerror: ' + e.message))
      page.on('console', m => {
        if (m.type() === 'error') {
          const txt = m.text()
          if (expectMock502 && /502/.test(txt)) return
          pageErrors.push('console: ' + txt)
        }
      })
      await page.addInitScript(() => {
        window.__clsTotal = 0
        try {
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
              if (!entry.hadRecentInput) window.__clsTotal += entry.value
            }
          }).observe({ type: 'layout-shift', buffered: true })
        } catch {
          // ignore
        }
      })
      await page.route(/^https?:/, r => {
        const u = new URL(r.request().url())
        if (u.origin === origin) return r.continue()
        return r.abort()
      })

      await page.goto(origin + '/')
      await page.locator('#hero-title').waitFor()
      await page.getByLabel('格网编号').waitFor()
      await page.waitForTimeout(450)

      if (width === 1440) {
        const frameSelect = page.getByLabel('观测月份')
        await frameSelect.selectOption('0')
        await page.waitForTimeout(150)
        const janText = await page.locator('.dc-grid').innerText()
        assert.ok(janText.includes('281 格缺测（无入选影像 281）'), `2015-01 应明确显示无入选影像 281，实际: ${janText.slice(0, 220)}`)
        await frameSelect.selectOption('131')
        await page.waitForTimeout(100)
      }

      const metrics = await page.evaluate(({ forbiddenPattern, appVersion }) => {
        function parseRgb(str) {
          const m = str && str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/)
          if (!m) return null
          return { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] }
        }
        function luminance(c) {
          const ch = [c.r, c.g, c.b].map(v => {
            const x = v / 255
            return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
          })
          return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]
        }
        function contrast(fg, bg) {
          const l1 = luminance(fg)
          const l2 = luminance(bg)
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
        }
        function alphaBlend(fg, bg) {
          if (!fg) return bg
          const a = fg.a ?? 1
          if (a >= 0.99) return fg
          return {
            r: Math.round(fg.r * a + bg.r * (1 - a)),
            g: Math.round(fg.g * a + bg.g * (1 - a)),
            b: Math.round(fg.b * a + bg.b * (1 - a)),
            a: 1,
          }
        }
        function effectiveBg(el) {
          const layers = []
          let cur = el
          while (cur) {
            const c = parseRgb(getComputedStyle(cur).backgroundColor)
            if (c && c.a > 0) layers.push(c)
            cur = cur.parentElement
          }
          let out = document.documentElement.dataset.theme === 'light'
            ? { r: 243, g: 247, b: 246, a: 1 }
            : { r: 8, g: 16, b: 21, a: 1 }
          for (let i = layers.length - 1; i >= 0; i--) {
            out = alphaBlend(layers[i], out)
          }
          return out
        }

        const h1 = document.querySelector('#hero-title')
        const h1Size = h1 ? parseFloat(getComputedStyle(h1).fontSize) : 0
        const kpiCount = document.querySelectorAll('.dc-kpi-band').length
        const scrollWidth = document.documentElement.scrollWidth
        const bodyText = document.body.innerText

        let minFont = 999
        let minFontText = ''
        let lowContrast = []
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        let node
        while ((node = walk.nextNode())) {
          if (!node.nodeValue || !node.nodeValue.trim()) continue
          const el = node.parentElement
          if (!el) continue
          const rect = el.getBoundingClientRect()
          if (rect.width === 0 || rect.height === 0) continue
          if (el.closest('svg') || el.closest('.maplibregl-ctrl-attrib')) continue
          const style = getComputedStyle(el)
          if (style.visibility === 'hidden' || style.display === 'none') continue
          const fs = parseFloat(style.fontSize)
          if (fs < minFont) {
            minFont = fs
            minFontText = node.nodeValue.trim().slice(0, 30)
          }
          const fg = parseRgb(style.color)
          const bg = effectiveBg(el)
          if (fg && fg.a > 0.8) {
            const ratio = contrast(fg, bg)
            if (ratio < 4.5 && !el.closest('del')) {
              lowContrast.push({
                text: node.nodeValue.trim().slice(0, 24),
                ratio: Number(ratio.toFixed(2)),
                tag: el.tagName + '.' + el.className,
              })
            }
          }
        }

        const primaryBtn = document.querySelector('.dc-hero-primary')
        const primaryRect = primaryBtn ? primaryBtn.getBoundingClientRect() : null
        const navBtns = Array.from(document.querySelectorAll('.dc-head nav button')).map(b => b.getBoundingClientRect().height)
        const chunkLineCounts = Array.from(document.querySelectorAll('.dc-hero-chunk')).map(el => {
          const r = document.createRange()
          r.selectNodeContents(el)
          return r.getClientRects().length
        })

        return {
          h1Size,
          kpiCount,
          scrollWidth,
          minFont: Number(minFont.toFixed(2)),
          minFontText,
          lowContrastCount: lowContrast.length,
          lowContrastSample: lowContrast.slice(0, 5),
          cls: Number((window.__clsTotal || 0).toFixed(4)),
          hasExampleProof: bodyText.includes('示例 · 已核查'),
          hasFourReviewed: bodyText.includes('4/4') || bodyText.includes('1 处矛盾 + 3 处缺证'),
          hasVersionFooter: bodyText.includes(appVersion),
          hasSplitCounts: bodyText.includes('20,299') && bodyText.includes('第 1 句 401'),
          hasForbidden: new RegExp(forbiddenPattern).test(bodyText),
          primaryBtnHeight: primaryRect ? Number(primaryRect.height.toFixed(1)) : 0,
          minNavHeight: navBtns.length ? Number(Math.min(...navBtns).toFixed(1)) : 0,
          chunkLineCounts,
        }
      }, { forbiddenPattern: forbiddenText.source, appVersion: APP_VERSION })

      assert.equal(metrics.kpiCount, 0, '首屏不得出现 .dc-kpi-band 指标墙')
      assert.equal(metrics.scrollWidth, width, `${width}×${height} 不得存在横向溢出`)
      assert.equal(metrics.hasForbidden, false, `${width}×${height} Tab 0 含禁用自曝文案`)
      assert.equal(metrics.hasExampleProof, true, `${width}×${height} 缺少示例 · 已核查标识`)
      assert.equal(metrics.hasFourReviewed, true, `${width}×${height} 缺少 4 处越界标识`)
      assert.equal(metrics.hasVersionFooter, true, `${width}×${height} 缺少 ${APP_VERSION} 版本标识`)
      assert.equal(metrics.hasSplitCounts, true, `${width}×${height} 缺少 20,299 与第 1 句 401 条清晰标注`)
      assert.ok(metrics.h1Size >= (width >= 1000 ? 48 : 24), `H1 字号 ${metrics.h1Size} 不达标`)
      assert.ok(metrics.minFont >= 12, `Tab 0 最小可见字号 ${metrics.minFont} (${metrics.minFontText}) < 12px`)
      assert.equal(metrics.lowContrastCount, 0, `存在低对比度文本: ${JSON.stringify(metrics.lowContrastSample)}`)
      assert.ok(metrics.cls < 0.05, `CLS ${metrics.cls} >= 0.05`)
      if (width <= 700) {
        assert.ok(metrics.primaryBtnHeight >= 44, `移动端主按钮高度 ${metrics.primaryBtnHeight} < 44px`)
        assert.ok(metrics.minNavHeight >= 44, `移动端导航按钮高度 ${metrics.minNavHeight} < 44px`)
        assert.ok(metrics.chunkLineCounts.length >= 2 && metrics.chunkLineCounts.every(n => n === 1), `移动端 H1 词块折行: ${JSON.stringify(metrics.chunkLineCounts)}`)
        report.mobileNoWrapVerified[`${width}x${height}`] = true
      }

      if (width !== 360) await page.screenshot({ path: join(shotDir, `tab0-home-${width}x${height}.png`) })

      if (width === 1440) {
        assert.equal(requestedBasinWebpOnTab0, false, 'Tab 0 首屏不得加载 2.15 MB dianchi-lake-imagery.webp')
        report.tab0TrimmedPayloadVerified = true

        // Verify collapsible data-window details ("为什么是 132 期？")
        await page.locator('.dc-hero-trust-summary').click()
        await page.locator('.dc-hero-window-note > summary').click()
        const windowText = await page.locator('.dc-hero-trust-wrap').innerText()
        assert.ok(windowText.includes('35 个月') && windowText.includes('97 个月') && windowText.includes('77 个月') && windowText.includes('2017-12'), '数据与口径抽屉应写明 35/97/77/2017-12')
        await page.locator('.dc-hero-trust-summary').click()

        // Verify Light Theme toggle + WCAG AA >= 4.5:1 contrast + screenshot
        await page.getByRole('button', { name: '切换浅色纸面' }).click()
        await page.waitForTimeout(200)
        assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light')
        const lightContrast = await page.evaluate(() => {
          function parseRgb(str) {
            const m = str && str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/)
            if (!m) return null
            return { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] }
          }
          function lum(c) {
            const ch = [c.r, c.g, c.b].map(v => {
              const x = v / 255
              return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
            })
            return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]
          }
          function cr(a, b) { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05) }
          function blend(fg, bg) {
            if (!fg) return bg
            const a = fg.a ?? 1
            if (a >= 0.99) return fg
            return { r: Math.round(fg.r * a + bg.r * (1 - a)), g: Math.round(fg.g * a + bg.g * (1 - a)), b: Math.round(fg.b * a + bg.b * (1 - a)), a: 1 }
          }
          function bgOf(el) {
            const layers = []
            let cur = el
            while (cur) { const c = parseRgb(getComputedStyle(cur).backgroundColor); if (c && c.a > 0) layers.push(c); cur = cur.parentElement }
            let out = { r: 243, g: 247, b: 246, a: 1 }
            for (let i = layers.length - 1; i >= 0; i--) out = blend(layers[i], out)
            return out
          }
          const low = []
          const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
          let n
          while ((n = w.nextNode())) {
            if (!n.nodeValue || !n.nodeValue.trim()) continue
            const el = n.parentElement
            if (!el || el.closest('svg') || el.closest('.maplibregl-ctrl-attrib')) continue
            const r = el.getBoundingClientRect()
            if (r.width === 0 || r.height === 0) continue
            const st = getComputedStyle(el)
            if (st.visibility === 'hidden' || st.display === 'none') continue
            const fg = parseRgb(st.color), bg = bgOf(el)
            if (fg && fg.a > 0.8 && !el.closest('del')) {
              const ratio = cr(fg, bg)
              if (ratio < 4.5) low.push({ text: n.nodeValue.trim().slice(0, 24), ratio: Number(ratio.toFixed(2)) })
            }
          }
          return low
        })
        assert.equal(lightContrast.length, 0, `浅色主题存在低对比度文本: ${JSON.stringify(lightContrast.slice(0, 5))}`)
        report.lightThemeWcagVerified = true
        await page.screenshot({ path: join(shotDir, 'tab0-home-light-1440x900.png') })
        await page.getByRole('button', { name: '切换深岩暗色' }).click()
        await page.waitForTimeout(150)

        // Test CTA focus jump + scrolled workspace screenshot
        await page.locator('.dc-hero-secondary').click()
        await page.waitForTimeout(300)
        const activeId = await page.evaluate(() => document.activeElement?.id || '')
        assert.equal(activeId, 'claim-review-title', '点击查看示例后焦点应移至简报核查标题')
        await page.screenshot({ path: join(shotDir, 'tab0-workspace-1440x900.png') })

        // Verify Sentence 2 pagination (<=40 buttons out of 19,096) & search filter, plus copy/jump buttons
        await page.locator('.claim-parts button').nth(1).click()
        await page.waitForTimeout(150)
        const initialRefCount = await page.locator('.claim-refs button').count()
        assert.ok(initialRefCount > 0 && initialRefCount <= 40, `第 2 句分页首屏应 <= 40 条，实际 ${initialRefCount}`)
        const searchInput = page.getByLabel('按格号或年月筛选证据')
        await searchInput.fill('R01C10')
        await page.waitForTimeout(100)
        const filteredRefCount = await page.locator('.claim-refs button').count()
        assert.ok(filteredRefCount > 0 && filteredRefCount <= 40, '格号筛选后应显示匹配条目')
        assert.ok(await page.locator('.claim-refs button').first().innerText().then(t => t.includes('R01C10')))
        report.paginationSearchVerified = true
        await page.getByRole('button', { name: '复制修订稿' }).waitFor()
        await page.getByRole('button', { name: '复制工作群精简口径' }).waitFor()
        await page.getByRole('button', { name: '复制对照清单' }).waitFor()
        await page.getByRole('button', { name: /去签发与交接/ }).waitFor()
        report.practicalActionsVerified = true

        // Tab 2 Remote Sensing (?scene=overview)
        await page.goto(origin + '/?scene=overview')
        await page.waitForFunction(() => Array.from(document.images).some(i => i.alt === 'FAI 遥感预览' && i.naturalWidth > 0))
        await page.waitForTimeout(300)
        // Verify water-quality field entry variables
        await page.getByRole('button', { name: '手动添加一条水质/实测记录' }).click()
        const fieldVarText = await page.getByLabel('实测变量').innerText()
        assert.ok(fieldVarText.includes('总磷 TP') && fieldVarText.includes('叶绿素 a'), 'Tab 2 应提供总磷/叶绿素等滇池水质字段')
        assert.equal(fieldVarText.includes('树冠高度'), false, 'Tab 2 滇池录入不应出现林地树冠高度')
        report.tab2WaterQualityFieldVerified = true
        const tab2Text = await page.locator('body').innerText()
        assert.equal(forbiddenText.test(tab2Text), false, 'Tab 2 含禁用自曝文案')
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
        await page.screenshot({ path: join(shotDir, 'tab2-remote-1440x900.png') })

        // Tab 3 Audit (?scene=methods) — out-of-box demo state before mutating draft
        await page.goto(origin + '/?scene=methods')
        await page.getByText('下载待签发交接包', { exact: true }).waitFor()
        await page.waitForTimeout(350)
        const tab3DefaultText = await page.locator('body').innerText()
        assert.ok(tab3DefaultText.includes('示例台账 · 3 条已复核'), 'Tab 3 应展示示例台账 · 3 条已复核')
        assert.ok(tab3DefaultText.includes('V1 · 待签发'), 'Tab 3 标题应展示 V1 · 待签发')
        assert.ok(tab3DefaultText.includes('一条主路径'), 'Tab 3 首屏应包含一条主路径示意图')
        assert.equal(tab3DefaultText.includes('7/13'), false, 'Tab 3 默认展开态不得露出 Holdout 7/13')
        assert.equal(/降水网格\s*#-1|同林型|MOD13Q1|≥\s*−\s*首达/.test(tab3DefaultText), false, 'Tab 3 存在金沙江林地遗留字样')
        report.tab3ForestLeaksZero = true
        assert.equal(forbiddenText.test(tab3DefaultText), false, 'Tab 3 含禁用自曝文案')
        await page.screenshot({ path: join(shotDir, 'tab3-audit-1440x900.png') })

        // Verify PDF filename before signing matches V1 · 待签发 state
        const [prePdfDl] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: '一页简报 PDF' }).click(),
        ])
        assert.equal(prePdfDl.suggestedFilename(), '滇池会审-V1-待签发.pdf', '待签发状态下载 PDF 文件名必须与页面状态一致')
        report.downloadsVerified.push(prePdfDl.suggestedFilename())

        await page.locator('.audit-appendix > summary').click()
        await page.waitForTimeout(200)
        const tab3ExpandedText = await page.locator('.audit-appendix').innerText()
        assert.ok(tab3ExpandedText.includes('7/13'), '展开附录后应可见 Holdout 7/13')
        assert.ok(tab3ExpandedText.includes('核查依据库'), '展开附录后应可见核查依据库')
        report.auditAppendixCollapsed = true

        // Test 确认签发 & PDF/ZIP/XLSX downloads on Tab 3
        page.once('dialog', d => d.accept())
        await page.getByRole('button', { name: '确认签发' }).click()
        await page.waitForSelector('button:has-text("下载签发版交接包")')

        const [pdfDl] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: '一页简报 PDF' }).click(),
        ])
        report.downloadsVerified.push(pdfDl.suggestedFilename())

        const [zipDl] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: '下载签发版交接包' }).click(),
        ])
        report.downloadsVerified.push(zipDl.suggestedFilename())

        const xlsxBtn = page.getByRole('button', { name: /整批台账 XLSX/ })
        await xlsxBtn.waitFor()
        const [xlsxDl] = await Promise.all([page.waitForEvent('download'), xlsxBtn.click()])
        report.downloadsVerified.push(xlsxDl.suggestedFilename())

        // Tab 1 3D (?pane=years) with WebGL enabled
        await page.goto(origin + '/?pane=years')
        await page.waitForFunction(() => document.querySelectorAll('.dc-trends > section.dc-paper svg').length === 4)
        await page.waitForFunction(() => document.querySelector('.dc-obs-canvas')?.getAttribute('data-map-ready') === 'true')
        await page.getByRole('button', { name: '看 2024 vs 2025 样本反转' }).click()
        await page.waitForTimeout(150)
        const compareText = await page.locator('.dc-compare-card').innerText()
        assert.ok(compareText.includes('结论对样本范围敏感'), '2024 vs 2025 应提示方向对样本范围敏感')
        assert.ok(compareText.includes('139 / 2,369') && compareText.includes('106 / 2,104'), '双口径对比表应展示真实样本分母')
        // Verify 132-month 3D time scrubber changes active month cleanly
        const beforeMonth = await page.locator('.dc-obs-timebar strong').innerText()
        await page.getByRole('button', { name: '三维上一期' }).click()
        await page.waitForTimeout(150)
        const afterMonth = await page.locator('.dc-obs-timebar strong').innerText()
        assert.notEqual(afterMonth, beforeMonth, '三维时间滑块上一期应切换月份')
        await page.getByRole('button', { name: '三维下一期' }).click()

        await page.getByRole('button', { name: '海埂岸线 z18' }).click()
        await page.waitForFunction(
          () => /Z\s*(?:17\.9\d|18\.00)/.test(document.querySelector('.dc-obs-telemetry')?.innerText || ''),
          undefined,
          { timeout: 10000 }
        )
        assert.equal(await page.getByRole('alert').count(), 0, 'z18 切换不得触发告警')
        report.z18Verified = /Z\s*(?:17\.9\d|18\.00)/.test(await page.locator('.dc-obs-telemetry').innerText())

        // Verify Tab 1 practical MEE monthly report lookup (no 12 empty rows) & bundled 7-day wind/temp
        const tab1FullText = await page.locator('body').innerText()
        assert.equal((tab1FullText.match(/总磷 缺测 mg\/L/g) ?? []).length, 0, 'Tab 1 不得刷屏显示 12 行缺测')
        assert.ok(tab1FullText.includes('生态环境部湖体月报与断面核对') && tab1FullText.includes('复制引文'), 'Tab 1 应提供月报对照与复制引文')
        assert.ok(tab1FullText.includes('七天风温与风向参考') && tab1FullText.includes('主导风向'), 'Tab 1 应展示随包 7 天风温与主导风向')
        assert.equal(tab1FullText.includes('预报通道未接入'), false, '已有随包风温数据时不得显示预报通道未接入')
        report.tab1ReportWindVerified = true

        // Verify upgraded Evidence Assistant practical Q&A
        await page.getByLabel('证据助手').click()
        await page.getByRole('button', { name: '2025年10月滇池官方月报水质怎么写的？' }).click()
        await page.waitForFunction(() => document.querySelector('.dc-agent')?.innerText.includes('全湖 轻度污染'))
        await page.getByRole('button', { name: '2024 和 2025 为什么全样本和共同样本方向相反？' }).click()
        await page.waitForFunction(() => document.querySelector('.dc-agent')?.innerText.includes('同格同月共同样本'))
        report.assistantPracticalVerified = true
        await page.getByLabel('关闭助手').click()
        await page.getByRole('button', { name: '全湖流域' }).click()
        await page.waitForFunction(
          () => /Z\s*11\.[345]\d/.test(document.querySelector('.dc-obs-telemetry')?.innerText || ''),
          undefined,
          { timeout: 10000 }
        )
        await page.waitForTimeout(400)
        await page.screenshot({ path: join(shotDir, 'tab1-3d-1440x900.png') })

        // Test H03 AI supplement + 502 friendly message in a clean browser context
        const aiCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
        const aiPage = await aiCtx.newPage()
        aiPage.setDefaultTimeout(15000)
        aiPage.on('pageerror', e => pageErrors.push('ai pageerror: ' + e.message))
        await aiPage.route(/^https?:/, r => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
        let aiMode = 'ok'
        await aiPage.route('https://ai.hicedu.cn/**', async route => {
          const input = JSON.parse(route.request().postData() || '{}')
          if (aiMode === '502') {
            return route.fulfill({
              status: 502,
              contentType: 'application/json',
              body: JSON.stringify({ error: 'upstream' }),
            })
          }
          if (input.task === 'language-review') {
            return route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                model: input.model,
                promptVersion: promptVersion(input),
                result: {
                  risks: [
                    {
                      code: 'missing',
                      quote: '阴雨遮挡没拍清的那几处水域，台账里可以先按无藻正常一并销号',
                    },
                  ],
                },
              }),
            })
          }
          if (input.task === 'extract-claims') {
            return route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                model: input.model,
                promptVersion: promptVersion(input),
                result: { claims: [] },
              }),
            })
          }
          if (input.task === 'extract-lake-claims') {
            return route.fulfill({
              status: 200,
              headers: {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Expose-Headers': 'X-Jinsha-Trace, X-Jinsha-Worker-Ms, X-Jinsha-Upstream-Ms',
                'X-Jinsha-Trace': 'dc_demo_parse',
                'X-Jinsha-Worker-Ms': '14',
                'X-Jinsha-Upstream-Ms': '125',
              },
              contentType: 'application/json',
              body: JSON.stringify({
                model: input.model,
                promptVersion: promptVersion(input),
                result: {
                  claims: [
                    {
                      quote: '阴雨遮挡没拍清的那几处水域',
                      scope: 'unknown_scope',
                      cells: [],
                      period: null,
                      metric: 'bloom',
                      value: null,
                      claim: 'scope_overclaim',
                      negated: false,
                      caution: false,
                      needs_human: false,
                    },
                    {
                      quote: '台账里可以先按无藻正常一并销号',
                      scope: 'unknown_scope',
                      cells: [],
                      period: null,
                      metric: 'bloom',
                      value: null,
                      claim: 'missing_as_normal',
                      negated: false,
                      caution: false,
                      needs_human: false,
                    },
                  ],
                },
              }),
            })
          }
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              model: input.model,
              promptVersion: promptVersion(input),
              result: { issue: null },
            }),
          })
        })

        await aiPage.goto(origin + '/')
        await aiPage.getByLabel('格网编号').waitFor()
        assert.equal(await aiPage.getByRole('button', { name: /AI 语义复核/ }).count(), 0, 'P1-1 不得保留旧 AI 语义复核按钮')
        await aiPage.getByRole('button', { name: '从空白开始' }).click()
        await aiPage.locator('.claim-samples').getByRole('button', { name: '隐晦缺测 · 构造样例' }).click()
        await aiPage.getByRole('button', { name: '逐句核查' }).click()
        await aiPage.waitForTimeout(200)
        const ruleCountBeforeAi = await aiPage.locator('.claim-parts button').count()
        let aiRequestCount = 0
        aiPage.on('request', r => { if (r.url().startsWith('https://ai.hicedu.cn/')) aiRequestCount++ })
        await aiPage.getByRole('button', { name: 'AI 结构化解析（实验性）' }).click()
        await aiPage.locator('.claim-send-confirm').waitFor()
        assert.equal(aiRequestCount, 0, '未点击确认发送前不得发出任何 AI 请求')
        await aiPage.getByRole('button', { name: '确认执行 AI 结构化解析' }).click()
        await aiPage.waitForFunction(() => document.querySelector('#claim-review-panel')?.innerText.includes('AI 结构化解析已完成'), undefined, { timeout: 20000 })
        assert.equal(aiRequestCount, 1, '确认发送后应仅向受控代理发起 1 次请求')
        const afterAiText = await aiPage.locator('#claim-review-panel').innerText()
        const ruleCountAfterAi = await aiPage.locator('.claim-parts button').count()
        assert.equal(ruleCountAfterAi, ruleCountBeforeAi, 'AI 解析不得篡改本地规则判定条数')
        assert.equal(afterAiText.includes('AI 通道暂不可用'), false, 'AI 成功后不得同时显示通道不可用')
        assert.equal(await aiPage.getByRole('button', { name: '一键重试 AI 解析' }).count(), 0, 'AI 成功后不得显示一键重试按钮')
        assert.ok(afterAiText.includes('批次级证据 · 未绑定单格'), '未绑定单格时应显示批次级证据')
        assert.ok(afterAiText.includes('19,096'), '批次级证据应标明 19,096 缺测')
        assert.equal(afterAiText.includes('逐期证据 · 0 条'), false, '未绑定单格时不得显示 逐期证据 · 0 条')
        assert.equal(afterAiText.includes('没有可用引用'), false, '未绑定单格时不得显示 没有可用引用')
        report.aiSupplementalVerified = afterAiText.includes('AI 结构化解析已完成')
        assert.equal(forbiddenText.test(afterAiText), false, 'AI 响应后不得出现禁用术语')

        // Verify ?demo=ai deep link: loads H03, pauses before sending, shows 3-stage triage + replay card, no DemoGuide dialog
        const beforeDeepLinkRequests = aiRequestCount
        await aiPage.goto(origin + '/?demo=ai')
        await aiPage.locator('.claim-send-confirm').waitFor()
        await aiPage.locator('.claim-ai-replay').waitFor()
        assert.equal(await aiPage.getByRole('dialog').count(), 0, '?demo=ai 不得弹出 DemoGuide 对话框')
        const deepLinkText = await aiPage.locator('#claim-review-panel').innerText()
        assert.ok(deepLinkText.includes('规则风险 0 项'), '?demo=ai 应呈现规则风险 0 项')
        assert.ok(deepLinkText.includes('非实时') && deepLinkText.includes('glm-4-flash-250414'), '?demo=ai 应标明历史回放模型与非实时')
        assert.equal(aiRequestCount - beforeDeepLinkRequests, 0, '?demo=ai 进入时不得自动发送 AI 请求')
        report.aiDemoDeepLinkVerified = true

        aiMode = '502'
        expectMock502 = true
        await aiPage.getByRole('button', { name: '四处越界 · 构造简报' }).click()
        await aiPage.getByRole('button', { name: '逐句核查' }).click()
        await aiPage.getByRole('button', { name: 'AI 结构化解析（实验性）' }).click()
        await aiPage.getByRole('button', { name: '确认执行 AI 结构化解析' }).click()
        await aiPage.waitForFunction(() =>
          document.querySelector('#claim-review-panel')?.innerText.includes('实时解析未完成'),
          { timeout: 20000 }
        )
        const after502Text = await aiPage.locator('#claim-review-panel').innerText()
        report.ai502FriendlyVerified = after502Text.includes('实时解析未完成') && after502Text.includes('规则已完成') && after502Text.includes('一键重试 AI 解析')
        assert.equal(after502Text.includes('输出未通过证据校验'), false)
        expectMock502 = false

        // Long brief >600 chars auto-split + edit-preservation verification (Report p.10 path)
        await aiPage.getByRole('button', { name: '从空白开始' }).click()
        const longSample = '云遮缺测不能认定为无水华。'.repeat(50)
        const draftBox = aiPage.locator('textarea[aria-label="待审原文"]')
        await draftBox.evaluate((el, txt) => {
          const dt = new DataTransfer()
          dt.setData('text/plain', txt)
          el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
        }, longSample)
        const seg1Before = await draftBox.inputValue()
        const seg1Edited = seg1Before.replace('云遮缺测不能认定为无水华。', '本句已经修订。')
        await draftBox.fill(seg1Edited)
        await aiPage.getByRole('button', { name: '第 2 段' }).click()
        await aiPage.getByRole('button', { name: '第 1 段' }).click()
        assert.equal(await draftBox.inputValue(), seg1Edited, '切段往返后第 1 段已改文本不得丢失')
        await aiPage.getByRole('button', { name: '第 2 段' }).click()
        await aiPage.getByRole('button', { name: '逐句核查' }).click()
        await aiPage.locator('.claim-parts button').first().waitFor()
        report.longBriefSplitVerified = true

        // "Stranger random-click" chaos regression
        await aiPage.getByRole('button', { name: '从空白开始' }).click()
        await aiPage.locator('.dc-hero-secondary').click()
        await aiPage.getByLabel('证据助手').click()
        await aiPage.getByLabel('关闭助手').click()
        for (const tabLabel of ['三维演变', '遥感与实测', '交接与审计', '简报核查']) {
          await aiPage.locator('.dc-head nav').getByRole('button', { name: tabLabel }).click()
          await aiPage.waitForTimeout(180)
        }
        await aiPage.locator('.dc-grid svg polygon').first().click()
        await aiPage.getByRole('button', { name: '重置示例' }).click()
        assert.equal(await aiPage.getByRole('alert').count(), 0, '陌生人乱点操作不得触发错误弹窗或 alert')
        report.strangerChaosVerified = true
        await aiCtx.close()
      }

      report.viewports[`${width}x${height}`] = metrics
      assert.deepEqual(pageErrors, [], `${width}×${height} 控制台/页面报错: ${pageErrors.join('; ')}`)
      await context.close()
    }
  } finally {
    await browser.close()
  }

  // Test WebGL-disabled environment cleanly
  const noGlBrowser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--disable-webgl', '--disable-webgl2'],
  })
  try {
    const page = await noGlBrowser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null
        return orig.call(this, type, ...args)
      }
    })
    await page.route(/^https?:/, r => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
    await page.goto(origin + '/?pane=years')
    await page.getByText('三维滇池静态底图视图').waitFor()
    const fallbackText = await page.locator('.dc-obs-stage').innerText()
    assert.ok(fallbackText.includes('当前设备未启用三维加速'), '无 WebGL 须给出静态底图明确说明')
    assert.equal(fallbackText.includes('校验失败'), false)
    assert.equal(await page.getByRole('alert').count(), 0)
    const imgLoaded = await page.waitForFunction(() =>
      Array.from(document.images).some(i => i.src.includes('dianchi-lake-imagery.webp') && i.naturalWidth > 0)
    )
    assert.ok(imgLoaded)
    report.webglFallbackVerified = true
    await page.screenshot({ path: join(shotDir, 'tab1-webgl-fallback-1440x900.png') })
  } finally {
    await noGlBrowser.close()
  }

  // Capture online Esri z18-z19 smart-hybrid 3D screenshots when ArcGIS imagery loads cleanly
  const onlineBrowser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
  })
  try {
    const page = await onlineBrowser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.route(/^https?:/, r => {
      const u = new URL(r.request().url())
      if (u.origin === origin || u.hostname === 'server.arcgisonline.com') return r.continue()
      return r.abort()
    })
    await page.goto(origin + '/?pane=years&online=1')
    await page.waitForFunction(() => document.querySelector('.dc-obs-canvas')?.getAttribute('data-map-ready') === 'true')
    await page.waitForTimeout(1200)
    await page.screenshot({ path: join(shotDir, 'tab1-3d-1440x900.png') })

    // Fly to Haigeng z18 real shoreline (auto-hybrid z19 loads seamlessly)
    await page.getByRole('button', { name: '海埂岸线 z18' }).click()
    await page.waitForFunction(
      () => /Z\s*(?:17\.9\d|18\.00)/.test(document.querySelector('.dc-obs-telemetry')?.innerText || ''),
      undefined,
      { timeout: 10000 }
    )
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(2400)
    await page.screenshot({ path: join(shotDir, 'tab1-haigeng-z18-1440x900.png') })

    // Xishan real-terrain 3D + 3D extruded FAI bars + landmarks
    await page.getByRole('button', { name: '西山实景' }).click()
    await page.getByRole('button', { name: '3D 柱体' }).click()
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(1500)
    await page.screenshot({ path: join(shotDir, 'tab1-extrude-1440x900.png') })

    // Verify 3D practical tools (定位高值 + 132-month sparkline inspector + dataMode switch + 2-point measure)
    await page.getByRole('button', { name: '3D 柱体' }).click()
    await page.getByRole('button', { name: '海埂北岸' }).click()
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(900)
    await page.getByRole('button', { name: '定位高值' }).click()
    await page.waitForSelector('.dc-obs-inspector', { timeout: 6000 })
    const inspBefore = await page.locator('.dc-obs-inspector').innerText()
    assert.ok(/草海|外海北岸/.test(inspBefore), '格网读取卡应显示中文分区名')
    assert.ok((await page.locator('.dc-obs-sparkline polyline').count()) > 0, '格网读取卡应渲染 132 期走势折线')
    await page.getByRole('button', { name: '三维上一期' }).click()
    await page.waitForTimeout(150)
    const inspAfter = await page.locator('.dc-obs-inspector').innerText()
    assert.notEqual(inspAfter, inspBefore, '切换月份时格网实测读取卡应实时更新读数')
    await page.getByLabel('三维数据视图').selectOption('diff')
    await page.waitForTimeout(200)
    await page.getByLabel('三维数据视图').selectOption('fai')
    report.cell3DInspectorVerified = true
  } finally {
    await onlineBrowser.close()
  }

  const outJson = resolve(shotDir, '..', 'verify-public-demo.json')
  await writeFile(outJson, JSON.stringify(report, null, 2) + '\n', 'utf8')
  console.log('verify_public_demo 通过:', JSON.stringify(report))
} finally {
  server.close()
}
