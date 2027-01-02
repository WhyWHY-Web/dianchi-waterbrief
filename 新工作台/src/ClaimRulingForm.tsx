import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import {reviewModel} from './ai-config.ts'
import {formatEvidenceLabel} from './evidence-label.ts'
import {formatCitationKey} from './review-snapshot.ts'
import type {LakeAiOverlay} from './lake-claim-ai.ts'
import type {RemoteFocusTarget} from './MonitoringOverview.tsx'
import {inspectSameSceneProvenance,type SameSceneProvenance} from './same-scene-provenance.ts'
import {structuredClaims,type StructuredClaim,type StructuredClaimType} from '../server/claim-analysis.ts'
import type {Context} from './recovery-data.ts'
import {checkClaims,claimTypeLabels,decisions,describeUnderstanding,sentenceEvidence,type ClaimRow,type Decision} from './claim-review.ts'

const ClaimHandbookCard=lazy(()=>import('./ClaimHandbookCard.tsx'))
const EvidenceList=lazy(()=>import('./ClaimEvidenceList.tsx'))
const ClaimAiConflict=lazy(()=>import('./ClaimAiParseBox.tsx').then(m=>({default:m.ClaimAiConflict})))
const ClaimAiFields=lazy(()=>import('./ClaimAiParseBox.tsx').then(m=>({default:m.ClaimAiFields})))
const ClaimAiIncrementCard=lazy(()=>import('./ClaimAiParseBox.tsx').then(m=>({default:m.ClaimAiIncrementCard})))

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

export type RulingFormProps={
  cx:Context;row:ClaimRow;parts:ClaimRow[];sentence:string;reviewer:string;defaultReviewer:string
  pending?:boolean;save:(row:ClaimRow)=>void;edit:()=>void;rememberReviewer:(name:string)=>void
  discard?:()=>void;canAdjust?:boolean;onAdjust?:(patch:Partial<StructuredClaim>)=>void
  onOpenSheet?:()=>void;aiOverlay?:LakeAiOverlay;aiDroppedCount?:number;conflictChoice?:'rule'|'ai';onChooseConflict?:(choice:'rule'|'ai')=>void
  onAdoptAndRecheck?:()=>void;onLocateGrid?:(cell:string,frame:number)=>void;onOpenRemotePixel?:(target:Omit<RemoteFocusTarget,'tick'>)=>void;recheckVerified?:boolean;onUndoAdopt?:()=>void
}

