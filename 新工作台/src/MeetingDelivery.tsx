import {useEffect,useState} from 'react'
import {isPublicBuild} from './public-mode'
import {Download,FileText} from 'lucide-react'
import type {Context} from './recovery-data.ts'
import {canIssue,initialClaims,reviewedText} from './claim-review.ts'
import {claimPromptVersion} from '../server/claim-analysis.ts'
import type {Filter} from '../server/recovery-types.ts'
import {ledgerReady,type LedgerTask,type SceneCheck} from './review-ledger.ts'
import {piiHint,piiPattern} from './pii.ts'
import {archives,canReplace,deliveryStage,ready,startMeeting,verifyHandoff,type MeetingState} from './meeting-state.ts'
import {isDemoLedger} from './demo-seed.ts'

function filledCheck(check:SceneCheck){
  return check.result!=='待查'||Boolean(check.scene||check.date||check.coverage||check.quality||check.reason)
}

function TaskNotes({task}:{task:Omit<LedgerTask,'history'>}){
  return <div className="mt-share-notes">
    <strong>{task.cellId} · v{task.revision} · {task.stage}</strong>
    <p>经办 {task.owner||'未领取'}{task.due?' · 期限 '+task.due:''}</p>
    {task.source&&<p>来源与范围 · {task.source}</p>}
    {task.note&&<p>整格说明 · {task.note}</p>}
    {task.checks.filter(filledCheck).map(c=><p key={c.step}>第 {c.step} 期 · {c.result} ·
      {[c.scene,c.date,c.coverage&&c.coverage+'%',c.quality,c.reason].filter(Boolean).join(' · ')}</p>)}
    {task.decisions.map(d=><p key={d.revision}>独立复核 {d.reviewer} · v{d.revision} · {d.verdict} · {d.opinion}</p>)}
  </div>
}

function SharePreview({state,cx,viewingFilter,history=false}:{state:MeetingState;cx:Context;viewingFilter?:Filter;history?:boolean}){
  const [expanded,setExpanded]=useState(false)
  const {signer,recipient,claims,ledger}=state
  const notes=ledger.tasks.filter(t=>t.revision||t.owner||t.due||t.source||t.note||t.checks.some(filledCheck))
  return <details className="mt-share-preview" onToggle={e=>setExpanded(e.currentTarget.open)}>
    <summary>{history?'核对归档版共享范围':'导出前核对共享范围与脱敏'} · V{state.revision}</summary>
    {expanded&&<div className="mt-share-notes">
      <p>完整交接包含本批 {cx.visible.length} 格及研究格空间信息。当前清单筛选 <code>{JSON.stringify(viewingFilter??cx.view.filter)}</code> 只用于记录查看范围。</p>
      <p>下面是本版随包共享的原文、人工记录与审稿依据。请检查姓名、联系方式、敏感位置及未获许可的材料。请在导出前整理可共享的版本。</p>
      <p>负责人 {signer||'未填'} · 接收人 {recipient||'未填'}</p>
      <h3>审稿原文与人工记录</h3>
      {claims.reviewer&&<p>最近使用的复核人代号 · {claims.reviewer}</p>}
      <p>{claims.draft||'尚未录入原文。'}</p>
      {claims.rows.filter(r=>r.decidedAt||r.finding).map(r=><div key={r.start}>
        <p>{r.text} · {r.decision}{r.reviewer?' · '+r.reviewer:''}{r.reason?' · '+r.reason:''}</p>
        {r.replacement&&<p>人工修订 · {r.replacement}</p>}
        {r.finding&&<p>模型改写 · {r.finding.rewrite}</p>}
      </div>)}
      <h3>会审任务及历史</h3>
      {notes.length===0?<p>尚无经办或独立复核记录。</p>:notes.map(t=><details key={t.key}>
        <summary>{t.cellId} · {t.owner||'未领取'} · {t.stage}</summary>
        <TaskNotes task={t}/>
        {t.history?.slice().reverse().map(old=><TaskNotes key={old.revision} task={old}/>)}
      </details>)}
    </div>}
  </details>
}

