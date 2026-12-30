import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dianchiReader } from '../server/recovery-dianchi.ts'
import { DATA_WINDOW } from '../src/version.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const repoRoot = resolve(root, '..')

const reader = dianchiReader(resolve(root, 'data'))
const catalog = await reader('catalog', new URLSearchParams('area=dianchi'))
const meta = catalog.areas.find((a) => a.area === 'dianchi')
assert.ok(meta, '缺少滇池默认批次目录')
const batch = await reader(`runs/${meta.defaultRun}/export`, new URLSearchParams())
const frames = batch.info.frames
const cells = batch.cells

let validSlots = 0
let missingSlots = 0
let leadingEmptyMonths = 0
let inSpanEmptyMonths = 0
let validObservedMonths = 0
let firstValidMonth = ''
const gapCounts = {
  noScene: 0,
  cloudShadowSnow: 0,
  lowCoverage: 0,
  noValidReflectance: 0,
}

for (let fi = 0; fi < frames.length; fi++) {
  let frameValid = 0
  for (const cell of cells) {
    const val = cell.level[fi]
    if (val != null) {
      validSlots++
      frameValid++
    } else {
      missingSlots++
      const reason = cell.gaps?.[fi]
      assert.ok(reason && reason in gapCounts, `未知缺测原因: ${cell.id}@${frames[fi].start} -> ${reason}`)
      gapCounts[reason]++
    }
  }
  const month = frames[fi].start.slice(0, 7)
  if (frameValid > 0) {
    validObservedMonths++
    if (!firstValidMonth) firstValidMonth = month
  } else if (!firstValidMonth) {
    leadingEmptyMonths++
  } else {
    inSpanEmptyMonths++
  }
}

const coverageMonths = frames.length - leadingEmptyMonths
const totalEmptyMonths = leadingEmptyMonths + inSpanEmptyMonths
const gapSum = Object.values(gapCounts).reduce((sum, n) => sum + n, 0)

assert.equal(frames.length, DATA_WINDOW.periods, '观测期数应为 132')
assert.equal(frames[0].start.slice(0, 7), DATA_WINDOW.start)
assert.equal(frames.at(-1).start.slice(0, 7), DATA_WINDOW.end)
assert.equal(cells.length, DATA_WINDOW.cells, '格网数应为 281')
assert.equal(frames.length * cells.length, DATA_WINDOW.slots, '总格期数应为 37,092')
assert.equal(firstValidMonth, DATA_WINDOW.firstValidMonth, '首个有效月应为 2017-12')
assert.equal(leadingEmptyMonths, DATA_WINDOW.leadingEmptyMonths, '前导空窗应为 35 个月')
assert.equal(coverageMonths, DATA_WINDOW.coverageMonths, '覆盖跨度应为 97 个月')
assert.equal(validObservedMonths, DATA_WINDOW.validObservedMonths, '实际有有效读数月份应为 77 个月')
assert.equal(inSpanEmptyMonths, DATA_WINDOW.inSpanEmptyMonths, '覆盖跨度内整月缺测应为 20 个月')
assert.equal(totalEmptyMonths, DATA_WINDOW.totalEmptyMonths, '合计整月缺测应为 55 个月')
assert.equal(validSlots, DATA_WINDOW.validSlots, '有效格期应为 17,996')
assert.equal(missingSlots, DATA_WINDOW.missingSlots, '缺测格期应为 19,096')
assert.deepEqual(gapCounts, DATA_WINDOW.gapCounts, '四类缺测分类计数字段应精确匹配')
assert.equal(gapSum, missingSlots, '四类缺测合计数必须等于总缺测 19,096')

// Scan active docs & submission files for stale tokens or unannotated old versions
const scanTargets = [
  resolve(repoRoot, 'README.md'),
  resolve(root, 'README.md'),
  resolve(repoRoot, 'docs', '部署说明-基层单位.md'),
  resolve(repoRoot, 'docs', '安全与隐私.md'),
  resolve(repoRoot, 'docs', '答辩预案.md'),
]
const submissionDir = resolve(repoRoot, 'submission')
for (const entry of await readdir(submissionDir)) {
  if (entry.endsWith('.md')) scanTargets.push(join(submissionDir, entry))
}
const srcFiles = []
async function collectSrc(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) await collectSrc(full)
    else if (/\.(ts|tsx|html)$/.test(entry.name)) srcFiles.push(full)
  }
}
await collectSrc(resolve(root, 'src'))

const forbiddenDocPatterns = [
  { name: 'file:///', regex: /file:\/\/\// },
  { name: '待填', regex: /待填(?!写)/ },
  { name: '0/231', regex: /0\/231/ },
  { name: '4 处失实', regex: /4\s*处失实/ },
]

for (const file of scanTargets) {
  if (!existsSync(file)) continue
  const text = await readFile(file, 'utf8')
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    for (const rule of forbiddenDocPatterns) {
      assert.equal(rule.regex.test(line), false, `文档禁用词命中 [${rule.name}] @ ${file}:${i + 1}: ${line.trim()}`)
    }
    if (/v1\.[01]\.0|1\.[01]\.0\.zip/.test(line)) {
      assert.ok(/历史版本|旧版/.test(line), `未标注历史版本的旧版本号命中 @ ${file}:${i + 1}: ${line.trim()}`)
    }
  }
}

for (const file of srcFiles) {
  const text = await readFile(file, 'utf8')
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    for (const rule of forbiddenDocPatterns) {
      assert.equal(rule.regex.test(line), false, `源码禁用词命中 [${rule.name}] @ ${file}:${i + 1}: ${line.trim()}`)
    }
    assert.equal(/v1\.[01]\.0|1\.[01]\.0\.zip/.test(line), false, `源码残留旧版本号 @ ${file}:${i + 1}: ${line.trim()}`)
  }
}

console.log(
  'verify_data_window 通过:',
  JSON.stringify({
    periods: frames.length,
    cells: cells.length,
    slots: frames.length * cells.length,
    firstValidMonth,
    leadingEmptyMonths,
    coverageMonths,
    validObservedMonths,
    inSpanEmptyMonths,
    totalEmptyMonths,
    validSlots,
    missingSlots,
    gapCounts,
    gapSum,
    scannedDocs: scanTargets.filter((f) => existsSync(f)).length,
    scannedSrc: srcFiles.length,
  })
)
