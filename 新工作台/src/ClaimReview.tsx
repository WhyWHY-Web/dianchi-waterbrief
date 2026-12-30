import {lazy,Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {AICallError,isAiConfigured,reviewModel,reviewTimeoutMs,unavailable,type HttpRequestRecord,type ReviewAttemptStage} from './ai-config.ts'
import type {ReviewSentenceResult} from './ai-client.ts'
import {reviewVersion} from '../server/ai-evidence.ts'
import {claimPromptVersion,structuredClaims,type StructuredClaim,type StructuredClaimType} from '../server/claim-analysis.ts'
import {briefStatusNames as statusNames,normalizeCounts,outcomeText,periodCounts} from '../server/brief-facts.ts'
import {localOnly,privatePattern} from '../server/agent-analysis.ts'
import {piiHint,piiPattern} from './pii.ts'
import {briefExamples,type PendingDraft} from './brief-examples.ts'
import {isCompleteBatch,lockBrief} from './brief-editions.ts'
const prosePattern=/处处|各处|每个湖湾|各湖湾|变好|高枕无忧|一劳永逸|报平安|没拍清|过关|考核|缺测|水华|蓝藻|云遮|反弹|国考|达标|根治|全湖|整体|全面|局部|态势|走出|阴霾|成效|焕发|努力|得益|治理|好转|向好|大部分|稳固|加速|不可逆|缓过来|差不多|放心|改善|显效|功劳|基本|稳中|回暖|见效|明显/
import type {LanguageStatus} from './LanguageInsights.tsx'
import type {Context} from './recovery-data.ts'
import {buildSafeRevisedDraft,checkClaims,canIssue,claimInputError,claimTypeLabels,decisions,demoDraft,describeUnderstanding,initialClaims,reviewedText,rulesOnly,sentenceEvidence,validClaims,
  type ClaimRow,type ClaimState,type Decision,type ReviewAttempt} from './claim-review.ts'
import {WALKTHROUGH_STEPS} from './handbook-rules.ts'
import {PUBLIC_DEMO_DRAFT} from './claim-state.ts'
import {H03_DEMO_SENTENCE} from './ai-demo-replay.ts'
import {summarizeBatchGaps} from './lake-gaps.ts'
import './claim-review.css'

const H03ReplayPanel=lazy(()=>import('./H03ReplayPanel.tsx'))
const ReviewSheetModal=lazy(()=>import('./ReviewSheetModal.tsx'))
const BriefStudio=lazy(()=>import('./BriefStudioDialog.tsx'))
const LanguageInsights=lazy(()=>import('./LanguageInsights.tsx').then(m=>({default:m.LanguageInsights})))

export type ClaimReviewProps={cx:Context;state:ClaimState;onChange:(state:ClaimState)=>void;onPending?:(message:string)=>void
  revisionLocked:boolean;onRevise:(state:ClaimState)=>Promise<boolean>
  pendingDraft?:PendingDraft|null;onConsumeDraft?:(accepted:boolean)=>void;issued?:boolean;onChecking?:(checking:boolean)=>void
  aiConfirmTrigger?:number;onInspectAiDemo?:()=>void
  onExportPdf?:()=>void;pdfPending?:boolean;isPublicMode?:boolean;isDemo?:boolean;onResetDemo?:()=>void;onStartBlank?:()=>void;onOpenDelivery?:()=>void}

const REVIEWER_KEY='dianchi-reviewer-name'
const HISTORY_KEY='dianchi-brief-history-v1'
type DraftHistoryItem={id:string;at:string;draft:string;summary:string}
function readHistory():DraftHistoryItem[]{
  try{
    if(typeof localStorage==='undefined')return []
    const raw=JSON.parse(localStorage.getItem(HISTORY_KEY)||'[]')
    return Array.isArray(raw)?raw.filter(x=>x&&typeof x.draft==='string').slice(0,10):[]
  }catch{return []}
}
function saveHistoryItem(item:DraftHistoryItem):DraftHistoryItem[]{
  const next=[item,...readHistory().filter(x=>x.draft!==item.draft)].slice(0,10)
  try{if(typeof localStorage!=='undefined')localStorage.setItem(HISTORY_KEY,JSON.stringify(next))}catch{}
  return next
}
function storedReviewer(){
  try{return typeof localStorage!=='undefined'?(localStorage.getItem(REVIEWER_KEY)??''):''}catch{return ''}
}
function rememberReviewer(name:string){
  try{if(typeof localStorage!=='undefined'&&name.trim())localStorage.setItem(REVIEWER_KEY,name.trim())}catch{}
}

function formatEvidenceLabel(id:string){
  if(id==='limits')return '边界说明'
  if(id==='summary')return '批次摘要'
  if(id==='criteria')return '判定标准'
  if(id==='checked/original')return '原句核验'
  if(id.startsWith('event/'))return '事件期记录（'+id.slice(6)+'）'
  if(id.startsWith('followup/'))return '随访记录（'+id.slice(9)+'）'
  if(id.startsWith('prior/'))return '事件前记录（'+id.slice(6)+'）'
  const parts=id.split('/')
  if(parts.length>=4&&/^R\d+C\d+$/i.test(parts[1]))return `逐期观测（${parts[1]} · ${parts[2]}）`
  return '研究记录'
}

function SuggestionDiff({original,suggested}:{original:string;suggested:string}){
  const before=Array.from(original),after=Array.from(suggested)
  let start=0,end=0
  while(start<Math.min(before.length,after.length)&&before[start]===after[start])start++
  while(end<Math.min(before.length,after.length)-start&&before[before.length-1-end]===after[after.length-1-end])end++
  const prefix=before.slice(0,start).join(''),suffix=end?before.slice(-end).join(''):''
  return <div className="claim-diff" aria-label="原文与建议差异">
    <p>原文：{prefix}<del>{before.slice(start,before.length-end).join('')}</del>{suffix}</p>
    <p>建议：{prefix}<ins>{after.slice(start,after.length-end).join('')}</ins>{suffix}</p>
    <small>删除线表示删改，下划线表示新增；差异标记不代表建议已获人工认可。</small>
  </div>
}

function EvidenceList({cx,row,revised=false}:{cx:Context;row:ClaimRow;revised?:boolean}){
  const {spec,frames,totals}=cx.info
  const [focus,setFocus]=useState('')
  const [query,setQuery]=useState('')
  const [limit,setLimit]=useState(40)
  useEffect(()=>{setQuery('');setLimit(40)},[row.start,row.text])
  const cells=new Map(cx.visible.map(c=>[c.id,c]))
  const step=normalizeCounts(row.text).match(/第(\d+)期/)
  const counts=row.kind==='rebound'&&!row.subject.match(/R\d+C\d+/)&&step?
    periodCounts(cx.visible,frames,frames.findIndex(f=>f.phase==='after'&&f.step===Number(step[1]))):null
  const needle=query.trim().toLowerCase()
  const filteredRefs=useMemo(()=>!needle?row.refs:row.refs.filter(ref=>{
    const frame=frames[ref.frame]
    return ref.cell.toLowerCase().includes(needle)||(frame&&(frame.start+' '+frame.end).toLowerCase().includes(needle))
  }),[row.refs,frames,needle])
  const shownRefs=filteredRefs.slice(0,limit)
  const batchGaps=useMemo(()=>summarizeBatchGaps(cx.visible,frames),[cx.visible,frames])
  const validSlots=batchGaps.validSlots
  const missingSlots=batchGaps.missingSlots
  return <section aria-label="审稿证据">
    {!revised&&!row.refs.length
      ?<h4>批次级证据 · 未绑定单格</h4>
      :<h4>{revised?'修订依据 · '+row.verdict:'逐期证据'} · {row.refs.length} 条</h4>}
    {revised?<p>{row.text}</p>:<>
      <p>核对 {cells.size} 个 250 m 格网的 {spec.index} 观测。缺测不推断为无水华，断面水质另查月报。</p>
    </>}
    {counts&&<p>整批 {counts.total} 格 · 第 {counts.step} 期新增 {counts.new} 格，累计 {counts.cumulative} 格首次达线，当期 {counts.valid}/{counts.total} 格有效。</p>}
    {!row.refs.length?(!revised
      ?((row.understanding.cells.length>0||/R\d+C\d+/i.test(row.text))
        ?<p>未能将该句绑定到已锁定批次中的对应格网或期次记录，请按右侧核查说明补充格号、期次或改写。</p>
        :<p>本句未指定单个格网，按当前锁定批次核对：<strong>{cells.size} 格 × {frames.length} 月</strong>，有效 {validSlots.toLocaleString('en-US')} 个格期、缺测 {missingSlots.toLocaleString('en-US')} 个格期{batchGaps.knownTotal>0?`（${batchGaps.breakdownText}）`:''}（本句属于全湖范围或云遮缺测口径风险，点左侧地图任意格网可查当月实测）。</p>)
      :<p>当前修订句暂未匹配到可定位的格网记录，请核对格号或观测范围。</p>):<>
      <small>选择一条记录可定位到对应格网和日期。</small>
      {row.refs.length>20&&<input type="search" className="claim-ref-search" aria-label="按格号或年月筛选证据" placeholder="找格号或月份，如 R01C10、2025-07" value={query} onChange={e=>{setQuery(e.target.value);setLimit(40)}}/>}
      <div className="claim-refs">
        {shownRefs.map(ref=>{
          const frame=frames[ref.frame],cell=cells.get(ref.cell)!
          if(!cell||!frame)return <p key={ref.id}>无法定位引用，请核对批次。</p>
          return <button type="button" key={ref.id} aria-pressed={focus===ref.id} title={ref.id}
            onClick={()=>{setFocus(ref.id);cx.change({cell:ref.cell,frame:ref.frame})}}>
            <span><b>{ref.cell}</b> · {frame.start} 至 {frame.end}</span>
            <span>{spec.index} <strong>{cell.level[ref.frame]?.toFixed(5)??'缺测'}</strong></span>
          </button>
        })}
        {!shownRefs.length&&<small>未找到匹配「{query.trim()}」的逐期记录。</small>}
      </div>
      {filteredRefs.length>shownRefs.length&&<button type="button" className="claim-refs-more" onClick={()=>setLimit(n=>n+40)}>
        再看 40 条（已显示 {shownRefs.length} / {filteredRefs.length} 条）
      </button>}
      {focus&&<small>证据编号 {formatEvidenceLabel(focus)}</small>}
    </>}
    {row.external?.map(e=><div key={e.id} className="claim-counter">
      <h4>早于事件的影像反证</h4><p>{e.text}</p>
      <p>下一步核对历史地表用途与巡护记录，再对照北部林缘和南部林冠。</p>
      <button type="button" onClick={()=>cx.change({patrol:'site'})}>查看日期影像与共同像元表</button>
      <small>证据 {formatEvidenceLabel(e.id)} · {cx.info.spec.version}</small>
    </div>)}
  </section>
}

function splitLongBrief(raw:string,maxLen=600){
  const text=raw.replace(/\r\n/g,'\n').trim()
  if(text.length<=maxLen)return [text]
  const units=text.split(/(?<=[。！？!?；;\n])/).map(s=>s.trim()).filter(Boolean)
  const out:string[]=[]
  let buf=''
  for(const u of units){
    if(u.length>maxLen){
      if(buf){out.push(buf);buf=''}
      for(let i=0;i<u.length;i+=maxLen)out.push(u.slice(i,i+maxLen))
      continue
    }
    const candidate=buf?(buf.endsWith('\n')?buf+u:buf+u):u
    if(candidate.length<=maxLen)buf=candidate
    else{out.push(buf);buf=u}
  }
  if(buf)out.push(buf)
  return out.length?out:[text.slice(0,maxLen)]
}

function HighlightTriggerText({text,triggers}:{text:string;triggers:string[]}){
  if(!triggers.length)return <>{text}</>
  const escaped=triggers.filter(Boolean).map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).sort((a,b)=>b.length-a.length)
  if(!escaped.length)return <>{text}</>
  const re=new RegExp(`(${escaped.join('|')})`,'g')
  const parts=text.split(re)
  return <>{parts.map((seg,i)=>escaped.some(t=>new RegExp('^'+t+'$').test(seg))?<mark key={i} className="claim-trigger">{seg}</mark>:<span key={i}>{seg}</span>)}</>
}

