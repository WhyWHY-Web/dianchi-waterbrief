import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {filterQuery,parseFilter,recoveryError,selectCells,summarize} from './recovery-common.ts'
import {studyWindow} from './study-window.ts'
import type {Catalog,DianchiCell,DianchiPacket} from './recovery-types.ts'

const hash=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex')
export async function loadDianchi(root:string,folder='dianchi'){
  const dir=join(root,'recovery',folder)
  const m=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'))
  if(m.file!=='dianchi.json.gz'&&m.file!=='shore.json.gz')throw Error('滇池文件名未登记')
  const bytes=await readFile(join(dir,m.file))
  const version=hash(bytes)
  if(version!==m.sha256||bytes.length!==m.bytes)throw Error('滇池格网 SHA-256 或大小错误')
  const p:DianchiPacket=JSON.parse(gunzipSync(bytes).toString('utf8'))
  const {area,cells,periods,name,provenance,coverageWindow,sample}=p
  if(!sample&&(coverageWindow.from!==2015||coverageWindow.to!==2025))throw Error('研究窗不完整')
  const n=periods.length
  if(area!==m.area||p.index!==m.index||sample!==m.sample||JSON.stringify(p.window)!==JSON.stringify(studyWindow)
    ||n!==m.periods||!n||n!==(coverageWindow.to-coverageWindow.from+1)*12||coverageWindow.from<studyWindow.from
    ||coverageWindow.to>studyWindow.to||cells.length!==m.cells||!cells.length||new Set(cells.map(c=>c.id)).size!==cells.length)
    throw Error('滇池格网时段或数量错误')
  for(const [i,frame] of periods.entries()){
    const ym=new Date(Date.UTC(coverageWindow.from,i,1)).toISOString().slice(0,7)
    if(frame.start!==ym+'-01'||frame.end.slice(0,7)!==ym||frame.observedAt&&frame.observedAt.slice(0,7)!==ym)
      throw Error('滇池格网月份错位')
  }
  if(sample&&(coverageWindow.from!==2023||coverageWindow.to!==2025))throw Error('联调样例时间错误')
  let valid=0
  for(const c of cells){
    if(c.total!==n||c.valid!==c.level.filter(v=>v!==null).length||c.valid+c.missing!==n||
      sample&&(c.status!=='insufficient'||c.confirm!==null||c.decline!==null))throw Error('滇池格网状态或计数错误')
    if(!/^R\d{2}C\d{2}$/.test(c.id)||!(c.supportM2>0)
      ||[c.level,c.coverage,c.gaps,c.validity,c.base,c.delta].some(a=>a.length!==n))throw Error('滇池格网字段不完整')
    if(area==='shore'&&(c.ndvi?.length!==n||c.mndwi?.length!==n||
        c.level.some((v,i)=>v!==c.mndwi?.[i]||(v===null)!==(c.ndvi?.[i]===null))))throw Error('岸带双指标不一致')
    if(c.status==='recurrent'&&!(c.decline&&c.confirm&&c.rebound&&c.decline+1<c.confirm&&c.confirm<c.rebound&&c.rebound<=n))
      throw Error('反弹期次错误')
    for(const [i,v] of c.level.entries()){
      const rate=c.coverage[i],area=c.validity[i]
      if(!Number.isFinite(area)||area<0||area>c.supportM2||rate!==null&&Math.abs(rate-area/c.supportM2)>1e-6
        ||(v===null)!==(c.gaps[i]!==null)||v!==null&&(!Number.isFinite(v)||rate===null||rate<provenance.minimumCoverage||!periods[i].observedAt))
        throw Error('滇池观测缺测或有效面积不一致')
      if(v!==null)valid++
    }
  }
  if(valid!==m.valid||n*cells.length-valid!==m.missing)throw Error('滇池有效与缺测格次不一致')
  const start=periods[0].start.slice(0,7),end=periods[n-1].end.slice(0,7)
  const event={id:start+'_'+end,start,end,duration:n,exposures:[],candidates:cells.length,kind:'observationWindow'}
  const ruleVersion=sample?'dianchi-observations-v1':area==='shore'?'shore-observations-v1':'dianchi-relative-v1'
  const spec={area,version,index:p.index,eventId:event.id,qa:'standard',mask:'baseline',lag:0}
  const runId=hash(JSON.stringify([ruleVersion,spec])).slice(0,32)
  const totals=summary(cells)
  const counts={classified:cells.length,forest:0,complete:cells.filter(c=>!c.missing).length,candidates:cells.length,stable:0,rain:0,soils:0}
  const meta={area,name,version,counts,defaultRun:runId,choices:[{runId,spec}],bounds:provenance.bounds,
    periods:n,months:n,resolution:provenance.grid[4],viResolution:20,updated:periods.findLast(t=>t.observedAt)?.observedAt,
    license:provenance.license,sample,coverageWindow}
  const primary={area,name,runId,start,end,lastFrame:n-1,included:totals.included,judged:totals.judged,
    declined:totals.declined,confirmed:totals.confirmed,rain:0,statuses:totals.statuses}
  const book={area,version,rule:ruleVersion,gauges:[],events:[event],sample}
  const frames=periods.map((f,i)=>({...f,i,phase:'event',step:null}))
  const info={runId,spec,name,algorithm:hash(ruleVersion),window:p.window,coverageWindow,ruleVersion,sample,event,frames,
    counts,totals,warnings:p.warnings,provenance,phase:'completed',progress:100,layers:['level','quality'],
    axes:{delta:1,indexMin:-1,rain:0},excluded:{exposure:0,mask:0}}
  return {meta,primary,book,info,cells,manifest:m}
}

