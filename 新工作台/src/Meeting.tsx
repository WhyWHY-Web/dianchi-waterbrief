import {lazy,Suspense,useEffect,useRef,useState,type ComponentProps,type ComponentType,type ReactNode} from 'react'
import {BookOpen,ChevronLeft,ChevronRight,ClipboardCheck,Download,FilePenLine,Layers,Pause,Play,X} from 'lucide-react'
import {root,useRecovery,type Context,type JobError} from './recovery-data.ts'
import {meetingView,patrolRun} from './recovery-view.ts'
import {studyWindow,windowLabel} from '../server/study-window.ts'
import {outcomeText} from '../server/brief-facts.ts'
import {canReplace,readBatch,scoped,startMeeting,storeBatch,type MeetingState} from './meeting-storage.ts'
import {demoClaimState,isDemoClaims,PUBLIC_DEMO_DRAFT} from './demo-seed.ts'
import {H03_DEMO_SENTENCE} from './ai-demo-replay.ts'
import {checkClaims,initialClaims,rulesOnly} from './claim-review.ts'
import type {AiConflictSummary} from './review-snapshot.ts'
import {nearbyAsset,nearbyPackages} from './nearby-assets.ts'
import {briefExamples,type PendingDraft} from './brief-examples.ts'
import {isAiConfigured} from './ai-config.ts'
import {piiHint} from './pii.ts'
import {demoDraft} from './claim-state.ts'
import {summarizeBatchGaps,summarizeFrameGaps} from './lake-gaps.ts'
import './meeting.css'


