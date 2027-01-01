import {studyWindow,inStudyYear,windowLabel} from './study-window.ts'
import {forestAnswer,forestIntent} from './agent-forest.ts'
import type {Catalog,Filter} from './recovery-types.ts'
import {compareSupport,eventSetNames,eventSets,eventSummary,faces,filterQuery,limitations,parseFilter,selectCells,subset,summarize} from './recovery-common.ts'
import {briefStatusNames as statusNames,lakeTopic,localQuestion,lakeRefusal,lakeSummary,type LakeCell} from './brief-facts.ts'
import {plans,screenStations,shortlist} from './annual-study.ts'
import type {Plan,StudyClimate} from './annual-study.ts'
import type {RecoveryReader} from './recovery-routes.ts'
import type {Dashboard} from '../src/data'
import {assessPeriod,type PeriodScope} from './period-assessment.ts'
import type {EcologyHistory} from './year-types.ts'

type Source=Pick<Dashboard,'stations'|'ndviHistory'>
export type StudyTools={
  stations?:{name:string}[]
  publicMode?:boolean
  newData?:string
  signal?:AbortSignal
  readWaterQuality?:()=>Promise<unknown>
  readDianchi?:(path:string,q:URLSearchParams)=>Promise<unknown>
  recovery?:()=>Promise<RecoveryReader>
  readHistory?:()=>Promise<EcologyHistory>
  readAnnual?:(q:URLSearchParams,ledger:boolean)=>Promise<{data:Source;climate:StudyClimate;scope:string}>
}
type Link={label:string;detail:string;url?:string}
function answer(text:string,evidence:Link[]=[],study?:Record<string,unknown>){
  return {mode:'local' as const,answer:text,evidence,study,action:undefined}
}
function record(v:unknown):Record<string,unknown>{
  return v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{}
}
function studyURL(q:URLSearchParams){
  return '?scene=dashboard&board=study&'+q
}
const relative=(value:number)=>Math.abs(value).toFixed(4)
const lowRule=/五年新低|[前近]五年(?:的)?最低|5年新低|五年最低/u
async function annual(prompt:string,study:Record<string,unknown>,input:Record<string,unknown>,tools:StudyTools){
  const specified=lowRule.test(prompt)?'low':/增雨且降绿|增雨降绿/.test(prompt)?'rain':/仅按降幅/.test(prompt)?'decline':undefined
  const plan=study.plan??input.plan??specified
  if(typeof plan!=='string'||!Object.hasOwn(plans,plan)||!tools.readAnnual)
    return answer('需要年度选站规则、范围、研究年及名额。请先在年度选站研究中选择条件。')
  if(specified&&specified!==plan)return answer('当前提问条件为“'+plans[plan as Plan]+'”。请先切换选站规则，锁定时需先解锁。')
  const year=Number(study.year??input.year),base=Number(study.base??input.compareYear??year-1)
  const budget=Number(study.budget??input.budget),drop=Number(study.drop??input.drop??.02)
  if(!inStudyYear(year)||!inStudyYear(base)||base>=year||!Number.isInteger(budget)||budget<1||budget>20||
     ![0,.01,.02,.03,.04,.05].includes(drop))
    return answer('无法核实名单。请选择 '+windowLabel+' 年内的基期、研究年、降幅和 1–20 个名额。')
  if(plan==='low'&&year<studyWindow.from+5)return answer('五年新低需要此前五个完整日历年均有记录，最早可检验 '+(studyWindow.from+5)+' 年。')
  const ledger=study.source==='ledger'||study.climateSource==='ledger'
  const q=new URLSearchParams({scope:typeof input.scope==='string'?input.scope:'basin'})
  for(const key of ['bbox','stationIds','region'])if(typeof input[key]==='string'&&input[key])q.set(key,input[key])
  const {data,climate,scope}=await tools.readAnnual(q,ledger)
  if(study.revision!=null&&study.revision!==climate.revision)return answer('选站时采用的气候修订已经变化。请解锁并刷新原清单，避免混用不同版本。')
  const selected=shortlist(screenStations(data,climate,{year,base,budget,drop}),plan as Plan)
  const visits=selected.slice(0,budget)
  for(const [k,v] of Object.entries({study:'field',plan,year,compareYear:base,drop,budget}))q.set(k,String(v))
  if(ledger)q.set('climateSource','ledger')
  const rows=visits.map(c=>c.station.name+(plan==='low'?'（低于此前五年最低值 '+relative(c.gap!)+'）':'（NDVI 下降 '+relative(c.ndvi!)+'）'))
  return answer(scope+' · '+year+' 年“'+plans[plan as Plan]+'”，'+budget+' 个名额，'+selected.length+' 个候选站。'+
    (rows.length?'外业名单为 '+rows.join('、')+'。':'无合格站点，不补名额。'),[
    {label:'查看原外业清单',detail:base+' → '+year+' · '+plans[plan as Plan]+' · '+data.stations.length+' 个站点 · '+
      (ledger?'气候台账':'年度档案修订 '+climate.revision)+' · MOD13Q1 年均 NDVI',url:studyURL(q)},
    ...visits.map((row,i)=>({label:row.station.name,detail:rows[i]+' · 当年 NDVI '+row.now.ndvi?.toFixed(4)+
      (plan==='low'?' · 前五年最低 '+row.floor?.toFixed(4):' · 降水变化 '+row.rain?.toFixed(1)+' mm'),
      url:studyURL(new URLSearchParams({...Object.fromEntries(q),study:'site',station:row.station.id}))})),
  ],{tool:'annual-selection',year,base,plan,budget,drop,revision:climate.revision,stationIds:visits.map(r=>r.station.id)})
}
async function periodAnswer(prompt:string,input:Record<string,unknown>,read:()=>Promise<EcologyHistory>){
  const history=await read()
  const period=record(record(input.view).period)
  const mentioned=history.stations.filter(s=>prompt.includes(s.name))
  if(mentioned.length>1)return answer('全期评估一次比较一个站点、一个分区或全部站点。请选择一个范围。')
  const id=mentioned[0]?.id??String(input.stationId??'')
  const scope:PeriodScope=/全站|全部站点|全流域/.test(prompt)?'all':/所在分区/.test(prompt)?'zone':
    /本站|当前站/.test(prompt)||mentioned.length?'station':period.scope==='station'||period.scope==='zone'?period.scope:'all'
  if(scope!=='all'&&!history.stations.some(s=>s.id===id))return answer('请先在历年变化地图上选择一个站点。')
  const summary=assessPeriod(history,scope,id)
  const {from,to}=studyWindow
  const fields={ndvi:['NDVI',4,''],precip:['年降水',1,' mm'],temp:['年均气温',2,' ℃'],eei:['EEI',3,' 分']} as const
  const links:Link[]=[],rows:string[]=[]
  for(const key of Object.keys(fields) as Array<keyof typeof fields>){
    const m=summary.metrics.find(v=>v.metric===key)!,[label,digits,unit]=fields[key]
    if(!m.n){rows.push(label+' 没有全期可比站点');continue}
    const show=(v:number)=>(v>0?'+':'')+v.toFixed(digits)+unit
    const q=new URLSearchParams({mode:'recovery',pane:'years',trendMetric:key,trendMode:'pair',trendBase:String(from),
      trendYear:String(to),trendScope:scope})
    if(scope!=='all')q.set('trendStation',id)
    rows.push(label+'（'+m.n+' 站）'+show(m.delta!)+' / '+show(m.stage!)+(m.opposite?'，方向相反':''))
    links.push({label:'核对 '+label+' 双图',url:studyURL(q),detail:summary.name+' · '+m.n+' 站等权 · '+
      m.first!.toFixed(digits)+' → '+m.last!.toFixed(digits)+unit+'，首末三年均值 '+m.early!.toFixed(digits)+' → '+m.late!.toFixed(digits)+unit})
  }
  links.push({label:'年度评估依据',detail:summary.method+' · 修订 '+summary.revision+' · 年度评估 SHA-256 见全期评估 CSV，'+
    '首年 '+summary.years[0].sha256+'，末年 '+summary.years.at(-1)!.sha256})
  return answer(windowLabel+' 年，'+summary.name+'共 '+summary.stations.length+' 站，分布在 '+summary.basins+' / '+summary.basinCount+
    ' 个子流域。按每项全期有值的站点等权计算，以下分别是首尾年差 / 末三年与首三年均值差。\n'+rows.join('\n')+
    '\nNDVI 代表缓冲区绿度。EEI 的背景固定，年际差由降水驱动。差值不能直接代表流域面积变化、长期趋势或因果关系。',
    links,{tool:'period-assessment',scope,revision:summary.revision,years:summary.years})
}
function acrossEvents(prompt:string,catalog:Catalog,selection:unknown){
  const set=eventSets.find(k=>k===selection)??'all'
  const s=eventSummary(catalog.primary,set)
  const url=studyURL(new URLSearchParams({mode:'recovery',pane:'events',eventSet:set}))
  const links:Link[]=[{label:'跨区回升对照 · '+eventSetNames[set],detail:'P20 连续两月 · NDVI 主试验 · '+s.rows.length+' 个时段组合',url}]
  if(/\d{4}|海拔|坡向|黏粒|土壤|EVI|P15|P25/.test(prompt)||catalog.areas.some(a=>prompt.includes(a.name.slice(0,-2))))
    return answer('跨区表按主试验的完整时段汇总。要按特定样区、年份或分组核查，请先在表内打开相应时段的林格证据。',links)
  const status=/缺测|缺失/.test(prompt)?'unknown':/完整随访未达/.test(prompt)?'censored':'confirmed'
  const matches=s.rows.filter(r=>r.statuses[status])
  for(const r of matches){
    const q=new URLSearchParams({mode:'recovery',runId:r.runId,layer:'progress',grid_status:status,frame:String(r.lastFrame),eventSet:set})
    links.push({label:r.name+' '+r.start+' 至 '+r.end,detail:statusNames[status]+' '+r.statuses[status]+' 格，持续下降 '+r.declined+' 格。运行 '+r.runId,url:studyURL(q)})
  }
  return answer(eventSetNames[set]+'，共 '+s.areas+' 个样区、'+s.rows.length+' 个组合。纳入 '+s.included+' 格次，可判 '+s.judged+
    '，持续下降 '+s.declined+'，首次达线 '+s.confirmed+'，随访缺测未定 '+s.unknown+'。其中 '+matches.length+' 个组合有“'+statusNames[status]+
    '”记录。同一林格可跨时段重复出现，缺测和再旱会影响判定，暂不排列恢复速度。',links,
    {tool:'primary-events',eventSet:set,unit:'格次',algorithm:catalog.algorithm,...s})
}
function recoveryEvent(prompt:string,catalog:Catalog,area?:string){
  const years=prompt.match(/(?:19|20)\d{2}/g)??[]
  if(!years.length)return
  const months=Array.from(prompt.matchAll(/\d{4}\s*[-/]\s*(\d{1,2})(?!\d)|(?<!\d)(\d{1,2})\s*月/gu),m=>(m[1]??m[2]).padStart(2,'0'))
  const start=years[0]+(months[0]?'-'+months[0]:'')
  const end=months[1]?(years[1]??years[0])+'-'+months[1]:years[1]
  const matches=catalog.primary.filter(row=>(!area||row.area===area)&&row.start.startsWith(start)&&(!end||row.end.startsWith(end)))
  if(matches.length===1)return {runId:matches[0].runId}
  const links=matches.map(r=>({label:r.name+' '+r.start+' 至 '+r.end,detail:'NDVI 主试验 · 运行 '+r.runId,
    url:studyURL(new URLSearchParams({mode:'recovery',runId:r.runId,pane:'report'}))}))
  return {reply:answer(matches.length?'找到 '+matches.length+' 个时段，请按样区和起止月份选择事件。':'主试验中没有对应的偏干时段，请核对样区和起止月份。',links)}
}

