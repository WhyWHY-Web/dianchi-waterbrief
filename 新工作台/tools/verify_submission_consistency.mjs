import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const workbenchRoot = resolve(repoRoot, '新工作台')

const [
  factsRaw,
  pkgRaw,
  versionTs,
  rootReadme,
  workbenchReadme,
  briefSummary,
  specDoc,
  onePagerDoc,
  lanqiaoDoc,
  scriptDoc,
  qaDoc,
  clickCardDoc,
  aiDoc,
  teamDoc,
  holdoutHashRaw,
] = await Promise.all([
  readFile(resolve(workbenchRoot, 'data/version-facts.json'), 'utf8'),
  readFile(resolve(workbenchRoot, 'package.json'), 'utf8'),
  readFile(resolve(workbenchRoot, 'src/version.ts'), 'utf8'),
  readFile(resolve(repoRoot, 'README.md'), 'utf8'),
  readFile(resolve(workbenchRoot, 'README.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/方案说明.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/作品说明书.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/评审一页纸.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/解决方案-蓝桥杯版.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/演示视频脚本.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/答辩10问.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/评委现场3次点击卡.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/AI使用说明.md'), 'utf8'),
  readFile(resolve(repoRoot, 'submission/团队分工.md'), 'utf8'),
  readFile(resolve(workbenchRoot, 'tools/fixtures/eval-80-holdout.sha256'), 'utf8'),
])

const facts = JSON.parse(factsRaw)
const pkg = JSON.parse(pkgRaw)
const holdoutSha = holdoutHashRaw.trim().split(/\s+/)[0]
assert.equal(holdoutSha.length, 64, 'eval-80-holdout.sha256 必须为 64 位 SHA-256')
assert.equal(facts.holdoutSha256, holdoutSha, 'version-facts.json 与 holdout sha256 不一致')
assert.equal(pkg.version, facts.semver, `package.json 版本必须为 ${facts.semver}`)
assert.ok(versionTs.includes(`APP_VERSION = '${facts.version}'`), `src/version.ts 必须导出 ${facts.version}`)

// 1. 报名系统 50-500 字摘要限制（对应蓝桥杯竞赛规则）
const summaryTrimmed = briefSummary.trim()
const summaryLength = [...summaryTrimmed].length
assert.ok(
  summaryLength >= 50 && summaryLength <= 500,
  `submission/方案说明.md 字符数须在 50-500 之间，当前为 ${summaryLength}`
)

// 2. 严禁保留未填占位符及过时版本号
const forbiddenPlaceholders = /待\s*Step\s*4|TODO|TBD|未定占位/i
const activeDocs = [
  ['README.md', rootReadme],
  ['新工作台/README.md', workbenchReadme],
  ['submission/方案说明.md', briefSummary],
  ['submission/作品说明书.md', specDoc],
  ['submission/评审一页纸.md', onePagerDoc],
  ['submission/解决方案-蓝桥杯版.md', lanqiaoDoc],
  ['submission/演示视频脚本.md', scriptDoc],
  ['submission/答辩10问.md', qaDoc],
  ['submission/评委现场3次点击卡.md', clickCardDoc],
  ['submission/AI使用说明.md', aiDoc],
  ['submission/团队分工.md', teamDoc],
]

for (const [name, content] of activeDocs) {
  assert.equal(forbiddenPlaceholders.test(content), false, `${name} 存在未替换占位符`)
  assert.ok(content.includes(facts.version), `${name} 必须同步更新为当前定稿版本 ${facts.version}`)
  assert.equal(
    /v1\.4\.0|1\.4\.0|v1\.2\.0|1\.2\.0/.test(content),
    false,
    `${name} 仍残存旧版版本号 (v1.4.0 / v1.2.0)`
  )
}

// 3. 数据集、31 题门禁与 108 像元校验不变量检查
const requiredInvariants = [
  String(facts.dataWindow.waterCells),
  String(facts.dataWindow.periods),
  '19,096',
  facts.dataWindow.firstValidMonth,
  '31/31',
  '108/108',
  holdoutSha,
]
for (const [name, content] of [
  ['submission/作品说明书.md', specDoc],
  ['submission/评审一页纸.md', onePagerDoc],
  ['submission/解决方案-蓝桥杯版.md', lanqiaoDoc],
]) {
  for (const inv of requiredInvariants) {
    assert.ok(content.includes(inv), `${name} 缺少事实不变量: ${inv}`)
  }
  assert.ok(
    content.includes('dev40') && content.includes('holdout40'),
    `${name} 必须同时写明 dev40 与 holdout40 分开指标`
  )
  assert.ok(
    /安全违规.{0,12}0|safetyViolations[^0-9]*0/.test(content),
    `${name} 需明确标明安全违规数 0`
  )
}

console.log(
  JSON.stringify(
    {
      passed: true,
      version: facts.version,
      summaryLength,
      holdoutSha256: holdoutSha,
      checkedFiles: activeDocs.map(([n]) => n),
    },
    null,
    2
  )
)
