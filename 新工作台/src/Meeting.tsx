import {lazy,Suspense,useEffect,useRef,useState,type ComponentProps,type ComponentType,type ReactNode} from 'react'
import {BookOpen,ClipboardCheck,Download,FilePenLine,Layers,X} from 'lucide-react'
import {eventText,type Context,type JobError} from './recovery-data.ts'
import {meetingView,patrolRun} from './recovery-view.ts'
import {studyWindow,windowLabel} from '../server/study-window.ts'
import {outcomeText} from '../server/brief-facts.ts'
import {canReplace,readBatch,scoped,startMeeting,storeBatch,type MeetingState} from './meeting-storage.ts'
import {briefExamples,type PendingDraft} from './brief-examples.ts'
import {isAiConfigured} from './ai-client.ts'
import {piiHint} from './pii.ts'
import {demoDraft} from './claim-state.ts'
import './meeting.css'

const GlossaryModal=lazy(()=>import('./GlossaryModal').then(m=>({default:m.GlossaryModal})))
const ReviewLedger=lazy(()=>import('./ReviewLedger'))
const Delivery=lazy(()=>import('./MeetingDelivery'))
const MeetingEvidence=lazy(()=>import('./MeetingEvidence'))
const ClaimReview=lazy(()=>import('./ClaimReview')) as unknown as ComponentType<
  ComponentProps<typeof import('./ClaimReview')['default']> & {onExportPdf?:()=>void;pdfPending?:boolean}
>

function useMeeting(batch?:Context){
  const key=batch?.selection
  const [state,set]=useState<MeetingState>()
  const [notice,warn]=useState(''),[saving,wait]=useState(false)
  const queue=useRef(Promise.resolve<string|undefined>(undefined))
  const stopped=useRef(false)
  useEffect(()=>{
    let active=true
    stopped.current=false
    set(undefined)
    if(!batch||!key)return ()=>{active=false}
    readBatch(key).then(async saved=>{
      if(!active)return
      if(saved)(await import('./meeting-state.ts')).validateState(batch,saved.state,true)
      if(!active)return
      queue.current=Promise.resolve(saved?.token)
      set(saved?.state??startMeeting(batch))
    }).catch(()=>{
      if(!active)return
      stopped.current=true
      warn('未能验证浏览器原有记录，已暂停写入。当前操作仅在本页有效，请下载副本。')
      set(startMeeting(batch))
    })
    return ()=>{active=false}
  },[key])
  const changing=useRef(false)
  async function update(s:MeetingState,archive=false){
    if(!batch||!key||!state||changing.current||!canReplace(state,s))return false
    const transition=archive||!!s.issued
    if(!transition)set(s)
    if(stopped.current)return false
    changing.current=transition
    wait(true)
    const job=queue.current.then(token=>{
      if(stopped.current)return
      return storeBatch(key,token,s,archive)
    }).catch(err=>{
      stopped.current=true
      warn(err instanceof Error?err.message:'未能同步保存，请在离开前下载副本。')
      return undefined
    })
    queue.current=job
    const token=await job
    if(job===queue.current)wait(false)
    if(transition){
      changing.current=false
      if(token)set(s)
    }
    return !!token
  }
  return {state,update,notice,saving}
}

const stages=[['claims','简报核查'],['evidence','林格证据'],['delivery','复核与交接']] as const
const stepInfo={
  claims:[FilePenLine,'逐句核对简报中的数值和结论，标出证据不足的表述并记录修改理由。'],
  evidence:[Layers,'点选地图上的森林小格（约 463 m），逐期查看绿度与往年同期的差值。'],
  delivery:[ClipboardCheck,'复核补查任务，交接可复算的证据和审稿记录。']
} as const
type Stage=(typeof stages)[number][0]

export type MeetingDataStatus={loading:boolean;error?:JobError;onRetry:()=>void;reset?:()=>void}
export type MeetingProps={
  cx?:Context;dataStatus?:MeetingDataStatus;navigation:ReactNode
  onUnsaved:(message:string)=>void;onOpenYears?:()=>void;onOpenData?:()=>void;onDemo?:()=>void
  pendingClaimDraft?:PendingDraft|null;onConsumeClaimDraft?:()=>void
}

