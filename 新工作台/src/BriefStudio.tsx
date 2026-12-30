import {useEffect,useRef,useState} from 'react'
import {ArrowUpRight,Check,Copy,Download,Files,X} from 'lucide-react'
import {audiences,riskLabels,type Audience,type LanguageReview} from '../server/editorial.ts'
import {AICallError,composeBriefs,reviewLanguage,type FailureKind,type HttpRequestRecord} from './ai-client.ts'
import {auditEditionsDrift,editionNames,editionOptions,editionText,fingerprint,localPlan,missingSummary,renderEditions,type BriefLock} from './brief-editions.ts'
import {boundedCorrection,combineSpans,languageEvidence,riskDetails} from './brief-language.ts'
import type {ClaimRow} from './claim-review.ts'
import {download} from './agent-export.ts'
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

export type LanguageStatus={pending:boolean;succeeded:boolean;failed:boolean;extraCount:number;model:string;traceId?:string;failureKind?:FailureKind;elapsedMs?:number}
export function LanguageInsights({lock,draft,rows,requested,allow,review,locate,onStatusChange}:{
  lock:BriefLock;draft:string;rows:ClaimRow[];requested:boolean;allow:boolean;review:()=>void;locate:Locate
  onStatusChange?:(status:LanguageStatus)=>void
}){
  const [advice,setAdvice]=useState<LanguageReview>()
  const [notice,setNotice]=useState('')
  const [failed,setFailed]=useState(false)
  const [usedModel,setUsedModel]=useState('')
  const [traceDiag,setTraceDiag]=useState<{traceId?:string;failureKind?:FailureKind;elapsedMs?:number;workerMs?:number|null;upstreamMs?:number|null}>({})
  const [pending,setPending]=useState(requested)
  const [retry,setRetry]=useState(0)
  const [selected,select]=useState('')
  const [confirmedExtras,setConfirmedExtras]=useState<Record<string,boolean>>({})
  const [dismissedExtras,setDismissedExtras]=useState<Record<string,boolean>>({})
  const facts=languageEvidence(lock)
  const factKey=JSON.stringify(facts)
  useEffect(()=>{
    if(!allow||!requested&&!retry){setPending(false);return}
    const controller=new AbortController()
    setPending(true);setFailed(false);setNotice('');setTraceDiag({})
    reviewLanguage(draft,facts,controller.signal).then(({result,used,httpRequests,traceId})=>{
      if(controller.signal.aborted)return
      const rec:HttpRequestRecord|undefined=httpRequests.at(-1)
      setFailed(false);setAdvice(result);setUsedModel(used)
      setTraceDiag({traceId,elapsedMs:rec?.elapsedMs,workerMs:rec?.workerMs,upstreamMs:rec?.upstreamMs})
      setNotice(used+' · 云端核对已完成')
    }).catch(err=>{
      if(controller.signal.aborted)return
      const rec=err instanceof AICallError?err.httpRequests.at(-1):undefined
      const fk=err instanceof AICallError?err.failureKind:undefined
      setFailed(true)
      setTraceDiag({traceId:err instanceof AICallError?err.traceId:undefined,failureKind:fk,elapsedMs:rec?.elapsedMs,workerMs:rec?.workerMs,upstreamMs:rec?.upstreamMs})
      const gapTip=/缺测|缺数据|云|雨|没拍清|看不清|销号/.test(draft)?'，请人工复查缺测是否被当作正常':''
      setNotice(`云端未完成（${fk?failureLabels[fk]:'已回退'}），本地规则已完成${gapTip}；可重试`)
    }).finally(()=>{if(!controller.signal.aborted)setPending(false)})
    return ()=>controller.abort()
  },[requested,retry,draft,factKey,allow])
  const issues=combineSpans(rows,lock,advice)
  const advisoryExtras=(advice?.risks??[]).filter(x=>!issues.some(i=>i.code===x.code)&&draft.includes(x.quote)&&!dismissedExtras[x.code])
  useEffect(()=>{
    onStatusChange?.({pending,succeeded:Boolean(advice)&&!failed,failed,extraCount:advisoryExtras.length,model:usedModel,
      traceId:traceDiag.traceId,failureKind:traceDiag.failureKind,elapsedMs:traceDiag.elapsedMs})
  },[pending,advice,failed,advisoryExtras.length,usedModel,traceDiag,onStatusChange])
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
  const insufficientCount=rows.filter(r=>r.verdict==='证据不足'||r.verdict==='范围不明').length
  return <section className="brief-insights" aria-label="语义审读">
    <header>
      <h4>已核查 {sentenceCount} 句、{rows.length} 个待审片段 · 规则风险 {issues.length} 类 · 待裁决 {pendingCount} · 证据不足/范围不明 {insufficientCount}{advisoryExtras.length?` · AI 补充 ${advisoryExtras.length} 项`:''}</h4>
      <small role="status">{pending?'正在进行云端语义复核…':notice||(advice&&!advisoryExtras.length?'云端已完成：未发现额外风险':'本地规则已完成 · 如需云端补查请开启并确认发送')}</small>
      {traceDiag.traceId&&<small className="brief-trace">追踪 {traceDiag.traceId}{traceDiag.elapsedMs!=null?` · ${traceDiag.elapsedMs} ms`:''}{traceDiag.workerMs!=null?`（代理 ${traceDiag.workerMs} ms / 上游 ${traceDiag.upstreamMs??0} ms）`:''}</small>}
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
    </div>:!pending&&!advisoryExtras.length&&<p>{advice?'云端已完成：未发现额外风险，规则判定保持不变。':failed?'云端复核未完成（已回退），请结合下方本地规则与人工判断复查。':'尚未定位到明确的风险片段，请结合下方逐句结果复核。'}</p>}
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

