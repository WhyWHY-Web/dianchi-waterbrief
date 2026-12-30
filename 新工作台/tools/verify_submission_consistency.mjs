import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const workbenchRoot = resolve(repoRoot, '新工作台')

const [briefSummary, specDoc, onePagerDoc, lanqiaoDoc, fixesDoc, holdoutHashRaw] = await Promise.all([
  readFile(resolve(repoRoot, 'submission/方案说明.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/作品说明书.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/评审一页纸.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/解决方案-蓝桥杯版.md'), 'utf8'),
  readFile(resolve(repoRoot, 'FIXES-v1.4.md'), 'utf8'),
  readFile(resolve(workbenchRoot, 'tools/fixtures/eval-80-holdout.sha256'), 'utf8'),
])

const holdoutSha = holdoutHashRaw.trim().split(/\s+/)[0]
assert.equal(holdoutSha.length, 64, 'eval-80-holdout.sha256 必须为 64 位 SHA-256')

// 1. 报名系统 50-500 字摘要限制（对应蓝桥杯竞赛规则）
const summaryTrimmed = briefSummary.trim()
const summaryLength = [...summaryTrimmed].length
assert.ok(
  summaryLength >= 50 && summaryLength <= 500,
  `submission/方案说明.md 字符数须在 50-500 之间，当前为 ${summaryLength}`
)

// 2. 严禁保留未填占位符
const forbiddenPlaceholders = /待\s*Step\s*4|TODO|TBD|未定占位/i
for (const [name, content] of [
  ['submission/方案说明.md', briefSummary],
  ['submission/作品说明书.md', specDoc],
  ['submission/评审一页纸.md', onePagerDoc],
  ['submission/解决方案-蓝桥杯版.md', lanqiaoDoc],
  ['FIXES-v1.4.md', fixesDoc],
]) {
  assert.equal(
    forbiddenPlaceholders.test(content),
    false,
    `${name} 中仍存在未替换的占位符（如 待 Step 4 / TODO / TBD）`
  )
}

// 3. 冻结数据集中位数与基准不变量一致性检查
const requiredInvariants = ['281', '132', '19,096', holdoutSha]
for (const [name, content] of [
  ['submission/作品说明书.md', specDoc],
  ['submission/评审一页纸.md', onePagerDoc],
  ['submission/解决方案-蓝桥杯版.md', lanqiaoDoc],
  ['FIXES-v1.4.md', fixesDoc],
]) {
  for (const inv of requiredInvariants) {
    assert.ok(content.includes(inv), `${name} 缺少冻结数据集不变量: ${inv}`)
  }
  assert.ok(
    content.includes('dev40') && content.includes('holdout40'),
    `${name} 必须同时写明 dev40 与 holdout40 分开指标，不可仅报混合或旧样本百分比`
  )
}

// 4. 关键指标在四份详述文档中的一致提取（至少保证安全违规数为 0 且同步出现实测百分比）
for (const [name, content] of [
  ['submission/作品说明书.md', specDoc],
  ['submission/评审一页纸.md', onePagerDoc],
  ['submission/解决方案-蓝桥杯版.md', lanqiaoDoc],
  ['FIXES-v1.4.md', fixesDoc],
]) {
  assert.ok(
    /安全违规.{0,12}0|safetyViolations[^0-9]*0/.test(content),
    `${name} 需明确标明安全违规数 0`
  )
}

console.log(
  JSON.stringify(
    {
      passed: true,
      summaryLength,
      holdoutSha256: holdoutSha,
      checkedFiles: [
        'submission/方案说明.md',
        'submission/作品说明书.md',
        'submission/评审一页纸.md',
        'submission/解决方案-蓝桥杯版.md',
        'FIXES-v1.4.md',
      ],
    },
    null,
    2
  )
)
