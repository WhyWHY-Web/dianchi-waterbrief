import assert from 'node:assert/strict'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, join, resolve, sep } from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.JINSHA_PLAYWRIGHT_MODULE || 'playwright-core')

const siteDir = resolve(process.env.DIANCHI_SITE || 'dist-public')
const chromePath = process.env.JINSHA_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' }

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

try {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
  const page = await ctx.newPage()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
  await page.route(/^https?:/, (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))

  // 1. Tab 0: 90-second 4-step walkthrough + H04 evidence-first reveal + 待核源 + ReviewSheetModal
  const clickWalkthrough = async (re) => {
    if (await page.getByRole('button', { name: '返回原句' }).count()) {
      await page.getByRole('button', { name: '返回原句' }).click()
    }
    const drawer = page.locator('.claim-secondary-drawer')
    if (await drawer.count()) {
      if (!(await drawer.evaluate((el) => el.hasAttribute('open')))) {
        await drawer.locator('> summary').click()
      }
    }
    await page.getByRole('button', { name: re }).click()
  }
  await page.goto(origin + '/')
  await page.locator('#claim-review-title').waitFor()
  await page.locator('.dc-grid-details > summary').click()
  await page.getByLabel('格网编号').waitFor()

  // Step 1/4: T03 口径矛盾 — H04 must show evidence first and hide suggestion until revealed
  await clickWalkthrough(/1\/4 口径矛盾/)
  await page.locator('.claim-handbook-card').waitFor()
  assert.equal(await page.locator('#claim-review-panel .claim-diff').count(), 0, 'H04 默认应先展示原件出处与页码，暂不展示改写差异')
  await page.getByRole('button', { name: /已核对原件出处与页码/ }).click()
  await page.locator('#claim-review-panel .claim-diff').waitFor()
  const t03Text = await page.locator('#claim-review-panel').innerText()
  assert.ok(t03Text.includes('11.4%') && t03Text.includes('正文第 500 页'), 'T03 应显示 D28 正文第 500 页与 11.4% 改写')

  // Step 2/4: T09 正确放行
  await clickWalkthrough(/2\/4 正确放行/)
  await page.waitForFunction(() => document.querySelector('.claim-ruling-title .claim-verdict-badge')?.textContent === '支持')

  // Step 3/4: T07 同源冲突 -> 待核源
  await clickWalkthrough(/3\/4 待核源挂起/)
  await page.waitForFunction(() => document.querySelector('.claim-ruling-title .claim-verdict-badge')?.textContent === '待核源')
  await page.locator('.claim-conflict-grid').waitFor()
  const conflictText = await page.locator('.claim-conflict-grid').innerText()
  assert.ok(conflictText.includes('42.36%') && conflictText.includes('41.67%'), 'T07 应并列展示摘要与 §3.1 冲突数值')

  // Step 4/4: T17 局部外推 + 暂挂要求补证 + printable 「一页核查单」
  await clickWalkthrough(/4\/4 局部外推/)
  await page.waitForFunction(() => document.querySelector('.claim-ruling-title .claim-verdict-badge')?.textContent === '证据不足')
  await page.getByRole('button', { name: /暂挂.*补证/ }).click()
  await page.getByRole('button', { name: '一页核查单' }).first().click()
  const sheetDialog = page.getByRole('dialog', { name: '一页核查单' })
  await sheetDialog.waitFor()
  const sheetText = await sheetDialog.innerText()
  assert.ok(sheetText.includes('原文能找到') && sheetText.includes('缺测没有填零') && sheetText.includes('新增事实已有证据'), '一页核查单必须含三项终检勾选')
  await page.getByLabel('关闭一页核查单').click()

  // 2. Tab 2: Field verification upgrades (4-state status, below_dl, flux load checker, doubt card)
  await page.goto(origin + '/?scene=overview')
  await page.getByLabel('入湖负荷口径核验器').waitFor()
  await page.getByLabel('总磷/指标浓度 (mg/L)').fill('0.08')
  const blockedFlux = await page.getByLabel('入湖负荷口径核验器').innerText()
  assert.ok(blockedFlux.includes('缺同期入湖流量'), '缺流量时应阻止推算入湖负荷')
  await page.getByLabel('同期入湖流量 (m³/s)').fill('10')
  const computedFlux = await page.getByLabel('入湖负荷口径核验器').innerText()
  assert.ok(computedFlux.includes('69.12 kg/d'), '填写浓度 0.08 mg/L 与流量 10 m³/s 应算出 69.12 kg/d')
  await page.getByRole('button', { name: '手动添加一条水质/实测记录' }).click()
  await page.getByLabel('实测质量状态').selectOption('below_dl')
  await page.getByLabel(/^检出限/).waitFor()
  await page.getByLabel('外业诚实结果').selectOption('无法判断')

  // 3. Tab 3: Consolidated single appendix + 32-case baseline & Holdout 7/13 + verified references
  await page.goto(origin + '/?scene=methods')
  await page.getByLabel('一条主路径').waitFor()
  const preText = await page.locator('body').innerText()
  assert.equal(preText.includes('7/13'), false, 'Tab 3 折叠态不应露出 Holdout 7/13')
  await page.locator('.audit-appendix > summary').click()
  await page.getByLabel('32 题回归基线与独立未见 Holdout 对照').waitFor()
  const benchText = await page.getByLabel('32 题回归基线与独立未见 Holdout 对照').innerText()
  assert.ok(benchText.includes('回归全过（32/32）') && benchText.includes('7/13') && benchText.includes('1/13'), 'Tab 3 必须同屏并列 32/32 回归与 Holdout 7/13')
  await page.getByLabel('核查依据库与公开数据重算台账').waitFor()
  const libText = await page.getByLabel('核查依据库与公开数据重算台账').innerText()
  assert.ok(libText.includes('116,783') && libText.includes('561,207') && libText.includes('DB5301/T 56-2021 废止详情'))
  assert.equal(await page.locator('a[href*="10.18307/2027.0311"]').count(), 0, '未入库 DOI 严禁渲染为可点链接')
  await page.getByRole('button', { name: /仅看已实测可公开核验/ }).click()
  const allLibText = await page.getByLabel('核查依据库与公开数据重算台账').innerText()
  assert.ok(allLibText.includes('D01') && allLibText.includes('待核'), '切换全部后应可见 D01 显式标为待核')
  assert.equal(await page.locator('a[href*="10.18307/2027.0311"]').count(), 0, '展开待核条目后 D01 仍不得挂失效 DOI 链接')

  assert.deepEqual(errors, [], '浏览器不得产生控制台或脚本报错: ' + errors.join('; '))
  console.log('verify_handbook_browser 通过: 90s演练/H04证据先行/待核源/一页核查单/Tab2负荷口径与四态/Tab3收口与核查依据库全部真实浏览器验证零报错。')
  await ctx.close()
  await browser.close()
} finally {
  server.close()
}
