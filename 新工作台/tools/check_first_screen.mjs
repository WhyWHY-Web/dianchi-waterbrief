import {readFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const directory = fileURLToPath(new URL('../dist/',import.meta.url))
const manifest = JSON.parse(readFileSync(resolve(directory,'.vite/manifest.json'),'utf8'))
const kib = bytes => (bytes/1024).toFixed(1)+' KiB'
const read = file => readFileSync(resolve(directory,file))
function collect(keys) {
  const visited = new Set()
  const code = new Set()
  const assets = new Set()
  function visit(key) {
    if (visited.has(key)) return
    visited.add(key)
    const chunk = manifest[key]
    if (!chunk) throw new Error('构建清单缺少 '+key)
    code.add(chunk.file)
    for (const file of chunk.css ?? []) code.add(file)
    for (const file of chunk.assets ?? []) assets.add(file)
    for (const dependency of chunk.imports ?? []) visit(dependency)
  }
  keys.forEach(visit)
  return {code,assets,visited}
}

function budget(label,files,maximum,compressed=false) {
  const bytes = [...files].reduce((sum,file)=>{
    const contents=read(file)
    return sum+(compressed?gzipSync(contents).length:contents.length)
  },0)
  console.log(`${label} · ${kib(bytes)} / ${maximum} KiB`)
  if (bytes>=maximum*1024) throw new Error(`${label}超过 ${maximum} KiB 预算`)
}

const entries=Object.keys(manifest).filter(key=>manifest[key].isEntry)
const entry=collect(entries)
const annual=collect([...entries,'src/YearExplorer.tsx'])
const review=collect([...entries,'src/ClaimReview.tsx'])
for(const group of [entry,annual,review]){
  if([...group.code].some(file=>/echarts|maplibre|jspdf|html2canvas|station-snapshot-fallback/i.test(file)))throw Error('首屏不得包含图表库、三维地图、旧站点快照或 PDF 引擎')
}
for(const key of ['src/TerrainMap.tsx','src/MonitoringOverview.tsx','src/ComplianceCenter.tsx','src/ClaimReview.tsx']){
  if(!manifest[key]||entry.visited.has(key))throw Error('缺少延迟加载入口 '+key)
}
budget('河湖生态会审入口 JS/CSS gzip',entry.code,200,true)
budget('首批图像与静态资源',entry.assets,64)
budget('会审含逐句审稿 JS/CSS gzip',review.code,200,true)
budget('历年四图 JS/CSS gzip',annual.code,200,true)