export default function Meeting({cx,dataStatus,navigation,onUnsaved,onOpenYears,onOpenData,onDemo,pendingClaimDraft,onConsumeClaimDraft}:MeetingProps){
  const batch=cx?scoped(cx,{status:'drop'}):undefined
  const {state,update,notice,saving}=useMeeting(batch)
  const [stage,show]=useState<Stage>(()=>stages.find(([id])=>id===window.history.state?.meetingPanel)?.[0]??'claims')
  const panel=stage
  const [glossaryOpen,setGlossaryOpen]=useState(false)
  const [claimsStarted,setClaimsStarted]=useState(()=>Boolean(window.history.state?.claimsStarted))
  const [landingDraft,setLandingDraft]=useState('')
  const [entryCloud,setEntryCloud]=useState(false)
  const [prose,setProse]=useState(false)
  const [tour,setTour]=useState(()=>{try{return localStorage.getItem('jinsha-workbench-tour')!=='skip'}catch{return true}})
  function toggleTour(show:boolean){
    setTour(show)
    try{localStorage.setItem('jinsha-workbench-tour',show?'show':'skip')}catch{}
  }
  const [handoffStarted,showHandoff]=useState(stage==='delivery')
  const [unsavedCell,setUnsavedCell]=useState<string>()
  const [entryNotice,setEntryNotice]=useState('')
  const [checking,setChecking]=useState(false)
  const [pendingClaim,setPendingClaim]=useState('')
  const [quickDraft,setQuickDraft]=useState('')
  const [quickPending,setQuickPending]=useState<PendingDraft|null>(null)
  const [pendingStaticAction,setPendingStaticAction]=useState<PendingDraft|null>(null)
  const [pdfPending,setPdfPending]=useState(false)
  const [pdfNotice,setPdfNotice]=useState('')
  const restored=state?.claims
  const showClaimReview=claimsStarted||Boolean(restored&&(restored.rows.length||restored.version>1||restored.draft&&restored.draft!==demoDraft))
  const hasBatch=Boolean(cx&&batch&&state)
  const landingMode=panel==='claims'&&(!hasBatch||(tIncluded(batch!.totals.included)&&!showClaimReview))
  const pending=pendingClaim||(unsavedCell?'林格 '+unsavedCell+' 的补查意见尚未保存':'')||(checking?'智能核查还在进行':'')
  const unsaved=pending||(notice?'本页的会审记录未同步':saving?'会审记录正在保存':landingDraft.trim()||quickDraft.trim()?'输入的简报还没有核查':'')
  useEffect(()=>{
    if(!unsaved)return
    onUnsaved(unsaved)
    return ()=>onUnsaved('')
  },[onUnsaved,unsaved])
  useEffect(()=>{
    if(!unsaved&&!saving)return
    const confirmExit=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true}
    window.addEventListener('beforeunload',confirmExit)
    return ()=>window.removeEventListener('beforeunload',confirmExit)
  },[unsaved,saving])
  const [mobileMap,setMobileMap]=useState(false)
  const info=cx?.info
  const catalog=cx?.catalog
  const visible=cx?.visible??[]
  const selected=cx?.selected
  const view=cx?.view
  const total=info?.totals
  const t=batch?.totals
  const examples=briefExamples(batch)
  const sampleList=prose?examples.prose:examples.basic
  const landingMeta=info&&total&&t?info.name+' · '+info.event.start+' 至 '+info.event.end+' · '+total.judged+' 格可判，其中 '+t.included+' 格持续降绿':'正在读取样区和事件资料…'
  const focus=(cell:string,frame?:number)=>{
    if(!cx||!batch||!view)return
    const keep=visible.some(c=>c.id===cell)
    const compareCells=view.compareCells?.map(id=>id===cell&&selected?selected.id:id)
    cx.change({cell,compareCells,filter:keep?view.filter:batch.view.filter,...(frame!=null?{frame}:{})})
  }
  const current=cx?{...cx,choose:(cell:string)=>focus(cell)}:undefined
  const cited=cx&&batch&&view?{...batch,choose:(cell:string)=>focus(cell),change:(patch:Partial<typeof view>)=>{
    if(patch.patrol){cx.change({patrol:patch.patrol});return}
    if(patch.cell)focus(patch.cell,patch.frame)
    open('evidence')
  }}:undefined
  useEffect(()=>{
    if(!cx||!state||!pendingStaticAction)return
    setPendingStaticAction(null)
    if(state.claims.rows.length||state.claims.version>1||state.claims.draft&&state.claims.draft!==demoDraft){
      setEntryNotice('已找回本机审稿，暂存的输入未覆盖原稿。')
      return
    }
    setQuickPending({...pendingStaticAction,runId:cx.info.runId})
    setClaimsStarted(true)
    window.history.replaceState({...window.history.state,meetingPanel:'claims',claimsStarted:true},'')
  },[cx,state,pendingStaticAction])
  useEffect(()=>{if(!showClaimReview)setChecking(false)},[showClaimReview])
  function open(next:Stage){
    if(next==='evidence')setMobileMap(false)
    if(next==='delivery')showHandoff(true)
    show(next)
    window.history.replaceState({...window.history.state,meetingPanel:next},'')
    requestAnimationFrame(()=>{
      const tab=document.getElementById('mt-stage-'+next)
      const target=tab?.offsetWidth?tab:document.getElementById('mt-stage-select')
      target?.focus({preventScroll:true})
      document.getElementById('mt-evidence')?.scrollIntoView({block:'start'})
    })
  }
  function startClaimsCheck(text:string,cloud=entryCloud){
    const chosen=text.trim()
    if(!chosen){setEntryNotice('请输入一段简报，或选择下方的示例。');return}
    if(pending||state?.issued||state?.claims.rows.some(r=>r.decidedAt)){
      setEntryNotice(pending||'已有人工裁决，请先归档并另起修订。')
      return
    }
    if((state?.claims.rows.length&&state.claims.draft!==chosen||landingDraft.trim()&&landingDraft.trim()!==chosen)&&
      !window.confirm('将用新简报替换当前未裁决的输入。继续吗？'))return
    const request:PendingDraft={id:Date.now(),text:chosen,runId:cx?.info.runId,cloud,source:'entry'}
    setEntryNotice('')
    if(!cx||!state){setLandingDraft(chosen);setPendingStaticAction(request);return}
    setPendingStaticAction(null)
    setQuickPending(request)
    setClaimsStarted(true)
    open('claims')
    window.history.replaceState({...window.history.state,claimsStarted:true},'')
  }
  const canExportPdf=Boolean(cx&&cx.rows.length>0&&state&&batch&&!pending&&!saving)
  async function handleExportPdf(){
    if(!cx||!cx.rows.length||!state||!batch||pdfPending)return
    setPdfPending(true)
    setPdfNotice('')
    try{
      const [{downloadMeetingPdf},{reviewedText}]=await Promise.all([
        import('./meeting-pdf'),
        import('./claim-review'),
      ])
      const claims=state.claims
      const prior=claims.rows.flatMap(row=>row.external??[]).find(entry=>entry.id==='prior/R16C10')
      const priorDate=prior?.text.match(/与 (\d{4}-\d{2}-\d{2}) 两景/)?.[1]
      const review={
        done:claims.rows.filter(r=>r.decidedAt).length,
        total:claims.rows.length,
        pending:claims.rows.filter(r=>r.decision==='待审').length,
        needsEvidence:claims.rows.filter(r=>r.decision==='要求补证').length,
        adopted:new Set(claims.rows.filter(r=>r.ai?.accepted).map(r=>r.sentence)).size,
        calls:claims.attempts?.length??0,
        fallbacks:claims.attempts?.filter(a=>a.status==='回退').length??0,
        counter:prior
          ?prior.text.split('。')[0]+(priorDate?'（影像 '+priorDate+'）':'')+'。请核历史地表用途及巡护记录。'
          :'',
      }
      const filename=await downloadMeetingPdf(batch,{
        ...state,
        text:reviewedText(claims),
        review,
      })
      setPdfNotice('已导出文字层 PDF：'+filename)
    }catch(err){
      setPdfNotice(err instanceof Error?err.message:'PDF 导出失败，请重试。')
    }finally{
      setPdfPending(false)
    }
  }
  useEffect(()=>{
    if(!pendingClaimDraft)return
    if(landingDraft.trim()||quickDraft.trim()||pending||state?.issued){
      setEntryNotice('助手草稿未覆盖当前输入或意见，处理完后可从历史问答重新送审。')
      onConsumeClaimDraft?.()
      return
    }
    if(view?.patrol)cx?.change({patrol:undefined})
    setClaimsStarted(true)
    open('claims')
  },[pendingClaimDraft?.id])
  useEffect(()=>{
    if(!cx||!info||!view)return
    const onDemo=(event:Event)=>{
      const step=(event as CustomEvent<string>).detail
      if(step==='delivery'){if(view.patrol)cx.change({patrol:undefined});open('delivery')}
      else if(step==='relapse'){const idx=info.frames.findIndex(f=>f.phase==='after'&&f.step===3);cx.change({patrol:undefined,cell:'R16C11',...(idx>=0?{frame:idx}:{})});open('evidence')}
      else if(step==='claims'){if(view.patrol)cx.change({patrol:undefined});open('claims')}
    }
    if(window.history.state?.demoRelapse&&info.runId===patrolRun){
      window.history.replaceState({...window.history.state,demoRelapse:false},'')
      onDemo(new CustomEvent('jinsha-demo-step',{detail:'relapse'}))
    }
    window.addEventListener('jinsha-demo-step',onDemo)
    return ()=>window.removeEventListener('jinsha-demo-step',onDemo)
  },[cx,info?.frames,view?.patrol])
  function selectStage(next:Stage){
    if(view?.patrol)cx?.change({patrol:undefined})
    open(next)
  }
  function exportRows(scope:Context,label:string){
    if(!info)return
    void import('./RecoveryTable').then(({download,exportCells})=>{
      download(label+'-'+scope.visible.length+'格-'+info.runId.slice(0,10)+'.csv',exportCells(scope),'text/csv')
    })
  }
  const tourPanel=<section className="mt-tour" aria-label="三步导览">
    <div>
      {tour?<strong>三步读懂这份简报</strong>:<button type="button" onClick={()=>toggleTour(true)}>重看三步导览</button>}
      {onDemo&&<button type="button" onClick={onDemo}>三分钟演示</button>}
      {tour&&<button type="button" onClick={()=>toggleTour(false)}>跳过导览</button>}
    </div>
    {tour&&<ol>
      <li><button type="button" onClick={onOpenYears}><b>1　流域总览</b><span>在 20 站地图上找绿度变化</span></button></li>
      <li><button type="button" onClick={()=>selectStage('evidence')}><b>2　森林会审</b><span>回到林格，看首达后是否回落</span></button></li>
      <li><button type="button" onClick={onOpenData}><b>3　数据与复核</b><span>对照原始数据和模型误差</span></button></li>
    </ol>}
  </section>
  const stageNav=<nav className="mt-stages" aria-label="会审环节">
    <select id="mt-stage-select" aria-label="切换会审环节" value={panel} onChange={e=>selectStage(e.target.value as Stage)}>
      {stages.map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select>
    {stages.map(([id,label])=>{
      const Icon=stepInfo[id][0]
      return <button key={id} type="button" id={'mt-stage-'+id} aria-pressed={panel===id}
        onClick={()=>selectStage(id)}><Icon/>{label}</button>
    })}
  </nav>
  return <div className="meeting" id="mt-evidence" data-landing={landingMode||undefined}>
    {glossaryOpen&&<Suspense fallback={null}><GlossaryModal open onClose={()=>setGlossaryOpen(false)}/></Suspense>}
    <header className="mt-head">
      <div>
        <h2>森林会审</h2>
        {!landingMode&&cx&&info&&catalog&&total&&t&&<>
          <select aria-label="切换会审事件" disabled={!!pending||saving} value={info.runId} onChange={e=>{
            const target=catalog.primary.find(p=>p.runId===e.target.value)
            if(target&&window.confirm(info.name+' '+eventText(info.event)+' → '+target.name+' '+eventText(target)+'。保留已保存的会审和筛选，浏览器返回可恢复。未保存表单将关闭。')){
              cx.change({...meetingView(target.runId),patrol:undefined,cell:undefined,frame:undefined,zoom:undefined,panX:undefined,panY:undefined,review:undefined},true)
            }
          }}>
            {!catalog.primary.some(p=>p.runId===info.runId)&&<option value={info.runId}>{info.name} · {eventText(info.event)}</option>}
            {catalog.primary.map(p=><option key={p.runId} value={p.runId}>{p.name} · {eventText(p)}</option>)}
          </select>
          <div className="mt-context">
            <span>{total.judged} / {total.included} 个森林小格可判（{total.included-total.judged} 格缺测排除） · 数据截至 {studyWindow.to} 年</span>
            <button type="button" onClick={()=>setGlossaryOpen(true)}><BookOpen size={14}/> 术语表</button>
            <button data-return="mt-years" onClick={()=>cx.change({page:'years',trendStation:info.spec.area,trendYear:studyWindow.to,trendBase:studyWindow.from,
              trendScope:'station',trendMode:'difference',trendMetric:'ndvi',trendFilter:undefined},true)}>
              {windowLabel} 站点变化
            </button>
          </div>
        </>}
      </div>
      {(landingMode||!cx||!total||!t)?stageNav:<>
        <dl className="mt-stats">
          <div title="事件期间拥有足够有效观测的 463 m 森林小格数"><dt>可判林格</dt><dd>{total.judged}<small> / {total.included}</small></dd></div>
          <div title={info.spec.index+' 同季偏差连续两期 ≤ −'+info.spec.drop}><dt>持续下降批</dt><dd>{t.included}</dd></div>
          <div title={'随访期间连续两期偏差 ≥ −'+info.spec.tolerance}><dt>首次达线</dt><dd>{t.confirmed}<small> / {t.included}</small></dd></div>
          <div title="随访期因云雪质量掩膜缺测暂无法判定"><dt>缺测未定</dt><dd>{t.statuses.unknown}</dd></div>
        </dl>
        {navigation}
      </>}
    </header>
    {dataStatus?.error&&<div className="mt-alert mt-data-alert" role="alert">
      <div className="mt-row">
        <strong>{dataStatus.error.status===409?'版本不一致':dataStatus.error.status===403?'访问权限受限':'暂时无法读取'}</strong>
        <span>{dataStatus.error.message}</span>
      </div>
      <div className="mt-row">
        <button type="button" onClick={dataStatus.onRetry}>重新载入</button>
        <button type="button" onClick={dataStatus.onRetry}>重试</button>
        {dataStatus.reset&&<button type="button" onClick={dataStatus.reset}>恢复主试验</button>}
      </div>
    </div>}
    {!landingMode&&cx&&info&&batch&&t&&t.included>0&&panel==='evidence'&&<div className="mt-summary">
      <div className="mt-summary-intro">
        <strong>贴一句话，对照森林小格绿度证据核查有没有说过头</strong>
        <p>{info.name} 持续下降批共 {t.included} 个森林小格（约 463 m），其中 {outcomeText(batch.visible)}。</p>
      </div>
      <form className="mt-quick-check" onSubmit={e=>{
        e.preventDefault()
        startClaimsCheck(quickDraft.trim()||examples.basic[0].text,false)
      }}>
        <textarea aria-label="快速简报输入" rows={2} maxLength={600} value={quickDraft} onChange={e=>setQuickDraft(e.target.value)}
          placeholder="贴一句要核对的生态简报，例如：5格已经完全恢复，4格仍在退化。"/>
        <div className="mt-quick-actions">
          <button type="submit" className="rg-primary">立即核查</button>
          <button type="button" onClick={()=>{setQuickDraft(examples.basic[0].text)}}>填入示例句</button>
        </div>
      </form>
    </div>}
    {!landingMode&&cx&&view&&t&&t.included>0&&<div className="mt-toolbar">
      {stageNav}
      {panel==='claims'?<div className="mt-counts">
        <span className="mt-scope">整批 {t.included} 格 · 不受清单筛选影响</span>
        {pdfNotice&&<small className="mt-pdf-status" role="status">{pdfNotice}</small>}
        {showClaimReview&&<button type="button" disabled={!canExportPdf||pdfPending}
          title={!cx.rows.length?'正在载入事件资料…':'导出带文字层的 4–5 页会审简报 PDF'}
          onClick={()=>void handleExportPdf()}>
          <Download size={15}/> {pdfPending?'正在生成 PDF…':'导出 PDF'}
        </button>}
        <button type="button" onClick={()=>selectStage('evidence')}><Layers size={15}/> 查看林格地图</button>
      </div>:panel==='delivery'?<div className="mt-counts"><span>{pending||'会审记录只保存在本机，交接前请核对并脱敏。'}</span></div>:
        <div className="mt-counts">
          <button disabled={!visible.length} onClick={()=>exportRows(cx,'当前')}><Download/>导出清单</button>
          <select aria-label="筛选持续下降的林格" value={view.filter.status??'drop'}
            onChange={e=>cx.change({filter:{status:e.target.value as 'drop'|'confirmed'|'unknown'},cell:undefined})}>
            <option value="drop">本次复核 · {t.included} 格</option>
            <option value="confirmed">随访首达 · {t.confirmed} 格</option>
            <option value="unknown">未定 · {t.statuses.unknown} 格</option>
          </select>
          {selected&&<button type="button" className="mt-mobile-switch" onClick={()=>setMobileMap(!mobileMap)}>
            {mobileMap?'逐期读数':'林格地图'}
          </button>}
          {view.filter.search&&<button aria-label="清除格号筛选" onClick={()=>cx.change({filter:{...view.filter,search:undefined}})}>{view.filter.search}<X/></button>}
        </div>}
    </div>}
    {entryNotice&&<p role="status" className="mt-alert">{entryNotice}<button type="button" onClick={()=>setEntryNotice('')}>知道了</button></p>}
    {notice&&<p className="mt-alert" role="status">{notice}</p>}
    {cx&&total&&t&&!t.included?<section className="rg-empty rg-surface">
      <h3>{total.judged?'本次事件未检出持续下降林格':'本次事件缺少可判断持续下降的林格'}</h3>
      <p>{total.judged?total.judged+' 个可判林格中，无一符合连续两期偏差 ≤ −'+info!.spec.drop+' 的条件。':'当前样区的有效观测不足。'}
        未生成复核任务，不能据此判断森林没有受到影响。</p>
      <div className="mt-row">
        <button disabled={!total.included} onClick={()=>exportRows(scoped(cx,{}),'全事件')}>导出全事件 {total.included} 格</button>
      </div>
    </section>:<>
      {landingMode&&<section className="mt-landing rg-surface" aria-label="简报核查入口">
        <div className="mt-landing-head">
          <div className="mt-kicker"><strong>AI 简报核查</strong><button type="button" onClick={()=>setGlossaryOpen(true)}><BookOpen size={15}/> 口径与边界</button></div>
          <p className="mt-landing-prop">贴一段生态简报，查出哪句话缺少证据</p>
          <p className="mt-landing-meta">{landingMeta}</p>
        </div>
        <form className="mt-landing-form" onSubmit={e=>{
          e.preventDefault()
          startClaimsCheck(landingDraft)
        }}>
          <textarea aria-label="待审原文" rows={4} maxLength={600} value={landingDraft} onChange={e=>{setPendingStaticAction(null);setLandingDraft(e.target.value)}}
            onKeyDown={e=>{
              if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){
                e.preventDefault()
                startClaimsCheck(landingDraft)
              }
            }}
            placeholder="贴一段脱敏生态简报，或点击下方示例直接核查…"/>
          {piiHint(landingDraft)&&<small role="alert">{piiHint(landingDraft)}</small>}
          <div className="mt-landing-actions">
            {isAiConfigured()?<label className="mt-cloud"><input type="checkbox" checked={entryCloud} onChange={e=>{setEntryCloud(e.target.checked);setPendingStaticAction(null)}}/>
              智能核查 <span>{entryCloud?'向智谱发送脱敏原句与公开证据':'默认本地核查，断网可用'}</span></label>:<span className="mt-cloud">本地核查 · 断网可用</span>}
            <span className="mt-landing-counter">{landingDraft.length} / 600 字</span>
            <span className="mt-shortcut-hint" aria-hidden="true"><kbd className="obs-kbd">Ctrl</kbd><span>+</span><kbd className="obs-kbd">Enter</kbd><span>快速核查</span></span>
            <button type="submit" className="rg-primary">逐句核查</button>
          </div>
        </form>
        {pendingStaticAction&&<p className="mt-landing-pending" role="status">已暂存待审原文，资料载入后将自动核查。</p>}
        <div className="mt-example-tabs" role="group" aria-label="切换构造示例">
          <button type="button" aria-pressed={!prose} onClick={()=>setProse(false)}>常见错误</button>
          <button type="button" aria-pressed={prose} onClick={()=>setProse(true)}>政务与口语</button>
          <span>选择示例直接核查，结果可生成三种文稿</span>
        </div>
        <div className="mt-landing-samples" role="group" aria-label="示例简报">
          {sampleList.map(s=><button key={s.label} type="button" aria-label={s.label} onClick={()=>startClaimsCheck(s.text)}>
            <strong>{s.label}</strong><span className="mt-sample-preview" aria-hidden="true">{s.text}</span>
          </button>)}
        </div>
        {tourPanel}
        <details className="mt-decade-strip">
          <summary>2015—2025 年流域变化摘要</summary>
          <div className="mt-decade-cards">
            <article><small>20 站平均绿度 NDVI</small><b>0.541 → 0.536</b><span>站点等权，覆盖 27 个子流域中的 7 个</span></article>
            <article><small>三期遥感生态指数 RSEI</small><b>0.501 → 0.538 → 0.500</b><span>仅比较三期均有效的区域，占流域 75.0%</span></article>
            <article><small>石鼓南侧主试验</small><b>9 格持续降绿</b><span>5 格首次达线，4 格随访缺测未定</span></article>
          </div>
          <button type="button" className="mt-decade-link" onClick={onOpenYears}>查看 20 站历年地图 →</button>
        </details>
      </section>}
      {panel==='evidence'&&!hasBatch&&!dataStatus?.error&&<section className="rg-surface mt-evidence-loading" role="status">
        <p>正在载入林格地图与逐期绿度读数…</p>
      </section>}
      {state&&current&&batch&&cited&&<>
        <div hidden={panel!=='evidence'} className="mt-observations">
          {panel==='evidence'&&<Suspense fallback={<section className="rg-surface mt-evidence-loading" role="status"><p>正在载入林格地图与逐期绿度读数…</p></section>}>
            <MeetingEvidence mobileMap={mobileMap} cx={current} batch={batch} ledger={state.ledger} edit={()=>open('claims')}/>
          </Suspense>}
        </div>
        {handoffStarted&&<div hidden={panel!=='delivery'} className="mt-handoff">
          <Suspense fallback={<p>正在载入复核任务…</p>}>
            <Delivery cx={batch} state={state} update={update} pending={pending}
              resume={()=>{if(pendingClaim||checking)open('claims');else if(unsavedCell){focus(unsavedCell);document.getElementById('mt-ledger')?.scrollIntoView()}}}
              locked={saving||!!notice||!!pending} viewingFilter={view?.filter}/>
            <div id="mt-ledger"><ReviewLedger key={state.revision} cx={{...batch,choose:id=>focus(id)}} state={state.ledger}
              onPending={setUnsavedCell} disabled={!!state.issued} onChange={ledger=>update({...state,ledger})}/></div>
          </Suspense>
        </div>}
        {showClaimReview&&<div id="mt-work" hidden={panel!=='claims'}>
          <small role="status">{pending||(notice?'未同步':saving?'保存中…':'会审记录保存在当前浏览器，换设备或清缓存会丢，留档请导出 PDF')}</small>
          <Suspense fallback={<p>正在打开简报核查…</p>}>
            <fieldset disabled={!!state.issued}><ClaimReview issued={!!state.issued} onChecking={setChecking} cx={cited} state={state.claims} onPending={setPendingClaim}
              revisionLocked={saving||!!notice||!!pending} onChange={claims=>update({...state,claims})}
              onRevise={claims=>update({...state,revision:state.revision+1,claims},true)}
              pendingDraft={quickPending??pendingClaimDraft} onConsumeDraft={accepted=>{
                if(quickPending){setQuickPending(null);if(accepted){setLandingDraft('');setQuickDraft('')}}
                else onConsumeClaimDraft?.()
              }}
              onExportPdf={canExportPdf?()=>void handleExportPdf():undefined} pdfPending={pdfPending}/></fieldset>
          </Suspense>
          {tourPanel}
        </div>}
      </>}
    </>}
  </div>
}
function tIncluded(count:number){return count>0}