export default function ClaimRulingForm({cx,row,parts,sentence,reviewer,defaultReviewer,pending,save,edit,rememberReviewer,discard,canAdjust,onAdjust,onOpenSheet,aiOverlay,aiDroppedCount,conflictChoice,onChooseConflict,onAdoptAndRecheck,onLocateGrid,onOpenRemotePixel,recheckVerified,onUndoAdopt}:RulingFormProps){
  const [name,setName]=useState(()=>row.reviewer||reviewer||defaultReviewer)
  const [sameScene,setSameScene]=useState<SameSceneProvenance|null>(null)
  useEffect(()=>{
    let live=true
    setSameScene(null)
    const ref=row.refs[0]
    const stated=row.match&&(row.match.kind==='conflict'||row.match.kind==='match')?String(row.match.statedValue):''
    if(ref&&stated&&row.citationKeys?.some(k=>k.type==='grid')){
      void inspectSameSceneProvenance(cx,ref.cell,ref.frame,stated).then(res=>{
        if(live&&res)setSameScene(res)
      }).catch(()=>{})
    }
    return ()=>{live=false}
  },[cx,row.start,row.text,row.refs])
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
    const hasMonthly=row.citationKeys?.some(k=>k.type==='monthly')
    const hasGrid=row.citationKeys?.some(k=>k.type==='grid')
    const okMsg=hasMonthly?'已对照对应月份生态环境部湖体月报原件，分区水质与原句相符。'
      :hasGrid?'已对照同格同月遥感档案原值，数值与缺测状态均相符。'
      :'已对照锁定档案与口径限制，未发现事实冲突；请确认语义及适用范围。'
    const unresolvedAiConflict=aiOverlay?.parseSource==='解析不一致'&&!conflictChoice
    const displayVerdict=unresolvedAiConflict?'解析不一致 · 待人工复核':(aiOverlay&&conflictChoice==='ai'?aiOverlay.aiVerdict:row.verdict)
    const badgeDataVerdict=unresolvedAiConflict?'待人工复核':(aiOverlay&&conflictChoice==='ai'?aiOverlay.aiVerdict:row.verdict)
    return <form onChange={edit} onSubmit={e=>{
    e.preventDefault()
    if(saved||blocked)return
    const accepted=acceptAI||copiesAI
    rememberReviewer(name)
    save({...row,...(ai?{ai:{...ai,accepted}}:{}),decision,reason:reason.trim(),reviewer:name.trim(),replacement:decision==='修改'?replacement.trim():'',decidedAt:new Date().toISOString()})
  }}>
    <div className="claim-ruling-title">
      <h4>判定结果 · <b className="claim-verdict-badge" data-verdict={badgeDataVerdict}>{displayVerdict}</b></h4>
      {onOpenSheet&&<button type="button" className="claim-sheet-btn" onClick={onOpenSheet}>一页核查单</button>}
    </div>
    {handbook&&<Suspense fallback={null}><ClaimHandbookCard text={row.text} handbook={handbook}/></Suspense>}
    <p className="claim-issue">{row.gaps.join(' ')||okMsg}</p>
    {row.zoneChecks&&row.zoneChecks.length>0&&<div className="research-table" style={{margin:'8px 0'}} role="region" aria-label="分湖区月报对照">
      <table>
        <thead><tr><th>区域</th><th>原句</th><th>月报原值</th><th>判定</th></tr></thead>
        <tbody>
          {row.zoneChecks.map((z,zi)=><tr key={zi}>
            <td>{z.zone}</td>
            <td>{z.claimed}</td>
            <td>{z.actual}</td>
            <td><b className="claim-verdict-badge" data-verdict={z.matched?'支持':'矛盾'}>{z.matched?'相符':'矛盾'}</b></td>
          </tr>)}
        </tbody>
      </table>
    </div>}
    {(row.nextStep||aiOverlay?.aiNextStep)&&<p className="claim-next-step"><strong>下一步：</strong>{aiOverlay?.aiNextStep||row.nextStep}{row.missingFields?.length?`（缺失：${row.missingFields.join('、')}）`:''}</p>}
    {aiOverlay&&<Suspense fallback={null}>
      <ClaimAiIncrementCard ruleVerdict={row.verdict} ruleGap={row.gaps[0]} aiOverlay={aiOverlay} droppedCount={aiDroppedCount}/>
    </Suspense>}
    {aiOverlay
      ?<Suspense fallback={null}><ClaimAiFields aiOverlay={aiOverlay}/></Suspense>
      :<details className="claim-structured-details">
        <summary>解析字段（来源：规则解析）</summary>
        <p><small>{describeUnderstanding(row.understanding)}{row.period?` · ${row.period}`:''}{row.lakeRisks?.length?` · 风险 ${row.lakeRisks.join('、')}`:''}</small></p>
      </details>}
    {aiOverlay?.parseSource==='解析不一致'&&<Suspense fallback={null}>
      <ClaimAiConflict ruleVerdict={row.verdict} ruleGap={row.gaps[0]} aiOverlay={aiOverlay} conflictChoice={conflictChoice} onChooseConflict={onChooseConflict}/>
    </Suspense>}
    {row.match&&(row.match.kind==='match'||row.match.kind==='conflict')&&row.citationKeys?.some(k=>k.type==='grid')&&(()=>{
      const ref=row.refs[0],frameObj=ref?cx.info.frames[ref.frame]:undefined,cellObj=ref?cx.visible.find(c=>c.id===ref.cell):undefined
      if(!ref||!frameObj||!cellObj)return null
      const rawVal=cellObj.level[ref.frame]
      const statusText=rawVal==null?'缺测（不可写成数字）':row.match!.kind==='match'?(row.suggestion.includes('舍入')?'舍入一致':'原值一致'):'数值不符'
      return <div className="claim-cell-compare" role="region" aria-label="单格实测比对">
        <strong>单格实测比对：</strong>
        <span>格号 <b>{ref.cell}</b></span>
        <span> · {row.period||`第 ${ref.frame+1} 期`}（{frameObj.start.slice(0,7)}）</span>
        <span> · {cx.info.spec.index} 原值 <b>{rawVal==null?'缺测':String(rawVal)}</b></span>
        <span> · 核对结论：<b>{statusText}</b></span>
      </div>
    })()}
    {sameScene&&<div className="dc-samescene-card" role="region" aria-label="同景取数对照">
      <div className="dc-row" style={{justifyContent:'space-between'}}>
        <strong>同景取数对照</strong>
        <small>{sameScene.sceneId} · {sameScene.ym} · 第 {sameScene.period} 期</small>
      </div>
      <div className="research-table">
        <table>
          <thead><tr><th>取数对象</th><th>空间尺度</th><th>{cx.info.spec.index} 原值</th></tr></thead>
          <tbody>
            <tr><td>{sameScene.areaName} {sameScene.pixel.id}</td><td>20 m 像元</td><td>{sameScene.pixel.formattedValue}</td></tr>
            <tr><td>{sameScene.areaName} {sameScene.cellId}</td><td>250 m 格网</td><td><b>{sameScene.cellValue<0?`−${Math.abs(sameScene.cellValue)}`:sameScene.cellValue}</b></td></tr>
          </tbody>
        </table>
      </div>
      <p className="dc-samescene-note">{sameScene.summaryNote}</p>
      <div className="dc-row" style={{justifyContent:'space-between',gap:8}}>
        {onLocateGrid&&<button type="button" className="claim-sheet-btn" onClick={()=>onLocateGrid(sameScene.cellId,sameScene.period-1)}>看 250 m 格网</button>}
        {onOpenRemotePixel&&<button type="button" className="claim-sheet-btn" onClick={()=>onOpenRemotePixel({areaName:sameScene.areaName,cellId:sameScene.cellId,col:sameScene.pixel.col0,row:sameScene.pixel.row0,zoomMode:'x8'})}>看 20 m 像元</button>}
      </div>
    </div>}
    {row.citationKeys&&row.citationKeys.length>0&&<div className="claim-cites-box" role="region" aria-label="原件与格网出处">
      {row.citationKeys.map((k,ki)=><p key={ki}>
        <strong>{k.type==='monthly'?'官方月报出处':'格网观测出处'}：</strong>
        <span>{formatCitationKey(k)}</span>
        {k.type==='monthly'&&k.href&&<> · <a href={k.href} target="_blank" rel="noreferrer">查看原件 PDF</a></>}
        {k.type==='grid'&&onLocateGrid&&<> · <button type="button" className="claim-sheet-btn" onClick={()=>onLocateGrid(k.cell,k.frame)}>定位到原始格网 →</button></>}
      </p>)}
    </div>}
    {!row.citationKeys?.some(k=>k.type==='grid')&&row.refs.length===1&&row.understanding.scope==='cell'&&onLocateGrid&&<div>
      <button type="button" className="claim-sheet-btn" onClick={()=>onLocateGrid(row.refs[0].cell,row.refs[0].frame)}>定位到原始格网 →</button>
    </div>}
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
    {recheckVerified&&<div className="claim-cell-compare" role="status">
      <strong>本地复查相符 · 待人工复核（未签发） ✓</strong>
      {onUndoAdopt&&<button type="button" className="claim-sheet-btn" onClick={onUndoAdopt}>撤销改写</button>}
    </div>}
    {rewriteVisible&&!saved&&!blocked&&onAdoptAndRecheck&&row.verdict!=='支持'&&row.suggestion&&<button type="button" className="claim-action" onClick={onAdoptAndRecheck}>采用建议并复查</button>}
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
