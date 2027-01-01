import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import {BookOpenCheck, ChartSpline, Satellite, Files, Waves, MessageSquareText, Moon, Sun, X} from 'lucide-react'
import {LakeWorkspace,useLake} from './Meeting'
import {Hero} from './Hero'
import {meetingView} from './recovery-view.ts'
import type {AgentReply} from './ecology-types'
import {piiHint} from './pii'
import {useObservatoryFx} from './observatory-fx'
import {APP_VERSION, RELEASE_ZIP_URL} from './version.ts'
import './styles.css'
import './dianchi.css'
import './ui-v2.css'

const Guide=lazy(()=>import('./DemoGuide'))
const Compliance=lazy(()=>import('./ComplianceCenter'))
const Years=lazy(()=>import('./YearExplorer').then(m=>({default:m.LakeYears})))
const Monitoring=lazy(()=>import('./MonitoringOverview').then(m=>({default:m.MonitoringOverview})))
const tabs=[
  ['核查原句','核查',BookOpenCheck,'?pane=meeting',true],
  ['三维定位','三维',ChartSpline,'?pane=years',false],
  ['影像对照','影像',Satellite,'?scene=overview',false],
  ['历史与交接','交接',Files,'?scene=methods&dataTab=compliance',false],
] as const
function route(){
  const q=new URLSearchParams(location.search)
  const scene=q.get('scene'),tab=q.get('dataTab')
  if(tab==='field'||scene==='overview'||scene==='data')return 2
  if(scene==='methods'||scene==='results')return 3
  if(scene==='ecology'||q.get('pane')==='years'||['map','charts'].includes(q.get('board')??''))return 1
  return 0
}