function RulingForm({cx,row,parts,sentence,reviewer,pending,save,edit,discard,canAdjust,onAdjust,onOpenSheet}:{cx:Context;row:ClaimRow;parts:ClaimRow[];sentence:string;reviewer:string;pending?:boolean;save:(row:ClaimRow)=>void;edit:()=>void;discard?:()=>void;canAdjust?:boolean;onAdjust?:(patch:Partial<StructuredClaim>)=>void;onOpenSheet?:()=>void}){
  const [name,setName]=useState(()=>row.reviewer||reviewer||storedReviewer())
  const nameInput=useRef<HTMLInputElement>(null)
  const [decision,setDecision]=useState<Decision>(row.decision)
  const [reason,setReason]=useState(row.reason)
  const [replacement,setReplacement]=useState(row.replacement||row.suggestion)
  const [useAI,chooseAI]=useState(row.ai?.accepted??false)
  const [aiDismissed,setAiDismissed]=useState(false)
  const [aiAck,setAiAck]=useState(false)
  const [showRewrite,setShowRewrite]=useState(false)
  const [editingUnderstanding,setEditingUnderstanding]=useState(false)
  const [rulingOpen,setRulingOpen]=useState(false)
  const [uClaim,setUClaim]=useState<StructuredClaimType>(row.understanding.claim)
  const [uCount,setUCount]=useState(row.understanding.count===null?'':String(row.understanding.count))
  const [uPeriod,setUPeriod]=useState(row.understanding.period===null?'':String(row.understanding.period))
  const [uNegated,setUNegated]=useState(row.understanding.negated)
  const {finding,ai,handbook}=row
  const saved=!!row.decidedAt
  const siblingSaved=parts.some(part=>part!==row&&part.decidedAt)
  const canAdopt=!!finding&&!siblingSaved
  const acceptAI=canAdopt&&decision==='接受建议'&&(useAI||!row.suggestion)
  const copiesAI=decision==='修改'&&!!finding&&replacement.trim()===finding.rewrite
  const blocked=siblingSaved&&copiesAI
  const revised=decision==='修改'?checkClaims(cx,replacement):acceptAI?checkClaims(cx,finding.rewrite):[]
  const issue=(decision==='修改'||acceptAI)&&(!revised.length||revised.some(p=>p.verdict!=='支持'))
  const h04EvidenceFirst=(row.verdict==='矛盾'||row.verdict==='待核源')&&Boolean(handbook)
  const rewriteVisible=!h04EvidenceFirst||showRewrite||saved
  const missingFields=[!name.trim()?'填写复核人':'',decision==='待审'?'选择裁决':'',decision==='修改'&&!replacement.trim()?'填写修订句':'',!reason.trim()?'填写裁决理由':''].filter(Boolean)
  const quickAdopt=()=>{
    if(saved||blocked)return
    const nextReason=reason.trim()||'已核对逐期格网读数与缺测记录，按证据口径采纳改写建议。'
    if(name.trim()){
      const useAiChoice=Boolean(canAdopt&&(useAI||!row.suggestion))
      rememberReviewer(name)
      save({...row,...(ai?{ai:{...ai,accepted:useAiChoice}}:{}),decision:'接受建议',reason:nextReason,reviewer:name.trim(),replacement:'',decidedAt:new Date().toISOString()})
      return
    }
    edit()
    if(canAdopt&&!row.suggestion)chooseAI(true)
    setDecision('接受建议')
    if(!reason.trim())setReason(nextReason)
    setRulingOpen(true)
    requestAnimationFrame(()=>nameInput.current?.focus())
  }
  const quickKeep=()=>{
    if(saved||blocked||row.verdict!=='支持')return
    const nextReason=reason.trim()||'已核对逐期格网读数与范围，原句与证据一致，予以保留。'
    if(name.trim()){
      rememberReviewer(name)
      save({...row,decision:'保留原句',reason:nextReason,reviewer:name.trim(),replacement:'',decidedAt:new Date().toISOString()})
      return
    }
    edit()
    setDecision('保留原句')
    if(!reason.trim())setReason(nextReason)
    setRulingOpen(true)
    requestAnimationFrame(()=>nameInput.current?.focus())
  }
  const quickSuspend=()=>{
    if(saved||blocked||(row.verdict!=='证据不足'&&row.verdict!=='待核源'))return
    const nextReason=reason.trim()||(row.verdict==='待核源'?'同源出处数值互相冲突，暂挂起核对原件与页码后再定。':'现有资料尚缺必需证据，暂挂并要求补充相应实测或来源。')
    if(name.trim()){
      rememberReviewer(name)
      save({...row,decision:'要求补证',reason:nextReason,reviewer:name.trim(),replacement:'',decidedAt:new Date().toISOString()})
      return
    }
    edit()
    setDecision('要求补证')
    if(!reason.trim())setReason(nextReason)
    setRulingOpen(true)
    requestAnimationFrame(()=>nameInput.current?.focus())
  }
  return <form onChange={edit} onSubmit={e=>{
    e.preventDefault()
    if(saved||blocked)return
    const accepted=acceptAI||copiesAI
    rememberReviewer(name)
    save({...row,...(ai?{ai:{...ai,accepted}}:{}),decision,reason:reason.trim(),reviewer:name.trim(),replacement:decision==='修改'?replacement.trim():'',decidedAt:new Date().toISOString()})
  }}>
    <div className="claim-ruling-title">
      <h4>判定结果 · <b className="claim-verdict-badge" data-verdict={row.verdict}>{row.verdict}</b></h4>
      {onOpenSheet&&<button type="button" className="claim-sheet-btn" onClick={onOpenSheet}>一页核查单</button>}
    </div>
    {handbook&&<div className="claim-handbook-card" aria-label="原子事实与原件出处">
      <p className="claim-trigger-line"><strong>触发词标注：</strong><HighlightTriggerText text={row.text} triggers={handbook.triggerWords}/></p>
      <div className="claim-atomic-grid">
        <span><small>时间</small>{handbook.atomicFacts.time??'—'}</span>
        <span><small>空间</small>{handbook.atomicFacts.space??'—'}</span>
        <span><small>指标</small>{handbook.atomicFacts.metric??'—'}</span>
        <span><small>统计</small>{handbook.atomicFacts.stat??'—'}</span>
        <span><small>分母/基期</small>{handbook.atomicFacts.denominator??'—'}</span>
      </div>
      <div className="claim-cites-box">
        <strong>原件出处（{handbook.category}）</strong>
        {handbook.citations.map(c=><p key={c.code}><b>{c.code}</b> {c.label} · <span>{c.pageRef}</span>：{c.quote}</p>)}
      </div>
      {handbook.conflictPassages&&<div className="claim-conflict-grid" role="region" aria-label="同源内部冲突对照">
        <div><small>{handbook.conflictPassages[0].location}</small><p>{handbook.conflictPassages[0].text}</p></div>
        <div><small>{handbook.conflictPassages[1].location}</small><p>{handbook.conflictPassages[1].text}</p></div>
      </div>}
      {handbook.missingEvidence.length>0&&<p className="claim-issue"><strong>缺失证据：</strong>{handbook.missingEvidence.join('；')}</p>}
      <p><small>复核指引：{handbook.recheckStep}</small></p>
    </div>}
    <p className="claim-issue">{row.gaps.join(' ')||'所核数量与本次记录相符，请确认句意及范围。'}</p>
    {row.understanding.scope==='cell'&&row.refs.length===1&&(()=>{
      const ref=row.refs[0],frameObj=cx.info.frames[ref.frame],cellObj=cx.visible.find(c=>c.id===ref.cell)
      if(!frameObj||!cellObj)return null
      const rawVal=cellObj.level[ref.frame]
      const statusText=rawVal==null?'缺测（不可写成数字）':row.verdict==='支持'?(row.suggestion.includes('舍入')?'舍入一致':'原值一致'):'数值不符'
      return <div className="claim-cell-compare" role="region" aria-label="单格实测比对">
        <strong>单格实测比对：</strong>
        <span>格号 <b>{ref.cell}</b></span>
        <span> · {row.period||`第 ${ref.frame+1} 期`}（{frameObj.start.slice(0,7)}）</span>
        <span> · {cx.info.spec.index} 原值 <b>{rawVal==null?'缺测':String(rawVal)}</b></span>
        <span> · 核对结论：<b>{statusText}</b></span>
      </div>
    })()}
    {h04EvidenceFirst&&!rewriteVisible&&<button type="button" className="claim-h04-reveal" onClick={()=>setShowRewrite(true)}>
      {row.verdict==='待核源'?'已对比两处原文，查看核对记录操作':'已核对原件出处与页码，查看最小改写建议（H04 防偏信）'}
    </button>}
    {rewriteVisible&&<>
      <p>{row.suggestion?'建议改写：「'+row.suggestion+'」':row.verdict==='待核源'?'同源文献互相冲突，挂起待核源，禁止系统自动选用某一数字。':'规则未给出替换稿。'}</p>
      {row.suggestion&&row.suggestion!==row.text&&<SuggestionDiff original={row.text} suggested={row.suggestion}/>}
    </>}
    {finding&&!aiDismissed&&<div aria-live="polite" className="claim-ai-box">
      <div className="claim-ai-head">
        <strong>{parts.every(p=>p.verdict==='支持')?`AI 补充 · 规则未覆盖：${finding.type}`:`AI 补充建议 · ${finding.type}`}</strong>
        <span className="claim-ai-badge">{aiAck?'已人工确认':'等待人工确认'}</span>
      </div>
      <p><small>{ai?.model??reviewModel}{!parts.every(p=>p.verdict==='支持')?' · 仅作候选，不自动改判':' · 原句规则未覆盖，请人工复核'}</small></p>
      {finding.reason&&<p className="claim-ai-reason">核查说明：{finding.reason}</p>}
      <p>整句改写：「{finding.rewrite}」</p>
      <SuggestionDiff original={sentence} suggested={finding.rewrite}/>
      <div className="claim-ai-supplement-actions">
        {!aiAck&&<button type="button" onClick={()=>setAiAck(true)}>确认候选</button>}
        <button type="button" onClick={()=>setAiDismissed(true)}>忽略</button>
      </div>
      <details><summary>引用依据 · {[...new Set((ai?.evidenceIds??finding.evidenceIds).map(formatEvidenceLabel))].join('、')}</summary>
        {sentenceEvidence(cx,parts).filter(e=>(ai?.evidenceIds??finding.evidenceIds).includes(e.id)).map(e=><p key={e.id}><b>{formatEvidenceLabel(e.id)}</b> {e.text}</p>)}
      </details>
    </div>}
    {!finding&&pending&&!ai&&<div aria-live="polite" className="claim-ai-box claim-ai-pending">
      <small>正在进行 AI 语义复核，可继续核对下方证据</small>
    </div>}
    {rewriteVisible&&!saved&&!blocked&&(row.suggestion||canAdopt)&&<button type="button" className="claim-quick-adopt" onClick={quickAdopt}>{name.trim()?'一键采纳并保存本句':'一键采纳建议并填理由'}</button>}
    {!saved&&!blocked&&(row.verdict==='证据不足'||row.verdict==='待核源')&&<button type="button" className="claim-sheet-btn" onClick={quickSuspend}>{name.trim()?'暂挂要求补证（保存挂起）':'暂挂并补充补证说明'}</button>}
    {!saved&&!blocked&&row.verdict==='支持'&&!row.suggestion&&!canAdopt&&<button type="button" className="claim-quick-adopt" onClick={quickKeep}>{name.trim()?'确认无误并保存本句':'确认无误并保留'}</button>}
    <details className="claim-ruling-box" open={saved||Boolean(discard)||rulingOpen||undefined}>
      <summary>人工裁决与留痕 · {row.decidedAt?'已记录（'+row.decision+'）':'展开填写或确认保存'}</summary>
      <div className="claim-ruling-inner">
        <div className="claim-understanding">
          <p><strong>系统理解为：</strong>{describeUnderstanding(row.understanding)}</p>
          {canAdjust&&!saved&&onAdjust&&<details>
            <summary className="claim-adjust-toggle">高级：调整句意理解</summary>
            <div className="claim-understanding-editor" onChange={e=>e.stopPropagation()}>
              <label>断言类型<select aria-label="理解断言类型" value={uClaim} onChange={e=>setUClaim(e.target.value as StructuredClaimType)}>
                {structuredClaims.map(c=><option key={c} value={c}>{claimTypeLabels[c]}</option>)}
              </select></label>
              <label>数量（格，留空表示未指明）<input type="number" min={0} max={100000} value={uCount} onChange={e=>setUCount(e.target.value)}/></label>
              <label>随访期次（1–12，留空表示整批）<input type="number" min={1} max={12} value={uPeriod} onChange={e=>setUPeriod(e.target.value)}/></label>
              <label className="claim-consent"><input type="checkbox" checked={uNegated} onChange={e=>setUNegated(e.target.checked)}/>含否定表述</label>
              <button type="button" onClick={()=>{
                const countNum=uCount.trim()===''?null:Math.max(0,Math.floor(Number(uCount)))
                const periodNum=uPeriod.trim()===''?null:Math.min(12,Math.max(1,Math.floor(Number(uPeriod))))
                onAdjust({
                  claim:uClaim,
                  count:countNum!==null&&Number.isSafeInteger(countNum)?countNum:null,
                  period:periodNum!==null&&Number.isSafeInteger(periodNum)?periodNum:null,
                  negated:uNegated
                })
                setEditingUnderstanding(false)
              }}>按修改后理解重判</button>
            </div>
          </details>}
        </div>
        <label>复核人<input ref={nameInput} aria-label="复核人" required readOnly={saved} maxLength={60} value={name} placeholder="姓名或代号" onChange={e=>setName(e.target.value)}/></label>
        <label>裁决<select aria-label="裁决" disabled={saved} value={decision} onChange={e=>setDecision(e.target.value as Decision)}>
          {decisions.map(d=><option key={d} disabled={d==='待审'||d==='保留原句'&&row.verdict!=='支持'||d==='接受建议'&&!row.suggestion&&!canAdopt||d==='修改'&&!row.refs.length}>{d}</option>)}
        </select></label>
        {decision==='接受建议'&&canAdopt&&row.suggestion&&<label className="claim-consent">
          <input type="checkbox" checked={useAI} disabled={saved} onChange={e=>chooseAI(e.target.checked)}/>采用 AI 整句改写（同时处理本句全部片段，默认采用规则建议）
        </label>}
        {siblingSaved&&finding&&!row.decidedAt&&<small>本句已有其他片段完成裁决。要采用整句建议，请另起修订。</small>}
        {decision==='修改'&&<label>修订句<textarea aria-label="修订句" rows={3} maxLength={300} value={replacement} readOnly={saved} onChange={e=>setReplacement(e.target.value)}/></label>}
        {revised.map(part=><EvidenceList key={part.start+'-'+part.text} cx={cx} row={part} revised/>)}
        {issue&&<small>改稿仍需核对，保存后仅可导出待审稿。{revised.find(p=>p.gaps.length)?.gaps.join(' ')}</small>}
        <label>裁决理由<textarea aria-label="裁决理由" required readOnly={saved} maxLength={300} rows={2} value={reason} placeholder="核对了哪些记录，还缺什么？" onChange={e=>setReason(e.target.value)}/></label>
        <div className="claim-save">
          {!saved&&!blocked&&missingFields.length>0&&<small>完成保存还需：{missingFields.join('、')}</small>}
          <button className="claim-action" disabled={saved||blocked||missingFields.length>0}>保存意见并到下一条</button>
          {discard&&<button type="button" onClick={discard}>放弃本句更改</button>}
        </div>
        {row.decidedAt&&<small>{row.reviewer} · {row.decision} · {new Date(row.decidedAt).toLocaleString('zh-CN')}。修改已记录的裁决请另起修订。</small>}
      </div>
    </details>
  </form>
}

