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
import { APP_VERSION } from '../src/version.ts'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.JINSHA_PLAYWRIGHT_MODULE || 'playwright-core')
const root = fileURLToPath(new URL('../', import.meta.url))

const { values } = parseArgs({
  options: {
    zip: { type: 'string' },
    site: { type: 'string' },
    commit: { type: 'string' },
    chrome: { type: 'string' },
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

async function extractZip(zipPath, targetDir) {
  const py = process.platform === 'win32' ? 'python' : 'python3'
  const res = spawnSync(
    py,
    ['-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zipPath, targetDir],
    { encoding: 'utf8' }
  )
  if (res.status === 0) return
  if (process.platform === 'win32') {
    const ps = spawnSync(
      'powershell',
      ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${targetDir.replace(/'/g, "''")}' -Force`],
      { encoding: 'utf8' }
    )
    if (ps.status === 0) return
    throw new Error('解压 ZIP 失败: ' + (res.stderr || ps.stderr))
  }
  const uz = spawnSync('unzip', ['-q', zipPath, '-d', targetDir], { encoding: 'utf8' })
  if (uz.status !== 0) throw new Error('解压 ZIP 失败: ' + (res.stderr || uz.stderr))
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
      ['scripts/export_web.mjs', '--dianchi', '--origin', origin, '--output', outSite],
      { cwd: root, encoding: 'utf8', env: { ...process.env } }
    )
    if (exp.status !== 0) throw new Error('export_web 失败: ' + (exp.stderr || exp.stdout))
  } finally {
    if (server.exitCode === null) server.kill()
  }
  return outSite
}

const scratch = await mkdtemp(join(tmpdir(), 'dianchi-offline-'))
let siteDir
try {
  if (values.zip) {
    siteDir = join(scratch, 'unzipped')
    await extractZip(resolve(values.zip), siteDir)
  } else if (values.site || process.env.DIANCHI_SITE) {
    siteDir = resolve(values.site || process.env.DIANCHI_SITE)
  } else {
    siteDir = await buildTempSite(scratch)
  }

  const release = JSON.parse(await readFile(join(siteDir, 'RELEASE.json'), 'utf8'))
  assert.match(release.gitCommit, /^[a-f0-9]{40}$/, '离线包 RELEASE.json.gitCommit 格式无效')
  if (values.commit) {
    assert.equal(release.gitCommit, values.commit, '离线包 RELEASE.json.gitCommit 与指定提交不一致')
  } else {
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
    if (head.status === 0 && /^[a-f0-9]{40}$/.test(head.stdout.trim())) {
      assert.equal(release.gitCommit, head.stdout.trim(), '离线包 RELEASE.json.gitCommit 应等于当前 HEAD')
    }
  }

  const httpServer = createServer(async (req, res) => {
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
  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 860 }, acceptDownloads: true, serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const externalRequests = []
    const pageErrors = []
    page.on('pageerror', (e) => pageErrors.push('pageerror: ' + e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') pageErrors.push('console: ' + m.text())
    })
    await page.route(/^https?:/, (r) => {
      const u = new URL(r.request().url())
      if (u.origin === origin) return r.continue()
      externalRequests.push(u.href)
      return r.abort()
    })

    // 1. Offline homepage + direct editable input + 4-issue demo + version footer
    await page.goto(origin + '/')
    await page.locator('#claim-review-title').waitFor()
    await page.locator('.dc-footer').waitFor()
    const draftInput = page.getByLabel('待审原文')
    await draftInput.waitFor()
    assert.equal(await draftInput.evaluate((el) => el.readOnly), false, '离线首页待审原文应默认可直接输入')
    const homeText = await page.locator('body').innerText()
    assert.ok(homeText.includes('这句话，能写进简报吗？'), '离线首页必须包含主标题')
    assert.ok(homeText.includes('核对滇池水华简报的数字、地点和月份'), '离线首页必须包含说明文案')
    assert.ok(homeText.includes(APP_VERSION), `离线首页页脚应显示 ${APP_VERSION}`)
    await page.locator('.claim-secondary-drawer > summary').click()
    await page.getByRole('button', { name: '四处越界 · 构造简报' }).click()
    await page.locator('.claim-parts button').first().waitFor()
    await page.locator('[aria-label="审稿证据"] h4').waitFor()
    assert.ok((await page.locator('body').innerText()).includes('401'), '离线首页核查后应显示 401 记录')

    // 2. Offline 3D fallback without WebGL + bundled 7-day wind/temp snapshot
    await page.goto(origin + '/?pane=years')
    await page.locator('[data-testid="terrain-2d-fallback"]').waitFor()
    assert.equal(await page.getByRole('alert').count(), 0, '断网无 WebGL 降级二维可读数图不得触发报错弹窗')
    const yearsText = await page.locator('body').innerText()
    assert.ok(yearsText.includes('七天风温与风向参考') && yearsText.includes('主导风向'), '断网应展示随包 7 天风温与风向快照')
    assert.equal(yearsText.includes('预报通道未接入'), false, '已有随包风温数据时不得显示预报通道未接入')

    // 3. Offline PDF / ZIP / XLSX downloads (in fresh isolated context using ?demo=1 public demo state)
    const methodsCtx = await browser.newContext({ viewport: { width: 1366, height: 860 }, acceptDownloads: true, serviceWorkers: 'block' })
    const methodsPage = await methodsCtx.newPage()
    methodsPage.setDefaultTimeout(15000)
    methodsPage.on('pageerror', (e) => pageErrors.push('methods pageerror: ' + e.message))
    await methodsPage.route(/^https?:/, (r) => {
      const u = new URL(r.request().url())
      if (u.origin === origin) return r.continue()
      externalRequests.push(u.href)
      return r.abort()
    })
    await methodsPage.goto(origin + '/?scene=methods&demo=1')
    await methodsPage.getByText('下载待签发交接包', { exact: true }).waitFor()
    methodsPage.once('dialog', (d) => d.accept())
    await methodsPage.getByRole('button', { name: '确认签发' }).click()
    await methodsPage.waitForSelector('button:has-text("下载签发版交接包")')
    const downloads = []
    for (const btnName of ['一页简报 PDF', '下载签发版交接包', /整批台账 XLSX/]) {
      const [dl] = await Promise.all([
        methodsPage.waitForEvent('download'),
        methodsPage.getByRole('button', { name: btnName }).click(),
      ])
      downloads.push(dl.suggestedFilename())
    }
    await methodsCtx.close()

    // 4. ?demo=ai offline deep link in isolated context (must NOT open DemoGuide, pauses at confirm, shows replay)
    const aiCtx = await browser.newContext({ viewport: { width: 1366, height: 860 }, serviceWorkers: 'block' })
    const aiPage = await aiCtx.newPage()
    aiPage.setDefaultTimeout(15000)
    aiPage.on('pageerror', (e) => pageErrors.push('ai pageerror: ' + e.message))
    await aiPage.route(/^https?:/, (r) => {
      const u = new URL(r.request().url())
      if (u.origin === origin) return r.continue()
      externalRequests.push(u.href)
      return r.abort()
    })
    await aiPage.goto(origin + '/?demo=ai')
    await aiPage.locator('.claim-send-confirm').waitFor()
    await aiPage.locator('.claim-ai-replay').waitFor()
    assert.equal(await aiPage.getByRole('dialog').count(), 0, '?demo=ai 不得弹出引导对话框遮挡界面')
    const aiText = await aiPage.locator('#claim-review-panel').innerText()
    assert.ok(aiText.includes('规则风险 0 项') && aiText.includes('AI 补充 2 项'), '?demo=ai 应展示回放参考与三段式结构')
    assert.ok(aiText.includes('非实时') && aiText.includes('glm-4-flash-250414'), '?demo=ai 应标明非实时模型回放记录')
    await aiCtx.close()

    assert.deepEqual(externalRequests, [], `断网环境产生了外网请求: ${externalRequests.join(', ')}`)
    assert.deepEqual(pageErrors, [], `离线页面错误: ${pageErrors.join('; ')}`)
    console.log(
      'verify_offline 通过:',
      JSON.stringify({
        gitCommit: release.gitCommit,
        version: APP_VERSION,
        downloads,
        externalRequests: 0,
        pageErrors: 0,
      })
    )
    await context.close()
  } finally {
    await browser.close()
    httpServer.close()
  }
} finally {
  await rm(scratch, { recursive: true, force: true }).catch(() => {})
}