export default function Delivery({cx,state,update,locked,pending,resume,viewingFilter}:{
  cx:Context;state:MeetingState;update:(s:MeetingState,archive?:boolean)=>Promise<boolean>
  locked:boolean;pending:string;resume:()=>void
  viewingFilter?:Filter
}){
  const [feedback,note]=useState(''),[busy,wait]=useState(false)
  const [previewed,preview]=useState<{incoming:MeetingState;original:MeetingState}>()
  const incoming=previewed?.original===state?previewed.incoming:undefined
  useEffect(()=>{
    if(previewed&&previewed.original!==state){
      preview(undefined)
      note('本机记录已有更改，请重新选择文件并核对差异。')
    }
  },[previewed,state])
  const [history,list]=useState<MeetingState[]>([])
  const {claims,ledger,issued,signer,recipient}=state
  const legacy=claims.promptVersion!==claimPromptVersion
  const stage=deliveryStage(cx,state)
  async function save(zip:boolean,version=state){
    note('');wait(true)
    try{
      const {exportLake}=await import('./meeting-pdf')
      await exportLake(cx,version,zip,viewingFilter,version!==state)
      const versionStage=deliveryStage(cx,version)
      note(zip
        ?'已生成 V'+version.revision+' '+versionStage+'交接包 · '+cx.visible.length+' 格。请核对文件及脱敏情况。'
        :'已下载 V'+version.revision+' 一页简报 PDF。')
    }catch(e){note(e instanceof Error?e.message:'暂未完成导出，请重试。')}
    finally{wait(false)}
  }
  async function load(file:File){
    preview(undefined);wait(true);note('')
    try{
      if(file.size>12_000_000)throw Error('文件过大，请选择包内的 meeting.json。')
      const {sourceDigest}=await import('./meeting-pdf')
      const imported=await verifyHandoff(cx,await file.text(),await sourceDigest(cx))
      if(!canReplace(state,imported))throw Error('不能用同号或更早的交接文件覆盖已签发版，也不能回退版本。')
      preview({incoming:imported,original:state})
    }catch(e){note(e instanceof Error?e.message:'交接文件无法读取。')}
    finally{wait(false)}
  }
  const diff=incoming?.ledger.tasks.filter((t,i)=>JSON.stringify(t)!==JSON.stringify(ledger.tasks[i]))
  return <section id="mt-delivery" className="mt-delivery rg-surface">
    <nav aria-label="一条主路径" style={{display:'flex',flexWrap:'wrap',gap:'6px 12px',alignItems:'center',padding:'8px 12px',marginBottom:10,border:'1px solid var(--ui-edge)',borderRadius:8,background:'var(--ui-soft)',fontSize:13}}>
      <strong>一条主路径</strong>
      <span>① 贴稿逐句核查 → ② 点击证据定位原件/格网 → ③ 人工逐句裁决与台账复核 → ④ 签发导出 PDF / ZIP / XLSX</span>
    </nav>
    <div className="mt-row"><h2>签发与交接</h2><strong>V{state.revision} · {issued?'已签发 '+issued.slice(0,10):stage==='待签发'?'待签发':'待补证/待审稿'}</strong></div>
    {pending&&<div role="status" className="mt-alert mt-row">
      <span>{pending}，处理完再导出、签发或导入。</span><button onClick={resume}>返回处理</button>
    </div>}
    <p>{reviewedText(claims)||'请逐句核对原文，保存人工意见后在这里查看修订稿。'}</p>
    <div className="mt-row">
      <label>负责人 <input disabled={!!issued} value={signer} maxLength={50} onChange={e=>update({...state,signer:e.target.value})}/></label>
      <label>接收人 <input disabled={!!issued} value={recipient} maxLength={50} onChange={e=>update({...state,recipient:e.target.value})}/></label>
      {!issued&&!legacy?<button disabled={busy||locked||!ready(cx,state)||piiPattern.test(signer+' '+recipient)} onClick={()=>{
        if(window.confirm('确认已由第二人核查范围、措辞、证据及脱敏情况？签发后冻结本版。'))update({...state,issued:new Date().toISOString()})
      }}>确认签发</button>:<button disabled={locked||busy} onClick={()=>{
        if(!window.confirm('保留原版归档，新建一版并重新核对全部任务与原文？'))return
        const next=startMeeting(cx)
        update({...next,revision:state.revision+1,recipient,claims:{...initialClaims(cx),draft:(reviewedText(claims)||claims.draft).slice(0,600)},
          ledger:{...ledger,tasks:ledger.tasks.map(t=>({...t,stage:'草稿' as const,revision:0,decisions:[],updatedAt:'',history:undefined}))}},true)
      }}>另起修订版</button>}
    </div>
    {piiHint(signer+' '+recipient)&&<small role="alert" style={{color:'var(--ui-alert,#ffb899)'}}>{piiHint(signer+' '+recipient)}</small>}
    {legacy&&<p>历史意见按旧规则验证并保留；另起修订版后才能按当前规则新签发。</p>}
    <small>{isDemoLedger(ledger)?'示例台账 · 3 条已复核（演示人员与示例意见仅用于验证流程，不得冒充真实审核人）':ledgerReady(ledger)?'任务已通过':'待完成任务和独立复核'} · {canIssue(cx,claims)?'人工逐句意见齐全':'尚有待审或需补证的原句'}。本机保存，完整性校验不能证明签发人身份。</small>
    <SharePreview state={state} cx={cx} viewingFilter={viewingFilter}/>
    <div className="mt-row">
      <button disabled={busy||!!pending} onClick={()=>void save(false)}><FileText/>一页简报 PDF</button>
      <button disabled={busy||!!pending} className="rg-primary" onClick={()=>void save(true)}><Download/>下载{stage}交接包</button>
      <label>导入 meeting.json <input type="file" accept=".json" disabled={busy||locked} onChange={e=>{
        const file=e.target.files?.[0];if(file)void load(file);e.target.value=''
      }}/></label>
    </div>
    <small>交接包共 10 个文件（含重构核查单 PDF、9 文件 SHA-256 清单）；5 表 XLSX 台账首页载明 231 格入账与 50 格未定说明。请核对 SHA-256 后再导入 meeting.json。</small>
    {!isPublicBuild() && <p><small>数据溯源、模型消融评估与第三方资产声明见下方 <a href="?scene=methods&dataTab=compliance">成果交接与质量审计</a>。</small></p>}
    <div className="mt-row">
      <button disabled={busy} onClick={async()=>{
        try{const old=await archives(cx.selection);list(old);note('已归档 '+old.length+' 份。')}
        catch{note('无法读取浏览器归档。')}
      }}>查看历史归档</button>
    </div>
    {history.map((s,i)=><section className="mt-share-archive" key={i}>
      <SharePreview state={s} cx={cx} viewingFilter={viewingFilter} history/>
      <button disabled={busy||!!pending} onClick={()=>void save(true,s)}>
        下载 V{s.revision} · {s.issued?s.issued.slice(0,10)+' 签发':'待审'} · {s.recipient||'未填接收人'}
      </button>
    </section>)}
    {(busy||feedback)&&<p role="status">{busy?'正在核对文件…':feedback}</p>}
    {incoming&&<div className="mt-import">
      <p>已核对运行号、资料版本及 {cx.visible.length} 格的逐期观测和缺口。导入 V{incoming.revision} {deliveryStage(cx,incoming)} 将替换本页版本。</p>
      <p>任务差异 {diff?.map(t=>t.cellId+' V'+ledger.tasks.find(r=>r.key===t.key)?.revision+' → V'+t.revision).join('、')||'无'} ·
        {JSON.stringify(incoming.claims)===JSON.stringify(claims)?'审稿相同':'审稿有变化'} · 接收人 {incoming.recipient||'未填'}</p>
      <button disabled={locked||busy} onClick={async()=>{
        const ok=await update(incoming,true)
        preview(undefined)
        note(ok?'已重建交接版本，原有浏览器存档保留。':'未能写入，当前版本未替换。')
      }}>归档本地版并导入</button>
      <button onClick={()=>preview(undefined)}>取消</button>
    </div>}
  </section>
}