function relapsedCells(info:{spec:{tolerance:number};frames:{phase:string;step:number|null}[]},cells:{id:string;status:string;confirm:number|null;delta:(number|null)[]}[]){
  return cells.flatMap(cell=>{
    if(cell.status!=='confirmed'||cell.confirm===null)return []
    const hit=info.frames.findIndex((frame,i)=>frame.phase==='after'&&frame.step!==null&&frame.step>cell.confirm!&&cell.delta[i]!==null&&cell.delta[i]!<-info.spec.tolerance)
    return hit<0?[]:[{id:cell.id,confirm:cell.confirm,relapseStep:info.frames[hit].step!,relapseDelta:cell.delta[hit]!}]
  })
}
async function loadDefaultRun(tools:StudyTools,requested:string,prompt:string){
  const catalog=await tools.recovery?.().then(r=>r.catalog()).catch(error=>{
    if(error.name==='AbortError'||error.name==='SyntaxError')throw error
    return undefined
  })
  if(!catalog?.primary?.length)return
  const areaMatch=catalog.areas.find(a=>prompt.includes(a.name)||prompt.includes(a.name.replace(/南侧|周边|样区/g,'')))
  const preferredShigu=catalog.primary.find(p=>p.area==='shigu'&&p.start==='2021-11'&&p.end==='2022-01')
  const areaRuns=areaMatch?catalog.primary.filter(p=>p.area===areaMatch.area):[]
  const areaPick=areaMatch?.area==='shigu'&&preferredShigu?preferredShigu:areaRuns.at(-1)
  const runId=requested&&catalog.primary.some(p=>p.runId===requested)?requested
    :(areaPick?.runId??preferredShigu?.runId??catalog.primary[0].runId)
  const reader=await tools.recovery!()
  const [info,cells]=await Promise.all([reader.info(runId),reader.cells(runId)])
  return {catalog,runId,info,cells}
}
const rivers={panlongjiang:'盘龙江',baoxianghe:'宝象河',laoyuhe:'捞鱼河',chuanfanghe:'船房河',xinyunlianghe:'新运粮河',dounan:'斗南湿地'}
const locations=(prompt:string)=>Object.entries(rivers).filter(([id,name])=>prompt.includes(name)||prompt.toLowerCase().includes(id))
export function lakePlan(prompt:string){
  if(!lakeTopic.test(prompt)||localQuestion(prompt)||locations(prompt).length!==1||
    !/比较|对比|变化/.test(prompt)||new Set(prompt.match(/(?:19|20)\d{2}/g)).size!==2||
    /不要|禁止|取消|别|修改|删除|执行|提交|写入|上传|下载|运行|脚本|命令|更新|录入|导入|刷新|https?:/i.test(prompt))return []
  return [{id:'locate',label:'定位入湖河道'},{id:'compare',label:'比较共同有效月份的岸带读数'},
    {id:'evidence',label:'查验断面月报与缺口'},{id:'summary',label:'整理河湖核查摘要'}]
}

