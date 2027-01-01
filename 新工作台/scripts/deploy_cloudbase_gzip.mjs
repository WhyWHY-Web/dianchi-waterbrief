import { spawnSync } from 'node:child_process'
import { createHmac, createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'

const { values } = parseArgs({
  options: {
    site: { type: 'string' },
    env: { type: 'string', default: 'dianchi-prod-d4gr6rxhz6b8abea4' },
    concurrency: { type: 'string', default: '6' },
    'dry-run': { type: 'boolean', default: false },
  },
})

if (!values.site) {
  console.error('用法: node scripts/deploy_cloudbase_gzip.mjs --site <dir> [--env <envId>]')
  process.exit(2)
}

const siteDir = resolve(values.site)
const envId = values.env
const concurrency = Math.max(1, Number(values.concurrency) || 6)

function runTcbJson(args) {
  const res = spawnSync('tcb', args, {
    shell: process.platform === 'win32',
    encoding: 'utf8',
    windowsHide: true,
  })
  if (res.status !== 0) {
    throw new Error(`tcb ${args.join(' ')} 失败 (${res.status}): ${res.stderr || res.stdout}`)
  }
  const text = (res.stdout || '').trim()
  const jsonStart = text.indexOf('{')
  if (jsonStart < 0) {
    throw new Error(`tcb ${args.join(' ')} 未返回 JSON: ${text}`)
  }
  return JSON.parse(text.slice(jsonStart))
}

function sha1Hex(input) {
  return createHash('sha1').update(input).digest('hex')
}

function hmacSha1Hex(key, msg) {
  return createHmac('sha1', key).update(msg).digest('hex')
}

function cosEncode(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

function cosSign({ secretId, secretKey, method, pathname, headers }) {
  const now = Math.floor(Date.now() / 1000)
  const keyTime = `${now - 60};${now + 1800}`
  const signKey = hmacSha1Hex(secretKey, keyTime)
  const lowerHeaders = {}
  for (const [k, v] of Object.entries(headers)) {
    lowerHeaders[k.toLowerCase()] = String(v)
  }
  const headerKeys = Object.keys(lowerHeaders).sort()
  const headerList = headerKeys.join(';')
  const httpHeaders = headerKeys.map((k) => `${k}=${cosEncode(lowerHeaders[k])}`).join('&')
  const encodedPath = pathname.split('/').map((seg) => encodeURIComponent(seg)).join('/')
  const httpString = `${method.toLowerCase()}\n${encodedPath}\n\n${httpHeaders}\n`
  const stringToSign = `sha1\n${keyTime}\n${sha1Hex(httpString)}\n`
  const signature = hmacSha1Hex(signKey, stringToSign)
  return `q-sign-algorithm=sha1&q-ak=${encodeURIComponent(secretId)}&q-sign-time=${keyTime}&q-key-time=${keyTime}&q-header-list=${headerList}&q-url-param-list=&q-signature=${signature}`
}

const GZIP_EXTS = new Set(['.js', '.mjs', '.css', '.html', '.json', '.svg'])
const CONTENT_TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.gz': 'application/gzip',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.bin': 'application/octet-stream',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
}

function collectFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      out.push(...collectFiles(full))
    } else if (st.isFile()) {
      const key = relative(siteDir, full).replace(/\\/g, '/')
      out.push({ full, key })
    }
  }
  return out
}

function prepareObject({ full, key }) {
  const ext = extname(key).toLowerCase()
  const raw = readFileSync(full)
  const shouldGzip = GZIP_EXTS.has(ext)
  const body = shouldGzip ? gzipSync(raw, { level: 9 }) : raw
  const contentType = CONTENT_TYPES[ext] || 'application/octet-stream'
  const isEntry = key === 'index.html' || key === 'RELEASE.json'
  const cacheControl = isEntry
    ? 'no-cache, must-revalidate'
    : key.startsWith('assets/')
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=3600'
  return {
    key,
    isEntry,
    shouldGzip,
    rawBytes: raw.length,
    uploadBytes: body.length,
    body,
    contentType,
    cacheControl,
  }
}

async function uploadOne({ host, creds, item }) {
  const pathname = '/' + item.key
  const encodedUrlPath = pathname.split('/').map((seg) => encodeURIComponent(seg)).join('/')
  const url = `https://${host}${encodedUrlPath}`
  const signHeaders = {
    host,
    'content-length': item.body.length,
    'content-type': item.contentType,
    'cache-control': item.cacheControl,
    'x-cos-security-token': creds.token,
  }
  if (item.shouldGzip) {
    signHeaders['content-encoding'] = 'gzip'
  }

  let lastErr
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const authorization = cosSign({
        secretId: creds.secretId,
        secretKey: creds.secretKey,
        method: 'PUT',
        pathname,
        headers: signHeaders,
      })
      const reqHeaders = {
        'Content-Type': item.contentType,
        'Cache-Control': item.cacheControl,
        'x-cos-security-token': creds.token,
        Authorization: authorization,
      }
      if (item.shouldGzip) {
        reqHeaders['Content-Encoding'] = 'gzip'
      }
      const res = await fetch(url, {
        method: 'PUT',
        headers: reqHeaders,
        body: item.body,
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new Error(`COS PUT ${item.key} HTTP ${res.status}: ${text.slice(0, 300)}`)
      }
      return
    } catch (err) {
      lastErr = err
      if (attempt < 2) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)))
    }
  }
  throw lastErr
}

async function runPool(items, limit, fn) {
  let idx = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const cur = items[idx++]
      await fn(cur)
    }
  })
  await Promise.all(workers)
}

const files = collectFiles(siteDir).map(prepareObject)
const nonEntry = files.filter((f) => !f.isEntry)
const entryFiles = files.filter((f) => f.isEntry).sort((a, b) => (a.key === 'RELEASE.json' ? -1 : 1) - (b.key === 'RELEASE.json' ? -1 : 1))

const gzippedCount = files.filter((f) => f.shouldGzip).length
const rawTotal = files.reduce((s, f) => s + f.rawBytes, 0)
const uploadTotal = files.reduce((s, f) => s + f.uploadBytes, 0)

if (values['dry-run']) {
  console.log(JSON.stringify({ dryRun: true, envId, siteDir, totalFiles: files.length, gzippedCount, rawTotal, uploadTotal, entryLast: entryFiles.map((e) => e.key) }, null, 2))
  process.exit(0)
}

const detail = runTcbJson(['hosting', 'detail', '-e', envId, '--json'])
const secrets = runTcbJson(['secrets', 'get', '-e', envId, '--json'])
const bucket = detail?.data?.bucket
const region = detail?.meta?.target?.region || 'ap-shanghai'
const cdnDomain = detail?.data?.cdnDomain
const creds = secrets?.data

if (!bucket || !creds?.secretId || !creds?.secretKey || !creds?.token) {
  throw new Error('未能从 tcb CLI 获取完整的 COS 桶或临时凭证信息')
}

const host = `${bucket}.cos.${region}.myqcloud.com`

await runPool(nonEntry, concurrency, (item) => uploadOne({ host, creds, item }))
for (const item of entryFiles) {
  await uploadOne({ host, creds, item })
}

console.log(
  JSON.stringify(
    {
      deployed: true,
      envId,
      bucket,
      region,
      cdnUrl: cdnDomain ? `https://${cdnDomain}/` : null,
      totalFiles: files.length,
      gzippedCount,
      rawTotalBytes: rawTotal,
      uploadTotalBytes: uploadTotal,
      gzipSavedBytes: rawTotal - uploadTotal,
      entryUploadedLast: entryFiles.map((e) => e.key),
    },
    null,
    2
  )
)
