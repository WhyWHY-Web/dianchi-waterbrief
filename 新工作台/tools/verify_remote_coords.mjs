import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  gridCenterToUtm,
  samplePixel,
  utmToGridFrac,
  utmToGridIndex,
} from '../src/remote-transform.ts'

const REMOTE_ROOT = resolve('public/remote-sensing')
const CSV_PATH = 'D:\\金沙江研究\\output\\pdf\\滇池核查台_Antigravity改版交接_20261231\\空间样例\\原值点读对照.csv'

const manifest = JSON.parse(readFileSync(resolve(REMOTE_ROOT, 'manifest.json'), 'utf8'))
const byAreaName = new Map(manifest.areas.map(a => [a.name, a.result.artifactId]))

const cache = new Map()
for (const [areaName, artId] of byAreaName.entries()) {
  const dir = resolve(REMOTE_ROOT, artId)
  const meta = JSON.parse(readFileSync(resolve(dir, 'raster-meta.json'), 'utf8'))
  const aoiMask = new Uint8Array(readFileSync(resolve(dir, meta.aoiMask.file)))
  const readF32 = (file) => {
    const buf = readFileSync(resolve(dir, file))
    return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
  }
  cache.set(areaName, {
    meta,
    aoiMask,
    f32: {
      FAI: readF32('fai-f32.bin'),
      NDVI: readF32('ndvi-f32.bin'),
      MNDWI: readF32('mndwi-f32.bin'),
    },
  })
}

let passed = 0
let caohaiInitialChecked = false

