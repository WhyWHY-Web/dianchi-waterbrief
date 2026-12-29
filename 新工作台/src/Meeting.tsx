import {lazy,Suspense,useEffect,useRef,useState,type ComponentProps,type ComponentType,type ReactNode} from 'react'
import {BookOpen,ChevronLeft,ChevronRight,ClipboardCheck,Download,FilePenLine,Layers,Pause,Play,X} from 'lucide-react'
import {root,useRecovery,type Context,type JobError} from './recovery-data.ts'
import {meetingView,patrolRun} from './recovery-view.ts'
import {studyWindow,windowLabel} from '../server/study-window.ts'
import {outcomeText} from '../server/brief-facts.ts'
import {canReplace,readBatch,scoped,startMeeting,storeBatch,type MeetingState} from './meeting-storage.ts'
import {briefExamples,type PendingDraft} from './brief-examples.ts'
import {isAiConfigured} from './ai-client.ts'
import {piiHint} from './pii.ts'
import {demoDraft} from './claim-state.ts'
import './meeting.css'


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
export function LakeWorkspace({lake,delivery,onUnsaved,review}:{lake:ReturnType<typeof useLake>;delivery:boolean;onUnsaved:(s:string)=>void;review:()=>void}){
  const {info,rows,catalog}=lake
  const [cell,select]=useState('')
  const [date,seek]=useState<number>()
  if(!info||!rows||!catalog)return <section className="dc-paper"><h2>草海与外海北岸</h2>{lake.error?<p>滇池格网尚未就绪，暂不能审稿。<button onClick={lake.retry}>重新读取</button></p>:'正在读取格网和观测日期…'}</section>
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
  return <Meeting key={info.runId} cx={cx} navigation={null} onUnsaved={onUnsaved} delivery={delivery} onOpenData={review}/>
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
export default function Meeting({cx,onUnsaved,delivery,onOpenData}:MeetingProps & {delivery?:boolean}){
  const {state,update,notice,saving}=useMeeting(cx)
  const [checking,check]=useState(false),[pending,flag]=useState(''),[task,mark]=useState<string>()
  const [busy,wait]=useState(false),[message,note]=useState('')
  const [playing,setPlaying]=useState(false)
  const [geo,setGeo]=useState<{basin:GeoLayer|null;rivers:GeoLayer|null}>({basin:null,rivers:null})
  const warning=pending||(checking?'核查仍在进行':task?'台账尚未保存':saving?'正在保存':notice)
  useEffect(()=>{onUnsaved(warning);return ()=>onUnsaved('')},[warning,onUnsaved])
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
  if(!cx||!state)return <p>正在恢复会审记录…</p>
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
      await exportLake(cx,state)
      note('已下载一页会审简报。')
    }catch{note('简报未能导出，请检查字体与资料包。')}finally{wait(false)}
  }
  const confirmedCount=visible.filter(c=>c.status==='confirmed').length
  const recurrentCount=visible.filter(c=>c.status==='recurrent').length
  const statusLabel=(s?:string)=>s==='recurrent'?'首达后反弹':s==='confirmed'?'首次消退达线':s==='insufficient'?'有效月不足':'一般观测'
  return <div className="meeting">
    {warning&&<p role="status">{warning}</p>}
    <Suspense fallback={<p>正在加载会审工具…</p>}>
    {delivery?<><Delivery cx={cx} state={state} update={update} pending={warning} resume={()=>onOpenData?.()} locked={locked}/>
      {state.ledger.tasks.length>0&&<ReviewLedger cx={cx} state={state.ledger} onPending={mark} disabled={!!state.issued} onChange={ledger=>update({...state,ledger})}/>}</>:
      <>
        <div className="dc-kpi-band" aria-label="本批关键指标">
          <div className="dc-kpi"><span>监测格网总数</span><strong data-tone="accent">{visible.length} 格</strong><small>250 m · 草海与外海北岸</small></div>
          <div className="dc-kpi"><span>连续观测时间窗</span><strong>{info.frames.length} 期</strong><small>{info.event.start} 至 {info.event.end}</small></div>
          <div className="dc-kpi"><span>首次消退达线</span><strong data-tone="accent">{confirmedCount+recurrentCount} 格</strong><small>连续达 P80 后首次回落 P50</small></div>
          <div className="dc-kpi"><span>首达后再反弹</span><strong data-tone="warn">{recurrentCount} 格</strong><small>达线后再次升至 P80 以上</small></div>
          <div className="dc-kpi"><span>当期有效 / 缺测</span><strong>{valid.length} / {visible.length-valid.length}</strong><small>全期未定 {visible.length-confirmedCount-recurrentCount} 格</small></div>
        </div>
        <div className="dc-split">
        <section className="dc-paper dc-grid">
          <div className="dc-row"><h2>草海与外海北岸</h2><select aria-label="观测月份" value={frame} onChange={e=>{setPlaying(false);cx.change({frame:+e.target.value})}}>{info.frames.map((p,i)=><option key={p.start} value={i}>{p.start.slice(0,7)}</option>)}</select></div>
          <p>250 m 格网 · {valid.length} 格有效读数 · {visible.length-valid.length} 格云遮缺测</p>
          <div className="dc-map-frame">
            <svg className="dc-map" viewBox={'-35 -35 '+width+' '+height} aria-label="表层漂浮藻类指数空间分布">
              <defs><pattern id="missing" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0 8L8 0" stroke="#304e56" strokeWidth="1.5"/></pattern></defs>
              {basinPaths.map((d,i)=><path key={'b'+i} d={d} fill="rgba(56,217,184,0.06)" stroke="rgba(56,217,184,0.28)" strokeWidth="2.4" vectorEffect="non-scaling-stroke"/>)}
              {riverPaths.map((d,i)=><path key={'r'+i} d={d} fill="none" stroke="rgba(88,180,232,0.52)" strokeWidth="1.6" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>)}
              {visible.map(c=>{
                const v=c.level[frame]
                return <polygon key={c.id} points={c.polygon.map(([lon,lat])=>x(lon)+','+y(lat)).join(' ')}
                  fill={v==null?'url(#missing)':faiFill((v-min)/(max-min||1))}
                  fillOpacity={v==null?0.78:0.9}
                  stroke={c===current?'#ffd166':'rgba(8,16,21,0.75)'} strokeWidth={c===current?4.5:1} onClick={()=>cx.choose(c.id)}>
                  <title>{c.id} · {v?.toFixed(5)??'缺测'}</title></polygon>})}
            </svg>
          </div>
          <div className="dc-ramp"><span>{values.length?min.toFixed(4):'—'}</span><div className="dc-ramp-bar" aria-hidden="true"/><span>{values.length?max.toFixed(4):'—'}</span><span>斜纹为缺测</span></div>
          <div className="dc-cell-card">
            <select aria-label="格网编号" value={current.id} onChange={e=>cx.choose(e.target.value)}>{visible.map(c=><option key={c.id}>{c.id}</option>)}</select>
            <div><strong>FAI {current.level[frame]?.toFixed(5)??'缺测'}</strong><small style={{margin:0}}> · 有效面积 {current.coverage?.[frame]!=null?(current.coverage[frame]*100).toFixed(1)+'%':'缺测'} · {statusLabel(current.status)}</small></div>
          </div>
          <div className="dc-strip-wrap">
            <button type="button" aria-label={playing?'暂停月度播放':'播放月度演变'} onClick={()=>setPlaying(p=>!p)}>{playing?<Pause size={13}/>:<Play size={13}/>}{playing?'暂停':'回放'}</button>
            <button type="button" aria-label="上一期" onClick={()=>{setPlaying(false);cx.change({frame:Math.max(0,frame-1)})}}><ChevronLeft size={14}/></button>
            <div className="dc-strip">{info.frames.map((p,i)=><button key={p.start} title={p.start+' '+(current.level[i]?.toFixed(5)??'缺测')} aria-label={p.start} aria-pressed={i===frame} data-gap={current.level[i]==null} onClick={()=>{setPlaying(false);cx.change({frame:i})}}/>)}</div>
            <button type="button" aria-label="下一期" onClick={()=>{setPlaying(false);cx.change({frame:Math.min(info.frames.length-1,frame+1)})}}><ChevronRight size={14}/></button>
          </div>
          <p>{info.event.start} 至 {info.event.end} · {(info as LakeInfo).sample?'联调样例，未校准水华阈值。':'研究性观测。'}FAI 不能判定水质类别。</p>
        </section>
        <div><fieldset disabled={!!state.issued}><ClaimReview cx={cx} state={state.claims} issued={!!state.issued} onChecking={check} onPending={flag}
          revisionLocked={locked} onChange={claims=>update({...state,claims})} onRevise={claims=>update({...state,revision:state.revision+1,claims},true)}
          onExportPdf={locked?undefined:pdf} pdfPending={busy}/></fieldset>
          <p role="status">{message}</p></div>
      </div></>}
    </Suspense>
  </div>
}
