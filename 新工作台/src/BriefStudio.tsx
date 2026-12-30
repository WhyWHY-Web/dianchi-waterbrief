import {useEffect,useRef,useState} from 'react'
import {ArrowUpRight,Check,Copy,Download,X} from 'lucide-react'
import {audiences,type Audience} from '../server/editorial.ts'
import {composeBriefs} from './ai-client.ts'
import {auditEditionsDrift,editionNames,editionOptions,editionText,fingerprint,localPlan,missingSummary,renderEditions,type BriefLock} from './brief-editions.ts'
import {download} from './agent-export.ts'
import './brief-studio.css'
export {LanguageInsights,type LanguageStatus} from './LanguageInsights.tsx'

type Locate=(cell:string,frame:number)=>void
function CopyButton({value,label}:{value:string;label:string}){
  const [state,setState]=useState('')
  useEffect(()=>{setState('')},[value])
  return <button type="button" onClick={async()=>{
    try{await navigator.clipboard.writeText(value);setState('已复制')}
    catch{setState('复制受限，请手动选取')}
  }}>{state==='已复制'?<Check size={15}/>:<Copy size={15}/>}<span aria-live="polite">{state||label}</span></button>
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
