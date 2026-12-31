import {useEffect,useState} from 'react'
import {ArrowUpRight,Check,Copy} from 'lucide-react'
import {riskLabels,type LanguageReview} from '../server/editorial.ts'
import {AICallError,type FailureKind,type HttpRequestRecord} from './ai-config.ts'
import {missingSummary,type BriefLock} from './brief-editions.ts'
import {boundedCorrection,combineSpans,languageEvidence,riskDetails} from './brief-language.ts'
import type {ClaimRow} from './claim-review.ts'
import './brief-studio.css'

type Locate=(cell:string,frame:number)=>void
function CopyButton({value,label}:{value:string;label:string}){
  const [state,setState]=useState('')
  useEffect(()=>{setState('')},[value])
  return <button type="button" onClick={async()=>{
    try{await navigator.clipboard.writeText(value);setState('已复制')}
    catch{setState('复制受限，请手动选取')}
  }}>{state==='已复制'?<Check size={15}/>:<Copy size={15}/>}<span aria-live="polite">{state||label}</span></button>
}

const failureLabels:Record<FailureKind,string>={
  connection:'连接失败',timeout:'响应超时',format:'格式错误',validation:'校验拒收',rate_limit:'请求限流',cancelled:'已取消',upstream:'上游不可用'
}

export type LanguageStatus={
  pending:boolean
  succeeded:boolean
  failed:boolean
  extraCount:number
  model:string
  traceId?:string
  failureKind?:FailureKind
  elapsedMs?:number
  fromCache?:boolean
  upstreamStatus?:number|null
  upstreamCode?:string
  errorDetail?:string
}
export function LanguageInsights({lock,draft,rows,requested,allow,retryTick=0,review,locate,onStatusChange}:{
  lock:BriefLock;draft:string;rows:ClaimRow[];requested:boolean;allow:boolean;retryTick?:number;review:()=>void;locate:Locate
  onStatusChange?:(status:LanguageStatus)=>void
}){
  const [advice,setAdvice]=useState<LanguageReview>()
  const [notice,setNotice]=useState('')
  const [failed,setFailed]=useState(false)
  const [usedModel,setUsedModel]=useState('')
  const [fromCache,setFromCache]=useState(false)
  const [traceDiag,setTraceDiag]=useState<{
    traceId?:string;failureKind?:FailureKind;elapsedMs?:number;workerMs?:number|null;upstreamMs?:number|null
    upstreamStatus?:number|null;upstreamCode?:string;errorDetail?:string
  }>({})
  const [pending,setPending]=useState(requested)
  const [retry,setRetry]=useState(0)
  const [selected,select]=useState('')
  const [confirmedExtras,setConfirmedExtras]=useState<Record<string,boolean>>({})
  const [dismissedExtras,setDismissedExtras]=useState<Record<string,boolean>>({})
  const facts=languageEvidence(lock)
  const factKey=JSON.stringify(facts)
  useEffect(()=>{
    if(!allow||!requested&&!retry&&!retryTick){setPending(false);return}
    const controller=new AbortController()
    setPending(true);setFailed(false);setNotice('');setTraceDiag({});setFromCache(false)
    import('./ai-client.ts').then(({reviewLanguage})=>reviewLanguage(draft,facts,controller.signal)).then(({result,used,httpRequests,traceId,elapsedMs,fromCache:hit})=>{
      if(controller.signal.aborted)return
      const rec:HttpRequestRecord|undefined=httpRequests.at(-1)
      setFailed(false);setAdvice(result);setUsedModel(used);setFromCache(hit)
      setTraceDiag({traceId,elapsedMs:rec?.elapsedMs??elapsedMs,workerMs:rec?.workerMs,upstreamMs:rec?.upstreamMs})
      setNotice(`${used} · ${hit?'命中会话缓存':'云端实时复核已完成'}`)
    }).catch(err=>{
      if(controller.signal.aborted)return
      const rec=err instanceof AICallError?err.httpRequests.at(-1):undefined
      const fk=err instanceof AICallError?err.failureKind:undefined
      const upstreamStatus=err instanceof AICallError?err.upstreamStatus:null
      const upstreamCode=err instanceof AICallError?err.upstreamCode:undefined
      const errorDetail=err instanceof Error?err.message:''
      setFailed(true)
      setTraceDiag({traceId:err instanceof AICallError?err.traceId:undefined,failureKind:fk,elapsedMs:rec?.elapsedMs,workerMs:rec?.workerMs,upstreamMs:rec?.upstreamMs,upstreamStatus,upstreamCode,errorDetail})
      const gapTip=/缺测|缺数据|云|雨|没拍清|看不清|销号/.test(draft)?'，请人工复查缺测是否被当作正常':''
      const diag=[fk?failureLabels[fk]:'已回退',upstreamStatus!=null?`HTTP ${upstreamStatus}`:'',upstreamCode?`代码 ${upstreamCode}`:''].filter(Boolean).join(' · ')
      setNotice(`云端未完成（${diag}），本地规则已完成${gapTip}；可重试`)
    }).finally(()=>{if(!controller.signal.aborted)setPending(false)})
    return ()=>controller.abort()
  },[requested,retry,retryTick,draft,factKey,allow])
  const issues=combineSpans(rows,lock,advice)
  const advisoryExtras=(advice?.risks??[]).filter(x=>!issues.some(i=>i.code===x.code)&&draft.includes(x.quote)&&!dismissedExtras[x.code])
  useEffect(()=>{
    onStatusChange?.({
      pending,succeeded:Boolean(advice)&&!failed,failed,extraCount:advisoryExtras.length,model:usedModel,
      traceId:traceDiag.traceId,failureKind:traceDiag.failureKind,elapsedMs:traceDiag.elapsedMs,fromCache,
      upstreamStatus:traceDiag.upstreamStatus,upstreamCode:traceDiag.upstreamCode,errorDetail:traceDiag.errorDetail,
    })
  },[pending,advice,failed,advisoryExtras.length,usedModel,traceDiag,fromCache,onStatusChange])
  useEffect(()=>()=>{onStatusChange?.({pending:false,succeeded:false,failed:false,extraCount:0,model:''})},[onStatusChange])
  const issue=issues.find(x=>x.code===selected)??issues[0]
  const start=issue?draft.indexOf(issue.quote):-1
  const next=boundedCorrection(lock)
  const details=riskDetails(lock)
  const missing=issue?.code==='missing'
  const target=lock.sources.find(s=>s.title===(missing?'巡湖补查':'格网结局'))?.targets.find(t=>{
    const cell=lock.snapshot.cells.find(c=>c.id===t.cell)
    if(!cell)return false
    return missing?cell.level[t.frame]===null:'rebound' in cell&&cell.rebound===t.frame+1
  })
  const sentenceCount=new Set(rows.map(r=>r.sentence)).size
  const pendingCount=rows.filter(r=>!r.decidedAt).length
  const contradictionCount=rows.filter(r=>r.verdict==='矛盾').length
  const needSourceCount=rows.filter(r=>r.verdict==='待核源').length
  const insufficientCount=rows.filter(r=>r.verdict==='证据不足'||r.verdict==='范围不明').length
  const supportedCount=rows.filter(r=>r.verdict==='支持').length
  const emptyStatusMessage=(()=>{
    if(pending)return ''
    if(contradictionCount>0||needSourceCount>0){
      return `下方逐句核查已发现 ${contradictionCount} 处矛盾${needSourceCount?`、${needSourceCount} 处待核源`:''}${insufficientCount?`及 ${insufficientCount} 处证据不足/范围不明`:''}（待处理 ${pendingCount}），请对照原件与月报处理。`
    }
    if(insufficientCount>0){
      return `下方逐句核查存在 ${insufficientCount} 处证据不足或范围不明片段（待处理 ${pendingCount}），请补充依据或收窄表述。`
    }
    if(advice&&!failed)return '云端已完成：未发现额外风险，逐句核查均为支持。'
    if(failed)return '云端复核未完成（实时通道失败，未计入补充项），请结合下方本地规则与人工判断复查。'
    return `逐句核查均为支持（共 ${supportedCount} 项，措辞外推风险 0 类），请结合人工裁决确认。`
  })()
  return <section className="brief-insights" aria-label="语义审读">
    <header>
      <h4>
        已核查 {sentenceCount} 句、{rows.length} 个片段 · 判定：矛盾 {contradictionCount}
        {needSourceCount?` · 待核源 ${needSourceCount}`:''}
        {' · '}证据不足/范围不明 {insufficientCount}
        {' · '}支持 {supportedCount}
        {' · '}待裁决 {pendingCount}
        {' · '}措辞风险 {issues.length} 类
        {Boolean(advice)&&!failed?` · AI 补充（${fromCache?'缓存':'实时'}）${advisoryExtras.length} 项`:''}
        {failed?' · AI 补充 0 项（云端未完成）':''}
      </h4>
      <small role="status">{pending?'正在进行云端语义复核…':notice||(advice&&!advisoryExtras.length?'云端已完成：未发现额外风险':'本地规则已完成 · 如需云端补查请开启并确认发送')}</small>
      {traceDiag.traceId&&<small className="brief-trace">
        {usedModel?`模型 ${usedModel} · `:''}{fromCache?'会话缓存':'实时调用'} · 追踪 {traceDiag.traceId}
        {traceDiag.elapsedMs!=null?` · ${traceDiag.elapsedMs} ms`:''}
        {traceDiag.workerMs!=null?`（代理 ${traceDiag.workerMs} ms / 上游 ${traceDiag.upstreamMs??0} ms）`:''}
      </small>}
      {allow&&!pending&&failed&&retry<1&&<button type="button" onClick={()=>setRetry(n=>n+1)}>重试 AI 复核</button>}
    </header>
    {advisoryExtras.map(extra=><div key={extra.code} className="claim-ai-supplement" role="region" aria-label="AI 补充候选">
      <div className="claim-ai-supplement-head">
        <span className="claim-ai-supplement-tag">AI 补充 · 规则未覆盖：{riskLabels[extra.code]}</span>
        <small>{confirmedExtras[extra.code]?'已人工确认纳入关注':'等待人工确认'}</small>
      </div>
      <p>原文片段：「{extra.quote}」</p>
      <p>{details[extra.code]}</p>
      <div className="claim-ai-supplement-actions">
        <button type="button" aria-pressed={!!confirmedExtras[extra.code]} onClick={()=>setConfirmedExtras(prev=>({...prev,[extra.code]:true}))}>
          {confirmedExtras[extra.code]?'已确认关注':'确认纳入关注'}
        </button>
        <button type="button" onClick={()=>setDismissedExtras(prev=>({...prev,[extra.code]:true}))}>忽略</button>
      </div>
    </div>)}
    {issue?<div className="brief-insight-grid">
      <div className="brief-risk-list">{issues.map(x=>
        <button type="button" key={x.code} onClick={()=>select(x.code)} aria-pressed={x.code===issue.code}>
          {riskLabels[x.code]}<small>{x.origin}</small>
        </button>)}</div>
      <div className="brief-excerpt">
        <p>{start>=0?<>{draft.slice(0,start)}<mark>{issue.quote}</mark>{draft.slice(start+issue.quote.length)}</>:draft}</p>
        <p>{details[issue.code]}</p>
        {target&&(issue.code==='continuity'||issue.code==='missing')&&<button type="button" onClick={()=>locate(target.cell,target.frame)}>
          查看 {target.cell} · {lock.snapshot.frames[target.frame].start.slice(0,7)} <ArrowUpRight size={15}/>
        </button>}
      </div>
    </div>:!pending&&!advisoryExtras.length&&<p>{emptyStatusMessage}</p>}
    <details open={issues.length>0||undefined}><summary>按本批事实改写 · 供人工复核</summary>
      <p>{next}</p>
      <div className="brief-tools">
        <CopyButton label="复制建议稿" value={next}/>
        <button type="button" onClick={review}>查看三种文稿</button>
        <small>由本地观测生成，不改变原稿和裁决。</small>
      </div>
    </details>
  </section>
}