export default function ClaimReview({cx,state,onChange,onPending,revisionLocked,onRevise,pendingDraft,onConsumeDraft,aiConfirmTrigger,onInspectAiDemo,onExportPdf,pdfPending,issued,onChecking,isPublicMode,isDemo,onResetDemo,onStartBlank,onOpenDelivery}:ClaimReviewProps){
  const [dirty,setDirty]=useState(false)
  const [revision,reset]=useState(0)
  const [index,setIndex]=useState(0)
  const [pending,setPending]=useState(false)
  const [langStatus,setLangStatus]=useState<LanguageStatus>({pending:false,succeeded:false,failed:false,extraCount:0,model:''})
  const [copiedKey,setCopiedKey]=useState('')
  const [segments,setSegments]=useState<string[]>([])
  const [segIdx,setSegIdx]=useState(0)
  useEffect(()=>{onChecking?.(pending);return ()=>onChecking?.(false)},[pending,onChecking])
  const cloudAvailable=isAiConfigured()
  const [cloudPref,setCloudPref]=useState(false)
  const [aiConfirmOpen,setAiConfirmOpen]=useState(false)
  const [h03ReplayAck,setH03ReplayAck]=useState(false)
  const [historyList,setHistoryList]=useState<DraftHistoryItem[]>(readHistory)
  const [batchReviewer,setBatchReviewer]=useState(()=>state.reviewer||storedReviewer())
  const [studio,setStudio]=useState(false)
  const [sheetOpen,setSheetOpen]=useState(false)
  const [walkIdx,setWalkIdx]=useState<number|null>(null)
  const [semanticRun,setSemanticRun]=useState('')
  const [langRetryTick,setLangRetryTick]=useState(0)
  const [progress,setProgress]=useState(0)
  const lock=useMemo(()=>{
    if(!isCompleteBatch(cx))return null
    return lockBrief(cx)
  },[cx.info,cx.rows,cx.selection])
  const examples=briefExamples(cx)
  useEffect(()=>{
    setProgress(0)
    if(!pending)return
    const first=setTimeout(()=>setProgress(1),2200)
    const last=setTimeout(()=>setProgress(2),reviewTimeoutMs*0.75)
    return ()=>{clearTimeout(first);clearTimeout(last)}
  },[pending])
  const cloud=cloudAvailable&&cloudPref
  const [notice,setNotice]=useState('')
  const [revising,setRevising]=useState(false)
  const [liveSentCount,setLiveSentCount]=useState(0)
  const active=useRef<AbortController|null>(null)
  const generation=useRef(0)
  const consumedDraft=useRef<number|null>(null)
  // A reviewer can edit the parallel ledger while waiting for a model response.
  // Merge through the current parent callback, never through a stale batch.
  const latest=useRef({state,onChange})
  useLayoutEffect(()=>{latest.current={state,onChange}},[state,onChange])
  const {draft,rows,meta}=state
  const allowSemantic=cloud&&!privatePattern.test(draft)&&!localOnly.test(draft)&&!piiPattern.test(draft)
  const hasRuling=rows.some(row=>!!row.decidedAt)
  const selected=rows[index]??rows[0]
  const message=dirty&&selected?'第 '+selected.sentence+' 句的复核意见尚未保存':''
  useEffect(()=>onPending?.(message),[message,onPending])
  useEffect(()=>{
    setIndex(0);setPending(false);setNotice('');setLiveSentCount(0);setLangStatus({pending:false,succeeded:false,failed:false,extraCount:0,model:''});setSegments([]);setSegIdx(0);setCloudPref(false);setAiConfirmOpen(false);setH03ReplayAck(false)
    return ()=>{generation.current++;active.current?.abort()}
  },[cx.selection])
  useEffect(()=>{
    if(!aiConfirmTrigger)return
    setIndex(0);setSegments([]);setSegIdx(0);setCloudPref(false);setAiConfirmOpen(true);setH03ReplayAck(false)
    setNotice('已载入 H03 隐晦缺测示例并完成本地规则核查；请确认下方发送清单，或查看非实时示例回放记录。')
  },[aiConfirmTrigger])
  useEffect(()=>{
    if(!pendingDraft||consumedDraft.current===pendingDraft.id)return
    const error=claimInputError(pendingDraft.text)
    const block=issued||hasRuling||dirty||pending||revising||revisionLocked||
      state.promptVersion!==claimPromptVersion||!validClaims(cx,state)||!!pendingDraft.runId&&pendingDraft.runId!==cx.info.runId
    consumedDraft.current=pendingDraft.id
    if(error||block||(state.attempts?.length??0)>176){
      setNotice(error||'当前审稿有待保存的内容、历史裁决或试验已变化。已保留原稿，请保存或归档后再试。')
      onConsumeDraft?.(false)
      return
    }
    const consent=cloudAvailable&&pendingDraft.cloud===true
    setCloudPref(consent)
    void run(false,pendingDraft.text,consent)
    onConsumeDraft?.(true)
  },[pendingDraft?.id])
  if(!validClaims(cx,state))return <section className="claim-review">
    <p>试验、筛选或资料已变化，旧审稿失效。请重新核查。</p>
    <button onClick={()=>onChange(initialClaims(cx))}>按当前范围重建</button>
  </section>
  if(state.promptVersion!==claimPromptVersion)return <section className="claim-review">
    <h3>历史审稿 · {state.promptVersion}</h3>
    <p>原意见与引用按旧规则保留。可在“复核与交接”归档原版后重新核查。</p>
    {!issued&&<button type="button" disabled={revisionLocked||revising} onClick={()=>void revise()}>归档原版并按新规则核查</button>}
    <p>{reviewedText(state)||state.draft}</p>
  </section>
  function edit(text:string,keepSegments=false){
    if(hasRuling||dirty||revising||issued)return
    generation.current++
    setSemanticRun('');setStudio(false);setLangStatus({pending:false,succeeded:false,failed:false,extraCount:0,model:''})
    active.current?.abort();setPending(false);setLiveSentCount(0)
    setCloudPref(false);setAiConfirmOpen(false)
    if(!keepSegments)setSegments(prev=>prev.length>1?prev.map((s,i)=>i===segIdx?text:s):prev)
    setIndex(0);setNotice(rows.length?'原文已改，请重新核查。':'')
    onChange({...state,version:state.version+(rows.length?1:0),draft:text,checkedAt:'',rows:[],
      attempts:state.attempts?.map(a=>a.status==='未完成'?{...a,status:'取消',elapsedMs:Date.now()-Date.parse(a.at),error:'更改原文已中止请求'}:a),meta:rulesOnly})
  }
  function switchSegment(nextIdx:number){
    if(anyPending||dirty||revising||hasRuling||nextIdx===segIdx||nextIdx<0||nextIdx>=segments.length)return
    const synced=segments.map((s,i)=>i===segIdx?draft:s)
    setSegments(synced)
    setSegIdx(nextIdx)
    edit(synced[nextIdx],true)
  }
  async function revise(){
    if(revisionLocked||pending||dirty||revising)return
    setRevising(true)
    try{
      const next={...initialClaims(cx),version:state.version+1,draft}
      if(await onRevise(next)){
        setIndex(0)
        setNotice('原文、人工意见与请求已归档。修改新版本后重新核查。')
      }else setNotice('未能归档原版，当前审稿保持不变。')
    }finally{setRevising(false)}
  }
  async function run(retry=false,text=draft,send=cloud){
    if(dirty||issued||pending)return
    const draft=text
    const error=claimInputError(draft)
    if(error){setNotice(error);return}
    if(revising){setNotice('正在归档上一版本，请稍候再点「逐句核查」。');return}
    if(!retry&&hasRuling){setNotice('本版已有人工裁决，请先点击「归档并另起审稿修订」后再核查。');return}
    if((state.attempts?.length??0)>176){setNotice('本版请求记录已满，请先下载交接包，再另起修订。');return}
    setIndex(0)
    const next=retry?state:{...state,draft,version:state.version+(rows.length?1:0),checkedAt:new Date().toISOString(),rows:checkClaims(cx,draft),meta:rulesOnly}
    if(!retry&&next.rows.length){
      const risks=next.rows.filter(r=>r.verdict!=='支持').length
      setHistoryList(saveHistoryItem({id:next.checkedAt,at:next.checkedAt,draft,summary:`${next.rows.length} 片段 · ${risks} 处需改写/补证`}))
    }
    if(!retry)setSemanticRun('')
    if(!send){
      if(!retry)onChange(next)
      setNotice('本地规则已完成 · 可开启 AI 语义复核')
      return
    }
    if(!cloudAvailable){
      if(!retry)onChange(next)
      setNotice('AI 通道暂不可用，本地规则已完成；可重试')
      return
    }
    if(privatePattern.test(draft)||localOnly.test(draft)||piiPattern.test(draft)){
      if(!retry)onChange(next)
      setNotice(piiHint(draft)||'原句含敏感或隐私信息，已仅按本地规则核查。')
      return
    }
    if(typeof navigator!=='undefined'&&navigator.onLine===false){
      if(!retry)onChange(next)
      setNotice('当前处于离线状态，已按本地规则完成核查。')
      return
    }
    const groups=[...new Set(next.rows.filter(r=>!retry||!r.ai&&!next.rows.some(p=>p.sentence===r.sentence&&p.decidedAt)).map(r=>r.sentence))]
    if(!groups.length){
      if(!retry)onChange(next)
      setNotice(retry?'所有未裁决句子均已完成核查，无需重试。':'未识别到可核查的句段，请检查待审原文。')
      return
    }
    setNotice('')
    if(!retry&&prosePattern.test(text))setSemanticRun(next.checkedAt)
    const controller=new AbortController()
    active.current?.abort()
    active.current=controller
    const requestGeneration=++generation.current
    setPending(true)
    setLiveSentCount(groups.length)
    const started=groups.map(sentence=>{
      const parts=next.rows.filter(p=>p.sentence===sentence)
      return {sentence,start:parts[0].start,end:parts.at(-1)!.end,at:new Date().toISOString(),elapsedMs:0,model:reviewModel,promptVersion:reviewVersion,
        status:'未完成' as const,error:'请求尚未完成',tokens:null,costCny:null,draftVersion:next.version,quote:draft.slice(parts[0].start,parts.at(-1)!.end),
        httpStatus:null,requestCount:0,retryCount:0,stage:'sent_pending' as ReviewAttemptStage,discardReason:''}
    })
    onChange({...next,attempts:[...(next.attempts??[]),...started]})
    const attempts:ReviewAttempt[]=[]
    const results:PromiseSettledResult<ReviewSentenceResult>[]=[]
    const {reviewSentence}=await import('./ai-client.ts')
    for(const sentence of groups){
      if(controller.signal.aborted||generation.current!==requestGeneration){
        results.push({status:'rejected',reason:new Error('请求已取消')})
        continue
      }
      const parts=next.rows.filter(p=>p.sentence===sentence)
      const sentenceText=draft.slice(parts[0].start,parts.at(-1)!.end)
      const start=performance.now(),entry=started.find(a=>a.sentence===sentence)!
      const sentenceRequests:HttpRequestRecord[]=[]
      const reviewRes=await reviewSentence(sentenceText,sentenceEvidence(cx,parts),controller.signal,cx.info.runId,sentenceRequests,undefined,retry).then(
        result=>({ok:true as const,result}),
        error=>({ok:false as const,error})
      )
      if(reviewRes.ok){
        const r=reviewRes.result
        const primaryCount=sentenceRequests.filter(req=>!req.isRetry).length
        const retryCount=sentenceRequests.filter(req=>req.isRetry).length
        const lastReq=sentenceRequests.at(-1)
        const lastStatus=r.httpStatus??lastReq?.httpStatus??200
        attempts.push({
          ...entry,
          elapsedMs:Math.round(performance.now()-start),
          model:r.ai.model,
          promptVersion:reviewVersion,
          status:'收到',
          error:'',
          tokens:r.tokens,
          costCny:null,
          httpStatus:lastStatus,
          requestCount:primaryCount,
          retryCount,
          stage:r.stage,
          discardReason:r.discardReason.slice(0,240),
          traceId:lastReq?.traceId,
          workerMs:lastReq?.workerMs??null,
          upstreamMs:lastReq?.upstreamMs??null,
        })
        results.push({status:'fulfilled',value:r})
      }else{
        const err=reviewRes.error
        const primaryCount=sentenceRequests.filter(req=>!req.isRetry).length
        const retryCount=sentenceRequests.filter(req=>req.isRetry).length
        const lastReq=sentenceRequests.at(-1)
        const errStatus=err instanceof AICallError?err.httpStatus:(lastReq?.httpStatus??null)
        const errMessage=err instanceof Error?err.message:'模型超时/解析失败'
        const stage:ReviewAttemptStage=errStatus===200||errStatus===422?'received_rejected':'timeout_fallback'
        attempts.push({
          ...entry,
          elapsedMs:Math.round(performance.now()-start),
          model:reviewModel,
          promptVersion:reviewVersion,
          status:controller.signal.aborted?'取消':'回退',
          error:errMessage.slice(0,240),
          tokens:null,
          costCny:null,
          httpStatus:errStatus,
          requestCount:primaryCount,
          retryCount,
          stage,
          discardReason:(stage==='received_rejected'?errMessage:'').slice(0,240),
          traceId:err instanceof AICallError?err.traceId:lastReq?.traceId,
          failureKind:err instanceof AICallError?err.failureKind:lastReq?.failureKind,
          workerMs:lastReq?.workerMs??null,
          upstreamMs:lastReq?.upstreamMs??null,
        })
        results.push({status:'rejected',reason:err})
      }
    }
    if(controller.signal.aborted||generation.current!==requestGeneration)return
    setPending(false)
    const current=latest.current.state
    if(current.checkedAt!==next.checkedAt||current.draft!==draft||current.version!==next.version||current.selection!==next.selection||current.runId!==next.runId||current.sourceVersion!==next.sourceVersion){
      if(results.some(r=>r.status==='rejected'))setNotice(unavailable)
      return
    }
    // A model result is advisory only. Preserve saved rulings and the original rule interpretation.
    const reviewed=current.rows.map(row=>{
      const result=results[groups.indexOf(row.sentence)]
      const protectedSentence=current.rows.some(p=>p.sentence===row.sentence&&p.decidedAt)
      if(protectedSentence)return row
      return result?.status==='fulfilled'&&(result.value.finding||result.value.issueNull)?
        {...row,ai:result.value.ai,finding:result.value.finding}:row
    })
    const failed=results.some(r=>r.status==='rejected')
    latest.current.onChange({...current,rows:reviewed,attempts:(current.attempts??[]).map(a=>
      attempts.find(done=>done.at===a.at&&done.sentence===a.sentence&&done.draftVersion===a.draftVersion)??a),meta:{...current.meta,notice:failed?unavailable:''}})
  }
  function adjustUnderstanding(partIndex:number,patch:Partial<StructuredClaim>){
    if(hasRuling||revising||pending||dirty||issued)return
    const nextOverrides={...(state.meta.overrides??{}),[partIndex]:{...(state.meta.overrides?.[partIndex]??{}),...patch}}
    const nextMeta={...state.meta,overrides:nextOverrides}
    const updatedRows=checkClaims(cx,draft,nextMeta)
    onChange({...state,version:state.version+1,meta:{...nextMeta,notice:''},rows:updatedRows})
    setNotice('已按新的句意重新核查，原有智能建议已移除。')
  }
  function save(row:ClaimRow){
    if(selected?.decidedAt||row.ai?.accepted&&rows.some(r=>r.sentence===row.sentence&&r!==selected&&r.decidedAt))return
    setDirty(false)
    const updated=rows.map(r=>r===selected?row:row.ai?.accepted&&r.sentence===row.sentence?
      {...r,ai:row.ai,finding:row.finding,decision:row.decision,reason:row.reason,reviewer:row.reviewer,decidedAt:row.decidedAt,replacement:row.replacement}:r)
    onChange({...state,rows:updated,reviewer:row.reviewer})
    const next=updated.findIndex(r=>r.decision==='待审')
    if(next>=0)setIndex(next)
    setNotice('已记录「'+row.text+'」的复核意见。')
  }
  const finalText=reviewedText(state)
  const sentences=[...new Set(rows.map(r=>r.sentence))]
  const completed=sentences.filter(s=>rows.some(r=>r.sentence===s&&r.ai)).length
  const withFinding=sentences.filter(s=>rows.some(r=>r.sentence===s&&r.finding)).length
  const retryable=sentences.some(s=>rows.some(r=>r.sentence===s&&!r.ai)&&!rows.some(r=>r.sentence===s&&r.decidedAt))
  const previewRows=rows.length?rows:checkClaims(cx,draft)
  const currentAttempts=(state.attempts??[]).filter(a=>(a.draftVersion??state.version)===state.version)
  const hasAnyAttempt=currentAttempts.length>0
  const latestAttempts=[...new Map(currentAttempts.map(a=>[a.sentence,a])).values()]
  const rejected=latestAttempts.some(a=>a.stage==='received_rejected')
  const failed=latestAttempts.find(a=>a.stage==='timeout_fallback'||!a.stage&&a.status==='回退')
  const [retryOnceUsed,setRetryOnceUsed]=useState(false)
  const anyPending=pending||langStatus.pending
  const aiSucceeded=completed>0||langStatus.succeeded
  const aiExtraTotal=withFinding+langStatus.extraCount
  const aiFailedOnly=!aiSucceeded&&(Boolean(failed||rejected)||langStatus.failed)
  const aiCheckedCount=langStatus.succeeded?sentences.length:completed
  const showInlineRetry=!anyPending&&aiFailedOnly&&retryable&&cloud&&!retryOnceUsed
  const headStatus=(()=>{
    if(anyPending)return [
      '本地规则已完成 · 正在进行 AI 语义复核 '+liveSentCount+' 句',
      '正在等待模型核对证据 · 可先查看下方记录',
      '接近时限 · 单次最多 '+reviewTimeoutMs/1000+' 秒，超时保留本地结论',
    ][progress]
    if(!hasAnyAttempt&&!langStatus.succeeded&&!langStatus.failed)return '本地规则已完成 · 可开启 AI 语义复核'
    if(aiSucceeded){
      const sourceNote=langStatus.succeeded?(langStatus.fromCache?'会话缓存':'实时'):'实时'
      const modelNote=langStatus.model?` · ${langStatus.model}`:''
      const timeNote=langStatus.elapsedMs!=null&&!langStatus.fromCache?` · ${langStatus.elapsedMs} ms`:''
      const traceNote=langStatus.traceId?` · ${langStatus.traceId}`:''
      return '已核对 '+aiCheckedCount+'/'+sentences.length+' 句（'+sourceNote+modelNote+timeNote+traceNote+'）'+(aiExtraTotal?' · AI 补充 '+aiExtraTotal+' 项':' · 云端已完成，未发现额外风险')
    }
    if(aiFailedOnly){
      const gapTip=/缺测|缺数据|云|雨|没拍清|看不清|销号/.test(draft)?'请人工复查缺测是否被当作正常':'请人工复查隐晦措辞'
      const detail=langStatus.errorDetail||'云端未完成，已回退'
      return `AI 通道暂不可用（${detail}），本地规则已完成；${gapTip}；可重试`
    }
    return '本地规则已完成 · 可开启 AI 语义复核'
  })()
  const toggleAi=()=>{
    if(pending||dirty||revising)return
    if(cloudPref){
      setCloudPref(false)
      setAiConfirmOpen(false)
      setRetryOnceUsed(false)
      return
    }
    setAiConfirmOpen(open=>!open)
  }
  const confirmSendAi=()=>{
    if(pending||dirty||revising||hasRuling)return
    setRetryOnceUsed(false)
    if(!cloudAvailable){
      setAiConfirmOpen(false)
      setNotice('AI 通道暂不可用（未配置代理），本地规则已完成；可重试')
      return
    }
    if(lock){
      if(!rows.length)void run(false,draft,false)
      setCloudPref(true)
      setAiConfirmOpen(false)
      setSemanticRun(new Date().toISOString())
      return
    }
    setCloudPref(true)
    setAiConfirmOpen(false)
    setSemanticRun(new Date().toISOString())
    void run(false,draft,true)
  }
  async function copyOutput(key:string,value:string){
    if(!value.trim())return
    try{
      await navigator.clipboard.writeText(value)
      setCopiedKey(key)
      window.setTimeout(()=>setCopiedKey(k=>k===key?'':k),2200)
    }catch{
      setNotice('当前环境不支持自动复制，请选中下方文本手动复制。')
    }
  }
  const auditChecklistText=rows.length
    ? ['滇池水华简报核查对照清单（'+cx.info.name+' · '+cx.info.event.start+' 至 '+cx.info.event.end+'）',
        ...rows.map(r=>`${r.sentence}. [${r.verdict}/${r.decision}] 原句：${r.text}${r.replacement||r.suggestion?'\n   建议：'+(r.replacement||r.suggestion):''}\n   证据：${r.refs.length?r.refs.length+' 条逐期格网':'批次级 '+cx.visible.length+' 格 × '+cx.info.frames.length+' 月'}${r.reason?'\n   裁决理由：'+r.reason:''}`)].join('\n\n')
    : ''
  const safeDraft=useMemo(()=>buildSafeRevisedDraft(cx,rows),[cx,rows])
  const issuedReady=canIssue(cx,state)
  const copyableRevisedText=issuedReady&&finalText?finalText:(safeDraft.ready?safeDraft.text:'')
  const workgroupBriefText=copyableRevisedText
    ? `【滇池水华简报核查口径】${copyableRevisedText}（注：依据 281 格 × 132 期 Sentinel-2 FAI 档案与生态环境部 2025-10 湖体月报核对，缺测不插值，表层水华消退不直接等同断面水质达标。）`
    : ''
  function batchAdoptAll(){
    if(issued||dirty||anyPending||!rows.some(r=>!r.decidedAt))return
    const signer=batchReviewer.trim()
    if(!signer){setNotice('批量裁决前请先填写复核人姓名或代号。');return}
    if(piiHint(signer)){setNotice(piiHint(signer));return}
    if(!window.confirm(`确认由「${signer}」按全部规则建议批量记录人工意见？（不替代人工核对，保存后仍可另起修订修改）`))return
    rememberReviewer(signer)
    const now=new Date().toISOString()
    const updated=rows.map(r=>{
      if(r.decidedAt)return r
      if(r.verdict==='支持'){
        return {...r,decision:'保留原句' as Decision,replacement:'',reason:'已核对原句与实测范围，无新增越界。',reviewer:signer,decidedAt:now}
      }
      if(r.suggestion&&checkClaims(cx,r.suggestion,rulesOnly).every(p=>p.verdict==='支持')){
        return {...r,decision:'接受建议' as Decision,replacement:'',reason:'已对照 281 格 × 132 期及月报采纳规则修订建议。',reviewer:signer,decidedAt:now}
      }
      return {...r,decision:'要求补证' as Decision,replacement:'',reason:r.gaps[0]||'尚缺可靠改写依据，挂起要求人工补证或改写。',reviewer:signer,decidedAt:now}
    })
    onChange({...state,rows:updated,reviewer:signer})
    setNotice(updated.some(r=>r.decision==='要求补证')
      ?'已批量记录意见；存在需补证或人工改写片段，签发前请补充修订。'
      :'已全部按规则建议完成人工裁决留痕，可前往「成果交接与质量审计」签发。')
  }
  function loadIncomingText(raw:string,sourceLabel:string){
    const trimmed=raw.replace(/\r\n/g,'\n').trim()
    if(!trimmed){setNotice(sourceLabel+'为空，未导入。');return}
    if(trimmed.length<=600){
      setSegments([]);setSegIdx(0);edit(trimmed)
      return
    }
    const parts=splitLongBrief(trimmed,600)
    setSegments(parts);setSegIdx(0)
    edit(parts[0])
    setNotice(`长简报（${trimmed.length} 字）已自动分为 ${parts.length} 段（每段 ≤ 600 字），当前显示第 1 段，可按段依次核查。`)
  }
  const locate=(cell:string,frame:number)=>cx.change({cell,frame})
  const reviewedDone=rows.filter(r=>r.decidedAt).length
  const statusLine=dirty?message+'，请先保存或放弃更改。':notice||(aiSucceeded?'':meta.notice)
  const isH03Demo=draft.trim()===H03_DEMO_SENTENCE&&rows.length>0
  const h03LiveState=anyPending?'pending':aiSucceeded?'succeeded':aiFailedOnly?'failed':'idle'
  const humanAckDone=rows.some(r=>r.ai?.accepted)||reviewedDone>0||h03ReplayAck
  return <section id="claim-review-panel" className="claim-review" data-pending={anyPending||undefined} aria-label="简报核查">
    <div className="claim-head">
      <h3 id="claim-review-title" tabIndex={-1}>简报核查</h3>
      <strong role="status">{headStatus}</strong>
      {!!rows.length&&<span className="claim-demo-tag">{isDemo?'示例 · 已复核 ':'人工裁决 '}{reviewedDone}/{rows.length} 片段（{sentences.length} 句）</span>}
      {!!rows.length&&lock&&<button type="button" className="claim-editions" onClick={()=>setStudio(true)}>一数三稿</button>}
      {isPublicMode&&<div className="claim-demo-actions">
        {onResetDemo&&<button type="button" onClick={()=>{setSegments([]);setSegIdx(0);setCloudPref(false);setAiConfirmOpen(false);setSemanticRun('');onResetDemo()}}>重置示例</button>}
        {onStartBlank&&!!rows.length&&<button type="button" onClick={()=>{setSegments([]);setSegIdx(0);setCloudPref(false);setAiConfirmOpen(false);setSemanticRun('');onStartBlank()}}>从空白开始</button>}
      </div>}
      {showInlineRetry&&<button type="button" className="claim-inline-retry" onClick={()=>{setRetryOnceUsed(true);if(lock)setLangRetryTick(n=>n+1);else void run(true)}} disabled={anyPending||dirty||revising}>重试</button>}
      <small>第 {state.version} 版 · 锁定 {state.cells.length} 格 · {cx.info.name} · <span className="dc-period">{cx.info.event.start} 至 {cx.info.event.end}</span></small>
    </div>
    {lock&&studio&&<Suspense fallback={null}><BriefStudio key={JSON.stringify(lock.snapshot)} lock={lock} cloud={cloud} onClose={()=>setStudio(false)} locate={locate}/></Suspense>}
    {lock&&rows.length>0&&(prosePattern.test(draft)||allowSemantic)&&<Suspense fallback={null}><LanguageInsights key={JSON.stringify(lock.sources)+'-'+state.version+'-'+state.checkedAt}
      lock={lock} draft={draft} rows={rows} requested={Boolean(semanticRun)} allow={allowSemantic} retryTick={langRetryTick}
      review={()=>setStudio(true)} locate={locate} onStatusChange={setLangStatus}/></Suspense>}
    <div className="claim-grid">
      <section>
        <div className="claim-draft-bar">
          <span>待审原文 {draft===PUBLIC_DEMO_DRAFT&&<small className="claim-demo-tag">示例 · 已复核</small>}{draft===demoDraft&&<small>· 模拟初稿，含待核实表述</small>}</span>
          <span className="claim-draft-tools">
            <small>{draft.length} / 600 字</small>
            {!hasRuling&&!issued&&<label className="claim-import-btn">导入 .txt/.md<input type="file" accept=".txt,.md,text/plain,text/markdown" disabled={dirty||revising} onChange={async e=>{
              const file=e.target.files?.[0];e.target.value=''
              if(!file)return
              try{loadIncomingText(await file.text(),'所选文件')}
              catch{setNotice('文件读取失败，请确认使用 UTF-8 编码的 .txt 或 .md 文件。')}
            }}/></label>}
          </span>
        </div>
        {segments.length>1&&<div className="claim-seg-bar" role="group" aria-label="长简报分段切换">
          <small>长文分 {segments.length} 段（每段 ≤600 字，切段自动保留改稿）：</small>
          {segments.map((_,idx)=><button type="button" key={idx} aria-pressed={segIdx===idx} disabled={anyPending||dirty||revising||hasRuling} onClick={()=>switchSegment(idx)}>第 {idx+1} 段</button>)}
          <button type="button" disabled={anyPending||dirty||revising} onClick={()=>void copyOutput('merged',segments.map((s,i)=>i===segIdx?draft:s).join(''))}>{copiedKey==='merged'?'已复制合并全文':'复制合并全文'}</button>
          <button type="button" disabled={anyPending||dirty||revising} onClick={()=>{setSegments([]);setSegIdx(0)}}>收起分段</button>
        </div>}
        <textarea aria-label="待审原文" rows={3} maxLength={600} value={draft} readOnly={hasRuling} disabled={dirty||revising} placeholder="粘贴一段脱敏初稿（超 600 字将自动分段），或导入 .txt/.md"
          onPaste={e=>{
            if(hasRuling||dirty||revising||issued)return
            const pasted=e.clipboardData.getData('text/plain')
            if(pasted.trim().length>600){e.preventDefault();loadIncomingText(pasted,'粘贴文本')}
          }}
          onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!anyPending&&!dirty&&!hasRuling&&!revising){e.preventDefault();void run()}}}
          onChange={e=>edit(e.target.value)}/>
        {piiHint(draft)&&<small role="alert" className="claim-issue">{piiHint(draft)}</small>}
        <div className="claim-ai-panel">
          <div className="claim-ai-controls">
            <button type="button" className="claim-action" onClick={()=>void run()} disabled={anyPending||dirty||hasRuling||revising}>逐句核查</button>
            <button type="button" className="claim-ai-switch" aria-pressed={cloudPref||aiConfirmOpen} disabled={anyPending||dirty||revising} onClick={toggleAi}>
              {cloudPref?'关闭 AI 语义复核':'AI 语义复核（智谱 GLM）'}
            </button>
            {onInspectAiDemo&&<button type="button" className="claim-ai-demo-btn" disabled={anyPending||dirty||revising||issued} onClick={onInspectAiDemo}>看一个 AI 补充示例 →</button>}
          </div>
          <p className="claim-ai-division">默认本地核查（不发往云端）。开启 AI 复核需先预览发送内容并确认，模型只补查隐晦措辞风险，不替代数字校验与人工签发。</p>
        </div>
        {hasRuling?<><small>本版已有人工意见。要修改原文，请先归档这版并另起修订。</small>
          <button type="button" onClick={()=>void revise()} disabled={revisionLocked||anyPending||dirty||revising}>归档并另起审稿修订</button></>:
          <><small>每次一段，最多 600 字；超过自动分段。修改后请重新核查。</small>
          <div className="claim-walkthrough" role="region" aria-label="90 秒 4 句核心问题演练">
            <div className="claim-walkthrough-head">
              <strong>90 秒 4 句核查演练（手册案例闭环）</strong>
              <small>{walkIdx!==null?WALKTHROUGH_STEPS[walkIdx].takeaway:'点下面 4 步依次体验：口径纠偏 → 正确放行 → 待核源挂起 → 外推拦截 + 一页核查单'}</small>
            </div>
            <div className="claim-walkthrough-steps">
              {WALKTHROUGH_STEPS.map((w,wi)=><button type="button" key={w.id} aria-pressed={walkIdx===wi} disabled={anyPending||dirty||revising}
                onClick={()=>{setSegments([]);setSegIdx(0);setWalkIdx(wi);void run(false,w.sentence,false)}}>
                <span>{w.stepLabel}</span> · {w.title}
              </button>)}
            </div>
          </div>
          <div className="claim-samples" role="group" aria-label="公开构造测试样句">
            <button type="button" disabled={anyPending||dirty||revising} onClick={()=>{setSegments([]);setSegIdx(0);edit('草海水华暂时消退说明滇池水质已稳定达标。云遮缺测说明没有水华。斗南湿地复绿证明全流域都改善了。水华减少完全是补水工程的功劳。')}}>四处越界 · 构造简报</button>
            {examples.basic.filter(s=>!/石鼓|林格|林地|干旱/.test(s.text)).map(s=><button type="button" key={s.label} disabled={anyPending||dirty||revising} onClick={()=>{setSegments([]);setSegIdx(0);edit(s.text)}}>{s.label}</button>)}
          </div>
          <details className="claim-more-examples"><summary>政务与口语示例</summary>
            {examples.prose.filter(s=>!/石鼓|林格|林地|干旱/.test(s.text)).map(s=><button type="button" key={s.label} disabled={anyPending||dirty||revising} onClick={()=>{setSegments([]);setSegIdx(0);edit(s.text)}}>{s.label}</button>)}
          </details></>}
        {historyList.length>0&&!hasRuling&&!issued&&<details className="claim-history">
          <summary>历史核查记录（{historyList.length} 条）</summary>
          <div className="claim-history-list">
            {historyList.map(item=><div key={item.id} className="claim-history-item">
              <div><small>{new Date(item.at).toLocaleString('zh-CN')} · {item.summary}</small><p>{item.draft.slice(0,56)}{item.draft.length>56?'…':''}</p></div>
              <button type="button" disabled={anyPending||dirty||revising} onClick={()=>{setSegments([]);setSegIdx(0);edit(item.draft)}}>载入复核</button>
            </div>)}
            <button type="button" onClick={()=>{setHistoryList([]);try{if(typeof localStorage!=='undefined')localStorage.removeItem(HISTORY_KEY)}catch{}}}>清空历史记录</button>
          </div>
        </details>}
        {isH03Demo&&<Suspense fallback={null}><H03ReplayPanel rows={rows} hasGaps={Boolean(lock?.checklist.length)}
          liveState={h03LiveState} liveCount={aiExtraTotal} liveMeta={langStatus.fromCache?'会话缓存':'实时'}
          humanAckDone={humanAckDone} showReplayBox={!aiSucceeded&&!aiFailedOnly&&!anyPending} h03ReplayAck={h03ReplayAck}
          onToggleAck={()=>setH03ReplayAck(v=>!v)}/></Suspense>}
        {aiConfirmOpen&&!cloudPref&&<div className="claim-send-confirm" role="region" aria-label="发送前确认清单">
          <strong>发送前确认（尚未发出任何网络请求）</strong>
          <ul>
            <li>接收方：<code>https://ai.hicedu.cn/</code>（受控代理转发智谱 {reviewModel}，不传密钥与全量格网）</li>
            <li>发送字段：脱敏原句（{previewRows.length?new Set(previewRows.map(r=>r.sentence)).size:0} 句）与必要证据摘要</li>
            <li>用途：仅识别规则漏掉的隐晦措辞风险；取消或断网时保留本地规则与草稿</li>
          </ul>
          <div className="claim-send">
            {([...new Set(previewRows.map(r=>r.sentence))]).map(s=>{
              const parts=previewRows.filter(r=>r.sentence===s)
              return <div key={s}><b>第 {s} 句</b><p>{draft.slice(parts[0].start,parts.at(-1)!.end)}</p>
                {sentenceEvidence(cx,parts).map(e=><p key={e.id}><small>{formatEvidenceLabel(e.id)}</small> {e.text}</p>)}</div>
            })}
            {!previewRows.length&&<p>请先输入脱敏简报文本再确认发送。</p>}
          </div>
          <div className="claim-ai-controls">
            <button type="button" className="claim-action" disabled={!draft.trim()||!!piiHint(draft)||anyPending||hasRuling} onClick={confirmSendAi}>确认发送到云端复核</button>
            <button type="button" onClick={()=>{setAiConfirmOpen(false);setCloudPref(false)}}>取消（仅用本地规则）</button>
          </div>
        </div>}
        {cloud&&!showInlineRetry&&!anyPending&&aiFailedOnly&&retryable&&!retryOnceUsed&&<button type="button" onClick={()=>{setRetryOnceUsed(true);if(lock)setLangRetryTick(n=>n+1);else void run(true)}} disabled={anyPending||dirty||revising}>重试未完成句子</button>}
        <p role="status">{statusLine}</p>
        {latestAttempts.some(a=>a.traceId)&&<small className="brief-trace">云端追踪：{latestAttempts.filter(a=>a.traceId).map(a=>`第${a.sentence}句 ${a.traceId} (${a.status}${a.elapsedMs?` ${a.elapsedMs}ms`:''}${a.failureKind?` · ${a.failureKind}`:''})`).join('；')}</small>}
        {(cloudAvailable&&cloud)&&<details className="claim-tech">
          <summary>查看已授权发送的原句与依据</summary>
          {cloudAvailable&&cloud&&<div className="claim-send">
            <p>发送前预览（仅本次脱敏原句与对应证据）：</p>
            {([...new Set(previewRows.map(r=>r.sentence))]).map(s=>{
              const parts=previewRows.filter(r=>r.sentence===s)
              return <div key={s}><b>第 {s} 句</b><p>{draft.slice(parts[0].start,parts.at(-1)!.end)}</p>
                {sentenceEvidence(cx,parts).map(e=><p key={e.id}><small>{formatEvidenceLabel(e.id)}</small> {e.text}</p>)}</div>
            })}
          </div>}
        </details>}
        <div className="claim-parts">
          {rows.map((row,i)=><button type="button" key={row.start} data-verdict={row.verdict} disabled={dirty&&selected!==row} aria-pressed={selected===row} onClick={()=>{
            setIndex(i)
            if(window.innerWidth<960)requestAnimationFrame(()=>document.querySelector('[aria-label="审稿证据"]')?.scrollIntoView({block:'start'}))
          }}>
            <span className="claim-part-meta">第 {row.sentence} 句 · 规则 {row.verdict} · {row.decision}</span>
            <span className="claim-part-text">{row.text}</span>
          </button>)}
        </div>
      </section>
      {selected?<><EvidenceList key={state.version+'-'+selected.start} cx={cx} row={selected}/>
        <fieldset disabled={revising}><RulingForm key={state.version+'-'+selected.start+'-'+selected.decidedAt+'-'+revision+'-'+JSON.stringify(selected.understanding)}
          cx={cx} row={selected} parts={rows.filter(r=>r.sentence===selected.sentence)}
          sentence={draft.slice(rows.find(r=>r.sentence===selected.sentence)!.start,rows.filter(r=>r.sentence===selected.sentence).at(-1)!.end)}
          reviewer={state.reviewer} pending={pending} save={save} edit={()=>setDirty(true)}
          canAdjust={!dirty&&!hasRuling&&!pending&&!revising} onAdjust={patch=>adjustUnderstanding(index,patch)}
          onOpenSheet={()=>setSheetOpen(true)}
          discard={dirty?()=>{setDirty(false);reset(v=>v+1)}:undefined}/></fieldset></>
        :<section className="claim-facts">
          <h4>核查范围</h4>
          <p>本次锁定 {cx.visible.length} 格、{cx.info.frames.length} 期。点选左侧格网可查当月原值。</p>
          <p>核查后，选择原文片段查看对应期次和改写建议。逐条填写裁决理由，存在补证项时只能交出待审稿。</p>
        </section>}
    </div>
    {!!rows.length&&<div className="claim-result">
      <strong>{issuedReady?'逐句意见已齐，待负责人签发':'待审稿 · '+rows.filter(r=>r.decidedAt).length+'/'+rows.length+' 已审'}</strong>
      {copyableRevisedText
        ?<p>{issuedReady&&finalText?finalText:`参考安全修订稿（待人工裁决签发）：${copyableRevisedText}`}</p>
        :<div className="claim-safe-blocked" role="status">
          <p className="claim-issue"><strong>不能自动生成安全修订稿，请人工改写</strong>（存在 {safeDraft.blockers.length} 处未纠正的矛盾、缺证或范围不明片段，已阻断复制以免带入错误断言）：</p>
          <ul>
            {safeDraft.blockers.map((b,bi)=><li key={bi}>第 {b.sentence} 句「{b.text}」（{b.verdict}）：{b.reason}</li>)}
          </ul>
        </div>}
      {!issued&&!dirty&&!anyPending&&rows.some(r=>!r.decidedAt)&&<div className="claim-batch-bar">
        <input aria-label="批量复核人代号" maxLength={60} placeholder="复核人代号（用于批量留痕）" value={batchReviewer} onChange={e=>setBatchReviewer(e.target.value)}/>
        <button type="button" onClick={batchAdoptAll}>全部按规则建议批量裁决并留痕</button>
      </div>}
      <div className="claim-result-actions">
        <button type="button" disabled={!copyableRevisedText} title={copyableRevisedText?undefined:'存在未纠正的矛盾或无证据断言，已阻断复制'} onClick={()=>void copyOutput('brief',copyableRevisedText)}>{copiedKey==='brief'?'已复制修订稿':issuedReady&&finalText?'复制修订稿':'复制参考修订稿'}</button>
        <button type="button" disabled={!workgroupBriefText} title={workgroupBriefText?undefined:'存在未纠正的矛盾或无证据断言，已阻断复制'} onClick={()=>void copyOutput('group',workgroupBriefText)}>{copiedKey==='group'?'已复制群口径':'复制工作群精简口径'}</button>
        {auditChecklistText&&<button type="button" onClick={()=>void copyOutput('list',auditChecklistText)}>{copiedKey==='list'?'已复制对照清单':'复制对照清单'}</button>}
        <button type="button" onClick={()=>setSheetOpen(true)}>一页核查单</button>
        <button type="button" className="claim-action" disabled={pdfPending||!onExportPdf} onClick={onExportPdf}>{pdfPending?'正在生成 PDF…':'导出 PDF'}</button>
        {issuedReady&&onOpenDelivery&&<button type="button" className="claim-action" onClick={onOpenDelivery}>去签发与交接 →</button>}
      </div>
    </div>}
    {sheetOpen&&<Suspense fallback={null}>
      <ReviewSheetModal open={sheetOpen} onClose={()=>setSheetOpen(false)} runName={cx.info.name}
        periodLabel={`${cx.info.event.start} 至 ${cx.info.event.end}`} version={state.version}
        reviewer={batchReviewer||state.reviewer||storedReviewer()} rows={rows} focusedRow={selected}/>
    </Suspense>}
  </section>
}