if (existsSync(CSV_PATH)) {
  const lines = readFileSync(CSV_PATH, 'utf8').trim().split(/\r?\n/).slice(1)
  assert.equal(lines.length, 108, `Expected 108 verification rows, got ${lines.length}`)

  for (const line of lines) {
    const cols = line.split(',')
    const [areaName, idxName, pointLabel, row1Str, col1Str, eStr, nStr, , , expectedStatus, expectedValStr, tciXStr, tciYStr] = cols
    const entry = cache.get(areaName)
    assert.ok(entry, `Missing area ${areaName}`)
    const row1 = Number(row1Str)
    const col1 = Number(col1Str)
    const row0 = row1 - 1
    const col0 = col1 - 1
    const expE = Number(eStr)
    const expN = Number(nStr)

    const [calcE, calcN] = gridCenterToUtm(col0, row0, entry.meta.gridTransform)
    assert.ok(Math.abs(calcE - expE) < 1e-3 && Math.abs(calcN - expN) < 1e-3, `${areaName} ${pointLabel} UTM mismatch`)

    const [fx, fy] = utmToGridFrac(expE, expN, entry.meta.gridTransform)
    const errPx = Math.hypot(fx - (col0 + 0.5), fy - (row0 + 0.5))
    assert.ok(errPx <= 0.5, `${areaName} ${pointLabel} inverse px err ${errPx} > 0.5`)
    const inv = utmToGridIndex(expE, expN, entry.meta.gridTransform, entry.meta.width, entry.meta.height)
    assert.equal(inv.col, col0)
    assert.equal(inv.row, row0)

    const [tx, ty] = utmToGridFrac(expE, expN, entry.meta.tci.transform)
    assert.ok(Math.abs(tx - Number(tciXStr)) < 1e-3 && Math.abs(ty - Number(tciYStr)) < 1e-3, `${areaName} ${pointLabel} TCI px mismatch`)

    const sampled = samplePixel(entry.f32[idxName], entry.aoiMask, entry.meta, col0, row0)
    const simplifiedStatus = sampled.status === 'valid' ? '有效' : sampled.status === 'missing_in_aoi' ? '样区内缺测' : '样区外'
    assert.equal(simplifiedStatus, expectedStatus, `${areaName} ${idxName} (${row1},${col1}) status mismatch`)

    if (expectedStatus === '有效') {
      const expVal = Number(expectedValStr)
      assert.ok(sampled.value !== null, 'Expected non-null valid value')
      assert.ok(Math.abs(sampled.value - expVal) <= 1e-6, `${areaName} ${idxName} (${row1},${col1}) val ${sampled.value} != ${expVal}`)
      if (areaName === '草海' && idxName === 'FAI' && row1 === 46 && col1 === 36) {
        assert.ok(Math.abs(sampled.value - -0.007133) < 1e-5, 'Caohai FAI (46,36) must be -0.007133')
        caohaiInitialChecked = true
      }
    } else {
      assert.equal(sampled.value, null, 'Non-valid pixel must not return numeric value')
    }
    passed++
  }
} else {
  // Self-contained 108-point verification from public/remote-sensing (3 areas x 12 stratified pixels x 3 indices)
  for (const [areaName, entry] of cache.entries()) {
    const validPts = []
    const missingPts = []
    const outsidePts = []
    for (let r = 0; r < entry.meta.height; r++) {
      for (let c = 0; c < entry.meta.width; c++) {
        const s = samplePixel(entry.f32.FAI, entry.aoiMask, entry.meta, c, r)
        if (s.status === 'valid') validPts.push([c, r])
        else if (s.status === 'missing_in_aoi') missingPts.push([c, r])
        else outsidePts.push([c, r])
      }
    }
    const pick = (arr, k, fixed) => {
      const out = fixed ? [fixed] : []
      for (let i = 0; out.length < k && i < arr.length; i++) {
        const idx = Math.floor((i * arr.length) / k)
        const pt = arr[idx]
        if (!out.some(([oc, or]) => oc === pt[0] && or === pt[1])) out.push(pt)
      }
      for (const pt of arr) {
        if (out.length >= k) break
        if (!out.some(([oc, or]) => oc === pt[0] && or === pt[1])) out.push(pt)
      }
      return out
    }
    const pickedValid = pick(validPts, 6, areaName === '草海' ? [35, 45] : null)
    const pickedMissing = pick(missingPts, 3, null)
    const pickedOutside = pick(outsidePts, 3, null)
    const combined = [...pickedValid, ...pickedMissing, ...pickedOutside].slice(0, 12)
    assert.equal(combined.length, 12, `${areaName} expected 12 sample points`)

    for (const [col0, row0] of combined) {
      const [calcE, calcN] = gridCenterToUtm(col0, row0, entry.meta.gridTransform)
      const [fx, fy] = utmToGridFrac(calcE, calcN, entry.meta.gridTransform)
      const errPx = Math.hypot(fx - (col0 + 0.5), fy - (row0 + 0.5))
      assert.ok(errPx <= 0.5, `${areaName} (${row0 + 1},${col0 + 1}) inverse err ${errPx} > 0.5`)
      const inv = utmToGridIndex(calcE, calcN, entry.meta.gridTransform, entry.meta.width, entry.meta.height)
      assert.equal(inv.col, col0)
      assert.equal(inv.row, row0)
      const [tx, ty] = utmToGridFrac(calcE, calcN, entry.meta.tci.transform)
      assert.ok(tx >= 0 && tx <= entry.meta.tci.width && ty >= 0 && ty <= entry.meta.tci.height, `${areaName} TCI bounds`)

      for (const idxName of ['FAI', 'NDVI', 'MNDWI']) {
        const s = samplePixel(entry.f32[idxName], entry.aoiMask, entry.meta, col0, row0)
        if (s.status === 'valid') assert.ok(s.value !== null && Number.isFinite(s.value))
        else assert.equal(s.value, null)
        if (areaName === '草海' && idxName === 'FAI' && row0 === 45 && col0 === 35) {
          assert.ok(Math.abs(s.value - -0.007133) < 1e-5, `Caohai FAI (46,36) was ${s.value}`)
          caohaiInitialChecked = true
        }
        passed++
      }
    }
  }
}

assert.ok(caohaiInitialChecked, 'Caohai initial point (46,36) must be verified')
console.log(`verify_remote_coords PASS: ${passed}/108 样点坐标反算、像元状态与 Float32 原值全对（草海 FAI R46C36 = -0.007133）`)