export default function App(){
  const lake=useLake()
  const [page,setPage]=useState(route)
  const [draft,setDraft]=useState(''),[agentHistory,setAgentHistory]=useState<{q:string;reply:AgentReply}[]>([])
  const [copiedTurn,setCopiedTurn]=useState(-1)
  const [assistantDraft,setAssistantDraft]=useState<{id:number;text:string}|null>(null)
  const [agent,toggle]=useState(()=>new URLSearchParams(location.search).get('assistant')==='1')
  const [demo,guide]=useState(()=>new URLSearchParams(location.search).get('demo')||'')
  const [pending,guard]=useState(''),[busy,wait]=useState(false),[cloud,authorize]=useState(false)
  const [showEvaluation,evaluate]=useState(false)
  const [river,choose]=useState('panlongjiang')
  const [years,setYears]=useState({year:2025,base:2018})
  const [inspectTick,setInspectTick]=useState(0)
  const [pasteTick,setPasteTick]=useState(0)
  const [aiDemoTick,setAiDemoTick]=useState(()=>new URLSearchParams(location.search).get('demo')==='ai'?1:0)
  const [focusTarget,setFocusTarget]=useState<{cell:string;frame:number;tick:number}|null>(null)
  const [theme,setTheme]=useState<'dark'|'light'>(()=>{
    try{return typeof localStorage!=='undefined'&&localStorage.getItem('dianchi-theme')==='dark'?'dark':'light'}catch{return 'light'}
  })
  useEffect(()=>{
    if(typeof document==='undefined')return
    if(theme==='light')document.documentElement.dataset.theme='light'
    else delete document.documentElement.dataset.theme
    try{if(typeof localStorage!=='undefined')localStorage.setItem('dianchi-theme',theme)}catch{}
  },[theme])
  const content=useRef<HTMLElement>(null)
  const shell=useRef<HTMLDivElement>(null)
  useObservatoryFx(shell)
  const previous=useRef(location.href)
  const evidenceCount=lake.rows
    ? lake.rows.reduce((n,c)=>n+(c.confirm!=null?1:0)+(c.rebound!=null?1:0)+(c.confirm==null&&c.rebound==null?1:0),0)
    : 401
  const totalMissing=lake.rows&&lake.info
    ? lake.rows.length*lake.info.frames.length-lake.rows.reduce((n,c)=>n+c.level.filter(v=>v!=null).length,0)
    : 19096
  const totalEvidenceCount=evidenceCount*3+totalMissing
  function inspectDemo(){
    setInspectTick(t=>t+1)
  }
  function pasteDraft(){
    setPasteTick(t=>t+1)
  }
  function inspectAiDemo(){
    setPage(0)
    setAiDemoTick(t=>t+1)
  }
  function inspectCellIn3D(cellId:string,frameIndex:number){
    setFocusTarget({cell:cellId,frame:frameIndex,tick:Date.now()})
    go(1)
  }
  function go(next:number,pop=false){
    if(next!==page&&pending&&!window.confirm(pending+'。仍要离开吗？')){
      if(pop)history.pushState(null,'',previous.current)
      return
    }
    if(!pop&&next!==page)history.pushState(null,'',tabs[next][3]+(demo?'&demo=1':''))
    previous.current=location.href
    setPage(next)
    content.current?.scrollTo(0,0)
  }
  useEffect(()=>{
    const back=()=>go(route(),true)
    const keys=(e:KeyboardEvent)=>{
      if(e.key==='Escape')toggle(false)
      if(e.altKey||e.ctrlKey||e.shiftKey||e.metaKey||document.querySelector('dialog[open]')||
        (e.target as Element)?.closest?.('input,textarea,select,[contenteditable]'))return
      if(/^[1-4]$/.test(e.key))go(+e.key-1)
    }
    const leave=(e:BeforeUnloadEvent)=>{if(pending){e.preventDefault();e.returnValue=true}}
    window.addEventListener('popstate',back);window.addEventListener('keydown',keys);window.addEventListener('beforeunload',leave)
    return ()=>{window.removeEventListener('popstate',back);window.removeEventListener('keydown',keys);window.removeEventListener('beforeunload',leave)}
  },[page,pending,demo])
  function triggerAgentAction(action:AgentReply['action']){
    if(!action)return
    if(action.type==='showYearPair'&&action.stationId){
      choose(action.stationId)
      const {year,compareYear}=action
      if(year&&compareYear&&[year,compareYear].every(y=>Number.isInteger(y)&&y>=2015&&y<=2025)){
        setYears({year,base:compareYear})
      }
      go(1)
    }else if(action.type==='showGrid'&&action.grid){
      setFocusTarget({cell:action.grid.cell,frame:action.grid.frame,tick:Date.now()})
      go(0)
    }else if(action.type==='sendToReview'&&action.draft){
      setAssistantDraft({id:Date.now(),text:action.draft})
      go(0)
    }
  }
  async function send(preset?:string){
    const prompt=(preset??draft).trim()
    if(!prompt||busy||piiHint(prompt))return
    if(!preset)setDraft('')
    wait(true)
    const id=lake.info?.runId
    try{
      const signal=AbortSignal.timeout(25000)
      const res=await fetch('/api/ecology/agent',{method:'POST',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt,useCloud:false,study:id?{recovery:{runId:id,selection:id+'?',where:''}}:undefined})})
      if(!res.ok)throw Error()
      const result:AgentReply=await res.json()
      if(!result.answer)throw Error()
      const next=cloud?await (await import('./ai-client')).answerFromEvidence(prompt,result,true,signal):result
      setAgentHistory(prev=>[...prev.slice(-7),{q:prompt,reply:next}])
      if(next.action?.type==='showYearPair'||next.action?.type==='showGrid')triggerAgentAction(next.action)
    }catch{setAgentHistory(prev=>[...prev.slice(-7),{q:prompt,reply:{answer:'暂时无法取得对应证据，请检查资料服务。现有观测不能用于预测水华暴发概率。',mode:'local',evidence:[]}}])}
    finally{wait(false)}
  }
  const complianceCx=lake.info&&lake.rows&&lake.catalog?{
    info:lake.info,catalog:lake.catalog,rows:lake.rows,visible:lake.rows,selected:lake.rows[0],frame:lake.info.frames.length-1,
    selection:lake.info.runId+'?',totals:lake.info.totals,
    view:{...meetingView(lake.info.runId),filter:{},cell:lake.rows[0].id,frame:lake.info.frames.length-1},
    choose:()=>{},retry:lake.retry,switchRun:lake.retry,change:()=>{},
  }:null
  return <div className="dc-app" ref={shell}>
    {demo&&demo!=='ai'&&<Suspense fallback={null}><Guide compact={demo==='compact'} onClose={()=>{guide('');const url=new URL(location.href);url.searchParams.delete('demo');history.replaceState(null,'',url)}} onStep={step=>{
      evaluate(step==='models')
      go(step==='overview'?1:step==='models'||step==='delivery'?3:0)
    }}/></Suspense>}
    <header className="dc-head">
      <div className="dc-brand"><Waves size={20}/>滇池水华简报核查台<span>发稿前证据核查 · 2015—2025</span></div>
      <nav aria-label="主导航">
        {tabs.map(([title,short,Icon,,isPrimary],i)=><button key={title} className={isPrimary?'dc-nav-primary':'dc-nav-secondary'} aria-label={title} aria-current={page===i?'page':undefined} onClick={()=>go(i)}><Icon size={16}/><span>{title}</span><b>{short}</b></button>)}
      </nav>
      <div className="dc-row">
        <button type="button" onClick={()=>setTheme(t=>t==='light'?'dark':'light')} aria-label={theme==='light'?'切换深岩暗色':'切换浅色纸面'}>{theme==='light'?<Moon size={16}/>:<Sun size={16}/>}{theme==='light'?'暗色':'浅色'}</button>
        <button className="site-update" onClick={()=>{if(!pending)window.dispatchEvent(new Event('jinsha-apply-update'))}}>更新</button>
        <button aria-label="证据助手" aria-expanded={agent} onClick={()=>toggle(!agent)}><MessageSquareText size={16}/>助手</button>
        <span className="dc-ai">部分 AI 生成</span>
      </div>
    </header>
    <div className="dc-body">
      <main ref={content}>
        <div className="dc-width" data-stage={page===1?'observatory':undefined}>
          {page===0&&<Hero evidenceCount={evidenceCount} totalEvidenceCount={totalEvidenceCount} onInspectDemo={inspectDemo} onPasteDraft={pasteDraft} onInspectAiDemo={inspectAiDemo} onOpenSources={()=>{evaluate(true);go(3)}} onOpenReversal={()=>{setYears({year:2025,base:2024});go(1);requestAnimationFrame(()=>setTimeout(()=>document.getElementById('sample-reversal')?.scrollIntoView({behavior:'smooth',block:'start'}),120))}}/>}
          {(page===2||page===3)&&<div className="dc-row dc-heading"><h2>{tabs[page][0]}</h2>
          <details><summary>口径与边界</summary><p>2015–2025 年为研究窗口。按实载日期展示，缺测不插值。表层水华与断面水质分开核查，预报风温只作观测参考。助手建议须经人工复核。</p></details></div>}
          <Suspense fallback={<p role="status" style={{padding:'24px',minHeight:'680px'}}>正在准备资料…</p>}>
            {(page===0||page===3)&&<LakeWorkspace lake={lake} delivery={page===3} inspectTick={inspectTick} pasteTick={pasteTick} aiDemoTick={aiDemoTick} assistantDraft={assistantDraft} focusTarget={focusTarget} onOpenDelivery={()=>go(3)} onOpen3DCell={inspectCellIn3D} onUnsaved={guard} review={()=>go(0)}/>}
            {page===1&&<Years theme={theme} years={years} lake={lake} station={river} onStation={choose} onBack={()=>go(0)} focusTarget={focusTarget} onInspectCell={(cell,frame)=>{setFocusTarget({cell,frame,tick:Date.now()});go(0)}} onOpenFieldData={()=>go(2)} onSendToReview={text=>{setAssistantDraft({id:Date.now(),text});go(0)}}/>}
            {page===2&&<Monitoring/>}
            {page===3&&<Compliance cx={complianceCx} showEvaluation={showEvaluation} onModels={()=>{evaluate(false);content.current?.scrollTo(0,0)}}/>}
          </Suspense>
          {(page===1||page===2||Boolean(lake.rows)||lake.error)&&<footer className="dc-footer">
            <span>滇池水华简报核查台 {APP_VERSION} · 281 格 × 132 月（2015-01—2025-12，首个有效月 2017-12）</span>
            <span>规则只认证据，AI 仅作结构化要素解析（实验性），签发必须由人 · <a href={RELEASE_ZIP_URL} target="_blank" rel="noreferrer">{APP_VERSION} 离线包与校验码</a> · <button type="button" className="dc-footer-link" onClick={()=>{evaluate(true);go(3)}}>数据与口径审计</button></span>
          </footer>}
        </div>
      </main>
      {agent&&<aside className="dc-agent" aria-label="证据助手">
        <div className="dc-row">
          <h2>证据助手</h2>
          <div style={{display:'flex',gap:6}}>
            {agentHistory.length>0&&<button type="button" onClick={()=>setAgentHistory([])}>清空对话</button>}
            <button type="button" aria-label="关闭助手" onClick={()=>toggle(false)}><X size={18}/></button>
          </div>
        </div>
        <div className="dc-agent-presets" role="group" aria-label="常用核查问题一键提问">
          {[
            '2025年10月滇池官方月报水质怎么写的？',
            '2024 和 2025 为什么全样本和共同样本方向相反？',
            '哪些格网反复反弹最需要盯防？',
            '为什么 2015—2025 共 132 期但首个有效月在 2017-12？',
            '给我一段今天可直接发工作群的滇池核查口径话术',
          ].map(q=><button type="button" key={q} disabled={busy} onClick={()=>void send(q)}>{q}</button>)}
        </div>
        {busy&&<p role="status">正在检索锁定档案并生成证据答复…</p>}
        <div className="dc-agent-feed">
          {agentHistory.map((turn,idx)=><article key={idx} className="dc-agent-turn">
            <p className="dc-agent-q">问：{turn.q}</p>
            <p className="dc-agent-a" role={idx===agentHistory.length-1?'status':undefined}>{turn.reply.answer}</p>
            <div className="dc-agent-turn-actions">
              <button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(turn.reply.answer);setCopiedTurn(idx);setTimeout(()=>setCopiedTurn(v=>v===idx?-1:v),1800)}catch{}}}>{copiedTurn===idx?'已复制':'复制答复'}</button>
              {turn.reply.action?.type==='showGrid'&&<button type="button" onClick={()=>triggerAgentAction(turn.reply.action)}>定位到 {turn.reply.action.grid?.cell}</button>}
              {turn.reply.action?.type==='showYearPair'&&<button type="button" onClick={()=>triggerAgentAction(turn.reply.action)}>查看历年双口径对比</button>}
              {turn.reply.action?.type==='sendToReview'&&<button type="button" className="claim-action" onClick={()=>triggerAgentAction(turn.reply.action)}>送入简报核查</button>}
            </div>
            {!!turn.reply.suggestions?.length&&<div className="dc-agent-suggestions" role="group" aria-label="建议继续查询">
              {turn.reply.suggestions.map(s=><button type="button" key={s} disabled={busy} onClick={()=>void send(s)}>{s}</button>)}
            </div>}
            {turn.reply.evidence?.map((e,i)=><details key={i}><summary>[E{i+1}] {e.label}</summary>{e.detail}{e.url?.startsWith('https://')&&<> <a href={e.url} target="_blank" rel="noreferrer">查看原文</a></>}</details>)}
          </article>)}
        </div>
        <form onSubmit={e=>{e.preventDefault();void send()}}>
          <textarea aria-label="向助手提问" placeholder="输入脱敏问题，如：R01C10 历程、2025-10 月报或某河道对比" value={draft} rows={3} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
          <small>{piiHint(draft)}</small>
          <label className="dc-agent-consent"><input type="checkbox" checked={cloud} onChange={e=>authorize(e.target.checked)}/><span>允许智谱核对本次问题与证据</span></label>
          <button type="submit" disabled={!draft.trim()||!!piiHint(draft)||busy}>发送</button>
        </form>
      </aside>}
    </div>
  </div>
}
