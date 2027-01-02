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
import { dianchiReader } from '../server/recovery-dianchi.ts'
import { promptVersion, services } from '../server/ai-evidence.ts'
import { buildSafeRevisedDraft, checkClaims } from '../src/claim-review.ts'
import { AICallError, reviewLanguage } from '../src/ai-client.ts'
import worker from '../worker/index.ts'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.JINSHA_PLAYWRIGHT_MODULE || 'playwright-core')
const root = fileURLToPath(new URL('../', import.meta.url))
const { values } = parseArgs({ options: { site: { type: 'string' }, chrome: { type: 'string' } } })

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

// =========================================================================
// Part 1: Deterministic Node unit & integration checks (P0-1~P0-5)
// =========================================================================
const reader = dianchiReader(resolve(root, 'data'))
const catalog = await reader('catalog', new URLSearchParams('area=dianchi'))
const meta = catalog.areas.find((a) => a.area === 'dianchi')
assert.ok(meta)
const batch = await reader(`runs/${meta.defaultRun}/export`, new URLSearchParams())
const cx = { info: batch.info, rows: batch.cells, visible: batch.cells, catalog, selection: `${meta.defaultRun}?` }

// P0-1: Single-cell numeric checks across cell IDs, rounding, mismatch, missing, word order, and commas
for (const sentence of [
  'R01C10 2021年10月 FAI是-0.01766。',
  'R28C03 2021年10月 FAI是0.0011216。',
  'R05C01 2021年10月 FAI是-0.0117039。',
  '2021年10月R01C10的FAI是-0.01766。',
  '2021年10月，R01C10的FAI是-0.01766。',
]) {
  const rows = checkClaims(cx, sentence)
  assert.ok(rows.length >= 1 && rows.every((r) => r.verdict === '支持'), `P0-1 应支持: ${sentence} -> ${JSON.stringify(rows.map((r) => r.gaps))}`)
  assert.ok(rows.some((r) => r.understanding.scope === 'cell' && r.refs.length === 1), `P0-1 应绑定单格: ${sentence}`)
}

const mismatchRows = checkClaims(cx, 'R01C10 2021年10月 FAI是0.50。')
assert.equal(mismatchRows[0].verdict, '矛盾')
assert.ok(mismatchRows[0].gaps[0].includes('-0.0176606'), 'P0-1 数值不符应给出原值')

const missingCellRows = checkClaims(cx, 'R01C10 2015年1月 FAI是0.10。')
assert.equal(missingCellRows[0].verdict, '矛盾')
assert.ok(missingCellRows[0].gaps[0].includes('缺测') && missingCellRows[0].gaps[0].includes('不能写成数字'))

// P0-2: Punctuation invariance & sentence context propagation
const noComma = checkClaims(cx, '2025年10月滇池全湖水质优。')
const withComma = checkClaims(cx, '2025年10月，滇池全湖水质优。')
assert.equal(noComma[0].verdict, '矛盾')
assert.ok(noComma[0].gaps[0].includes('全湖轻度污染'))
assert.equal(withComma.length, 1, '纯日期前缀不应独立产出判支持行')
assert.equal(withComma[0].verdict, '矛盾', '带逗号后月报矛盾不得丢失')
assert.ok(withComma[0].gaps[0].includes('全湖轻度污染'))

const longComma = checkClaims(cx, '2025年10月，滇池全湖水质优，草海的水华已全面消失，说明治理成效显著。')
assert.equal(longComma.length, 3)
assert.equal(longComma[0].verdict, '矛盾')
assert.equal(longComma[1].verdict, '范围不明')
assert.equal(longComma[2].verdict, '证据不足')

// P0-3: Strict safe revised draft gate
const safeA = buildSafeRevisedDraft(cx, longComma)
assert.equal(safeA.ready, false)
assert.equal(safeA.text, '')
assert.equal(safeA.blockers.length, 3)

const safeB = buildSafeRevisedDraft(cx, checkClaims(cx, '2021年10月，R01C10的FAI是0.50。'))
assert.equal(safeB.ready, false)
assert.equal(safeB.text, '')
assert.ok(!safeB.text.includes('0.50'))