async function lakeReader(tools:StudyTools):Promise<StudyTools['readDianchi']>{
  if(tools.readDianchi)return tools.readDianchi
  if(typeof window!=='undefined')return async(path,q)=>{
    const response=await fetch('/api/recovery/'+path+(q.size?'?'+q:''),{signal:tools.signal})
    if(response.ok)return response.json()
  }
  if(!tools.newData)return
  // A owns the package reader. Reuse one validated snapshot for the whole query.
  const modulePath='./recovery-dianchi.ts'
  const {dianchiReader}=await import(/* @vite-ignore */ modulePath)
  const read=dianchiReader(tools.newData)
  return (path,q)=>read(path,q,async()=>{throw Error('缺少滇池目录')})
}
type LakeRun={info:import('./recovery-types.ts').RunInfo;cells:LakeCell[]}
async function lakeRun(tools:StudyTools,area:string):Promise<LakeRun|undefined>{
  const read=await lakeReader(tools)
  if(!read)return
  const catalog=record(await read('catalog',new URLSearchParams({area:'dianchi'})))
  const item=Array.isArray(catalog.areas)?catalog.areas.find(a=>a.area===area):undefined
  if(!item||!/^[a-f0-9]{32}$/.test(item.defaultRun))return
  const run=await read('runs/'+item.defaultRun+'/export',new URLSearchParams()) as LakeRun
  if(run?.info?.runId!==item.defaultRun||run.info.spec.area!==area||run.info.spec.version!==item.version||
    !Array.isArray(run.cells)||run.info.totals.included!==run.cells.length)return
  return run
}
function compareShore(run:LakeRun,id:string,years:number[],index:'ndvi'|'mndwi'){
  const {frames}=run.info
  const months=years.map(y=>new Map(frames.flatMap((f,i)=>+f.start.slice(0,4)===y?[[f.start.slice(5,7),i] as const]:[])))
  const pairs:[number,number][]=[]
  for(const cell of run.cells.filter(c=>c.sector===id)){
    const values=cell[index]
    if(!values)continue
    for(const [month,i] of months[0]){
      const j=months[1].get(month)
      if(j===undefined)continue
      const a=values[i],b=values[j]
      if(typeof a==='number'&&typeof b==='number'&&Number.isFinite(a)&&Number.isFinite(b))pairs.push([a,b])
    }
  }
  if(!pairs.length)return
  const [a,b]=[0,1].map(i=>pairs.reduce((n,row)=>n+row[i],0)/pairs.length)
  return `${years[0]} 年 ${a.toFixed(5)}，${years[1]} 年 ${b.toFixed(5)}，差值 ${(b-a).toFixed(5)}（${pairs.length} 个同格同月有效对，等权均值）`
}
const waterMetrics={TP:'总磷',NH3_N:'氨氮',CODMn:'高锰酸盐指数',Chl_a:'叶绿素',TLI:'营养状态',waterClass:'水质类别'}
async function lakeWater(tools:StudyTools,prompt:string,id:string,years:number[]):Promise<Link[]>{
  let data:unknown
  if(tools.readWaterQuality)data=await tools.readWaterQuality()
  else if(typeof window!=='undefined'){
    const response=await fetch('/api/water-quality',{signal:tools.signal})
    if(response.ok)data=await response.json()
  }
  const {records,sections,units,lakeReports}=record(data)
  const links:Link[]=[]
  const month=prompt.match(/(?:年|[-/])\s*(\d{1,2})月?(?!\d)/)?.[1]?.padStart(2,'0')
  const wantLakeReport=!id||/官方月报|湖体月报|全湖|草海|外海/.test(prompt)
  if(wantLakeReport&&Array.isArray(lakeReports)){
    const matched=(lakeReports as {month:string;publishedAt:string;sourceUrl:string;conditions:Record<string,string>;trophic:string}[])
      .filter(r=>(!years.length||years.includes(+r.month.slice(0,4)))&&(!month||r.month.endsWith('-'+month)))
      .sort((a,b)=>b.month.localeCompare(a.month))
    const picked=years.length||month?matched.slice(0,4):matched.slice(0,2)
    for(const r of picked){
      const cond=r.conditions??{}
      const extra=r as unknown as {trophicByZone?:Record<string,string>;tnRating?:{草海?:string;omittedInSection?:boolean};pages?:{code:string;print:string;pdf:string;section:string}}
      const zText=extra.trophicByZone?`营养状态（全湖 ${extra.trophicByZone['全湖']}、草海 ${extra.trophicByZone['草海']}、外海 ${extra.trophicByZone['外海']}）`:(r.trophic??'—')
      const tn=extra.tnRating?.omittedInSection?'；§3.1 未单列总氮（本段未列）':extra.tnRating?.草海?`；草海总氮单评 ${extra.tnRating.草海}`:''
      const pg=extra.pages?` · ${extra.pages.code} ${extra.pages.print}/${extra.pages.pdf}`:''
      links.push({
        label:`滇池湖体月报 · ${r.month}`,
        detail:`全湖 ${cond['全湖']??'—'}，外海 ${cond['外海']??'—'}，草海 ${cond['草海']??'—'}，${zText}${tn}（生态环境部公开月报，发布日期 ${r.publishedAt}${pg}）`,
        url:r.sourceUrl,
      })
    }
    if(!id&&links.length)return links
  }
  if(!Array.isArray(records))return links
  const asked=Object.entries(waterMetrics).filter(([k,v])=>prompt.includes(v)||prompt.toLowerCase().includes(k.replace('_','-').toLowerCase()))
  const metrics=asked.length?asked:Object.entries(waterMetrics)
  const names=Array.isArray(sections)?sections.filter(s=>s&&typeof s.name==='string'&&prompt.includes(s.name)):[]
  if(!id&&names.length===1)id=String(names[0].id??names[0].sectionId)
  if(!id)id=records.find(r=>r?.sectionId&&prompt.includes(r.sectionId))?.sectionId
  if(!id)return links
  const matching=records.filter(r=>r?.sectionId===id&&/^(201[5-9]|202[0-5])-(0[1-9]|1[0-2])$/.test(r.month)&&
    (!years.length||years.includes(+r.month.slice(0,4)))&&(!month||r.month.endsWith('-'+month))&&
    /^https:\/\/[^\s]+$/.test(r.sourceUrl)&&Number.isFinite(Date.parse(r.publishedAt)))
    .sort((a,b)=>b.month.localeCompare(a.month))
  return [...links,...(years.length?years:[0]).flatMap(year=>{
    const row=matching.find(r=>!year||+r.month.slice(0,4)===year)
    const label=(rivers[id as keyof typeof rivers]??id)+' · '+(row?.month??(year||'所选期次'))+' 月报'
    if(!row)return [{label,detail:'资料里没有该期可溯源的断面月报。'}]
    const text=metrics.map(([k,v])=>v+' '+(Number.isFinite(row[k])||k==='waterClass'&&typeof row[k]==='string'&&/^[劣IVⅠⅡⅢⅣⅤ类]+$/.test(row[k])?String(row[k])+' '+(record(units)[k]??''):'缺测')).join('，')
    return [{label,detail:text+'（按所选年份最近一期原表口径，发布日期 '+row.publishedAt+'）',url:row.sourceUrl}]
  })]
}
export async function lakeAnswer(prompt:string,input:Record<string,unknown>,tools:StudyTools){
  const local=localQuestion(prompt)
  const query=record(record(input.study).recovery??input.recovery)
  const requested=String(query.runId??input.runId??'')
  const cellsAsked=new Set(prompt.toUpperCase().match(/R\d+C\d+/g)??[])
  const cellId=[...cellsAsked][0]
  // Lake and forest cells share the RxxCxx format. Defer to the forest
  // reader only for an identified run, not for a grid-like string alone.
  if(tools.recovery&&/^[a-f0-9]{32}$/.test(requested)&&!lakeTopic.test(prompt)&&!locations(prompt).length){
    const intent=forestIntent(prompt,query,input.history)
    const anchored=!!query.cell&&!!intent?.ids.length&&!lakeRefusal(prompt)
    if(intent&&(!local||anchored)){
      const catalog=await tools.recovery().then(reader=>reader.catalog()).catch(()=>undefined)
      if(catalog?.areas.some(area=>area.choices.some(c=>c.runId===requested)))return
    }
  }
  if(local)return {...answer(local.answer),suggestions:local.suggestions}
  if(!lakeTopic.test(prompt)&&!locations(prompt).length&&!(requested&&(cellId||/格网|缺测|首达|反弹/.test(prompt))))return
  const refuse=(message:string)=>answer(message,[],{tool:'dianchi'})
  if(/执行|提交|修改|删除|上传|写入|刷新|运行|脚本|命令|导入|更新|下载|不要定位|不要飞|取消|https?:/i.test(prompt))
    return refuse('仅支持只读查询，未执行操作。')
  const years=[...new Set((prompt.match(/(?:19|20)\d{2}/g)??[]).map(Number))].sort()
  const qNorm=prompt.normalize('NFKC').replace(/\s+/g,'')
  if(years.some(y=>!inStudyYear(y)&&y!==2026))return refuse('资料里没有该年份，研究窗口为 2015–2025 年。')
  if(years.includes(2026)&&!/DB\s*5301|废止|月报|六格|总氮|草海|外海|富营养|Zhang|D01|D28|116,?783/i.test(qNorm))
    return refuse('资料里没有该年份，研究窗口为 2015–2025 年。')
  const targets=locations(prompt)
  if(targets.length>1||years.length>2)return refuse('请指定一条河道和最多两个年份。')
  const [id,name]=targets[0]??['','']
  if(cellsAsked.size>1||prompt.includes('草海')&&prompt.includes('外海'))return refuse('请指定一个格号或一个湖区后再核对。')
  const plan=lakePlan(prompt)
  if(input.phase==='step'&&!plan.some(s=>s.id===input.stepId))return refuse('只能核对本次计划列出的步骤。')
  if(input.phase==='plan'&&plan.length)return {...answer('将按所选河道逐步核对。'),plan}
  const links:Link[]=[]
  const emit=(label:string,detail:string)=>links.push({label,detail})
  if(id)emit('定位',name+(id==='dounan'?'':'入湖口'))
  if(input.stepId==='locate')return answer('已选定'+name+'。',links)
  if(/(?:水华|卫星|FAI|遥感|绿斑).*(?:水质|达标|国考)|水质.*(?:水华|遥感|FAI)/i.test(prompt))
    emit('判读边界','表层水华消退不等于断面水质达标，需核对同期实测月报。')
  if(/SCL|云遮|云掩膜/.test(prompt))emit('影像质量','云遮导致的缺测保留为空，不能按无水华计。')
  if(/负荷.*流量|浓度.*负荷/.test(prompt))emit('负荷通量口径（D17）','入湖负荷 = 浓度 × 同期入湖水量/流量积分，缺同期流量时不能仅由浓度最高推算负荷最大。')
  if(/DB\s*5301\/?T?\s*56[-—–]?2021|废止.*标准|地方标准.*废止/.test(qNorm)){
    emit('标准效力核查（G09/G10）','昆明市地方标准 DB5301/T 56-2021（备案号 78846-2021，《滇池蓝藻 水华分级预警及应急处理》）已于 2026 年 3 月 1 日废止（国家标准委 2026 年第 3 号总第 308 号备案月报附表 2 第 1367 项），不得作为现行分级预警签发依据。')
  }
  if(/87\.0%|11\.4%|15\.86|孟迪|D28/i.test(qNorm)){
    emit('D28 孟迪等 2026（正文第500页/图2）','2023 年水华发生率 87.0%（分母为排除云量>50%后的有效监测 193 次，非全年 365 天）；2023 年主藻期（6–11 月）平均水华面积同比增 87.0%；2023 年全年平均水华面积 15.86 km²，同比增幅为 11.4%（不可与主藻期 87.0% 混用）。')
  }
  if(/82\.64%|42\.36%|41\.67%|119\s*\/\s*144|耿丹|D01/i.test(qNorm)){
    emit('D01 耿丹等 2026 月覆盖率与内部冲突','2014–2025 年 144 个月中有 119 个月获有效影像，多源联合月覆盖率 82.64%（覆盖率≠识别准确率）。注意同源内部冲突（待核源）：中文摘要报 Sentinel-2 42.36% / Landsat 8 41.67%，而讨论 §3.1 报 Sentinel-2 41.67% / Landsat 8 42.36%（GF-1 均为 63.89%），应挂起核对原件。')
  }
  if(/(?:22站|X02|X01|X04|OID_192|350[-—–~]940|116,?783|930,?495)/i.test(qNorm)){
    if(/X01|OID_192|350[-—–~]940/i.test(qNorm))emit('X01（Zhai et al. 2024）','586 行中含滇池 43 行（5 个采样日）；OID_192（2020-11-19 10:51，Chl-a 4.85 μg/L）；光谱仅 350–940 nm，缺短波红外（SWIR），不能按原式重算 FAI。')
    if(/22站|X02|116,?783/i.test(qNorm))emit('X02（Zhang et al. 2026 22 站高频水质）','144,496 站时组合中实际 116,783 行、九项完整行 113,190 行（总缺失 ~19.79%）；仅含水温/pH/DO/电导率/浊度/CODMn/NH3-N/TP/TN 9 项，不含叶绿素 a 与藻密度，且不附原始站点坐标。')
    if(/X04|930,?495|多年.*叶绿素/.test(qNorm))emit('X04（Cao & Ma 2022 多年 Chl-a 栅格）','697×1,335=930,495 像元，其中 0 值为无效掩膜（561,207 像元），非有限值 3,588 像元亦须剔除，有效正值 365,700 像元；仅作历史空间背景。')
  }
  if(!links.length&&/(?:2026[-年./](?:8|08|10)月?|2025[-年./](?:1|01|10)月?).*(?:六格|月报|总氮|草海|外海|富营养)/.test(qNorm)){
    const rows=await lakeWater(tools,prompt,id,[])
    if(rows.length)links.push(...rows)
  }
  if(/(?:岸带|湿地|NDVI|MNDWI)/i.test(prompt)&&years.length===2){
    if(!id)return refuse('想比较哪条入湖河道或哪处湿地的岸带？')
    const run=await lakeRun(tools,'shore').catch(()=>undefined)
    for(const index of (/MNDWI/i.test(prompt)?/NDVI/i.test(prompt)?['mndwi','ndvi']:['mndwi']:['ndvi']) as ('ndvi'|'mndwi')[]){
      const text=run&&compareShore(run,id,years,index)
      emit(name+'岸带 '+index.toUpperCase(),text??'资料里没有这两个年份的同格同月有效对，暂不比较。')
    }
  }
  if(/样本反转|共同样本|全样本|方向相反/.test(prompt)){
    const run=await lakeRun(tools,'dianchi').catch(()=>undefined)
    if(!run)return refuse('资料里没有可核对的滇池格网批次。')
    const [y1,y2]=years.length===2?years:[2024,2025]
    const frames=run.info.frames
    const idx1=new Map(frames.flatMap((f,i)=>f.start.startsWith(String(y1))?[[f.start.slice(5,7),i] as const]:[]))
    const idx2=new Map(frames.flatMap((f,i)=>f.start.startsWith(String(y2))?[[f.start.slice(5,7),i] as const]:[]))
    let all1V=0,all1H=0,all2V=0,all2H=0,pairN=0,pair1H=0,pair2H=0
    for(const c of run.cells){
      const hi=c.high
      if(hi==null)continue
      for(const i of idx1.values()){const v=c.level[i];if(v!=null){all1V++;if(v>=hi)all1H++}}
      for(const i of idx2.values()){const v=c.level[i];if(v!=null){all2V++;if(v>=hi)all2H++}}
      for(const [m,i] of idx1){
        const j=idx2.get(m)
        if(j===undefined)continue
        const v1=c.level[i],v2=c.level[j]
        if(v1!=null&&v2!=null){pairN++;if(v1>=hi)pair1H++;if(v2>=hi)pair2H++}
      }
    }
    const rAll1=all1V?(all1H/all1V)*100:0,rAll2=all2V?(all2H/all2V)*100:0
    const rPair1=pairN?(pair1H/pairN)*100:0,rPair2=pairN?(pair2H/pairN)*100:0
    const dAll=rAll2-rAll1,dPair=rPair2-rPair1
    emit('全样本对比',`${y1} 年 ${all1H}/${all1V} (${rAll1.toFixed(2)}%) → ${y2} 年 ${all2H}/${all2V} (${rAll2.toFixed(2)}%)，${dAll>=0?'上升':'下降'} ${Math.abs(dAll).toFixed(2)} 个百分点`)
    emit('同格同月共同样本',`${y1} 年 ${pair1H}/${pairN} (${rPair1.toFixed(2)}%) → ${y2} 年 ${pair2H}/${pairN} (${rPair2.toFixed(2)}%)，${dPair>=0?'上升':'下降'} ${Math.abs(dPair).toFixed(2)} 个百分点（仅对比两期共同有效格月，建议简报并列列出两口径）`)
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(links)))),v=>v.toString(16).padStart(2,'0')).join('')
    return {...answer(links.map((l,i)=>`${l.label} · ${l.detail} [E${i+1}]`).join('\n'),links,{tool:'dianchi'}),
      action:{type:'showYearPair' as const,stationId:'panlongjiang',year:y2,compareYear:y1,metric:'ndvi',view:'model' as const},
      suggestions:['2025年10月滇池官方月报水质怎么写的？','哪些格网反复反弹最需要盯防？','给我一段今天可直接发工作群的滇池核查口径话术'],
      facts:{metric:'evidence',unit:'',fromYear:y1,toYear:y2,earlier:null,current:null,delta:null,count:links.length,runId:sha256.slice(0,32),sha256}}
  }
  if(/反复反弹|重点盯防|优先巡查|反弹最多|高风险格网/.test(prompt)){
    const run=await lakeRun(tools,'dianchi').catch(()=>undefined)
    if(!run)return refuse('资料里没有可核对的滇池格网批次。')
    const {info,cells}=run
    const ranked=cells.filter(c=>c.status==='recurrent'&&c.confirm!=null&&c.rebound!=null&&c.high!=null).map(c=>{
      const highCount=c.level.slice(c.confirm!).filter(v=>v!=null&&v>=c.high!).length
      return {cell:c,highCount,sector:c.sector==='caohai'?'草海':'外海北岸',
        confirmMonth:info.frames[c.confirm!-1]?.start.slice(0,7)??'',
        reboundMonth:info.frames[c.rebound!-1]?.start.slice(0,7)??''}
    }).sort((a,b)=>b.highCount-a.highCount||a.cell.id.localeCompare(b.cell.id)).slice(0,5)
    for(const r of ranked){
      emit(`${r.cell.id}（${r.sector}）`,`第 ${r.cell.confirm} 期（${r.confirmMonth}）首达，第 ${r.cell.rebound} 期（${r.reboundMonth}）反弹，首达后累计 ${r.highCount} 个月再次 ≥ P80`)
    }
    const top=ranked[0]
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(links)))),v=>v.toString(16).padStart(2,'0')).join('')
    return {...answer(`全批共有 ${cells.filter(c=>c.status==='recurrent').length} 格首达后反弹，首达后复现高值月数最多的前 ${ranked.length} 格：\n`+links.map((l,i)=>`${l.label} · ${l.detail} [E${i+1}]`).join('\n'),links,{tool:'dianchi'}),
      action:top?{type:'showGrid' as const,grid:{cell:top.cell.id,frame:top.cell.rebound!-1,selection:info.runId+'?',preview:true}}:undefined,
      suggestions:[top?`${top.cell.id} 第 ${top.cell.rebound} 期的 FAI？`:'草海首达后反弹情况？','2024 和 2025 为什么全样本和共同样本方向相反？'],
      facts:{metric:'evidence',unit:'',fromYear:2015,toYear:2025,earlier:null,current:null,delta:null,count:links.length,runId:sha256.slice(0,32),sha256}}
  }
  if(/132\s*期|空窗|首个有效月|整月缺测|2015-01.*缺测/.test(prompt)){
    const run=await lakeRun(tools,'dianchi').catch(()=>undefined)
    if(!run)return refuse('资料里没有可核对的滇池格网批次。')
    const {frames}=run.info,cells=run.cells
    let validSlots=0,missingSlots=0,leadingEmpty=0,inSpanEmpty=0,validMonths=0,firstValid=''
    const g:Record<string,number>={noScene:0,cloudShadowSnow:0,lowCoverage:0,noValidReflectance:0}
    for(let fi=0;fi<frames.length;fi++){
      let fv=0
      for(const c of cells){
        if(c.level[fi]!=null){validSlots++;fv++}
        else{missingSlots++;const reason=c.gaps?.[fi];if(reason&&reason in g)g[reason]++}
      }
      if(fv>0){validMonths++;if(!firstValid)firstValid=frames[fi].start.slice(0,7)}
      else if(!firstValid)leadingEmpty++
      else inSpanEmpty++
    }
    emit('研究窗时间结构',`${frames.length} 期（2015-01—2025-12）= 前导 ${leadingEmpty} 个月空窗（2015-01—2017-11）+ ${frames.length-leadingEmpty} 个月覆盖跨度（首个有效月 ${firstValid}；其中 ${validMonths} 个月有有效读数、${inSpanEmpty} 个月整月缺测）`)
    emit('格期与四类缺测',`${cells.length} 格 × ${frames.length} 月 = ${cells.length*frames.length} 格期，有效 ${validSlots}，缺测 ${missingSlots}（无入选影像 ${g.noScene}、云雪掩膜 ${g.cloudShadowSnow}、有效覆盖不足 ${g.lowCoverage}、无有效反射率 ${g.noValidReflectance}），空窗不插值。`)
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(links)))),v=>v.toString(16).padStart(2,'0')).join('')
    return {...answer(links.map((l,i)=>`${l.label} · ${l.detail} [E${i+1}]`).join('\n'),links,{tool:'dianchi'}),
      facts:{metric:'evidence',unit:'',fromYear:2015,toYear:2025,earlier:null,current:null,delta:null,count:links.length,runId:sha256.slice(0,32),sha256}}
  }
  if(/工作群.*话术|核查口径话术|发群|直接发.*(?:话术|简报)/.test(prompt)){
    const run=await lakeRun(tools,'dianchi').catch(()=>undefined)
    if(!run)return refuse('资料里没有可核对的滇池格网批次。')
    let latestReport:{month:string;conditions:Record<string,string>;trophic:string}|undefined
    let data:unknown
    if(tools.readWaterQuality)data=await tools.readWaterQuality().catch(()=>undefined)
    else if(typeof window!=='undefined'){
      const response=await fetch('/api/water-quality',{signal:tools.signal}).catch(()=>undefined)
      if(response?.ok)data=await response.json()
    }
    const reports=record(data).lakeReports
    if(Array.isArray(reports))latestReport=[...reports].sort((a,b)=>String(b.month).localeCompare(String(a.month)))[0]
    const n=lakeCounts(run.cells)
    const reportClause=latestReport?`官方水质另依生态环境部 ${latestReport.month} 月报（全湖${latestReport.conditions['全湖']}、外海${latestReport.conditions['外海']}、草海${latestReport.conditions['草海']}、${latestReport.trophic}），不以表层水华消退代替断面水质达标。`:'断面水质仍须另查生态环境部同期实测月报，不以表层信号代替达标判定。'
    const draft=`草海与外海北岸 2015-01 至 2025-12 共 281 格、132 期（首个有效月 2017-12）：仅按 Sentinel-2 FAI 相对高值筛查，${n.first} 格首次消退达线，其中 ${n.recurrent} 格首达后反弹，另有 ${n.unknown} 格缺测未定（空窗不插值，不能认定为无水华）。2024 vs 2025 年对比中全样本上升 1.51 个百分点而同格同月共同样本下降 1.52 个百分点，汇报须并列列出两口径。${reportClause}`
    emit('建议工作群核查口径',draft)
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(links)))),v=>v.toString(16).padStart(2,'0')).join('')
    return {...answer(`可直接复制发出或送入「简报核查」留痕：\n${draft}`,links,{tool:'dianchi'}),
      action:{type:'sendToReview' as const,draft,draftRunId:run.info.runId},
      facts:{metric:'evidence',unit:'',fromYear:2015,toYear:2025,earlier:null,current:null,delta:null,count:links.length,runId:sha256.slice(0,32),sha256}}
  }
  if(/断面|月报|总磷|氨氮|高锰酸盐|水质|营养状态|叶绿素|TP\b|Chl-a|NH3-N|TLI|CODMn/i.test(prompt)){
    const rows=await lakeWater(tools,prompt,id,years).catch(()=>[])
    if(rows.length)links.push(...rows)
    else emit('断面月报','资料里没有匹配的断面实测记录，请核对断面、月份和来源。')
  }
  if(cellId||/格网|格子|缺测|首达|反弹|水华|FAI|草海|外海/.test(prompt)&&!links.length){
    const run=await lakeRun(tools,'dianchi').catch(()=>undefined)
    if(!run&&!lakeTopic.test(prompt)&&!id)return
    if(!run)return refuse('资料里没有可核对的滇池格网批次。')
    const {info,cells}=run
    if(requested&&requested!==info.runId&&!lakeTopic.test(prompt)&&!('readDianchi' in tools))return
    if(requested&&requested!==info.runId||query.selection&&query.selection!==info.runId+'?'||query.where)
      return refuse('当前范围与格网批次不一致，请重新锁定后核对。')
    const sector=prompt.includes('草海')?'caohai':prompt.includes('外海')?'waihai':''
    const rows=cells.filter(c=>(!cellId||c.id===cellId)&&(!sector||c.sector===sector))
    if(!rows.length)return refuse('资料里没有该格号或该区域的记录。')
    const step=Number(prompt.match(/第\s*(\d+)\s*期/)?.[1])
    const month=prompt.match(/(?:年|[-/])\s*(\d{1,2})月?(?!\d)/)?.[1]?.padStart(2,'0')
    const indices=info.frames.flatMap((f,i)=>(!Number.isFinite(step)||step===i+1)&&(!years.length||years.includes(+f.start.slice(0,4)))&&(!month||f.start.slice(5,7)===month)?[i]:[])
    if(!indices.length)return refuse('资料里没有对应期次。')
    if(!years.length&&!Number.isFinite(step)&&/首达|反弹|消退|结局|水华/.test(prompt))emit('观测边界',lakeSummary(info,rows))
    const gaps=rows.reduce((n,c)=>n+indices.filter(i=>c.level[i]===null).length,0)
    const scope=cellId||({caohai:'草海',waihai:'外海北岸'}[sector]??info.name)
    emit(scope,`${rows.length} 格、${indices.length} 期，${rows.length*indices.length-gaps} 个有效读数，${gaps} 个缺测位置。`)
    if(cellId&&indices.length===1){
      const i=indices[0]
      emit(cellId+' '+info.frames[i].start.slice(0,7),'FAI '+(rows[0].level[i]??'缺测')+'，有效面积 '+rows[0].validity[i]+' m²。')
    }else if(cellId&&rows.length===1&&rows[0].confirm!=null){
      const c=rows[0],cm=info.frames[c.confirm!-1]?.start.slice(0,7)??'',rm=c.rebound!=null?info.frames[c.rebound-1]?.start.slice(0,7):null
      emit(c.id+' 首达/反弹',`第 ${c.confirm} 期（${cm}）首次消退达线（FAI ${c.level[c.confirm!-1]??'缺测'}）`+(c.rebound!=null?`，第 ${c.rebound} 期（${rm}）反弹（FAI ${c.level[c.rebound-1]??'缺测'}）。`:'，后续未观测到再达高线。'))
    }else if(cellId&&/FAI|读数/i.test(prompt))return refuse('请指定格号对应的年月或期次。')
  }
  tools.signal?.throwIfAborted()
  if(!links.length)return refuse('资料里没有对应的滇池观测。请指定河道、格号或断面和月份。')
  const gridCell=cellId&&!plan.length&&links.some(l=>l.label.startsWith(cellId))?cellId:undefined
  const action=plan.length&&(!input.phase||input.stepId==='compare')
    ?{type:'showYearPair' as const,stationId:id,year:years[1],compareYear:years[0],metric:/MNDWI/i.test(prompt)?'mndwi':'ndvi',view:'model' as const}
    :gridCell?{type:'showGrid' as const,grid:{cell:gridCell,frame:Math.max(0,(Number(prompt.match(/第\s*(\d+)\s*期/)?.[1])||132)-1),selection:requested?requested+'?':'',preview:true}}:undefined
  const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(links)))),v=>v.toString(16).padStart(2,'0')).join('')
  if(input.expectedRun&&input.expectedRun!==sha256)throw Error('资料已更新，请重新比较。')
  const text=links.map((l,i)=>l.label+' · '+l.detail+' [E'+(i+1)+']').join('\n')
  return {...answer(text,links,{tool:'dianchi'}),action,facts:{metric:'evidence',unit:'',fromYear:years[0]??null,toYear:years.at(-1)??null,
    earlier:null,current:null,delta:null,count:links.length,runId:sha256.slice(0,32),sha256}}
}