import type {RemoteFocusTarget} from './MonitoringOverview.tsx'
const DianchiOverviewPreview=lazy(()=>import('./DianchiOverviewPreview.tsx'))
const ReviewSheetModal=lazy(()=>import('./ReviewSheetModal.tsx'))
const ReviewLedger=lazy(()=>import('./ReviewLedger'))
const Delivery=lazy(()=>import('./MeetingDelivery'))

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
    const isPublic=typeof document!=='undefined'&&document.documentElement.dataset.jinshaMode==='public'
    readBatch(key).then(async saved=>{
      if(!active)return
      if(saved)(await import('./meeting-state.ts')).validateState(batch,saved.state,true)
      if(!active)return
      queue.current=Promise.resolve(saved?.token)
      const demoWanted=typeof location!=='undefined'&&new URLSearchParams(location.search).get('demo')==='1'
      set(saved?.state??startMeeting(batch,demoWanted))
    }).catch(()=>{
      if(!active)return
      stopped.current=true
      warn('未能验证浏览器原有记录，已暂停写入。当前操作仅在本页有效，请下载副本。')
      set(startMeeting(batch,false))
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

export type MeetingDataStatus={loading:boolean;error?:JobError;onRetry:()=>void;reset?:()=>void}
export type MeetingProps={
  cx?:Context;dataStatus?:MeetingDataStatus;navigation:ReactNode
  onUnsaved:(message:string)=>void;onOpenYears?:()=>void;onOpenData?:()=>void;onDemo?:()=>void
  pendingClaimDraft?:PendingDraft|null;onConsumeClaimDraft?:()=>void
}

import type {Catalog,RunInfo,ResultCell} from '../server/recovery-types.ts'
export type LakeCell=ResultCell & {high?:number|null;low?:number|null;rebound?:number|null;coverage?:number[];sector?:string;ndvi?:(number|null)[];mndwi?:(number|null)[]}
export type LakeInfo=RunInfo & {sample?:boolean;ruleVersion?:string}
export function useLake(area='dianchi'){
  const [rev,reload]=useState(0)
  const catalog=useRecovery<Catalog>('/api/recovery/catalog?area=dianchi',undefined,rev)
  const meta=catalog.value?.areas.find(a=>a.area===area)
  const id=meta?.defaultRun
  const batch=useRecovery<{info:LakeInfo;cells:LakeCell[]}>(id?root(id)+'/export':null,id,rev)
  const info=batch.value?.info
  const rows=batch.value?.cells
  const valid=meta&&info&&rows&&info.runId===id&&info.spec.version===meta.version&&info.spec.area===area&&
    rows.length===info.totals.included&&rows.length>0
  return {catalog:catalog.value,info:valid?info:undefined,rows:valid?rows:undefined,
    error:!!(catalog.error||batch.error||catalog.value&&!meta||batch.value&&!valid),retry:()=>reload(n=>n+1)}
}
export function LakeWorkspace({lake,delivery,inspectTick,pasteTick,aiDemoTick,assistantDraft,focusTarget,onOpenDelivery,onOpen3DCell,onOpenRemotePixel,onOpenReversal,onOpenSources,onUnsaved,review}:{lake:ReturnType<typeof useLake>;delivery:boolean;inspectTick?:number;pasteTick?:number;aiDemoTick?:number;assistantDraft?:{id:number;text:string}|null;focusTarget?:{cell:string;frame:number;tick:number}|null;onOpenDelivery?:()=>void;onOpen3DCell?:(cell:string,frame:number)=>void;onOpenRemotePixel?:(target:Omit<RemoteFocusTarget,'tick'>)=>void;onOpenReversal?:()=>void;onOpenSources?:()=>void;onUnsaved:(s:string)=>void;review:()=>void}){
  const {info,rows,catalog}=lake
  const [cell,select]=useState('')
  const [date,seek]=useState<number>()
  useEffect(()=>{
    if(!focusTarget)return
    select(focusTarget.cell)
    seek(focusTarget.frame)
  },[focusTarget?.tick])
  if(!info||!rows||!catalog){
    if(delivery)return <section className="dc-paper" style={{minHeight:'680px'}}><h2>草海与外海北岸</h2>{lake.error?<p>滇池格网尚未就绪，暂不能审稿。<button type="button" onClick={lake.retry}>重新读取</button></p>:'正在读取格网和观测日期…'}</section>
    return <section className="claim-review dc-home-editor" style={{minHeight:'680px'}} aria-label="简报核查">
      <div className="dc-home-copy">
        <h1 id="claim-review-title" className="dc-home-title" tabIndex={-1}>这句话，能写进简报吗？</h1>
        <p className="dc-home-sub">核对滇池水华简报的数字、地点和月份，找到能支持原句的证据。</p>
      </div>
      <p role="status" className="dc-home-status">{lake.error?<>滇池格网尚未就绪，暂不能审稿。<button type="button" onClick={lake.retry}>重新读取</button></>:'正在读取格网和观测日期…'}</p>
    </section>
  }
  const selected=rows.find(c=>c.id===cell)??rows[0]
  const frame=Math.min(date??info.frames.length-1,info.frames.length-1)
  const cx:Context={info,catalog,rows,visible:rows,selected,frame,selection:info.runId+'?',totals:info.totals,
    view:{...meetingView(info.runId),filter:{},cell:selected.id,frame},choose:select,retry:lake.retry,switchRun:lake.retry,
    change:patch=>{
      if(patch.cell)select(patch.cell)
      if(patch.frame!=null)seek(patch.frame)
      if(patch.cell&&patch.frame!=null)requestAnimationFrame(()=>{
        document.querySelector('.dc-grid')?.scrollIntoView({block:'start'})
      })
    }}
  return <Meeting key={info.runId} cx={cx} navigation={null} onUnsaved={onUnsaved} delivery={delivery} inspectTick={inspectTick} pasteTick={pasteTick} aiDemoTick={aiDemoTick} assistantDraft={assistantDraft} onOpenDelivery={onOpenDelivery} onOpen3DCell={onOpen3DCell} onOpenRemotePixel={onOpenRemotePixel} onOpenReversal={onOpenReversal} onOpenSources={onOpenSources} onOpenData={review}/>
}

type GeoLayer={features:{geometry:{type:string;coordinates:unknown};properties?:Record<string,unknown>}[]}
function faiFill(t:number){
  const u=Math.max(0,Math.min(1,t))
  if(u<0.45){const k=u/0.45;return `rgb(${Math.round(21+k*19)},${Math.round(78+k*75)},${Math.round(82+k*58)})`}
  if(u<0.78){const k=(u-0.45)/0.33;return `rgb(${Math.round(40+k*16)},${Math.round(153+k*64)},${Math.round(140+k*44)})`}
  const k=(u-0.78)/0.22
  return `rgb(${Math.round(56+k*184)},${Math.round(217-k*54)},${Math.round(184-k*109)})`
}
function ringPath(ring:[number,number][],x:(v:number)=>number,y:(v:number)=>number){
  return ring.map((pt,i)=>(i?'L':'M')+x(pt[0]).toFixed(1)+','+y(pt[1]).toFixed(1)).join('')+'Z'
}
export default function Meeting({cx,onUnsaved,delivery,inspectTick,pasteTick,aiDemoTick,assistantDraft,onOpenDelivery,onOpen3DCell,onOpenRemotePixel,onOpenReversal,onOpenSources,onOpenData}:MeetingProps & {delivery?:boolean;inspectTick?:number;pasteTick?:number;aiDemoTick?:number;assistantDraft?:{id:number;text:string}|null;onOpenDelivery?:()=>void;onOpen3DCell?:(cell:string,frame:number)=>void;onOpenRemotePixel?:(target:Omit<RemoteFocusTarget,'tick'>)=>void;onOpenReversal?:()=>void;onOpenSources?:()=>void}){
  const {state,update,notice,saving}=useMeeting(cx)
  const [checking,check]=useState(false),[pending,flag]=useState(''),[task,mark]=useState<string>()
  const [busy,wait]=useState(false),[message,note]=useState('')
  const [playing,setPlaying]=useState(false)
  const [showSatBg,setShowSatBg]=useState(true)
  const [mapInView,setMapInView]=useState(false)
  const [deliverySheetOpen,setDeliverySheetOpen]=useState(false)
  const mapFrameRef=useRef<HTMLDivElement|null>(null)
  useEffect(()=>{
    const el=mapFrameRef.current
    if(!el||mapInView)return
    if(typeof IntersectionObserver==='undefined'){setMapInView(true);return}
    const io=new IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting)){setMapInView(true);io.disconnect()}
    },{rootMargin:'80px'})
    io.observe(el)
    return ()=>io.disconnect()
  },[mapInView,delivery])
  const [geo,setGeo]=useState<{basin:GeoLayer|null;rivers:GeoLayer|null}>({basin:null,rivers:null})
  const handledAiTick=useRef(0)
  const handledAssistantDraft=useRef(0)
  const [aiConfirmTrigger,setAiConfirmTrigger]=useState(0)
  const [aiConflicts,setAiConflicts]=useState<AiConflictSummary[]>([])
  const warning=pending||(checking?'核查仍在进行':task?'台账尚未保存':saving?'正在保存':notice)
  useEffect(()=>{onUnsaved(warning);return ()=>onUnsaved('')},[warning,onUnsaved])
  function activateAiDemo(){
    if(!cx||!state||state.issued||delivery)return
    const nextClaims={
      ...initialClaims(cx),
      version:state.claims.version+1,
      draft:H03_DEMO_SENTENCE,
      checkedAt:new Date().toISOString(),
      rows:checkClaims(cx,H03_DEMO_SENTENCE),
      attempts:[],
      meta:{...rulesOnly,notice:''},
    }
    void update({...state,claims:nextClaims})
    setAiConfirmTrigger(t=>t+1)
    requestAnimationFrame(()=>{
      document.getElementById('claim-review-panel')?.scrollIntoView({behavior:'smooth',block:'start'})
      document.getElementById('claim-review-title')?.focus({preventScroll:true})
    })
  }
  useEffect(()=>{
    if(!aiDemoTick||handledAiTick.current===aiDemoTick||delivery||!cx||!state)return
    handledAiTick.current=aiDemoTick
    activateAiDemo()
  },[aiDemoTick,delivery,Boolean(cx),Boolean(state)])
  useEffect(()=>{
    if(!assistantDraft?.id||handledAssistantDraft.current===assistantDraft.id||delivery||!cx||!state||state.issued)return
    handledAssistantDraft.current=assistantDraft.id
    const nextClaims={
      ...initialClaims(cx),
      version:state.claims.version+1,
      draft:assistantDraft.text.slice(0,600),
      checkedAt:new Date().toISOString(),
      rows:checkClaims(cx,assistantDraft.text.slice(0,600)),
      attempts:[],
      meta:{...rulesOnly,notice:''},
    }
    void update({...state,claims:nextClaims})
    requestAnimationFrame(()=>{
      document.getElementById('claim-review-panel')?.scrollIntoView({behavior:'smooth',block:'start'})
      document.getElementById('claim-review-title')?.focus({preventScroll:true})
    })
  },[assistantDraft?.id,delivery,Boolean(cx),Boolean(state)])
  useEffect(()=>{
    if(!inspectTick||delivery||!cx||!state)return
    if(!state.claims.rows.length&&typeof document!=='undefined'&&document.documentElement.dataset.jinshaMode==='public'){
      void update({...state,claims:demoClaimState(cx)})
    }
    requestAnimationFrame(()=>{
      document.getElementById('claim-review-panel')?.scrollIntoView({behavior:'smooth',block:'start'})
      document.getElementById('claim-review-title')?.focus({preventScroll:true})
    })
  },[inspectTick])
  useEffect(()=>{
    if(!pasteTick||delivery||!cx||!state)return
    requestAnimationFrame(()=>{
      document.getElementById('claim-review-panel')?.scrollIntoView({behavior:'smooth',block:'start'})
      const box=document.querySelector<HTMLTextAreaElement>('#claim-review-panel textarea[aria-label="待审原文"]')
      box?.focus({preventScroll:true})
    })
  },[pasteTick])
  useEffect(()=>{
    if(delivery)return
    const stop=new AbortController()
    Promise.all([
      fetch('/api/layers/basin',{signal:stop.signal}).then(r=>r.ok?r.json():null).catch(()=>null),
      fetch('/api/layers/river-network',{signal:stop.signal}).then(r=>r.ok?r.json():null).catch(()=>null),
    ]).then(([basin,rivers])=>{if(!stop.signal.aborted)setGeo({basin,rivers})})
    return ()=>stop.abort()
  },[delivery])
  const frameCount=cx?.info.frames.length??0
  const currentFrame=cx?.frame??0
  useEffect(()=>{
    if(!playing||delivery||!cx||frameCount<2)return
    const timer=window.setInterval(()=>cx.change({frame:(currentFrame+1)%frameCount}),420)
    return ()=>window.clearInterval(timer)
  },[playing,delivery,frameCount,currentFrame,cx])
  if(!cx||!state){
    if(delivery)return <section className="dc-paper" style={{minHeight:'680px'}}><p role="status">正在恢复会审记录…</p></section>
    return <section className="claim-review dc-home-editor" style={{minHeight:'680px'}} aria-label="简报核查">
      <div className="dc-home-copy">
        <h1 id="claim-review-title" className="dc-home-title" tabIndex={-1}>这句话，能写进简报吗？</h1>
        <p className="dc-home-sub">核对滇池水华简报的数字、地点和月份，找到能支持原句的证据。</p>
      </div>
      <p role="status" className="dc-home-status">正在恢复会审记录…</p>
    </section>
  }
  const {info,frame,visible}=cx
  const current=cx.selected as LakeCell
  const valid=visible.filter(c=>c.level[frame]!=null)
  const values=valid.map(c=>c.level[frame]!)
  const min=Math.min(...values),max=Math.max(...values)
  const x=(lon:number)=>(lon-currentOrigin[0])*10000
  const y=(lat:number)=>(currentOrigin[1]-lat)*11000
  const currentOrigin=[Math.min(...visible.map(c=>c.lon)),Math.max(...visible.map(c=>c.lat))]
  const width=Math.max(...visible.map(c=>x(c.lon)))+70,height=Math.max(...visible.map(c=>y(c.lat)))+70
  const locked=!!warning||busy
  const basinPaths=(geo.basin?.features??[]).flatMap(f=>{
    if(f.geometry.type==='Polygon')return [(f.geometry.coordinates as [number,number][][]).map(r=>ringPath(r,x,y)).join(' ')]
    if(f.geometry.type==='MultiPolygon')return (f.geometry.coordinates as [number,number][][][]).map(poly=>poly.map(r=>ringPath(r,x,y)).join(' '))
    return []
  })
  const riverPaths=(geo.rivers?.features??[]).flatMap(f=>{
    if(f.geometry.type==='LineString'){const pts=f.geometry.coordinates as [number,number][];return [pts.map((p,i)=>(i?'L':'M')+x(p[0]).toFixed(1)+','+y(p[1]).toFixed(1)).join('')]}
    if(f.geometry.type==='MultiLineString'){return (f.geometry.coordinates as [number,number][][]).map(pts=>pts.map((p,i)=>(i?'L':'M')+x(p[0]).toFixed(1)+','+y(p[1]).toFixed(1)).join(''))}
    return []
  })
  async function pdf(){
    if(!cx||!state)return
    wait(true);note('')
    try{
      const {exportLake}=await import('./meeting-pdf')
      await exportLake(cx,state,false,undefined,false,aiConflicts)
      note('已下载一页会审简报。')
    }catch{note('简报未能导出，请检查字体与资料包。')}finally{wait(false)}
  }
  const batchGaps=summarizeBatchGaps(visible,info.frames)
  const frameGaps=summarizeFrameGaps(visible,frame)
  const statusLabel=(s?:string)=>s==='recurrent'?'首达后反弹':s==='confirmed'?'首次消退达线':s==='insufficient'?'有效月不足':'一般观测'
  const satPackages=nearbyPackages.filter(p=>p.id==='caohai'||p.id==='haigeng')
  const placeLabels=[
    {name:'草海',lon:102.646,lat:24.994},
    {name:'海埂大坝',lon:102.658,lat:24.962},
    {name:'西山',lon:102.634,lat:24.969},
    {name:'盘龙江口',lon:102.681,lat:24.965},
    {name:'外海北岸',lon:102.665,lat:24.941},
  ]
  const isPublicMode=typeof document!=='undefined'&&document.documentElement.dataset.jinshaMode==='public'
  const demoActive=isDemoClaims(state.claims)||state.claims.draft===PUBLIC_DEMO_DRAFT
  const hasCheckedRows=state.claims.rows.length>0
  return <div className="meeting">
    {warning&&<p role="status">{warning}</p>}
    <Suspense fallback={<div className="dc-paper" style={{minHeight:'680px'}}><p role="status">正在加载会审工具…</p></div>}>
    {delivery?<>
      <section className="dc-paper dc-sheet-entry" aria-label="一页核查单入口">
        <div className="dc-row">
          <div>
            <h3>一页核查单（改前原句 · 复查稿 · 出处与签发状态）</h3>
            <small>{state.claims.rows.length?`当前草稿共 ${state.claims.rows.length} 条核查片段 · 第 ${state.claims.version} 版 · ${state.issued?`已签发 ${state.issued.slice(0,10)}`:'未签发（仅内部核对）'}`:'尚未在简报核查中执行核对，可先返回核查一句简报。'}</small>
          </div>
          <div className="dc-row" style={{gap:8}}>
            {state.claims.rows.length>0&&<button type="button" className="claim-action" onClick={()=>setDeliverySheetOpen(true)}>打开一页核查单</button>}
            <button type="button" onClick={()=>onOpenData?.()}>返回简报核查</button>
          </div>
        </div>
      </section>
      {deliverySheetOpen&&<ReviewSheetModal open={deliverySheetOpen} onClose={()=>setDeliverySheetOpen(false)} runName={info.name}
        periodLabel={`${info.event.start} 至 ${info.event.end}`} version={state.claims.version}
        reviewer={state.claims.reviewer||state.signer} rows={state.claims.rows} aiConflicts={aiConflicts} issued={state.issued}/>}
      <Delivery cx={cx} state={state} update={update} pending={warning} resume={()=>onOpenData?.()} locked={locked}/>
      {state.ledger.tasks.length>0&&<ReviewLedger cx={cx} state={state.ledger} onPending={mark} disabled={!!state.issued} onChange={ledger=>update({...state,ledger})}/>}</>:
      <>
        <div className={hasCheckedRows?'dc-result-wrap':'dc-home-split'}>
          <div><fieldset disabled={!!state.issued}><ClaimReview cx={cx} state={state.claims} issued={!!state.issued} onChecking={check} onPending={flag}
            revisionLocked={locked} isPublicMode={isPublicMode} isDemo={demoActive}
            aiConfirmTrigger={aiConfirmTrigger} onInspectAiDemo={activateAiDemo} onOpen3DCell={onOpen3DCell} onOpenRemotePixel={onOpenRemotePixel}
            onOpenReversal={onOpenReversal} onOpenSources={onOpenSources}
            onResetDemo={()=>update({...state,claims:demoClaimState(cx)})}
            onStartBlank={()=>update({...state,claims:{...state.claims,version:state.claims.version+1,draft:'',checkedAt:'',rows:[],attempts:[],meta:{...state.claims.meta,notice:''}}})}
            onOpenDelivery={onOpenDelivery}
            onChange={claims=>update({...state,claims})} onRevise={claims=>update({...state,revision:state.revision+1,claims},true)}
            onAiConflictsChange={setAiConflicts}
            onExportPdf={locked?undefined:pdf} pdfPending={busy}/></fieldset>
            {message&&<p role="status">{message}</p>}</div>
          {!hasCheckedRows&&<div className="dc-home-map-col">
            <DianchiOverviewPreview cells={visible} highlightedCellId={current?.id} onOpen3D={()=>onOpen3DCell?.(current?.id??'R12C04',frame)}/>
          </div>}
        </div>
        <details className="dc-grid-details">
          <summary>草海与外海北岸 · 250 m 格网实测对照（{visible.length} 格 × {info.frames.length} 月）</summary>
        <section className="dc-paper dc-grid" style={{border:0,padding:0,background:'transparent',boxShadow:'none'}}>
          <div className="dc-row"><h2>草海与外海北岸</h2><select aria-label="观测月份" value={frame} onChange={e=>{setPlaying(false);cx.change({frame:+e.target.value})}}>{info.frames.map((p,i)=><option key={p.start} value={i}>{p.start.slice(0,7)}</option>)}</select></div>
          <div className="dc-caliber-strip" aria-label="本批数据口径">
            <strong>{visible.length} 格</strong>
            <span>· {info.frames.length} 月{batchGaps.firstValidMonth?`（首个有效月 ${batchGaps.firstValidMonth}）`:''}</span>
            <span>· {batchGaps.validSlots.toLocaleString('en-US')} 有效 / {batchGaps.missingSlots.toLocaleString('en-US')} 缺测</span>
            <span>· 缺测不插值</span>
          </div>
          <p>当月 250 m 格网 · {frameGaps.validCount} 格有效读数 · {frameGaps.summaryText}</p>
          <div ref={mapFrameRef} className="dc-map-frame">
            <div className="dc-map-overlay-bar">
              <span className="dc-map-compass">N 北 · 卫星配准底图</span>
              <button type="button" className="dc-map-toggle" aria-pressed={showSatBg} onClick={()=>{setMapInView(true);setShowSatBg(v=>!v)}}>
                {showSatBg?'隐藏卫星底图':'显示卫星底图'}
              </button>
            </div>
            <svg className="dc-map" viewBox={`-110 -50 ${width+150} ${height+30}`} aria-label="表层漂浮藻类指数空间分布">
              <defs>
                <pattern id="missing" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0 8L8 0" stroke="#456b75" strokeWidth="1.5"/></pattern>
                <clipPath id="dc-map-clip"><rect x="-110" y="-50" width={width+150} height={height+30}/></clipPath>
              </defs>
              <g clipPath="url(#dc-map-clip)">
                <rect x="-110" y="-50" width={width+150} height={height+30} fill="#0b171f"/>
                {showSatBg&&mapInView&&<>
                  {satPackages.map(pkg=>{
                    const [pw,ps,pe,pn]=pkg.imagery.bounds
                    return <image key={pkg.id} href={nearbyAsset(pkg.imagery.file)} x={x(pw)} y={y(pn)} width={x(pe)-x(pw)} height={y(ps)-y(pn)} preserveAspectRatio="none" opacity={0.9}/>
                  })}
                  <rect x="-110" y="-50" width={width+150} height={height+30} fill="rgba(7,14,19,0.22)"/>
                </>}
                {basinPaths.map((d,i)=><path key={'b'+i} d={d} fill="rgba(56,217,184,0.05)" stroke="rgba(164,239,223,0.45)" strokeWidth="2.2" vectorEffect="non-scaling-stroke"/>)}
                {riverPaths.map((d,i)=><path key={'r'+i} d={d} fill="none" stroke="rgba(96,184,234,0.68)" strokeWidth="1.8" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>)}
                {visible.map(c=>{
                  const v=c.level[frame]
                  return <polygon key={c.id} points={c.polygon.map(([lon,lat])=>x(lon)+','+y(lat)).join(' ')}
                    fill={v==null?'url(#missing)':faiFill((v-min)/(max-min||1))}
                    fillOpacity={showSatBg?(v==null?0.64:0.72):(v==null?0.78:0.9)}
                    stroke={c===current?'#fbbf24':'rgba(8,16,21,0.72)'} strokeWidth={c===current?4.5:0.9} onClick={()=>cx.choose(c.id)}>
                    <title>{c.id} · {v?.toFixed(5)??'缺测'}</title></polygon>})}
                {placeLabels.map(lbl=><text key={lbl.name} x={x(lbl.lon)} y={y(lbl.lat)} textAnchor="middle" fill="#eef5f4" stroke="rgba(7,14,19,0.92)" strokeWidth="4.5" paintOrder="stroke" fontSize="19" fontWeight="600" style={{pointerEvents:'none'}}>{lbl.name}</text>)}
              </g>
            </svg>
            <div className="dc-map-scale" aria-hidden="true"><i/><span>约 1 km</span></div>
          </div>
          <div className="dc-ramp"><span>{values.length?min.toFixed(4):'—'}</span><div className="dc-ramp-bar" aria-hidden="true"/><span>{values.length?max.toFixed(4):'—'}</span><span>斜纹为缺测</span></div>
          <div className="dc-cell-card">
            <select aria-label="格网编号" value={current.id} onChange={e=>cx.choose(e.target.value)}>{visible.map(c=><option key={c.id}>{c.id}</option>)}</select>
            <div><strong>FAI {current.level[frame]?.toFixed(5)??'缺测'}</strong><small style={{margin:0}}> · 有效面积 {current.coverage?.[frame]!=null?(current.coverage[frame]*100).toFixed(1)+'%':'缺测'} · {statusLabel(current.status)}</small></div>
          </div>
          <div className="dc-timeline-compact">
            <div className="dc-timeline-controls">
              <button type="button" aria-label={playing?'暂停月度播放':'播放月度演变'} onClick={()=>setPlaying(p=>!p)}>{playing?<Pause size={13}/>:<Play size={13}/>}{playing?'暂停':'回放'}</button>
              <button type="button" aria-label="上一期" onClick={()=>{setPlaying(false);cx.change({frame:Math.max(0,frame-1)})}}><ChevronLeft size={14}/></button>
              <input type="range" min={0} max={info.frames.length-1} value={frame} aria-label="观测月份滑块" onChange={e=>{setPlaying(false);cx.change({frame:+e.target.value})}}/>
              <button type="button" aria-label="下一期" onClick={()=>{setPlaying(false);cx.change({frame:Math.min(info.frames.length-1,frame+1)})}}><ChevronRight size={14}/></button>
              <strong>{info.frames[frame]?.start.slice(0,7)}</strong>
            </div>
            <details className="dc-timeline-full">
              <summary>展开 132 个月完整序列条（按需查看单格缺测分布）</summary>
              <div className="dc-strip" style={{marginTop:6}}>{info.frames.map((p,i)=><button key={p.start} title={p.start+' '+(current.level[i]?.toFixed(5)??'缺测')} aria-label={p.start} aria-pressed={i===frame} data-gap={current.level[i]==null} onClick={()=>{setPlaying(false);cx.change({frame:i})}}/>)}</div>
            </details>
          </div>
          <p>{info.event.start} 至 {info.event.end} · {(info as LakeInfo).sample?'联调样例，未校准水华阈值。':'研究性观测。'}FAI 不能判定水质类别。</p>
        </section>
        </details>
      </>}
    </Suspense>
  </div>
}