// P0-5: Synonymous attribution equivalence
const effA = checkClaims(cx, '2023年草海水华比2020年明显好转，说明治理有效。')
const effB = checkClaims(cx, '2023年草海水华比2020年明显好转，说明治理成效显著。')
assert.deepEqual(
  effA.map((r) => ({ v: r.verdict, g: r.gaps, lr: r.lakeRisks })),
  effB.map((r) => ({ v: r.verdict, g: r.gaps, lr: r.lakeRisks })),
  '治理有效 与 治理成效显著 必须同判同理由'
)

// P0-4: Worker diagnostic passthrough & reviewLanguage cache
const env = { AI_LIMIT: { limit: async () => ({ success: true }) }, JINSHA_ZHIPU_API_KEY: 'test-key' }
const origFetch = globalThis.fetch
try {
  globalThis.fetch = async () =>
    Response.json({ error: { code: 'invalid_api_key', message: 'secret-upstream-detail' } }, { status: 401 })
  const workerRes = await worker.fetch(
    new Request('https://worker.example/', {
      method: 'POST',
      headers: { Origin: 'https://whywhy-web.github.io', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: 'language-review',
        protocol: 3,
        model: services[1],
        sentence: '阴雨遮挡没拍清的那几处水域。',
        evidence: [{ id: 'E1', text: '缺测保留空值。' }],
      }),
    }),
    env
  )
  assert.equal(workerRes.status, 502)
  assert.equal(workerRes.headers.get('X-Jinsha-Upstream-Status'), '401')
  const workerJson = await workerRes.json()
  assert.equal(workerJson.status, 401)
  assert.equal(workerJson.code, 'invalid_api_key')
  assert.ok(!JSON.stringify(workerJson).includes('secret-upstream-detail'), '不得泄露上游 raw body')

  globalThis.__JINSHA_TEST_AI_URL__ = 'https://worker.example/'
  let langCalls = 0
  globalThis.fetch = async () => {
    langCalls++
    if (langCalls === 1) {
      return Response.json(
        { error: 'upstream', status: 429, code: '1302', traceId: 'dc_test429' },
        { status: 502, headers: { 'X-Jinsha-Upstream-Status': '429', 'X-Jinsha-Trace': 'dc_test429' } }
      )
    }
    return Response.json(
      {
        model: services[1],
        promptVersion: promptVersion({ task: 'language-review', model: services[1], protocol: 3, sentence: '测试句', evidence: [{ id: 'E1', text: '证据' }] }),
        result: { risks: [] },
      },
      { headers: { 'X-Jinsha-Trace': 'dc_ok1' } }
    )
  }
  await assert.rejects(
    reviewLanguage('失败测试句', [{ id: 'E1', text: '证据' }], new AbortController().signal),
    (err) => err instanceof AICallError && err.upstreamStatus === 429 && err.upstreamCode === '1302' && err.message.includes('HTTP 429')
  )
  const r1 = await reviewLanguage('缓存测试句', [{ id: 'E1', text: '证据' }], new AbortController().signal)
  const r2 = await reviewLanguage('缓存测试句', [{ id: 'E1', text: '证据' }], new AbortController().signal)
  assert.equal(r1.fromCache, false)
  assert.equal(r2.fromCache, true)
  assert.equal(langCalls, 2, '同句重复 reviewLanguage 应命中内存缓存')
} finally {
  globalThis.fetch = origFetch
  delete globalThis.__JINSHA_TEST_AI_URL__
}

// =========================================================================
// Part 2: End-to-End Playwright check of all 8 manual regression sentences,
//         4 tabs, PDF/ZIP/XLSX, AI 502 vs live single-POST, and 1440/375 viewports
// =========================================================================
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