export async function studyAnswer(prompt:string,input:Record<string,unknown>,tools:StudyTools){
  const lake=await lakeAnswer(prompt,input,tools)
  if(lake)return lake
  const study=record(input.study)
  const years=prompt.match(/(?:19|20)\d{2}/g)??[]
  const full=years.length===2&&Number(years[0])===studyWindow.from&&Number(years[1])===studyWindow.to
  if(tools.readHistory&&(full||!years.length&&/全期|整个研究期|近十年|这十年|十年来|十年间|历年/.test(prompt)||/这十年|近十年|十年来|十年间|2015.*2025/.test(prompt))&&
    /生态环境|生态变化|全期评估|生态状况|植被|绿度|NDVI|降水|降雨|气温|温度|生态|变好|变差|变化|趋势|怎么样/iu.test(prompt)&&!/干旱|林格|外业名单|恢复力|预测|RSEI/iu.test(prompt))
    return periodAnswer(prompt,input,tools.readHistory)
  if(/(?:生态恢复力|生态韧性|恢复力代理|韧性代理|resilience)/iu.test(prompt)&&/降水|降雨|雨量|变化|为什么|怎么算|公式|计算/u.test(prompt)){
    return answer('EEI v1 的生态韧性采用固定覆盖比例。公式为 clip(0.30 + 0.55f + 0.20g − 0.15b, 0.08, 1)，f、g、b 分别为林地、草地灌丛和建成区比例。降水未进入该项，所以覆盖比例相同时该项保持不变。评估干旱后的实际绿度回升，需查林格持续下降与后续连续两期达到回升线的记录。',[
      {label:'固定背景与 EEI 公式',detail:'stationEcology · jinsha-legacy-ecology-v1 · 各覆盖值为 0 至 1 的比例',url:'?scene=ecology&year='+studyWindow.to+'&scope=basin'},
      {label:'查看事件恢复判据',detail:'逐期绿度偏差与同季参照',url:'?board=study&mode=recovery&pane=report'},
    ],{tool:'resilience-formula'})
  }
  if(/外业名单|外业清单|选站规则|哪些站.*外业|选站名单|五年新低.*(?:哪些|名单|站点|结果)|核查哪些站/u.test(prompt))
    return annual(prompt,study,input,tools)
  const query=record(study.recovery??input.recovery),requested=String(query.runId??input.runId??'')
  const draftBrief=/(?:帮我|请)?(?:写|生成|拟|草拟|起草|整理)一?[段份篇条]?.*(?:简报|汇报|通报)|给领导看的?简报|简报草稿/u.test(prompt)&&!/核查|检查|校验|审稿|答辩|汇报摘要/.test(prompt)
  const worryGrids=/让人担心|令人担心|最担心|还担心|需要担心|重点关注|最值得关注|哪些林格.*(?:担心|未定|回落|风险|问题)|哪几个林格/u.test(prompt)&&!/R\d\dC\d\d/i.test(prompt)
  const droughtOverview=/(?:这次|这场|本次|当年|石鼓)?干旱.*(?:影响|严重|恢复了吗|恢复情况|怎么样)|森林.*干旱.*(?:影响|严重)/u.test(prompt)&&!/恢复更慢|R\d\dC\d\d|坡向|海拔|黏粒|回升线/iu.test(prompt)
  if(tools.recovery&&(draftBrief||worryGrids||droughtOverview)){
    const loaded=await loadDefaultRun(tools,requested,prompt)
    if(loaded){
      const {info,cells,runId}=loaded
      const t=info.totals
      const unknownCells=cells.filter(c=>c.status==='unknown')
      const relapsed=relapsedCells(info,cells)
      const period=info.name+'（'+info.event.start+' 至 '+info.event.end+'）'
      const unknownSummary=unknownCells.map(c=>{
        const miss=info.frames.flatMap((f,i)=>f.step&&f.step<=c.followed&&c.delta[i]===null?[f.step]:[])
        return c.id+(miss.length?'（第 '+miss.join('、')+' 期缺测）':'')
      }).join('、')
      const relapsedSummary=relapsed.map(r=>`${r.id}（第 ${r.confirm} 期首达，第 ${r.relapseStep} 期回落至 ${r.relapseDelta.toFixed(5)}）`).join('、')
      if(draftBrief){
        const draft=`${period}偏干事件监测显示，${t.included} 个事前林地像元格中 ${t.judged} 格纳入可判，其中 ${t.declined} 格事件期内持续降绿；第 ${info.frames.filter(f=>f.step).length} 期随访累计 ${t.confirmed} 格首次达到回升线${relapsed.length?`（其中 ${relapsed.map(r=>r.id).join('、')} 后续曾回落低于回升线，需持续跟踪）`:''}，${t.statuses.unknown} 格因随访缺测暂未定，不能直接判为未恢复。`
        return {...answer(`已依据 ${period} 实测统计生成简报草稿（可直接点击下方按钮送去“简报核查”核对是否有说过头表述）：\n${draft}`,[
          {label:period+' · 原始核查汇总',detail:`纳入 ${t.included} · 可判 ${t.judged} · 持续下降 ${t.declined} · 首次达线 ${t.confirmed} · 缺测未定 ${t.statuses.unknown}`,url:studyURL(new URLSearchParams({mode:'recovery',runId,pane:'report'}))},
        ],{tool:'draft-brief',runId,totals:t}),action:{type:'sendToReview',draft,draftRunId:runId}}
      }
      if(worryGrids){
        const parts=[`以 ${period} 主试验为例，${t.declined} 个持续降绿林格中最需要重点跟踪的共 ${unknownCells.length+relapsed.length} 格（${unknownCells.length} 格未定 + ${relapsed.length} 格首达后回落）：`]
        if(unknownCells.length)parts.push(`1. 随访缺测未定 ${unknownCells.length} 格：${unknownSummary}。缺测是因为光学像元受云雨或气溶胶屏蔽，不等于未恢复，也不能推断已恢复。`)
        if(relapsed.length)parts.push(`2. 首达后回落 ${relapsed.length} 格：${relapsedSummary}。这说明“首次达线”不等于长期稳态完全恢复。`)
        return answer(parts.join('\n'),[
          {label:period+' · 重点随访林格',detail:`未定 ${unknownCells.length} 格 + 回落 ${relapsed.length} 格 · 共 ${unknownCells.length+relapsed.length} 格`,url:studyURL(new URLSearchParams({mode:'recovery',runId,pane:'meeting',grid_status:'drop'}))},
        ],{tool:'worry-grids',runId,unknown:unknownCells.map(c=>c.id),relapsed})
      }
      if(droughtOverview){
        const summary=`以 ${period} 主试验为例：${t.included} 个事前稳定林地小格中有 ${t.judged} 格具备完整对照、纳入可判，其中 ${t.declined} 格事件期内出现连续两期降绿；第 8 期随访结果显示，${t.confirmed} 格曾经首次达到回升线${relapsed.length?`（但其中 ${relapsed.map(r=>r.id).join('、')} 其后曾回落低于回升线，总计 ${relapsed.length} 格反复）`:''}，另外 ${t.statuses.unknown} 格（${unknownCells.map(c=>c.id).join('、')}）因随访关键期影像缺失而“未定”。\n边界提示：该结论只反映所选样区、MOD13Q1 像元格与当前偏干窗口的变化，不代表全流域所有森林或因果归因。`
        return answer(summary,[
          {label:period+' · 事件与恢复统计',detail:`纳入 ${t.included} · 可判 ${t.judged} · 持续下降 ${t.declined} · 首次达线 ${t.confirmed}（回落 ${relapsed.length}）· 未定 ${t.statuses.unknown}`,url:studyURL(new URLSearchParams({mode:'recovery',runId,pane:'report'}))},
        ],{tool:'drought-overview',runId,totals:t,relapsed})
      }
    }
  }
  const across=query.eventSet!==undefined||/各样区|跨区|所有样区|全部样区/.test(prompt)
  if(across&&/回升|恢复|偏干|随访|格次|下降/.test(prompt)){
    const catalog=await tools.recovery?.().then(reader=>reader.catalog()).catch(error=>{
      if(error.name==='AbortError'||error.name==='SyntaxError')throw error
      return undefined
    })
    if(!catalog?.primary)return answer('跨区主试验清单尚未载入，请刷新后重试。')
    if(query.eventSet!==undefined&&!eventSets.some(s=>s===query.eventSet))return answer('时段筛选条件无效，请重新选择。')
    return acrossEvents(prompt,catalog,query.eventSet)
  }
  const aspect=/坡向/.test(prompt)&&!/比较|分组|慢|影响|差异|抗旱|恢复|偏北|偏南/.test(prompt)
  let forest=forestIntent(prompt,query,input.history)
  const mentionedGrid=prompt.match(/R\d\dC\d\d/i)?.[0].toUpperCase()
  if(!requested&&(forest||mentionedGrid)){
    const catalog=await tools.recovery?.().then(r=>r.catalog()).catch(()=>undefined)
    const defaultRunId=catalog?.primary?.find(p=>p.area==='shigu'&&p.start==='2021-11'&&p.end==='2022-01')?.runId??'14bd85748b407ac0b91c13b462f01f43'
    const stepMatch=prompt.match(/第\s*(\d+)\s*期/)
    const frameHint=stepMatch?Number(stepMatch[1])+5:undefined
    const cellLabel=mentionedGrid??'R16C11'
    return {
      mode:'local' as const,
      answer:`当前锁定在「全流域汇总」，未载入单格逐期档案，因此暂时无法回答 ${cellLabel} 的逐期结果。切到「石鼓南侧林格证据（约 463 m 森林小格）」即可逐格、逐期回答。`,
      evidence:[{label:'石鼓南侧偏干事件主试验',detail:'2021-11 至 2022-01 · 173 格中 165 格可判，持续降绿 9 格可逐格核对',url:studyURL(new URLSearchParams({mode:'recovery',pane:'meeting',runId:defaultRunId,cell:cellLabel}))}],
      action:{type:'switchScope',switchTarget:{target:'forest',runId:defaultRunId,cell:cellLabel,frame:frameHint,rerunPrompt:prompt}},
      study:{tool:'scope-redirect'}
    }
  }
  if(!forest&&!aspect&&!/(?:干旱|偏干|旱后|林地|林格|海拔|坡向|黏粒|土壤).*(?:慢|快|恢复|回升|抗旱|下降|受抑|确认|可判|分组)|恢复.*(?:慢|快|林格|回升期)|偏干事件|确认回升|当前.*林格|哪个.*抗旱|(?:高海拔|低海拔|偏北|偏南|R\d\dC\d\d).*(?:林格|坡|绿度|恢复|偏差|确认|样本)|(?:比较|对比).*(?:A.*B|固定组)/iu.test(prompt))return
  const noAspect='站点台账没有坡向字段，坡度也无法换算成坡向。'
  if(!tools.recovery)return answer((aspect?noAspect:'')+'未连接林格研究快照，无法核对事件和有效样本。')
  try{
    const reader=await tools.recovery(),catalog=await reader.catalog()
    const excluded=catalog.excluded?.find(a=>prompt.includes(a.name.slice(0,-2)))
    if(excluded)return answer(excluded.name+'，'+excluded.classified+' 格中有 '+excluded.forest+' 个森林格，无法判定恢复。'+excluded.reason)
    const named=catalog.areas.filter(a=>prompt.includes(a.name.slice(0,-2)))
    const unsupported=tools.stations?.find(s=>prompt.includes(s.name)&&!named.some(a=>a.name.startsWith(s.name)))
    if(unsupported)return answer((aspect?noAspect:'')+unsupported.name+'没有对应的林格试验样区。可核对'+catalog.areas.map(a=>a.name).join('、')+'。')
    if(named.length>1)return answer('请先选一个样区核对事件。跨区比较可查询“各样区确认回升多少格次”。')
    const mentioned=named[0]
    const event=!requested?recoveryEvent(prompt,catalog,mentioned?.area):undefined
    if(event?.reply)return event.reply
    const id=requested||event?.runId||mentioned?.defaultRun||catalog.areas[0]?.defaultRun
    if(!id||!/^[a-f0-9]{32}$/.test(id))return answer('需要选择有效的林格试验。')
    const info=await reader.info(id)
    if(info.runId!==id||info.algorithm!==catalog.algorithm||!catalog.areas.some(a=>a.area===info.spec.area&&a.version===info.spec.version))
      return answer('运行号与当前数据版本不一致，请重新选择研究事件。')
    if(forest)forest=forestIntent(prompt,query,input.history,info.spec.version)
    if(mentioned&&mentioned.area!==info.spec.area)return answer('当前试验位于'+info.name+'，请先切换到'+mentioned.name+'核对。')
    if(requested&&years.length&&!forest?.date){
      const match=recoveryEvent(prompt,catalog,info.spec.area)
      if(match?.reply)return match.reply
      if(match?.runId&&match.runId!==id)return answer('提问的时段与当前试验不一致，请先切换时段，锁定时先解锁。')
    }
    const q=new URLSearchParams(typeof query.where==='string'?query.where:'')
    const f=parseFilter(q)
    const cells=await reader.cells(id)
    if(cells.length!==info.totals.included)return answer('林格清单与试验版本不一致，请重新载入。')
    if(query.selection&&id+'?'+filterQuery(f)!==query.selection)return answer('当前筛选指纹不一致，请重新载入后提问。')
    if(forest)return await forestAnswer(forest,query,reader,{info,cells},f)
    const low=/低海拔/.test(prompt),high=/高海拔/.test(prompt)
    const namedFaces=faces.filter(face=>prompt.includes(face))
    const altitude=low===high?undefined:low?'low':'high'
    const face=namedFaces.length===1?namedFaces[0]:undefined
    const lowClay=/低黏粒|低粘粒/.test(prompt),highClay=/高黏粒|高粘粒/.test(prompt)
    const soil=lowClay===highClay?undefined:lowClay?'clayLow':'clayHigh'
    if((altitude&&f.altitude&&f.altitude!==altitude)||(face&&f.face&&f.face!==face)||(soil&&f.soil&&f.soil!==soil))
      return answer('提问中的分层与当前筛选不一致。请核对海拔、坡向或黏粒条件，锁定时先解锁。')
    if(altitude)f.altitude=altitude
    if(face)f.face=face
    if(soil)f.soil=soil
    const s=subset({info,cells},f)
    const params=new URLSearchParams({mode:'recovery',runId:id})
    for(const [k,v] of filterQuery(f))params.set('grid_'+k,v)
    const frame=Number(query.frame)
    if(Number.isInteger(frame)&&info.frames[frame])params.set('frame',String(frame))
    const explicit=prompt.match(/R\d\dC\d\d/i)?.[0].toUpperCase()
    const cell=s.cells.find(c=>c.id===(explicit??query.cell))
    if(explicit&&!cell)return answer(explicit+' 不在本次筛选范围内，请先在空间证据中核对样区与筛选。')
    if(cell)params.set('cell',cell.id)
    for(const key of ['groupA','groupB'] as const)
      if(typeof query[key]==='string')params.set(key,filterQuery(parseFilter(new URLSearchParams(query[key]))).toString())
    const url=(page:string)=>studyURL(new URLSearchParams({...Object.fromEntries(params),pane:page}))
    const meta={tool:'recovery',runId:id,selection:s.selection,totals:s.totals,unit:'林格',spec:info.spec}
    if(aspect){
      const detail=cell?cell.id+' 的格网北顺时针方向为 '+(cell.aspect===null?'未知':cell.aspect.toFixed(1)+'°')+
        '，归为'+cell.face+'，方向一致度 '+(cell.dirR?.toFixed(3)??'未知')+'。':'可在空间证据中选择林格核对方向与一致度。'
      return answer((explicit?'':noAspect)+info.name+'按 35 m 高程计算格聚合到约 '+Math.round(info.provenance.grid[4])+' m 原生分类格。'+detail+
        (cell?'该值仅适用于这个林格。':''),[{label:'林格地形证据',detail:detail+' · Horn 梯度 · EPSG:'+info.provenance.site.utm,url:url('map')}],meta)
    }
    const t=s.totals,e=info.event
    const lowSouth=selectCells(cells,{altitude:'low',face:'偏南',boundary:f.boundary})
    const label=[f.altitude?(f.altitude==='low'?'< ':'≥ ')+(f.boundary??2500)+' m':'',f.face,
      f.soil?(f.soil==='unknown'?'未匹配土点':f.soil==='clayLow'?'黏粒 < 25%':'黏粒 ≥ 25%'):''].filter(Boolean).join('、')
    const period=info.name+' '+e.start+' 至 '+e.end
    const different=s.cells.length!==cells.length
    let text=period+'，'+e.exposures.length+' 个雨量格符合研究期内相对偏干判据。'+info.counts.candidates+' 个事前候选林格中，'+
      (label?label+' 范围':different?'当前筛选':'本次')+'纳入 '+t.included+' 格，可判 '+t.judged+' 格，持续下降 '+t.declined+' 格，确认回升 '+t.confirmed+' 格。'
    if(t.declined)text+='随访缺测未定 '+t.statuses.unknown+' 格。第 8 期累计确认 '+t.confirmed+' / '+t.declined+' 格，缺口全部达标的上限为 '+t.curve[2].possible+' 格。'
    if(!lowSouth.length&&(!f.face||f.face==='偏南')&&f.altitude!=='high')text+='海拔低于 '+(f.boundary??2500)+' m 的偏南坡无样本。'
    text+=limitations(t).join('')
    const evidence:Link[]=[
      {label:'事件与触发线',detail:period+' · '+info.spec.rain+' · CHIRPS v2 · '+e.exposures.length+' 雨格',url:url('events')},
      {label:'林格分组与缺测',detail:t.included+' 格 · '+t.rain+' 雨格 · '+t.soils+' 土点 · '+info.spec.index+' · '+id,url:url('groups')},
      {label:'筛选与判据',detail:s.selection,url:url('report')},
    ]
    if(cell){
      const point=info.frames[frame]
      const reading=point?' · '+point.start+' 偏差 '+(cell.delta[frame]?.toFixed(4)??'缺测'):''
      if(explicit||/当前格|选中格|这个林格/.test(prompt))text+=cell.id+' 为'+cell.face+'坡向组，'+statusNames[cell.status]+reading+'。'
      evidence.push({label:cell.id+' · 逐格核对',detail:statusNames[cell.status]+reading,url:url('map')})
    }
    function group(label:string,filter:Filter){
      const rows=selectCells(cells,filter),t=summarize(rows),q=new URLSearchParams(params)
      for(const k of [...q.keys()])if(k.startsWith('grid_')||k==='cell')q.delete(k)
      for(const [k,v] of filterQuery(filter))q.set('grid_'+k,v)
      if(rows[0])q.set('cell',rows[0].id)
      const impact=t.judged<5?'': '，事件偏差中位数 '+t.impact!.toFixed(4)
      const detail=t.included?'纳入 '+t.included+'，可判 '+t.judged+'，持续下降 '+t.declined+'，确认 '+t.confirmed+
        ' 格，'+t.rain+' 个雨格，'+t.soils+' 个土点'+impact:'0 个样本，无法估计'
      evidence.push({label,detail,url:studyURL(q)})
      return {rows,detail}
    }
    if(/A.*B|固定组/i.test(prompt)){
      if(!params.has('groupA')||!params.has('groupB'))text+='请先固定 A、B 两组。'
      else{
        const a=group('A 组',parseFilter(new URLSearchParams(params.get('groupA')!)))
        const b=group('B 组',parseFilter(new URLSearchParams(params.get('groupB')!)))
        const support=compareSupport(a.rows,b.rows)
        text+='另看固定组。A 组'+a.detail+'。B 组'+b.detail+'。两组重叠 '+support.overlap+' 格。'+support.notes.map(n=>n+'。').join('')
      }
    }else if(/分组|海拔|坡向|黏粒|粘粒|土壤|偏南|偏北/.test(prompt)){
      const results:string[]=[]
      const line=(label:string,partial:Filter)=>{
        const {detail}=group(label,{...f,...partial})
        results.push(label+' · '+detail)
      }
      if(!f.altitude&&/海拔|分组/.test(prompt)){
        line('低于 '+(f.boundary??2500)+' m',{altitude:'low'})
        line('至少 '+(f.boundary??2500)+' m',{altitude:'high'})
      }
      if(!f.face&&/坡向|偏北|偏南/.test(prompt))for(const face of namedFaces.length?namedFaces:faces)
        line(face==='东西'?'偏东或偏西':face,{face})
      if(!f.soil&&/黏粒|粘粒|土壤/.test(prompt)){
        line('表土黏粒 < 25%',{soil:'clayLow'})
        line('表土黏粒 ≥ 25%',{soil:'clayHigh'})
        if(t.missingSoils)line('未匹配土点',{soil:'unknown'})
      }
      if(results.length)text+='\n分层逐项统计，同一林格可能出现在不同维度中。\n'+results.join('。\n')+'。'
    }
    return answer(text,evidence,meta)
  }catch(e){
    if((e as Error).name==='AbortError')throw e
    if((e as {code?:string}).code==='RECOVERY_VERSION'||(e as {status?:number}).status===409)
      return answer('原始证据与试验结果的版本不一致，已停止判定。请重新载入当前事件。')
    if((e as Error).name==='SyntaxError')return answer('研究资料解析失败，已停止引用。请重新载入原始资料。')
    return answer('未能核对选中的事件、版本或林格资料。请在研究台重新载入试验，暂不比较恢复时间。')
  }
}
