import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { APP_VERSION, RELEASE_TAG, RELEASE_ZIP_URL } from '../src/version.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const repoRoot = resolve(root, '..')

const { values } = parseArgs({
  options: {
    'local-only': { type: 'boolean', default: false },
    remote: { type: 'boolean', default: false },
    tag: { type: 'string', default: RELEASE_TAG },
    'web-zip': { type: 'string' },
    'win-zip': { type: 'string' },
    'pages-url': { type: 'string', default: 'https://whywhy-web.github.io/dianchi-waterbrief/' },
    'cloudbase-url': { type: 'string', default: 'https://dianchi-prod-d4gr6rxhz6b8abea4-1540439561.tcloudbaseapp.com/' },
  },
})

function run(cmd, args, cwd = repoRoot) {
  const res = spawnSync(cmd, args, { cwd, encoding: 'utf8' })
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed:\n${res.stderr || res.stdout}`)
  }
  return res.stdout.trim()
}

function readZipJson(zipPath, innerSuffix) {
  const py = process.platform === 'win32' ? 'python' : 'python3'
  const script = `
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
matches = [n for n in z.namelist() if n == sys.argv[2] or n.endswith('/' + sys.argv[2])]
assert matches, f"Missing {sys.argv[2]} in {sys.argv[1]}"
print(z.read(matches[0]).decode('utf-8-sig'))
`
  const out = run(py, ['-c', script, resolve(zipPath), innerSuffix])
  return JSON.parse(out)
}

// 1. Local version metadata parity
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
assert.equal('v' + pkg.version, APP_VERSION, 'package.json version 须与 src/version.ts 一致')
assert.equal(RELEASE_TAG, APP_VERSION)
assert.ok(RELEASE_ZIP_URL.endsWith('/' + RELEASE_TAG))

const mustMentionVersion = [
  resolve(repoRoot, 'README.md'),
  resolve(root, 'README.md'),
  resolve(repoRoot, 'docs', '部署说明-基层单位.md'),
  resolve(repoRoot, 'submission', '作品说明书.md'),
  resolve(repoRoot, 'submission', '评审一页纸.md'),
  resolve(repoRoot, 'submission', '答辩10问.md'),
  resolve(repoRoot, 'submission', '团队分工.md'),
]
for (const file of mustMentionVersion) {
  const text = await readFile(file, 'utf8')
  assert.ok(text.includes(APP_VERSION), `${file} 缺少当前版本号 ${APP_VERSION}`)
}
const teamDoc = await readFile(resolve(repoRoot, 'submission', '团队分工.md'), 'utf8')
assert.ok(teamDoc.includes('真名') || teamDoc.includes('真实姓名'), '团队分工.md 须写明真实姓名以报名系统为准')

if (values['local-only']) {
  console.log('verify_release --local-only 通过:', { version: APP_VERSION, tag: RELEASE_TAG, docsChecked: mustMentionVersion.length })
  process.exit(0)
}

// 2. Git commit / tag parity
const headSha = run('git', ['rev-parse', 'HEAD'])
assert.match(headSha, /^[a-f0-9]{40}$/)
const tagSha = run('git', ['rev-list', '-n', '1', values.tag])
assert.equal(tagSha, headSha, `本地 tag ${values.tag} (${tagSha}) 与 HEAD (${headSha}) 不一致`)

const tagCommitDate = new Date(run('git', ['show', '-s', '--format=%cI', tagSha]))

const dianchiTagOut = run('git', ['ls-remote', '--tags', 'dianchi', `refs/tags/${values.tag}^{}`, `refs/tags/${values.tag}`])
const dianchiLines = dianchiTagOut.split(/\r?\n/).filter(Boolean)
const dianchiTargetLine = dianchiLines.find((l) => l.includes('^{}')) || dianchiLines[0]
assert.ok(dianchiTargetLine, `远端 dianchi 缺少 tag ${values.tag}`)
const dianchiTagSha = dianchiTargetLine.split(/\s+/)[0]
assert.equal(dianchiTagSha, headSha, `远端 dianchi tag ${values.tag} (${dianchiTagSha}) 与 HEAD (${headSha}) 不一致`)

const giteeTagOut = run('git', ['ls-remote', '--tags', 'gitee', `refs/tags/${values.tag}^{}`, `refs/tags/${values.tag}`])
const giteeTagLines = giteeTagOut.split(/\r?\n/).filter(Boolean)
const giteeTargetLine = giteeTagLines.find((l) => l.includes('^{}')) || giteeTagLines[0]
assert.ok(giteeTargetLine, `远端 gitee 缺少 tag ${values.tag}`)
const giteeTagSha = giteeTargetLine.split(/\s+/)[0]
assert.equal(giteeTagSha, headSha, `远端 gitee tag ${values.tag} (${giteeTagSha}) 与 HEAD (${headSha}) 不一致`)

run('git', ['fetch', 'gitee', 'main'])
const giteeTree = run('git', ['rev-parse', 'FETCH_HEAD^{tree}'])
const workbenchTree = run('git', ['rev-parse', 'HEAD:新工作台'])
assert.equal(giteeTree, workbenchTree, `远端 gitee main 目录树 (${giteeTree}) 与 HEAD:新工作台 (${workbenchTree}) 不一致`)

// 3. Offline ZIP manifests parity
const summary = {
  version: APP_VERSION,
  tag: values.tag,
  headSha,
  dianchiTagSha,
  giteeTagSha,
  giteeTree,
}

if (values['web-zip']) {
  assert.ok(existsSync(values['web-zip']), 'Web ZIP 不存在: ' + values['web-zip'])
  const rel = readZipJson(values['web-zip'], 'RELEASE.json')
  assert.equal(rel.gitCommit, headSha, `Web ZIP RELEASE.json (${rel.gitCommit}) 与 HEAD (${headSha}) 不一致`)
  summary.webZipSha = rel.gitCommit
}

if (values['win-zip']) {
  assert.ok(existsSync(values['win-zip']), 'Windows ZIP 不存在: ' + values['win-zip'])
  const rel = readZipJson(values['win-zip'], 'RELEASE.json')
  const build = readZipJson(values['win-zip'], 'BUILD.json')
  assert.equal(rel.gitCommit, headSha, `Windows ZIP RELEASE.json (${rel.gitCommit}) 与 HEAD (${headSha}) 不一致`)
  assert.equal(build.gitCommit, headSha, `Windows ZIP BUILD.json (${build.gitCommit}) 与 HEAD (${headSha}) 不一致`)
  assert.equal(build.uncommittedChanges, false, 'Windows ZIP BUILD.json 不得包含未提交更改')
  assert.equal(build.version, pkg.version, `Windows ZIP version (${build.version}) 应为 ${pkg.version}`)
  summary.winZipSha = build.gitCommit
}

// 4. Online endpoints + GitHub Release assets parity
if (values.remote) {
  const bust = `?t=${Date.now()}`
  const pagesRes = await fetch(new URL('RELEASE.json' + bust, values['pages-url']))
  assert.equal(pagesRes.status, 200, 'GitHub Pages RELEASE.json 请求失败')
  const pagesJson = await pagesRes.json()
  assert.equal(pagesJson.gitCommit, headSha, `Pages RELEASE.json (${pagesJson.gitCommit}) 与 HEAD (${headSha}) 不一致`)
  summary.pagesSha = pagesJson.gitCommit

  const cbRes = await fetch(new URL('RELEASE.json' + bust, values['cloudbase-url']))
  assert.equal(cbRes.status, 200, 'CloudBase RELEASE.json 请求失败')
  const cbJson = await cbRes.json()
  assert.equal(cbJson.gitCommit, headSha, `CloudBase RELEASE.json (${cbJson.gitCommit}) 与 HEAD (${headSha}) 不一致`)
  summary.cloudbaseSha = cbJson.gitCommit

  const relRes = await fetch(`https://api.github.com/repos/WhyWHY-Web/dianchi-waterbrief/releases/tags/${encodeURIComponent(values.tag)}`, {
    headers: { 'User-Agent': 'dianchi-verify-release', Accept: 'application/vnd.github+json' },
  })
  assert.equal(relRes.status, 200, `GitHub Release ${values.tag} 接口请求失败 (${relRes.status})`)
  const relMeta = await relRes.json()
  assert.equal(relMeta.tag_name, values.tag)
  const expectedAssets = [
    `Dianchi-Workbench-Web-${pkg.version}.zip`,
    `Dianchi-Workbench-Web-${pkg.version}.zip.sha256`,
    `Dianchi-Workbench-Windows-x64-${pkg.version}.zip`,
    `Dianchi-Workbench-Windows-x64-${pkg.version}.zip.sha256`,
  ]
  for (const name of expectedAssets) {
    const asset = (relMeta.assets ?? []).find((a) => a.name === name)
    assert.ok(asset, `GitHub Release ${values.tag} 缺少资产 ${name}`)
    assert.ok(new Date(asset.updated_at) >= tagCommitDate, `Release 资产 ${name} 更新时间 (${asset.updated_at}) 早于 tag 提交时间`)
  }
  summary.releaseAssets = expectedAssets
}

console.log('verify_release 通过:', JSON.stringify(summary))