const scratch = await mkdtemp(join(tmpdir(), 'dianchi-fix-brief-'))
let httpServer
try {
  const siteDir = values.site ? resolve(values.site) : process.env.DIANCHI_SITE ? resolve(process.env.DIANCHI_SITE) : await buildTempSite(scratch)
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
  const origin = `http://127.0.0.1:${httpServer.address().port}`

  const chromeExe = values.chrome || process.env.JINSHA_CHROME
  const launchOpts = chromeExe
    ? { executablePath: chromeExe, headless: true, args: ['--disable-webgl', '--disable-webgl2'] }
    : { ...(process.platform === 'win32' && !process.env.CI ? { channel: 'chrome' } : {}), headless: true, args: ['--disable-webgl', '--disable-webgl2'] }

  const browser = await chromium.launch(launchOpts)
  const manualResults = []
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    await page.addInitScript(() => {
      if (!globalThis.__JINSHA_TEST_AI_URL__) globalThis.__JINSHA_TEST_AI_URL__ = 'https://ai.hicedu.cn/'
    })
    const errors = []
    let allowExpected502 = false
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') {
        if (allowExpected502 && /50[24]/.test(m.text())) return
        errors.push('console: ' + m.text())
      }
    })
    await page.route(/^https?:/, (r) => {
      const u = new URL(r.request().url())
      return u.origin === origin ? r.continue() : r.abort()
    })

    await page.goto(origin + '/')
    await page.locator('#claim-review-title').waitFor()
    const box = page.getByLabel('待审原文')
    await box.waitFor()
    const manualSentences = [
      '2025年10月滇池全湖水质优。',
      '2025年10月，滇池全湖水质优。',
      '2025年10月，滇池全湖水质优，草海的水华已全面消失，说明治理成效显著。',
      'R01C10 2021年10月 FAI是-0.01766。',
      'R01C10 2021年10月 FAI是0.50。',
      '2021年10月，R01C10的FAI是-0.01766。',
      '2023年草海水华比2020年明显好转，说明治理有效。',
      '2025年12月草海表层水华已消失，水质达到III类。',
    ]

    for (const sentence of manualSentences) {
      await box.fill(sentence)
      await page.getByRole('button', { name: '核对这句话' }).click()
      await page.locator('.claim-parts button').first().waitFor()
      await page.locator('.claim-issue').first().waitFor()
      await page.locator('.claim-result').first().waitFor()
      await page.waitForFunction((s) => (document.querySelector('#claim-review-panel .claim-parts')?.innerText || '').includes(s.slice(0, 6)), sentence)
      const panelText = await page.locator('#claim-review-panel').innerText()
      const partSummaries = await page.locator('.claim-parts button').allInnerTexts()
      const resultText = await page.locator('.claim-result').innerText()
      const copyBriefDisabled = await page.getByRole('button', { name: /复制.*修订稿/ }).isDisabled()
      manualResults.push({
        sentence,
        parts: partSummaries.map((s) => s.replace(/\s+/g, ' ').trim()),
        copyBriefDisabled,
        hasBlockedBanner: resultText.includes('不能自动生成安全修订稿'),
        summaryLine: (await page.locator('.brief-insights header h4').innerText().catch(() => '')).trim(),
      })

      if (sentence === '2025年10月滇池全湖水质优。') {
        assert.ok(panelText.includes('全湖轻度污染'), '应引 2025-10 月报')
        assert.ok(!panelText.includes('尚未定位到明确的风险片段'), 'P1-5 矛盾不得与尚未定位同屏')
        assert.equal(copyBriefDisabled, true)
      }
      if (sentence === '2025年10月，滇池全湖水质优。') {
        assert.ok(panelText.includes('全湖轻度污染'), '逗号后月报矛盾不得丢失')
      }
      if (sentence.includes('全面消失')) {
        assert.equal(copyBriefDisabled, true, 'P0-3 示例 A 必须阻断复制')
        assert.ok(resultText.includes('不能自动生成安全修订稿'))
      }
      if (sentence === 'R01C10 2021年10月 FAI是-0.01766。') {
        assert.ok(panelText.includes('单格实测比对') && panelText.includes('-0.0176606'), 'P0-1 页面须写出格号、期次、原值')
        assert.equal(copyBriefDisabled, false, '全支持句允许复制参考修订稿')
      }
      if (sentence === 'R01C10 2021年10月 FAI是0.50。') {
        assert.ok(panelText.includes('数值不符') && panelText.includes('-0.0176606'))
        assert.equal(copyBriefDisabled, true, 'P0-3 示例 B 0.50 必须阻断复制')
      }
      if (sentence === '2021年10月，R01C10的FAI是-0.01766。') {
        await page.locator('.claim-parts button').first().click()
        const secPanel = await page.locator('#claim-review-panel').innerText()
        assert.ok(secPanel.includes('R01C10') && secPanel.includes('-0.0176606'))
        assert.equal(copyBriefDisabled, false)
      }
      if (sentence === '2023年草海水华比2020年明显好转，说明治理有效。') {
        assert.ok(panelText.includes('暗示治理成效或单一成因') || panelText.includes('同期观测缺少独立对照'))
      }
      if (sentence === '2025年12月草海表层水华已消失，水质达到III类。') {
        assert.ok(panelText.includes('表层水华不能判定国考水质'))
      }
      await page.getByRole('button', { name: '返回原句' }).click()
      await box.waitFor()
    }

    // P0-4 + P1-1 Unified AI Entry Browser check:
    // ONLY 1 primary AI button (AI 结构化解析（实验性）), 0 legacy AI 语义复核 buttons,
    // 429/1305 vs timeout UI distinction, inline 一键重试 AI 解析 (reuses confirmed payload), and conflict copy gate
    assert.equal(await page.getByRole('button', { name: /AI 语义复核/ }).count(), 0, 'P1-1 不得再对外保留旧 AI 语义复核按钮')
    let aiMode = '429'
    let aiRequests = []
    await page.route('https://ai.hicedu.cn/**', async (route) => {
      const reqBody = JSON.parse(route.request().postData() || '{}')
      aiRequests.push(reqBody.task)
      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'X-Jinsha-Trace, X-Jinsha-Worker-Ms, X-Jinsha-Upstream-Ms, X-Jinsha-Upstream-Status',
      }
      if (aiMode === '429') {
        return route.fulfill({
          status: 502,
          headers: { ...corsHeaders, 'X-Jinsha-Trace': 'dc_mock429', 'X-Jinsha-Upstream-Status': '429' },
          contentType: 'application/json',
          body: JSON.stringify({ error: 'upstream', status: 429, code: '1305', traceId: 'dc_mock429' }),
        })
      }
      if (aiMode === '504') {
        return route.fulfill({
          status: 504,
          headers: { ...corsHeaders, 'X-Jinsha-Trace': 'dc_mock504' },
          contentType: 'application/json',
          body: JSON.stringify({ error: 'timeout', traceId: 'dc_mock504' }),
        })
      }
      if (reqBody.task === 'extract-lake-claims') {
        return route.fulfill({
          status: 200,
          headers: { ...corsHeaders, 'X-Jinsha-Trace': 'dc_parse200', 'X-Jinsha-Worker-Ms': '15', 'X-Jinsha-Upstream-Ms': '140' },
          contentType: 'application/json',
          body: JSON.stringify({
            model: reqBody.model,
            promptVersion: promptVersion(reqBody),
            result: {
              claims: [
                {
                  quote: 'R01C10的FAI是-0.01766',
                  scope: 'whole_lake',
                  cells: [],
                  period: '2021-10',
                  metric: 'bloom',
                  value: null,
                  claim: 'scope_overclaim',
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
        status: 400,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'unexpected-legacy-task' }),
      })
    })

    // 1. Unified entry on H03 demo button opens ClaimAiConfirm without sending
    await page.getByRole('button', { name: /AI 解析示例/ }).click()
    await page.waitForFunction((s) => (document.querySelector('#claim-review-panel textarea')?.value || '').includes(s), '阴雨遮挡没拍清')
    await page.getByRole('region', { name: 'AI 结构化解析发送确认' }).waitFor()
    assert.equal(aiRequests.length, 0, '点击示例与打开确认面板前不得发出任何请求')

    // 2. HTTP 429 / 1305 test -> distinct UI label + 一键重试 AI 解析 button + 0 AI candidates
    allowExpected502 = true
    aiMode = '429'
    await page.getByRole('button', { name: '确认执行 AI 结构化解析' }).click()
    await page.waitForFunction(() => document.querySelector('#claim-review-panel')?.innerText.includes('上游限频 HTTP 429'), undefined, { timeout: 20000 })
    assert.deepEqual(aiRequests, ['extract-lake-claims'], '单次点击只能产生 1 次 POST')
    const panel429 = await page.locator('#claim-review-panel').innerText()
    assert.ok(panel429.includes('1305') && panel429.includes('dc_mock429'), '限频失败必须展示错误码 1305 与 traceId')
    assert.ok(!panel429.includes('AI 补充 2 项'), '失败时不得显示回放计数 AI 补充 2 项')
    await page.getByRole('button', { name: '一键重试 AI 解析' }).waitFor()

    // 3. Click 一键重试 AI 解析 -> reuses confirmed payload (NO re-entering confirm dialog!), test 504 timeout distinction
    aiMode = '504'
    aiRequests = []
    await page.getByRole('button', { name: '一键重试 AI 解析' }).click()
    await page.waitForFunction(() => document.querySelector('#claim-review-panel')?.innerText.includes('请求超时'), undefined, { timeout: 20000 })
    assert.deepEqual(aiRequests, ['extract-lake-claims'], '一键重试只能产生 1 次 POST 且不需重填')

    // 4. Switch to conflicting 200 on single-cell sentence -> side-by-side conflict card & copy gate
    allowExpected502 = false
    await page.goto(origin + '/')
    await page.locator('#claim-review-title').waitFor()
    const backBtn = page.getByRole('button', { name: '返回原句' })
    await backBtn.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {})
    if (await backBtn.isVisible()) await backBtn.click()
    const freshBox = page.getByLabel('待审原文')
    await freshBox.waitFor()
    await freshBox.fill('2021年10月，R01C10的FAI是-0.01766。')
    await page.getByRole('button', { name: '核对这句话' }).click()
    await page.locator('.claim-parts button').first().waitFor()
    aiMode = '200'
    aiRequests = []
    await page.getByRole('button', { name: '检查这句的含义（AI）' }).click()
    await page.getByRole('region', { name: 'AI 结构化解析发送确认' }).waitFor()
    assert.equal(aiRequests.length, 0, '未确认执行 AI 结构化解析前不得发网')
    await page.getByRole('button', { name: '确认执行 AI 结构化解析' }).click()
    await page.waitForFunction(() => document.querySelector('#claim-review-panel')?.innerText.includes('AI 结构化解析已完成'), undefined, { timeout: 20000 })
    assert.deepEqual(aiRequests, ['extract-lake-claims'], '结构化解析 200 只能产生 1 次 POST')
    const panel200 = await page.locator('#claim-review-panel').innerText()
    assert.ok(panel200.includes('glm-4-flash-250414') && panel200.includes('dc_parse200') && /\d+\s*ms/.test(panel200), 'live 成功应展示模型/耗时/trace')
    await page.locator('.claim-parts button').first().click()
    await page.locator('.claim-conflict-grid').waitFor()
    const conflictText = await page.locator('.claim-conflict-grid').innerText()
    assert.ok(conflictText.includes('规则解析') && conflictText.includes('AI 解析'), '冲突必须并列展示规则与 AI 解析')
    assert.equal(await page.getByRole('button', { name: /复制.*修订稿/ }).isDisabled(), true, '冲突未人工选择前必须阻断复制参考修订稿')
    await page.getByRole('button', { name: '采信规则解析' }).click()
    assert.equal(await page.getByRole('button', { name: /复制.*修订稿/ }).isDisabled(), false, '人工选择采信规则解析后恢复可复制')

    // Verify 375x812 mobile viewport has no horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto(origin + '/')
    await page.locator('#claim-review-title').waitFor()
    const overflow375 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.equal(overflow375, 0, `375 宽存在横向滚动: ${overflow375}`)

    assert.deepEqual(errors, [], '浏览器运行报错: ' + errors.join('; '))
    console.log(JSON.stringify({ passed: true, manualResults, overflow375 }, null, 2))
    await context.close()
  } finally {
    await browser.close()
  }
} finally {
  if (httpServer) httpServer.close()
  await rm(scratch, { recursive: true, force: true }).catch(() => {})
}
