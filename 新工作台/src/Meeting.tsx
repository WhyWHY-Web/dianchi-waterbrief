import {lazy,Suspense,useEffect,useRef,useState,type ComponentProps,type ComponentType,type ReactNode} from 'react'
import {BookOpen,ClipboardCheck,Download,FilePenLine,Layers,X} from 'lucide-react'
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

export default function Meeting({cx,onUnsaved,delivery,onOpenData}:MeetingProps & {delivery?:boolean}){
  const {state,update,notice,saving}=useMeeting(cx)
  const [checking,check]=useState(false),[pending,flag]=useState(''),[task,mark]=useState<string>()
  const [busy,wait]=useState(false),[message,note]=useState('')
  const warning=pending||(checking?'核查仍在进行':task?'台账尚未保存':saving?'正在保存':notice)
  useEffect(()=>{onUnsaved(warning);return ()=>onUnsaved('')},[warning,onUnsaved])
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
  async function pdf(){
    if(!cx||!state)return
    wait(true);note('')
    try{
      const {exportLake}=await import('./meeting-pdf')
      await exportLake(cx,state)
      note('已下载一页会审简报。')
    }catch{note('简报未能导出，请检查字体与资料包。')}finally{wait(false)}
  }
  return <div className="meeting">
    {warning&&<p role="status">{warning}</p>}
    <Suspense fallback={<p>正在加载会审工具…</p>}>
    {delivery?<><Delivery cx={cx} state={state} update={update} pending={warning} resume={()=>onOpenData?.()} locked={locked}/>
      {state.ledger.tasks.length>0&&<ReviewLedger cx={cx} state={state.ledger} onPending={mark} disabled={!!state.issued} onChange={ledger=>update({...state,ledger})}/>}</>:
      <div className="dc-split">
        <section className="dc-paper dc-grid">
          <div className="dc-row"><h2>草海与外海北岸</h2><select aria-label="观测月份" value={frame} onChange={e=>cx.change({frame:+e.target.value})}>{info.frames.map((p,i)=><option key={p.start} value={i}>{p.start.slice(0,7)}</option>)}</select></div>
          <p>250 m 格网 · {valid.length} 格有值 · {visible.length-valid.length} 格缺测</p>
          <svg className="dc-map" viewBox={'-35 -35 '+width+' '+height} aria-label="表层漂浮藻类指数空间分布">
            <defs><pattern id="missing" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0 8L8 0" stroke="#829599" strokeWidth="2"/></pattern></defs>
            {visible.map(c=>{
              const v=c.level[frame]
              return <polygon key={c.id} points={c.polygon.map(([lon,lat])=>x(lon)+','+y(lat)).join(' ')}
                fill={v==null?'url(#missing)':'hsl(174 58% '+(83-58*(v-min)/(max-min||1))+'%)'}
                stroke={c===current?'#ff9c35':'#fff'} strokeWidth={c===current?5:1} onClick={()=>cx.choose(c.id)}>
                <title>{c.id} · {v?.toFixed(5)??'缺测'}</title></polygon>})}
          </svg>
          <small>{values.length?'当月 FAI 由浅至深 '+min.toFixed(5)+' 至 '+max.toFixed(5):'当月均缺测'} · 斜纹为缺测</small>
          <div className="dc-row"><select aria-label="格网编号" value={current.id} onChange={e=>cx.choose(e.target.value)}>{visible.map(c=><option key={c.id}>{c.id}</option>)}</select>
          <strong>FAI {current.level[frame]?.toFixed(5)??'缺测'}</strong></div>
          <p>{info.frames[frame].start.slice(0,7)} · 有效面积占比 {current.coverage?.[frame]!=null?(current.coverage[frame]*100).toFixed(1)+'%':'缺测'} · {current.level[frame]==null?'无有效读数，不能据此判定无水华':'仅用于相对光学变化分析'}</p>
          <div className="dc-strip">{info.frames.map((p,i)=><button key={p.start} title={p.start+' '+(current.level[i]?.toFixed(5)??'缺测')} aria-label={p.start} aria-pressed={i===frame} data-gap={current.level[i]==null} onClick={()=>cx.change({frame:i})}/>)}</div>
          <p>{info.event.start} 至 {info.event.end} · {(info as LakeInfo).sample?'联调样例，未校准水华阈值。':'研究性观测。'}FAI 不能判定水质类别。</p>
        </section>
        <div><fieldset disabled={!!state.issued}><ClaimReview cx={cx} state={state.claims} issued={!!state.issued} onChecking={check} onPending={flag}
          revisionLocked={locked} onChange={claims=>update({...state,claims})} onRevise={claims=>update({...state,revision:state.revision+1,claims},true)}
          onExportPdf={locked?undefined:pdf} pdfPending={busy}/></fieldset>
          <p role="status">{message}</p></div>
      </div>}
    </Suspense>
  </div>
}