function summary(rows:DianchiCell[]){
  // Preserve one-based observation positions in the response, use elapsed months for the curve.
  const totals=summarize(rows.map(c=>{
    if(c.decline===null)return c
    const elapsed=c.confirm===null?null:c.confirm-c.decline
    const missing=c.level.findIndex((v,i)=>i>=c.decline!+1&&v===null)
    const possible=missing<0?elapsed:Math.min(missing+1-c.decline,elapsed??Infinity)
    return {...c,confirm:elapsed,possible}
  }))
  return {...totals,rain:0,declineRain:0,missingSoils:0,valid:rows.reduce((n,c)=>n+c.valid,0),missing:rows.reduce((n,c)=>n+c.missing,0)}
}

function integer(q:URLSearchParams,key:string,initial:number,min:number,max:number){
  const raw=q.get(key)
  if(raw===null)return initial
  if(!/^\d+$/.test(raw)||+raw<min||+raw>max)recoveryError('滇池格网分页或期次超出范围')
  return +raw
}

export function dianchiReader(root:string){
  let loading:Promise<Awaited<ReturnType<typeof loadDianchi>>[]>|undefined
  return async(path:string,q:URLSearchParams,catalog:()=>Promise<Catalog>)=>{
    const match=/^runs\/([0-9a-f]{32})(?:\/(cells|export)(?:\/(R\d{2}C\d{2}))?)?$/.exec(path)
    if(path!=='catalog'&&path!=='events'&&!match)return
    if(!match&&!['dianchi','shore'].includes(q.get('area')??''))return
    loading??=Promise.all(['dianchi-full','shore','dianchi'].map(folder=>loadDianchi(root,folder))).catch(e=>{loading=undefined;throw e})
    const all=await loading
    const studies=match?all:all.filter(s=>s.meta.sample===(q.get('sample')==='1'))
    if(path==='catalog'){
      return {mode:'service',canReview:false,window:studyWindow,algorithm:studies[0].info.algorithm,excluded:[],
        areas:studies.map(s=>s.meta),primary:studies.map(s=>s.primary)}
    }
    const study=studies.find(s=>match?s.info.runId===match[1]:s.meta.area===q.get('area'))
    if(!study)return
    const {meta,info,book,cells}=study
    if(q.has('version')&&q.get('version')!==meta.version)recoveryError('滇池输入版本已更新',409,'RECOVERY_VERSION')
    if(path==='events')return book
    if(!match?.[2])return info
    const filter=parseFilter(q)
    const selected=selectCells(cells,filter) as DianchiCell[]
    const totals=summary(selected)
    const result={runId:info.runId,filter,selection:info.runId+'?'+filterQuery(filter),totals,warnings:info.warnings}
    if(match[2]==='export'&&!match[3])return {...result,info,cells:selected}
    if(match[3]){
      if(match[2]!=='cells')recoveryError('无效的格网明细路径',404)
      const cell=cells.find(c=>c.id===match[3])??recoveryError('没有该滇池格网',404)
      return {runId:info.runId,cell,observations:info.frames.map((f,i)=>({...f,value:cell.level[i],
        valid:cell.validity[i],coverage:cell.coverage[i],gap:cell.gaps[i],baseline:cell.base[i],delta:cell.delta[i]}))}
    }
    const cursor=integer(q,'cursor',0,0,selected.length),limit=integer(q,'limit',100,1,500)
    const i=integer(q,'period',-1,0,info.frames.length-1)
    const page=selected.slice(cursor,cursor+limit).map(cell=>i<0?cell:Object.fromEntries(Object.entries(cell)
      .map(([key,v])=>[key,Array.isArray(v)&&v.length===info.frames.length?[v[i]]:v])))
    return {...result,cells:page,period:i<0?null:i,next:cursor+page.length<selected.length?cursor+page.length:null}
  }
}