export function BriefStudio({lock,cloud,onClose,locate}:{lock:BriefLock;cloud:boolean;onClose:()=>void;locate:Locate}){
  const modal=useRef<HTMLDialogElement>(null)
  const [digest,setDigest]=useState('')
  const [failure,setFailure]=useState('')
  const [source,setSource]=useState('E1')
  const [audience,setAudience]=useState<Audience>('office')
  const [plan,setPlan]=useState(()=>localPlan(lock))
  const [mode,setMode]=useState('本地编排')
  const [pending,setPending]=useState(cloud)
  const [notice,setNotice]=useState('')
  const [retry,setRetry]=useState(0)
  const sourcePane=useRef<HTMLElement>(null)
  const {sources,snapshot,checklist}=lock
  const ref=sources.find(row=>row.id===source)??sources[0]
  const citations=renderEditions(lock,plan)[audience]
  const driftAudit=auditEditionsDrift(lock,plan)
  const title=snapshot.name+'-'+snapshot.runId.slice(0,8)
  const text=editionText(lock,plan,digest,mode,audience)
  useEffect(()=>{
    const el=modal.current!
    el.showModal()
    let active=true
    fingerprint(snapshot).then(hash=>{if(active)setDigest(hash)}).catch(()=>{
      if(active)setFailure('浏览器无法计算指纹，已暂停导出。请通过本机工作台或 HTTPS 打开。')
    })
    return ()=>{active=false;el.close()}
  },[snapshot])
  useEffect(()=>{
    if(!cloud)return
    const controller=new AbortController()
    setPending(true);setNotice('')
    composeBriefs(editionOptions(lock),controller.signal).then(({result,used})=>{
      if(controller.signal.aborted)return
      setPlan(result);setMode(used+' 选句编排')
    }).catch(error=>{
      if(!controller.signal.aborted)setNotice((error instanceof Error?error.message:'智能编排未完成')+'，已保留本地三稿。')
    }).finally(()=>{if(!controller.signal.aborted)setPending(false)})
    return ()=>controller.abort()
  },[cloud,lock,retry])
  function jump(cell:string,frame:number){onClose();locate(cell,frame)}
  function cite(id:string){
    setSource(id)
    requestAnimationFrame(()=>sourcePane.current?.focus({preventScroll:false}))
  }
  return <dialog ref={modal} className="brief-studio" aria-label="一数三稿" onCancel={e=>{e.preventDefault();onClose()}}>
    <header className="brief-title">
      <span className="dc-ai">部分 AI 生成</span>
      <div><h3>一数三稿</h3><small>{snapshot.name} · {snapshot.cells.length} 格共用一份证据 · 待审草稿</small></div>
      <button type="button" aria-label="关闭一数三稿" onClick={onClose}><X size={20}/></button>
    </header>
    <div className="brief-scroll">
      <div className="brief-switch" role="group" aria-label="选择稿件受众">
        {audiences.map(a=><button type="button" key={a} aria-pressed={a===audience} onClick={()=>setAudience(a)}>{editionNames[a]}</button>)}
      </div>
      <div className="brief-mode" role="status">{pending?'正在用模型编排，先预览本地稿…':notice||mode+' · 每句均可查阅依据'}
        {notice&&<button type="button" onClick={()=>setRetry(n=>n+1)}>重新编排</button>}
      </div>
      <details style={{padding:'6px 10px',border:'1px solid var(--ui-line)',borderRadius:8,background:'var(--ui-soft)',marginBottom:8,fontSize:12.5}}>
        <summary style={{cursor:'pointer',fontWeight:600,color:driftAudit.passed?'var(--ui-accent)':'var(--ui-alert)'}}>
          签发前一致性质检（{driftAudit.checks.filter(c=>c.ok).length}/{driftAudit.checks.length} {driftAudit.passed?'通过':'存在告警'}）
        </summary>
        <ul style={{margin:'6px 0 0',paddingLeft:18}}>
          {driftAudit.checks.map(c=><li key={c.id}><strong>{c.ok?'[通过]':'[告警]'} {c.label}</strong>：{c.detail}</li>)}
        </ul>
      </details>
      <div className="brief-columns">
        <article>
          <h4>{snapshot.name} · {audience==='office'?'河湖会审与补查意见':audience==='science'?'格网观测与缺测记录':'怎样看懂湖面的变化？'}</h4>
          {citations.map(s=><p key={s.id}>{s.text}
            <button type="button" className="brief-cite" aria-label={'查看依据 '+s.id} aria-pressed={s.id===source} onClick={()=>cite(s.id)}>[{s.id}]</button>
          </p>)}
          {audience==='office'&&!!checklist.length&&<section className="brief-tasks"><h4>补查清单 · {checklist.length} 格</h4>
            <small>{missingSummary(lock)}</small>
            {checklist.map(task=><div key={task.cell}><b>{task.cell}</b>
              {task.missing.map(m=><button type="button" key={m.frame} title={m.start+' 至 '+m.end} aria-label={'定位 '+task.cell+' 第 '+m.step+' 期 '+m.start+' 至 '+m.end}
                onClick={()=>jump(task.cell,m.frame)}>第 {m.step} 期 · {m.start}</button>)}
            </div>)}
          </section>}
          {audience==='science'&&<p className="brief-hash">SHA-256 · 证据快照 <code>{digest||failure||'正在计算…'}</code></p>}
        </article>
        <aside ref={sourcePane} tabIndex={-1} aria-label="引用依据">
          <h4>[{ref.id}] {ref.title}</h4>
          <p>{ref.source}</p>
          <small>{snapshot.spec.index} · {snapshot.event.start} 至 {snapshot.event.end}</small>
          {ref.targets.length>0&&<div className="brief-targets">{ref.targets.map(t=>
            <button type="button" key={t.label} onClick={()=>jump(t.cell,t.frame)}>{t.label}<ArrowUpRight size={14}/></button>)}</div>}
          <details><summary>查看证据指纹</summary>
            <p>{missingSummary(lock)}</p>
            <p>试验 <code>{snapshot.runId}</code></p><p>资料版本 <code>{snapshot.spec.version}</code></p>
            <p>SHA-256 <code>{digest||failure||'正在计算…'}</code></p>
            <small>对下载的原始 JSON 字节计算，可在换稿后比对同一份数据。</small>
          </details>
        </aside>
      </div>
    </div>
    <footer className="brief-tools">
      {failure?<small role="alert">{failure}</small>:<>
        {digest&&!pending&&<CopyButton label="复制本稿" value={text}/>}
        <button type="button" disabled={!digest||pending} onClick={()=>download(title+'-待审三稿.md',editionText(lock,plan,digest,mode),'text/markdown;charset=utf-8')}><Download size={15}/>下载三稿</button>
        <button type="button" disabled={!digest} onClick={()=>download(title+'-证据.json',JSON.stringify(snapshot),'application/json')}>下载证据 JSON</button>
      </>}
    </footer>
  </dialog>
}
