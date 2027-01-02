import {lazy,Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {AICallError,aiClaimParserDefaultFlag,claimParserModel,claimParserTimeoutMs,isAiConfigured,reviewModel,reviewTimeoutMs,unavailable,type FailureKind,type HttpRequestRecord,type ReviewAttemptStage} from './ai-config.ts'
import type {ReviewSentenceResult} from './ai-client.ts'
import type {LakeAiRunResult} from './lake-claim-ai.ts'
import {reviewVersion} from '../server/ai-evidence.ts'
import {claimPromptVersion,type StructuredClaim} from '../server/claim-analysis.ts'
import {localOnly,privatePattern} from '../server/agent-analysis.ts'
import {formatEvidenceLabel} from './evidence-label.ts'
import {piiHint,piiPattern} from './pii.ts'
import type {PendingDraft} from './brief-examples.ts'
import type {lockBrief} from './brief-editions.ts'
const prosePattern=/处处|各处|每个湖湾|各湖湾|变好|高枕无忧|一劳永逸|报平安|没拍清|过关|考核|缺测|水华|蓝藻|云遮|反弹|国考|达标|根治|全湖|整体|全面|局部|态势|走出|阴霾|成效|焕发|努力|得益|治理|好转|向好|大部分|稳固|加速|不可逆|缓过来|差不多|放心|改善|显效|功劳|基本|稳中|回暖|见效|明显/
import type {RemoteFocusTarget} from './MonitoringOverview.tsx'
import type {Context} from './recovery-data.ts'
import {checkClaims,canIssue,claimInputError,demoDraft,initialClaims,reviewedText,rulesOnly,sentenceEvidence,validClaims,
  type ClaimRow,type ClaimState,type ReviewAttempt} from './claim-review.ts'
import type {AiConflictSummary,PreviousRevisionInfo} from './review-snapshot.ts'
import type {DraftHistoryItem} from './ClaimSecondaryDrawer.tsx'
import {PUBLIC_DEMO_DRAFT} from './claim-state.ts'
import {H03_DEMO_SENTENCE} from './ai-demo-replay.ts'
import './claim-review.css'

const H03ReplayPanel=lazy(()=>import('./H03ReplayPanel.tsx'))
const ClaimResultBar=lazy(()=>import('./ClaimResultBar.tsx'))
const BriefStudio=lazy(()=>import('./BriefStudioDialog.tsx'))
const LanguageInsights=lazy(()=>import('./LanguageInsights.tsx').then(m=>({default:m.LanguageInsights})))
const EvidenceList=lazy(()=>import('./ClaimEvidenceList.tsx'))
const RulingForm=lazy(()=>import('./ClaimRulingForm.tsx'))
const ClaimAiConfirm=lazy(()=>import('./ClaimAiParseBox.tsx').then(m=>({default:m.ClaimAiConfirm})))
const ClaimAiExtras=lazy(()=>import('./ClaimAiParseBox.tsx').then(m=>({default:m.ClaimAiExtras})))
const ClaimSecondaryDrawer=lazy(()=>import('./ClaimSecondaryDrawer.tsx'))

function uiRiskCategory(r:ClaimRow){
  if(r.uiCategory)return r.uiCategory
  if(r.verdict==='待核源')return '待核源'
  if(r.verdict==='矛盾')return '事实冲突'
  if(r.verdict==='支持')return r.understanding.claim==='boundary_caution'?'范围说明':'相符'
  if(r.lakeRisks?.some(k=>k==='cause'||k==='quality'||k==='scope'||k==='continuity')||['causal','extent_overclaim','unit_overclaim','stable_after_reach','complete_recovery'].includes(r.understanding.claim))return '推理越界'
  return '待补证'
}

import type {LanguageStatus} from './LanguageInsights.tsx'
export type ClaimReviewProps={cx:Context;state:ClaimState;onChange:(state:ClaimState)=>void;onPending?:(message:string)=>void
  revisionLocked:boolean;onRevise:(state:ClaimState)=>Promise<boolean>
  pendingDraft?:PendingDraft|null;onConsumeDraft?:(accepted:boolean)=>void;issued?:boolean;onChecking?:(checking:boolean)=>void
  aiConfirmTrigger?:number;onInspectAiDemo?:()=>void;onOpen3DCell?:(cell:string,frame:number)=>void
  onOpenRemotePixel?:(target:Omit<RemoteFocusTarget,'tick'>)=>void;onOpenReversal?:()=>void;onOpenSources?:()=>void
  onExportPdf?:()=>void;pdfPending?:boolean;isPublicMode?:boolean;isDemo?:boolean;onResetDemo?:()=>void;onStartBlank?:()=>void;onOpenDelivery?:()=>void
  onAiConflictsChange?:(conflicts:AiConflictSummary[])=>void}

const EXAMPLE_R12C04='2025年12月，草海 R12C04 的 FAI 为 -0.007133。'
const EXAMPLE_ZONE_P4='2025年10月，滇池草海水质为良好，营养状态为中度富营养，外海水质为轻度污染，全湖水质为良好。'

const PERSONAL_DRAFT_KEY='dianchi-personal-draft-v1'
const FOUR_CASES=[
  {id:'scope',label:'把草海写成全湖',text:'2025年10月，滇池全湖水质为良好。'},
  {id:'decimal',label:'抄错小数',text:'2025年10月R01C10的FAI为0.11862，不能据此判断全湖水质。'},
  {id:'missing',label:'当月缺证',text:'2025年11月滇池全湖水质为良好。'},
  {id:'zero',label:'缺测填零',text:'2025年10月R02C02的FAI为0。'},
] as const
function readPersonalDraft(){
  try{return typeof localStorage!=='undefined'?(localStorage.getItem(PERSONAL_DRAFT_KEY)??''):''}catch{return ''}
}
function writePersonalDraft(text:string){
  try{if(typeof localStorage!=='undefined')localStorage.setItem(PERSONAL_DRAFT_KEY,text)}catch{}
}
function pickHighestRiskIndex(rows:ClaimRow[]):number{
  if(!rows.length)return 0
  const rank=(r:ClaimRow)=>r.verdict==='矛盾'?0:r.verdict==='待核源'?1:r.verdict==='证据不足'||r.verdict==='范围不明'?2:3
  let best=0
  for(let i=1;i<rows.length;i++){
    const ri=rows[i],rb=rows[best]
    const ui=ri.decidedAt?10:0,ub=rb.decidedAt?10:0
    if(rank(ri)+ui<rank(rb)+ub)best=i
  }
  return best
}

const REVIEWER_KEY='dianchi-reviewer-name'
const PREV_REV_KEY='dianchi-prev-revision-v1'
function readPreviousRevision(runId:string):PreviousRevisionInfo|undefined{
  try{
    if(typeof localStorage==='undefined')return undefined
    const raw=JSON.parse(localStorage.getItem(PREV_REV_KEY)||'{}')
    const item=raw?.[runId]
    return item&&typeof item.draft==='string'&&typeof item.whyWrong==='string'?item:undefined
  }catch{return undefined}
}
function writePreviousRevision(runId:string,info:PreviousRevisionInfo|undefined){
  try{
    if(typeof localStorage==='undefined')return
    const raw=JSON.parse(localStorage.getItem(PREV_REV_KEY)||'{}')
    if(info)raw[runId]=info
    else delete raw[runId]
    localStorage.setItem(PREV_REV_KEY,JSON.stringify(raw))
  }catch{}
}
const HISTORY_KEY='dianchi-brief-history-v1'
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

export default function ClaimReview({cx,state,onChange,onPending,revisionLocked,onRevise,pendingDraft,onConsumeDraft,aiConfirmTrigger,onInspectAiDemo,onOpen3DCell,onOpenRemotePixel,onOpenReversal,onOpenSources,onExportPdf,pdfPending,issued,onChecking,isPublicMode,isDemo,onResetDemo,onStartBlank,onOpenDelivery,onAiConflictsChange}:ClaimReviewProps){
  const [dirty,setDirty]=useState(false)
  const [revision,reset]=useState(0)
  const [index,setIndex]=useState(0)
  const [pending,setPending]=useState(false)
  const [langStatus,setLangStatus]=useState<LanguageStatus>({pending:false,succeeded:false,failed:false,extraCount:0,model:''})
  const [copiedKey,setCopiedKey]=useState('')
  const [segments,setSegments]=useState<string[]>([])
  const [segIdx,setSegIdx]=useState(0)
  const [personalDraft,setPersonalDraft]=useState<string>(()=>readPersonalDraft())
  const [activeExampleId,setActiveExampleId]=useState<string|null>(null)
  const [undoCleared,setUndoCleared]=useState<string|null>(null)
  const [undoAdopt,setUndoAdopt]=useState<{draft:string;index:number}|null>(null)
  const [previousRevision,setPreviousRevision]=useState<PreviousRevisionInfo|undefined>(()=>readPreviousRevision(cx.info.runId))
  const [recheckVerified,setRecheckVerified]=useState(false)
  const [samplesCollapsed,setSamplesCollapsed]=useState(false)
  useEffect(()=>{onChecking?.(pending);return ()=>onChecking?.(false)},[pending,onChecking])
  const cloudAvailable=isAiConfigured()
  const [cloudPref,setCloudPref]=useState(false)
  const [aiConfirmOpen,setAiConfirmOpen]=useState(false)
  const [aiParseConfirmOpen,setAiParseConfirmOpen]=useState(false)
  const [aiParseState,setAiParseState]=useState<
    | {status:'idle'}
    | {status:'pending'}
    | {status:'succeeded';data:LakeAiRunResult}
    | {status:'failed';failureKind:FailureKind;error:string;model:string;elapsedMs:number;traceId?:string;upstreamStatus?:number|null;upstreamCode?:string}
  >({status:'idle'})
  const [lastConfirmedDraft,setLastConfirmedDraft]=useState<string|null>(null)
  const [conflictChoices,setConflictChoices]=useState<Record<number,'rule'|'ai'>>({})
  const [h03ReplayAck,setH03ReplayAck]=useState(false)
  const [historyList,setHistoryList]=useState<DraftHistoryItem[]>(readHistory)
  const [studio,setStudio]=useState(false)
  const [secondaryOpen,setSecondaryOpen]=useState(false)
  const [sheetTrigger,setSheetTrigger]=useState(0)
  const [semanticRun,setSemanticRun]=useState('')
  const [langRetryTick,setLangRetryTick]=useState(0)
  const [progress,setProgress]=useState(0)
  const [lock,setLock]=useState<ReturnType<typeof lockBrief>|null>(null)
  useEffect(()=>{
    let live=true
    void import('./brief-editions.ts').then(m=>{
      if(!live)return
      setLock(m.isCompleteBatch(cx)?m.lockBrief(cx):null)
    }).catch(()=>{if(live)setLock(null)})
    return ()=>{live=false}
  },[cx.info,cx.rows,cx.selection])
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
    setIndex(0);setPending(false);setNotice('');setLiveSentCount(0);setLangStatus({pending:false,succeeded:false,failed:false,extraCount:0,model:''});setSegments([]);setSegIdx(0);setCloudPref(false);setAiConfirmOpen(false);setAiParseConfirmOpen(false);setAiParseState({status:'idle'});setLastConfirmedDraft(null);setConflictChoices({});setH03ReplayAck(false)
    return ()=>{generation.current++;active.current?.abort()}
  },[cx.selection])
  useEffect(()=>{
    if(!aiConfirmTrigger)return
    setIndex(0);setSegments([]);setSegIdx(0);setCloudPref(false);setAiConfirmOpen(false);setAiParseConfirmOpen(true);setH03ReplayAck(false)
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
  function edit(text:string,keepSegments=false,fromExampleId:string|null=null){
    if(hasRuling||dirty||revising||issued)return
    const cleaned=text.replace(/\r?\n+/g,' ')
    generation.current++
    setSemanticRun('');setStudio(false);setLangStatus({pending:false,succeeded:false,failed:false,extraCount:0,model:''})
    active.current?.abort();setPending(false);setLiveSentCount(0)
    setCloudPref(false);setAiConfirmOpen(false);setAiParseConfirmOpen(false)
    setAiParseState({status:'idle'});setLastConfirmedDraft(null);setConflictChoices({})
    setUndoCleared(null);setUndoAdopt(null);setRecheckVerified(false)
    setPreviousRevision(undefined);writePreviousRevision(cx.info.runId,undefined)
    if(!cleaned.trim())setSamplesCollapsed(false)
    setActiveExampleId(fromExampleId)
    if(!fromExampleId){
      setPersonalDraft(cleaned)
      writePersonalDraft(cleaned)
    }
    if(!keepSegments)setSegments(prev=>prev.length>1?prev.map((s,i)=>i===segIdx?cleaned:s):prev)
    setIndex(0);setNotice(rows.length?'原文已改，请重新核查。':'')
    onChange({...state,version:state.version+(rows.length?1:0),draft:cleaned,checkedAt:'',rows:[],
      attempts:state.attempts?.map(a=>a.status==='未完成'?{...a,status:'取消',elapsedMs:Date.now()-Date.parse(a.at),error:'更改原文已中止请求'}:a),meta:rulesOnly})
  }
  function loadIsolatedExample(exampleId:string,exampleText:string){
    if(hasRuling||dirty||revising||issued||anyPending)return
    if(!activeExampleId&&draft.trim()){
      setPersonalDraft(draft)
      writePersonalDraft(draft)
    }
    setSegments([]);setSegIdx(0)
    setActiveExampleId(exampleId)
    setUndoAdopt(null);setRecheckVerified(false)
    setPreviousRevision(undefined);writePreviousRevision(cx.info.runId,undefined)
    void run(false,exampleText,false)
  }
  function restorePersonalDraft(){
    if(hasRuling||dirty||revising||issued||anyPending)return
    const target=personalDraft
    setActiveExampleId(null)
    setSegments([]);setSegIdx(0)
    setUndoAdopt(null);setRecheckVerified(false)
    setPreviousRevision(undefined);writePreviousRevision(cx.info.runId,undefined)
    onChange({...state,version:state.version+(rows.length?1:0),draft:target,checkedAt:'',rows:[],attempts:[],meta:rulesOnly})
    setNotice(target.trim()?'已恢复你刚才编写的原稿。':'已切回空白输入。')
  }
  function adoptSelectedAndRecheck(){
    if(!selected||!selected.suggestion||hasRuling||dirty||revising||issued||anyPending)return
    const rep=selected.suggestion.trim().replace(/[。！？.!?]+$/,'')
    const nextDraft=(draft.slice(0,selected.start)+rep+draft.slice(selected.end)).trim()
    if(!nextDraft||claimInputError(nextDraft))return
    const whyWrong=selected.gaps[0]||selected.handbook?.issue||`原句与档案记录存在冲突（${selected.verdict}）`
    const prevInfo:PreviousRevisionInfo={draft,version:state.version,whyWrong,revisedAt:new Date().toISOString()}
    setPreviousRevision(prevInfo)
    writePreviousRevision(cx.info.runId,prevInfo)
    setUndoAdopt({draft,index})
    const checkedRows=checkClaims(cx,nextDraft)
    setRecheckVerified(checkedRows.every(r=>r.verdict==='支持'))
    setIndex(pickHighestRiskIndex(checkedRows))
    if(!activeExampleId){
      setPersonalDraft(nextDraft)
      writePersonalDraft(nextDraft)
    }
    onChange({...state,version:state.version+1,draft:nextDraft,checkedAt:new Date().toISOString(),rows:checkedRows,meta:rulesOnly})
    setNotice(checkedRows.every(r=>r.verdict==='支持')?'已采用建议生成新稿并完成本地规则复查（相符，未签发 · 仍须人工复核）。':'已应用本句建议并重新核查，请继续处理剩余风险项。')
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
    const draft=text.replace(/\r?\n+/g,' ')
    const error=claimInputError(draft)
    if(error){setNotice(error);return}
    if(revising){setNotice('正在归档上一版本，请稍候再点「核对这句话」。');return}
    if(!retry&&hasRuling){setNotice('本版已有人工裁决，请先点击「归档并另起审稿修订」后再核查。');return}
    if((state.attempts?.length??0)>176){setNotice('本版请求记录已满，请先下载交接包，再另起修订。');return}
    const next=retry?state:{...state,draft,version:state.version+(rows.length?1:0),checkedAt:new Date().toISOString(),rows:checkClaims(cx,draft),meta:rulesOnly}
    setIndex(pickHighestRiskIndex(next.rows))
    if(next.rows.length){
      setSamplesCollapsed(true)
      if(typeof window!=='undefined'&&window.innerWidth<960){
        requestAnimationFrame(()=>document.querySelector('.claim-right-col, [aria-label="人工裁决"]')?.scrollIntoView({behavior:'smooth',block:'start'}))
      }
    }
    if(!retry&&next.rows.length){
      const risks=next.rows.filter(r=>r.verdict!=='支持').length
      setHistoryList(saveHistoryItem({id:next.checkedAt,at:next.checkedAt,draft,summary:`${next.rows.length} 片段 · ${risks} 处需改写/补证`}))
    }
    if(!retry)setSemanticRun('')
    if(!send){
      if(!retry)onChange(next)
      setNotice(cloudAvailable?'本地规则已完成 · 可开启 AI 结构化解析（实验性）':'当前版本仅本地核查（未配置 AI 代理），本地规则已完成')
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
  const anyPending=pending||langStatus.pending||aiParseState.status==='pending'
  const aiSucceeded=completed>0||langStatus.succeeded
  const aiExtraTotal=withFinding+langStatus.extraCount
  const aiFailedOnly=!aiSucceeded&&(Boolean(failed||rejected)||langStatus.failed)
  const aiCheckedCount=langStatus.succeeded?sentences.length:completed
  const showInlineRetry=!anyPending&&aiFailedOnly&&retryable&&cloud&&!retryOnceUsed
  const headStatus=(()=>{
    if(aiParseState.status==='pending'||pending)return '本地规则已完成 · 正在执行 AI 结构化解析（'+claimParserModel+'）…'
    if(aiParseState.status==='succeeded'){
      const d=aiParseState.data
      const sourceNote=d.fromCache?'会话缓存':'实时'
      const conflictNote=d.conflictsCount?` · ${d.conflictsCount} 处冲突并列待裁决`:''
      return `AI 结构化解析已完成（${sourceNote} · ${d.model} · ${d.elapsedMs} ms · ${d.traceId}${conflictNote}）`
    }
    if(aiParseState.status==='failed'){
      const gapTip=/缺测|缺数据|云|雨|没拍清|看不清|销号/.test(draft)?'请人工复查缺测是否被当作正常':'仅展示本地规则结果（AI 补充 0 项）'
      return `实时解析未完成（${aiParseState.error}），${gapTip}；可一键重试`
    }
    if(aiSucceeded){
      const sourceNote=langStatus.succeeded?(langStatus.fromCache?'会话缓存':'实时'):'实时'
      const modelNote=langStatus.model?` · ${langStatus.model}`:''
      const timeNote=langStatus.elapsedMs!=null&&!langStatus.fromCache?` · ${langStatus.elapsedMs} ms`:''
      const traceNote=langStatus.traceId?` · ${langStatus.traceId}`:''
      return '已核对 '+aiCheckedCount+'/'+sentences.length+' 句（'+sourceNote+modelNote+timeNote+traceNote+'）'+(aiExtraTotal?' · AI 补充 '+aiExtraTotal+' 项':' · 云端已完成，未发现额外风险')
    }
    if(!rows.length){
      return cloudAvailable?'先粘贴一句简报，默认在本地核查':'当前版本仅本地核查（未配置 AI 代理）'
    }
    if(!cloudAvailable){
      return '当前版本仅本地核查（未配置 AI 代理）'
    }
    return '本地规则已完成 · 可开启 AI 结构化解析（实验性）'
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
  async function confirmAiParse(confirmedText=draft){
    if(dirty||issued||revising||aiParseState.status==='pending')return
    if(claimInputError(confirmedText)){setNotice(claimInputError(confirmedText));return}
    if(piiHint(confirmedText)){setNotice(piiHint(confirmedText));return}
    setLastConfirmedDraft(confirmedText)
    if(!cloudAvailable){
      setAiParseConfirmOpen(false)
      setAiParseState({status:'failed',failureKind:'connection',error:'未配置模型代理（离线）',model:claimParserModel,elapsedMs:0})
      setNotice('实时解析未完成（未配置模型代理），规则已完成')
      return
    }
    const currentRows=rows.length&&confirmedText===draft?rows:checkClaims(cx,confirmedText)
    if(!rows.length){
      onChange({...state,draft:confirmedText,version:state.version,checkedAt:new Date().toISOString(),rows:currentRows,meta:rulesOnly})
    }
    setAiParseConfirmOpen(false)
    setConflictChoices({})
    setAiParseState({status:'pending'})
    const controller=new AbortController()
    active.current?.abort()
    active.current=controller
    const reqGen=++generation.current
    const startDraftVersion=latest.current.state.version
    const start=performance.now()
    try{
      const {extractAndMergeLakeClaims}=await import('./lake-claim-ai.ts')
      const res=await extractAndMergeLakeClaims(cx,confirmedText,currentRows,controller.signal)
      if(controller.signal.aborted||generation.current!==reqGen||latest.current.state.version!==startDraftVersion||latest.current.state.draft!==confirmedText)return
      setAiParseState({status:'succeeded',data:res})
      setNotice(`AI 结构化解析已完成（${res.model} · ${res.fromCache?'缓存':'实时'} ${res.elapsedMs} ms${res.dropped.length?` · 已拦截 ${res.dropped.length} 条校验异常`:''}${res.conflictsCount?` · ${res.conflictsCount} 处解析不一致待人工确认`:''}）`)
    }catch(err){
      if(controller.signal.aborted||generation.current!==reqGen||latest.current.state.version!==startDraftVersion||latest.current.state.draft!==confirmedText)return
      const elapsedMs=Math.round(performance.now()-start)
      const aiErr=err instanceof AICallError?err:null
      const fk:FailureKind=aiErr?.failureKind??'upstream'
      const lastReq=aiErr?.httpRequests.at(-1)
      const traceId=aiErr?.traceId??lastReq?.traceId
      const upstreamStatus=aiErr?.upstreamStatus??null
      const upstreamCode=aiErr?.upstreamCode
      const reqElapsed=lastReq?.elapsedMs&&lastReq.elapsedMs>0?lastReq.elapsedMs:elapsedMs
      let kindLabel=err instanceof Error?err.message:'请求未完成'
      if(fk==='rate_limit'||upstreamStatus===429||upstreamCode==='1305'){
        kindLabel=`上游限频 HTTP 429${upstreamCode?` · 错误码 ${upstreamCode}`:''}`
      }else if(fk==='timeout'){
        kindLabel=`请求超时（超过 ${claimParserTimeoutMs/1000} 秒）`
      }else if(upstreamStatus!=null){
        kindLabel=`HTTP ${upstreamStatus}${upstreamCode?` · ${upstreamCode}`:''}`
      }
      setAiParseState({status:'failed',failureKind:fk,error:kindLabel,model:claimParserModel,elapsedMs:reqElapsed,traceId,upstreamStatus,upstreamCode})
      setNotice(`实时解析未完成（${kindLabel} · ${claimParserModel} · ${reqElapsed} ms${traceId?` · ${traceId}`:''}），规则已完成`)
    }
  }
  const aiConflicts:AiConflictSummary[]=useMemo(()=>{
    if(aiParseState.status!=='succeeded')return []
    const out:AiConflictSummary[]=[]
    for(const [k,ov] of Object.entries(aiParseState.data.overlays)){
      const idx=Number(k),r=rows[idx]
      if(!r||ov.parseSource!=='解析不一致')continue
      out.push({
        index:idx,
        sentence:r.sentence,
        quote:ov.quote,
        ruleVerdict:r.verdict,
        aiVerdict:ov.aiVerdict,
        aiReason:ov.aiReason,
        choice:conflictChoices[idx],
      })
    }
    return out
  },[aiParseState,rows,conflictChoices])
  useEffect(()=>{onAiConflictsChange?.(aiConflicts)},[aiConflicts,onAiConflictsChange])
  const aiBlockedByParse=aiParseState.status==='succeeded'&&Boolean(
    aiParseState.data?.extras.length||
    Object.entries(aiParseState.data?.overlays??{}).some(([idx,ov])=>{
      const chosen=conflictChoices[Number(idx)]
      if(ov.parseSource==='解析不一致')return !chosen||(chosen==='ai'?ov.aiVerdict!=='支持':ov.ruleVerdict!=='支持')
      return ov.aiVerdict!=='支持'
    })
  )
  const issuedReady=canIssue(cx,state)&&!aiBlockedByParse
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
  const isH03DeepLink=typeof location!=='undefined'&&new URLSearchParams(location.search).get('demo')==='ai'
  const h03LiveState=anyPending?'pending':(aiSucceeded||aiParseState.status==='succeeded')?'succeeded':(aiFailedOnly||aiParseState.status==='failed')?'failed':'idle'
  const liveAiCount=aiParseState.status==='succeeded'?(Object.values(aiParseState.data.overlays).filter(o=>o.aiVerdict!=='支持').length+aiParseState.data.extras.length):aiExtraTotal
  const humanAckDone=rows.some(r=>r.ai?.accepted)||reviewedDone>0||h03ReplayAck
  const anyConflict=rows.some(r=>r.verdict==='矛盾')
  const anyNeed=rows.some(r=>r.verdict==='证据不足'||r.verdict==='范围不明'||r.verdict==='待核源')
  const resultHeadline=anyConflict?'原句与档案记录不符。':anyNeed?'存在待补证或越界表述。':'与本批记录相符。'
  const resultSub=anyConflict
    ?`发现 ${rows.filter(r=>r.verdict==='矛盾').length} 处矛盾 · 暂缓采用`
    :anyNeed
      ?`发现 ${rows.filter(r=>r.verdict!=='支持').length} 处待补证/越界 · 暂缓采用`
      :(recheckVerified?'本地复查相符 · 待人工复核（未签发）':'本地核对相符 · 待人工复核（未签发）')
  const renderDiffHighlight=(text:string,other:string,isOriginal:boolean)=>{
    if(!other||text===other)return text
    const a=Array.from(text),b=Array.from(other)
    let st=0,en=0
    while(st<Math.min(a.length,b.length)&&a[st]===b[st])st++
    while(en<Math.min(a.length,b.length)-st&&a[a.length-1-en]===b[b.length-1-en])en++
    const pre=a.slice(0,st).join(''),mid=a.slice(st,a.length-en).join(''),suf=en?a.slice(-en).join(''):''
    if(!mid)return text
    return <>{pre}<em className={isOriginal?'dc-diff-em':'dc-diff-ins'}>{mid}</em>{suf}</>
  }
  function backToDraftEditor(){
    if(hasRuling||dirty||revising||anyPending)return
    onChange({...state,version:state.version+1,checkedAt:'',rows:[],attempts:[],meta:rulesOnly})
    setNotice('')
  }
  if(!rows.length){
    return <section id="claim-review-panel" className="claim-review dc-home-editor" data-pending={anyPending||undefined} aria-label="简报核查">
      <div className="dc-home-copy">
        <h1 id="claim-review-title" className="dc-home-title" tabIndex={-1}>这句话，能写进简报吗？</h1>
        <p className="dc-home-sub">核对滇池水华简报的数字、地点和月份，找到能支持原句的证据。</p>
      </div>
      <div className="dc-home-paper">
        <div className="claim-draft-bar">
          <span className="dc-home-label">待审原文</span>
          <span className="claim-draft-tools">
            <button type="button" className="claim-import-btn" disabled={anyPending||dirty||revising} onClick={()=>loadIsolatedExample('r12c04',EXAMPLE_R12C04)}>试用示例（R12C04）</button>
            <label className="claim-import-btn">导入 .txt/.md<input type="file" accept=".txt,.md,text/plain,text/markdown" disabled={dirty||revising} onChange={async e=>{
              const file=e.target.files?.[0];e.target.value=''
              if(!file)return
              try{loadIncomingText(await file.text(),'所选文件')}
              catch{setNotice('文件读取失败，请确认使用 UTF-8 编码的 .txt 或 .md 文件。')}
            }}/></label>
            {draft.trim()&&<button type="button" className="claim-import-btn" disabled={dirty||revising} onClick={()=>{
              const prev=draft
              edit('',false,null)
              setUndoCleared(prev)
            }}>清空</button>}
            {undoCleared&&!draft&&<button type="button" className="claim-import-btn" onClick={()=>edit(undoCleared)}>撤销清空</button>}
            <small>{draft.length} / 600</small>
          </span>
        </div>
        {segments.length>1&&<div className="claim-seg-bar" role="group" aria-label="长简报自动分段">
          <span>长简报已拆为 {segments.length} 段：</span>
          {segments.map((_,si)=><button key={si} type="button" aria-pressed={si===segIdx} disabled={anyPending||dirty||revising} onClick={()=>switchSegment(si)}>第 {si+1} 段</button>)}
        </div>}
        <textarea aria-label="待审原文" className="dc-home-textarea" rows={3} maxLength={600} value={draft} readOnly={hasRuling} disabled={dirty||revising} placeholder="粘贴待发简报中的一句，例如：2025年12月，草海 R12C04 的 FAI 为 -0.007133。"
          onPaste={e=>{
            if(hasRuling||dirty||revising||issued)return
            const pasted=e.clipboardData.getData('text/plain').replace(/\r?\n+/g,' ').trim()
            if(pasted.length>600){e.preventDefault();loadIncomingText(pasted,'粘贴文本')}
          }}
          onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!anyPending&&!dirty&&!hasRuling&&!revising){e.preventDefault();void run()}}}
          onChange={e=>edit(e.target.value)}/>
        {piiHint(draft)&&<small role="alert" className="claim-issue">{piiHint(draft)}</small>}
        <div className="dc-home-paper-foot">
          <small role="status">本地比对 · 不发送原文</small>
          <button type="button" className="claim-action dc-home-primary" aria-label="核对这句话" data-testid="check-claims-btn" onClick={()=>void run()} disabled={anyPending||dirty||hasRuling||revising}>
            核对这句话 <span aria-hidden="true">→</span>
          </button>
        </div>
      </div>
      {statusLine&&<p role="status" className="dc-home-status">{statusLine}</p>}
      <div className="dc-home-guides" role="group" aria-label="常用核查引导">
        <button type="button" className="dc-home-guide-row" disabled={anyPending||dirty||revising} onClick={()=>loadIsolatedExample('p4',EXAMPLE_ZONE_P4)}>
          <b>换个例子</b>
          <span>草海水质良好，全湖也良好吗？</span>
          <span aria-hidden="true">→</span>
        </button>
        <button type="button" className="dc-home-guide-row" onClick={()=>onOpenReversal?.()}>
          <b>年度对比</b>
          <span>同一份数据，为什么一升一降？</span>
          <span aria-hidden="true">→</span>
        </button>
      </div>
      <div className="dc-home-meta-note">
        <small>数据范围：{cx.info.event.start.slice(0,7)}—{cx.info.event.end.slice(0,7)} · 首个有效月 2017-12 · 锁定 {state.cells.length} 格（{cx.info.spec.version.slice(0,8)}）</small>
        <div className="dc-row" style={{gap:10}}>
          <button type="button" className="dc-footer-link" onClick={()=>onInspectAiDemo?.()}>AI 解析示例</button>
          {onOpenSources&&<button type="button" className="dc-footer-link" onClick={onOpenSources}>方法与来源</button>}
        </div>
      </div>
      <details className="claim-secondary-drawer" onToggle={e=>setSecondaryOpen(e.currentTarget.open)}>
        <summary>更多案例、90 秒演练与核查历史</summary>
        {secondaryOpen&&<Suspense fallback={<p>正在加载演练与案例…</p>}>
          <ClaimSecondaryDrawer cx={cx} disabled={anyPending||dirty||revising} issued={issued}
            aiSummary={`默认本地规则先完成（${aiParseState.status==='idle'?(aiClaimParserDefaultFlag?'解析开关已预置，未启用前不发网':'未启用 AI 解析 · 离线规则路径'):`模型 ${claimParserModel}`}）。开启 AI 需两步确认，模型只抽要素不替代数值校验与人工签发。`}
            historyList={historyList}
            onSelectExample={(id,text)=>loadIsolatedExample(id,text)}
            onSelectHistory={histDraft=>{setSegments([]);setSegIdx(0);edit(histDraft)}}
            onClearHistory={()=>{setHistoryList([]);try{if(typeof localStorage!=='undefined')localStorage.removeItem(HISTORY_KEY)}catch{}}}
            onInspectAiDemo={onInspectAiDemo}/>
        </Suspense>}
      </details>
    </section>
  }
  return <section id="claim-review-panel" className="claim-review dc-result-shell" data-pending={anyPending||undefined} aria-label="简报核查结果">
    <div className="dc-result-head">
      <div>
        <h2 id="claim-review-title" className="dc-result-headline" tabIndex={-1}>{resultHeadline}</h2>
        <div className="dc-result-subline">
          <span className="claim-verdict-badge" data-verdict={anyConflict?'矛盾':anyNeed?'证据不足':'支持'}>{resultSub}</span>
          <strong role="status" style={{fontSize:13}}>{headStatus}</strong>
          <span className="claim-demo-tag">{isDemo||activeExampleId?'示例 · 已核查 ':'人工裁决 '}{reviewedDone}/{rows.length} 片段（{sentences.length} 句）</span>
        </div>
      </div>
      <div className="dc-row" style={{gap:8}}>
        {!hasRuling&&<button type="button" onClick={backToDraftEditor} disabled={anyPending||dirty||revising}>返回原句</button>}
        <button type="button" className="claim-ai-switch" aria-pressed={aiParseConfirmOpen||aiParseState.status==='succeeded'} disabled={anyPending||dirty||revising} onClick={()=>setAiParseConfirmOpen(v=>!v)}>
          {cloudAvailable?'检查这句的含义（AI）':'仅本地核查（未配置 AI 代理）'}
        </button>
        {cloudAvailable&&aiParseState.status==='failed'&&lastConfirmedDraft===draft&&!hasRuling&&<button type="button" className="claim-ai-switch" disabled={anyPending||dirty||revising} onClick={()=>void confirmAiParse(lastConfirmedDraft)}>
          一键重试 AI 解析
        </button>}
        {lock&&<button type="button" className="claim-editions" onClick={()=>setStudio(true)}>一数三稿</button>}
        {(activeExampleId||isDemo)&&!hasRuling&&<button type="button" onClick={restorePersonalDraft}>恢复原稿</button>}
      </div>
    </div>
    {lock&&studio&&<Suspense fallback={null}><BriefStudio key={JSON.stringify(lock.snapshot)} lock={lock} cloud={cloud} onClose={()=>setStudio(false)} locate={locate}/></Suspense>}
    {lock&&rows.length>0&&prosePattern.test(draft)&&<Suspense fallback={null}><LanguageInsights key={JSON.stringify(lock.sources)+'-'+state.version+'-'+state.checkedAt}
      lock={lock} draft={draft} rows={rows} requested={false} allow={false} retryTick={langRetryTick}
      review={()=>setStudio(true)} locate={locate} onStatusChange={setLangStatus}/></Suspense>}
    {aiParseConfirmOpen&&<Suspense fallback={null}>
      <ClaimAiConfirm reviewModel={claimParserModel} timeoutSec={claimParserTimeoutMs/1000} draft={draft}
        canSubmit={Boolean(draft.trim())&&!piiHint(draft)&&!anyPending&&!hasRuling&&!revising}
        onConfirm={()=>void confirmAiParse(draft)} onCancel={()=>setAiParseConfirmOpen(false)}/>
    </Suspense>}
    <div className="claim-grid">
      <section className="dc-result-left">
        <div className="dc-result-compare-card">
          <div className="dc-result-block">
            <small>原句（第 {selected.sentence} 句 · 片段 {index+1}/{rows.length}）</small>
            <p className="dc-result-quote">{renderDiffHighlight(selected.text,selected.suggestion||'',true)}</p>
          </div>
          {selected.suggestion&&selected.suggestion!==selected.text&&<div className="dc-result-block">
            <small>建议改成</small>
            <p className="dc-result-quote">{renderDiffHighlight(selected.suggestion,selected.text,false)}</p>
          </div>}
          <div className="dc-row" style={{justifyContent:'space-between',gap:8,paddingTop:4}}>
            <div className="dc-row" style={{gap:8}}>
              {!hasRuling&&selected.verdict!=='支持'&&selected.suggestion&&<button type="button" className="claim-action" onClick={adoptSelectedAndRecheck}>采用建议并复查 <span aria-hidden="true">→</span></button>}
              {!hasRuling&&<button type="button" className="claim-import-btn" onClick={backToDraftEditor}>编辑原句</button>}
            </div>
            {rows.length>1&&<div className="dc-row" style={{gap:6}}>
              <button type="button" className="claim-import-btn" disabled={index<=0} onClick={()=>setIndex(i=>Math.max(0,i-1))}>上一个</button>
              <button type="button" className="claim-import-btn" disabled={index>=rows.length-1} onClick={()=>setIndex(i=>Math.min(rows.length-1,i+1))}>下一个</button>
            </div>}
          </div>
        </div>
        {hasRuling&&<div className="claim-demo-actions">
          <small>本版已有人工意见。要修改原文，请先归档这版并另起修订。</small>
          <button type="button" onClick={()=>void revise()} disabled={revisionLocked||anyPending||dirty||revising}>归档并另起审稿修订</button>
        </div>}
        {isH03DeepLink&&isH03Demo&&<Suspense fallback={null}><H03ReplayPanel rows={rows} hasGaps={Boolean(lock?.checklist.length)}
          liveState={h03LiveState} liveCount={liveAiCount} liveMeta={aiParseState.status==='succeeded'?(aiParseState.data.fromCache?'会话缓存':'实时'):(langStatus.fromCache?'会话缓存':'实时')}
          humanAckDone={humanAckDone} showReplayBox={aiParseState.status==='idle'&&!aiSucceeded&&!aiFailedOnly&&!anyPending} h03ReplayAck={h03ReplayAck}
          onToggleAck={()=>setH03ReplayAck(v=>!v)}/></Suspense>}
        {!isH03DeepLink&&isH03Demo&&<details className="claim-replay-note">
          <summary>离线示例与回放说明（非实时留档，不计入当前核查）</summary>
          <Suspense fallback={null}><H03ReplayPanel rows={rows} hasGaps={Boolean(lock?.checklist.length)}
            liveState={h03LiveState} liveCount={liveAiCount} liveMeta={aiParseState.status==='succeeded'?(aiParseState.data.fromCache?'会话缓存':'实时'):(langStatus.fromCache?'会话缓存':'实时')}
            humanAckDone={humanAckDone} showReplayBox={aiParseState.status==='idle'&&!aiSucceeded&&!aiFailedOnly&&!anyPending} h03ReplayAck={h03ReplayAck}
            onToggleAck={()=>setH03ReplayAck(v=>!v)}/></Suspense>
        </details>}
        {cloud&&!showInlineRetry&&!anyPending&&aiFailedOnly&&retryable&&!retryOnceUsed&&<button type="button" onClick={()=>{setRetryOnceUsed(true);if(lock)setLangRetryTick(n=>n+1);else void run(true)}} disabled={anyPending||dirty||revising}>重试未完成句子</button>}
        {statusLine&&<p role="status">{statusLine}</p>}
        {latestAttempts.some(a=>a.traceId)&&<small className="brief-trace">云端追踪：{latestAttempts.filter(a=>a.traceId).map(a=>`第${a.sentence}句 ${a.traceId} (${a.status}${a.elapsedMs?` ${a.elapsedMs}ms`:''}${a.failureKind?` · ${a.failureKind}`:''})`).join('；')}</small>}
        <div className="claim-parts" aria-label="逐句核查列表">
          {rows.map((row,i)=>{
            const ov=aiParseState.status==='succeeded'?aiParseState.data?.overlays[i]:undefined
            const displayVerdict=ov&&conflictChoices[i]==='ai'?ov.aiVerdict:ov?.parseSource==='AI 解析'?ov.aiVerdict:row.verdict
            const sourceTag=ov?.parseSource??'规则'
            const uiCat=uiRiskCategory(row)
            return <button type="button" key={row.start} data-verdict={displayVerdict} disabled={dirty&&selected!==row} aria-pressed={selected===row} onClick={()=>{
              setIndex(i)
              if(window.innerWidth<960)requestAnimationFrame(()=>document.querySelector('[aria-label="人工裁决"], .claim-right-col')?.scrollIntoView({block:'start'}))
            }}>
              <span className="claim-part-meta">
                <span>第 {row.sentence} 句</span>
                <span className="claim-ui-cat" data-cat={uiCat}>{uiCat}</span>
                <span>{sourceTag} {displayVerdict} · {row.decision}</span>
              </span>
              <span className="claim-part-text">{row.text}</span>
              {(ov?.aiNextStep||row.nextStep)&&<small className="claim-part-next">下一步：{ov?.aiNextStep||row.nextStep}</small>}
            </button>
          })}
        </div>
        {aiParseState.status==='succeeded'&&(aiParseState.data?.extras.length??0)>0&&<Suspense fallback={null}>
          <ClaimAiExtras extras={aiParseState.data!.extras}/>
        </Suspense>}
        <details className="claim-tech">
          <summary>核查方式、发送边界与历史记录</summary>
          <p><small>第 {state.version} 版 · 锁定 {state.cells.length} 格 · {cx.info.event.start} 至 {cx.info.event.end} · 默认本地规则核查，开启 AI 前展示实际发送内容。</small></p>
          <textarea aria-label="待审原文" rows={2} maxLength={600} value={draft} readOnly={hasRuling} disabled={dirty||revising} onChange={e=>edit(e.target.value)}/>
          <div className="claim-ai-controls" style={{marginTop:6}}>
            <button type="button" className="claim-action" data-testid="check-claims-btn" onClick={()=>void run()} disabled={anyPending||dirty||hasRuling||revising}>重新核对这句话</button>
            <button type="button" onClick={()=>setSecondaryOpen(v=>!v)}>更多案例与历史</button>
          </div>
          {secondaryOpen&&<Suspense fallback={<p>正在加载…</p>}>
            <ClaimSecondaryDrawer cx={cx} disabled={anyPending||dirty||revising} issued={issued}
              aiSummary={`模型 ${claimParserModel}，严格限定白名单字段。`} historyList={historyList}
              onSelectExample={(id,text)=>loadIsolatedExample(id,text)}
              onSelectHistory={histDraft=>{setSegments([]);setSegIdx(0);edit(histDraft)}}
              onClearHistory={()=>{setHistoryList([]);try{if(typeof localStorage!=='undefined')localStorage.removeItem(HISTORY_KEY)}catch{}}}
              onInspectAiDemo={onInspectAiDemo}/>
          </Suspense>}
        </details>
      </section>
      <div className="claim-right-col">
        {selected&&<>
          <fieldset disabled={revising}><Suspense fallback={<form aria-label="人工裁决"><p>正在加载裁决面板…</p></form>}><RulingForm key={state.version+'-'+selected.start+'-'+selected.decidedAt+'-'+revision+'-'+JSON.stringify(selected.understanding)}
            cx={cx} row={selected} parts={rows.filter(r=>r.sentence===selected.sentence)}
            sentence={draft.slice(rows.find(r=>r.sentence===selected.sentence)!.start,rows.filter(r=>r.sentence===selected.sentence).at(-1)!.end)}
            reviewer={state.reviewer} defaultReviewer={storedReviewer()} pending={pending} save={save} edit={()=>setDirty(true)} rememberReviewer={rememberReviewer}
            canAdjust={!dirty&&!hasRuling&&!pending&&!revising} onAdjust={patch=>adjustUnderstanding(index,patch)}
            onOpenSheet={()=>setSheetTrigger(n=>n+1)}
            onAdoptAndRecheck={!hasRuling?adoptSelectedAndRecheck:undefined}
            onLocateGrid={onOpen3DCell}
            onOpenRemotePixel={onOpenRemotePixel}
            recheckVerified={recheckVerified}
            onUndoAdopt={undoAdopt?()=>{
              const prev=undoAdopt
              setUndoAdopt(null);setRecheckVerified(false)
              setPreviousRevision(undefined);writePreviousRevision(cx.info.runId,undefined)
              const restoredRows=checkClaims(cx,prev.draft)
              setIndex(Math.min(prev.index,Math.max(0,restoredRows.length-1)))
              onChange({...state,version:state.version+1,draft:prev.draft,checkedAt:new Date().toISOString(),rows:restoredRows,meta:rulesOnly})
            }:undefined}
            aiOverlay={aiParseState.status==='succeeded'?aiParseState.data?.overlays[index]:undefined}
            aiDroppedCount={aiParseState.status==='succeeded'?aiParseState.data?.dropped.length:0}
            conflictChoice={conflictChoices[index]}
            onChooseConflict={choice=>setConflictChoices(prev=>({...prev,[index]:choice}))}
            discard={dirty?()=>{setDirty(false);reset(v=>v+1)}:undefined}/></Suspense></fieldset>
          <Suspense fallback={<section aria-label="审稿证据"><p>正在加载审稿证据…</p></section>}><EvidenceList key={state.version+'-'+selected.start} cx={cx} row={selected}/></Suspense>
        </>}
      </div>
    </div>
    <Suspense fallback={<div className="claim-result"><small>正在准备核查摘要与导出栏…</small></div>}>
      <ClaimResultBar cx={cx} state={state} rows={rows} selected={selected} issued={issued} dirty={dirty} anyPending={anyPending}
        issuedReady={issuedReady} aiBlockedByParse={aiBlockedByParse} pdfPending={pdfPending} storedReviewerName={storedReviewer()}
        openSheetTrigger={sheetTrigger} aiConflicts={aiConflicts}
        aiOverlays={aiParseState.status==='succeeded'?aiParseState.data?.overlays:undefined}
        aiRunMeta={aiParseState.status==='succeeded'?{model:aiParseState.data.model,traceId:aiParseState.data.traceId,elapsedMs:aiParseState.data.elapsedMs,dropped:aiParseState.data.dropped,conflictsCount:aiParseState.data.conflictsCount}:undefined}
        previousRevision={previousRevision}
        onChange={onChange} onNotice={setNotice} onRememberReviewer={rememberReviewer} onExportPdf={onExportPdf} onOpenDelivery={onOpenDelivery}/>
    </Suspense>
  </section>
}
