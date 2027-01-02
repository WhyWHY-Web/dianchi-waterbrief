import {lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react'
import type {Context} from './recovery-data.ts'
import {buildSafeRevisedDraft,checkClaims,reviewedText,rulesOnly,type ClaimRow,type ClaimState,type Decision} from './claim-review.ts'
import {buildReviewSnapshot,type AiConflictSummary,type PreviousRevisionInfo} from './review-snapshot.ts'
import type {LakeAiOverlay} from './lake-claim-ai.ts'
import {piiHint} from './pii.ts'

const ReviewSheetModal=lazy(()=>import('./ReviewSheetModal.tsx'))
import type {AiRunMeta} from './ReviewSheetModal.tsx'

export default function ClaimResultBar({
  cx,
  state,
  rows,
  selected,
  issued,
  dirty,
  anyPending,
  issuedReady,
  aiBlockedByParse,
  pdfPending,
  storedReviewerName,
  openSheetTrigger,
  aiConflicts,
  aiOverlays,
  aiRunMeta,
  previousRevision,
  issuedAt,
  onChange,
  onNotice,
  onRememberReviewer,
  onExportPdf,
  onOpenDelivery,
}:{
  cx:Context
  state:ClaimState
  rows:ClaimRow[]
  selected?:ClaimRow
  issued?:boolean
  dirty:boolean
  anyPending:boolean
  issuedReady:boolean
  aiBlockedByParse:boolean
  pdfPending?:boolean
  storedReviewerName:string
  openSheetTrigger?:number
  aiConflicts?:AiConflictSummary[]
  aiOverlays?:Record<number,LakeAiOverlay>
  aiRunMeta?:AiRunMeta
  previousRevision?:PreviousRevisionInfo
  issuedAt?:string
  onChange:(state:ClaimState)=>void
  onNotice:(msg:string)=>void
  onRememberReviewer:(name:string)=>void
  onExportPdf?:()=>void
  onOpenDelivery?:()=>void
}){
  const [batchReviewer,setBatchReviewer]=useState(()=>state.reviewer||storedReviewerName)
  const [copiedKey,setCopiedKey]=useState('')
  const [sheetOpen,setSheetOpen]=useState(false)
  const lastTriggerRef=useRef(openSheetTrigger??0)
  useEffect(()=>{
    const next=openSheetTrigger??0
    if(next>lastTriggerRef.current){
      lastTriggerRef.current=next
      setSheetOpen(true)
    }
  },[openSheetTrigger])
  useEffect(()=>{
    setSheetOpen(false)
  },[state.draft,state.version])

  const finalText=reviewedText(state)
  const safeDraft=useMemo(()=>buildSafeRevisedDraft(cx,rows),[cx,rows])
  const unresolvedAi=useMemo(()=>(aiConflicts??[]).filter(c=>!c.choice),[aiConflicts])
  const snapshot=useMemo(()=>buildReviewSnapshot(cx,state,'',aiConflicts,{previousRevision,aiOverlays}),[cx,state,aiConflicts,previousRevision,aiOverlays])
  const copyableRevisedText=aiBlockedByParse?'':(issuedReady&&finalText?finalText:snapshot.revisedBrief)
  const workgroupBriefText=copyableRevisedText
    ? `【滇池水华简报核查口径】${copyableRevisedText}（依据：${snapshot.allCitations.length?snapshot.allCitations.map(c=>c.text).join('；'):`锁定 ${cx.visible.length} 格 × ${cx.info.frames.length} 期 Sentinel-2 FAI 档案与对应月报`}；缺测不插值，表层水华不直接等同断面水质达标。）`
    : ''
  const auditChecklistText=rows.length
    ? ['滇池水华简报核查对照清单（'+cx.info.name+' · '+cx.info.event.start+' 至 '+cx.info.event.end+'）',
        ...rows.map(r=>`${r.sentence}. [${r.verdict}/${r.decision}] 原句：${r.text}${r.replacement||r.suggestion?'\n   建议：'+(r.replacement||r.suggestion):''}\n   证据：${r.refs.length?r.refs.length+' 条逐期格网':'批次级 '+cx.visible.length+' 格 × '+cx.info.frames.length+' 月'}${r.reason?'\n   裁决理由：'+r.reason:''}`)].join('\n\n')
    : ''

  async function copyOutput(key:string,value:string){
    if(!value.trim())return
    try{
      await navigator.clipboard.writeText(value)
      setCopiedKey(key)
      window.setTimeout(()=>setCopiedKey(k=>k===key?'':k),2200)
    }catch{
      onNotice('当前环境不支持自动复制，请选中下方文本手动复制。')
    }
  }

  function batchAdoptAll(){
    if(issued||dirty||anyPending||!rows.some(r=>!r.decidedAt))return
    const signer=batchReviewer.trim()
    if(!signer){onNotice('批量裁决前请先填写复核人姓名或代号。');return}
    if(piiHint(signer)){onNotice(piiHint(signer));return}
    if(!window.confirm(`确认由「${signer}」按全部规则建议批量记录人工意见？（不替代人工核对，保存后仍可另起修订修改）`))return
    onRememberReviewer(signer)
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
    onNotice(updated.some(r=>r.decision==='要求补证')
      ?'已批量记录意见；存在需补证或人工改写片段，签发前请补充修订。'
      :'已全部按规则建议完成人工裁决留痕，可前往「成果交接与质量审计」签发。')
  }

  return <>
    <div className="claim-result">
      <strong>{issuedReady?'逐句意见已齐，待负责人签发':'待审稿 · '+rows.filter(r=>r.decidedAt).length+'/'+rows.length+' 已审'}</strong>
      {copyableRevisedText
        ?<p>{issuedReady&&finalText?finalText:`参考安全修订稿（待人工裁决签发）：${copyableRevisedText}`}</p>
        :<div className="claim-safe-blocked" role="status">
          {safeDraft.blockers.length>0&&<>
            <p className="claim-issue"><strong>不能自动生成安全修订稿，请人工改写</strong>（存在 {safeDraft.blockers.length} 处未纠正的矛盾、缺证或范围不明片段，已阻断复制以免带入错误断言）：</p>
            <ul>
              {safeDraft.blockers.map((b,bi)=><li key={bi}>第 {b.sentence} 句「{b.text}」（{b.verdict}）：{b.reason}</li>)}
            </ul>
          </>}
          {aiBlockedByParse&&<>
            <p className="claim-issue"><strong>存在 {Math.max(1,unresolvedAi.length)} 处 AI 与规则解析分歧，暂缓复制定稿</strong>（请先选择采信规则或 AI 要素并完成人工复核，或导出写明分歧的一页核查单 / PDF）：</p>
            {unresolvedAi.length>0&&<ul>
              {unresolvedAi.map(c=><li key={c.index}>第 {c.sentence} 句「{c.quote}」：规则判定「{c.ruleVerdict}」 vs AI 解析「{c.aiVerdict}」（{c.aiReason}）</li>)}
            </ul>}
          </>}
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
    </div>
    {sheetOpen&&<Suspense fallback={null}>
      <ReviewSheetModal open={sheetOpen} onClose={()=>setSheetOpen(false)} runName={cx.info.name}
        periodLabel={`${cx.info.event.start} 至 ${cx.info.event.end}`} version={state.version}
        reviewer={batchReviewer||state.reviewer||storedReviewerName} rows={rows} focusedRow={selected} aiConflicts={aiConflicts}
        aiRunMeta={aiRunMeta} snapshot={snapshot} previousRevision={previousRevision} issued={issuedAt}/>
    </Suspense>}
  </>
}
