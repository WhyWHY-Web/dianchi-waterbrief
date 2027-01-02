import {useEffect,useMemo,useRef,useState} from 'react'
import {CheckSquare,Copy,Download,Printer,X} from 'lucide-react'
import {downloadText} from './assessment-export.ts'
import type {ClaimRow} from './claim-review.ts'
import {formatCitationKey,type AiConflictSummary,type PreviousRevisionInfo,type ReviewSnapshot} from './review-snapshot.ts'
import './review-sheet.css'

export type AiRunMeta={
  model:string
  traceId:string
  elapsedMs:number
  dropped:{index:number;reason:string}[]
  conflictsCount:number
}

type Props={
  open:boolean
  onClose:()=>void
  runName:string
  periodLabel:string
  version:number
  reviewer:string
  rows:ClaimRow[]
  focusedRow?:ClaimRow
  aiConflicts?:AiConflictSummary[]
  aiRunMeta?:AiRunMeta
  snapshot?:ReviewSnapshot
  previousRevision?:PreviousRevisionInfo
  issued?:string
}

const handoffChecks=[
  {id:'cite',label:'原文能找到',hint:'每条核查出处均已对照原件章节与页码（含印刷页 / PDF 页）'},
  {id:'zero',label:'缺测没有填零',hint:'云遮缺测、未测点及月报「本段未列」项均已保留空值，未写成 0'},
  {id:'evidence',label:'新增事实已有证据',hint:'改写稿未夹带任何原件与观测之外的新增数值或空间外推'},
] as const

export default function ReviewSheetModal({open,onClose,runName,periodLabel,version,reviewer,rows,focusedRow,aiConflicts,aiRunMeta,snapshot,previousRevision,issued}:Props){
  const dialogRef=useRef<HTMLDialogElement>(null)
  const [scopeMode,setScopeMode]=useState<'single'|'all'>(focusedRow?'single':'all')
  const [checks,setChecks]=useState<Record<string,boolean>>({cite:false,zero:false,evidence:false})
  const [copied,setCopied]=useState(false)

  useEffect(()=>{
    const el=dialogRef.current
    if(!el)return
    if(open&&!el.open)el.showModal()
    else if(!open&&el.open)el.close()
  },[open])

  const items=useMemo(()=>{
    if(scopeMode==='single'&&focusedRow)return [focusedRow]
    return rows
  },[scopeMode,focusedRow,rows])

  const allChecked=handoffChecks.every(c=>checks[c.id])
  const effectiveConflicts=snapshot?.aiConflicts??aiConflicts??[]
  const effectivePrev=snapshot?.previousRevision??previousRevision
  const signoffText=issued?`已签发（${issued.slice(0,10)}）`:snapshot?.signoffStatus==='reviewed'?'已人工复核 · 未签发':'未签发（仅作内部核对）'

  const conflictForRow=(r:ClaimRow)=>effectiveConflicts.filter(c=>c.sentence===r.sentence||r.text.includes(c.quote)||c.quote.includes(r.text))
  const unresolvedCount=effectiveConflicts.filter(c=>!c.choice).length
  const hasBlockingRisk=rows.some(r=>r.verdict!=='支持')||unresolvedCount>0

  const markdown=useMemo(()=>{
    const lines=[
      '# 滇池水华简报逐句一页核查单',
      `- 范围：${scopeMode==='single'&&focusedRow?`当前片段（第 ${focusedRow.sentence} 句）`:`整稿（全部 ${rows.length} 条片段）`}`,
      `- 批次：${runName}（${periodLabel}） · 第 ${version} 版${snapshot?` · 批次号 ${snapshot.run.slice(0,12)}`:''}`,
      `- 签发状态：${signoffText}`,
      `- 复核人：${reviewer||'待填写'} · 核查时间：${new Date().toLocaleString('zh-CN')}`,
      ...(unresolvedCount?[`- AI 与规则解析分歧：共 ${unresolvedCount} 处未裁决（需人工确认后方可定稿）`]:[]),
      ...(aiRunMeta?[`- AI 结构化解析元数据：${aiRunMeta.model} · 追踪 ${aiRunMeta.traceId||'—'} · 耗时 ${aiRunMeta.elapsedMs} ms · 校验丢弃 ${aiRunMeta.dropped.length} 条${aiRunMeta.dropped.length?`（${aiRunMeta.dropped.map(d=>d.reason).join('、')}）`:''}`]:[]),
      ...(hasBlockingRisk?[`- 安全修订稿状态：存在未解决冲突或未裁决 AI 分歧，阻断定稿复制`]:[]),
      '',
    ]
    if(effectivePrev){
      lines.push('## 改前原句与修订对照')
      lines.push(`- **改前原句（第 ${effectivePrev.version} 版）**：${effectivePrev.draft}`)
      lines.push(`- **改前为什么错**：${effectivePrev.whyWrong}`)
      lines.push(`- **当前复查稿（第 ${version} 版）**：${rows.map(r=>r.text).join('，')}`)
      lines.push('')
    }
    lines.push('## 交接前人工三项终检')
    lines.push(...handoffChecks.map(c=>`- [${checks[c.id]?'x':' '}] **${c.label}**：${c.hint}`))
    lines.push('', '## 逐句核查明细')
    for(const r of items){
      const rowConflicts=conflictForRow(r)
      const snapClaim=snapshot?.claims.find(c=>c.sentence===r.sentence&&c.span[0]===r.start)
      const verdictText=rowConflicts.some(c=>!c.choice)?`${r.verdict} / AI解析不一致（待人工复核）`:r.verdict
      lines.push(`### 第 ${r.sentence} 句 · 判定：${verdictText} · 人工裁决：${r.decision}`)
      lines.push(`- **原文**：${r.text}`)
      if(snapClaim?.identity){
        const id=snapClaim.identity
        lines.push(`- **证据标识**：${id.objectKind} ${id.objectId} · ${id.ym} · ${id.zone} · ${id.metric}${id.sceneId?` · 场景 ${id.sceneId}`:''}${id.reportPageRef?` · ${id.reportPageRef}`:''}`)
      }
      if(r.zoneChecks?.length){
        lines.push(`- **分区核对**：${r.zoneChecks.map(z=>`${z.zone}（原句:${z.claimed} / 月报:${z.actual} / ${z.matched?'相符':'矛盾'}）`).join('；')}`)
      }
      for(const c of rowConflicts){
        lines.push(`- **规则与 AI 分歧**：规则判定「${c.ruleVerdict}」 vs AI 解析「${c.aiVerdict}」（${c.aiReason}）${c.choice?` · 人工已暂选：${c.choice==='ai'?'AI 要素':'规则解析'}`:' · 尚未选择'}`)
      }
      if(snapClaim?.aiIncrement){
        lines.push(`- **AI 增量补充**：${snapClaim.aiIncrement}`)
      }
      if(r.citationKeys?.length){
        lines.push(`- **定位出处**：${r.citationKeys.map(k=>formatCitationKey(k)).join('；')}`)
      }
      if(r.handbook){
        const af=r.handbook.atomicFacts
        lines.push(`- **原子事实**：时间=${af.time??'—'}；空间=${af.space??'—'}；指标=${af.metric??'—'}；统计=${af.stat??'—'}；分母/基期=${af.denominator??'—'}`)
        if(r.handbook.triggerWords.length)lines.push(`- **触发词**：${r.handbook.triggerWords.join('、')}`)
        if(r.handbook.citations.length)lines.push(`- **原件出处**：${r.handbook.citations.map(c=>`${c.code}（${c.label} · ${c.pageRef}）`).join('；')}`)
        if(r.handbook.conflictPassages){
          lines.push(`- **同源冲突出处 A（${r.handbook.conflictPassages[0].location}）**：${r.handbook.conflictPassages[0].text}`)
          lines.push(`- **同源冲突出处 B（${r.handbook.conflictPassages[1].location}）**：${r.handbook.conflictPassages[1].text}`)
        }
        if(r.handbook.missingEvidence.length)lines.push(`- **缺失证据**：${r.handbook.missingEvidence.join('；')}`)
        lines.push(`- **复核建议**：${r.handbook.recheckStep}`)
      }else if(r.gaps.length){
        lines.push(`- **核查说明**：${r.gaps.join('；')}`)
      }
      if(r.replacement||r.suggestion)lines.push(`- **最小改写**：${r.replacement||r.suggestion}`)
      if(r.reason)lines.push(`- **裁决理由**：${r.reason}`)
      lines.push('')
    }
    return lines.join('\n')
  },[runName,periodLabel,version,reviewer,checks,items,effectivePrev,signoffText,snapshot,unresolvedCount,hasBlockingRisk,aiRunMeta])

  if(!open)return null

  return <dialog ref={dialogRef} className="claim-sheet-dialog" aria-label="一页核查单" onCancel={e=>{e.preventDefault();onClose()}}>
    <header className="claim-sheet-head">
      <div>
        <h3>一页核查单（交接签发对照页）</h3>
        <small>{runName} · {periodLabel} · 第 {version} 版 · 复核人：{reviewer||'待填写'} · <b>{signoffText}</b></small>
      </div>
      <div className="claim-sheet-tools">
        {focusedRow&&rows.length>1&&<button type="button" onClick={()=>setScopeMode(m=>m==='single'?'all':'single')}>
          {scopeMode==='single'?`当前：当前片段 · 切换整稿（${rows.length} 条）`:`当前：整稿（${rows.length} 条） · 切回当前片段`}
        </button>}
        <button type="button" aria-label="关闭一页核查单" onClick={onClose}><X size={18}/></button>
      </div>
    </header>

    <div className="claim-sheet-body">
      {aiRunMeta&&<section className="claim-sheet-card" aria-label="AI 结构化解析运行记录">
        <div className="claim-sheet-card-head">
          <strong>AI 结构化解析与防幻觉校验记录</strong>
          <small>{aiRunMeta.model} · {aiRunMeta.elapsedMs} ms · 追踪 {aiRunMeta.traceId||'—'}</small>
        </div>
        <p>冲突数：{aiRunMeta.conflictsCount} 处 · 校验拦截/丢弃：{aiRunMeta.dropped.length} 条{aiRunMeta.dropped.length?`（原因：${aiRunMeta.dropped.map(d=>`#${d.index + 1} ${d.reason}`).join('；')}）`:'（全部通过原文子串与白名单校验）'}</p>
      </section>}

      {effectivePrev&&<section className="claim-sheet-card" aria-label="改前原句与改写对照">
        <div className="claim-sheet-card-head">
          <strong>改前为什么错（第 {effectivePrev.version} 版 → 第 {version} 版复查）</strong>
          <small>{signoffText}</small>
        </div>
        <p><strong>改前原句：</strong>{effectivePrev.draft}</p>
        <p className="claim-issue"><strong>改前问题：</strong>{effectivePrev.whyWrong}</p>
        <p><strong>当前复查稿：</strong>{rows.map(r=>r.text).join('，')}</p>
      </section>}

      <section className="claim-sheet-checklist" aria-label="交接前人工三项终检">
        <h4><CheckSquare size={16}/> 交接前人工三项终检（须全部勾选确认）</h4>
        <div className="claim-sheet-checks">
          {handoffChecks.map(item=><label key={item.id} className="claim-consent">
            <input type="checkbox" checked={!!checks[item.id]} onChange={e=>setChecks(prev=>({...prev,[item.id]:e.target.checked}))}/>
            <span><strong>{item.label}</strong>：{item.hint}</span>
          </label>)}
        </div>
        <small role="status">{allChecked?'三项人工终检已确认，可打印或随交接导出。':'请逐项核对原件、缺测留空与改写证据后勾选。'}</small>
      </section>

      {items.map(r=>{
        const rowConflicts=conflictForRow(r)
        const hasUnresolved=rowConflicts.some(c=>!c.choice)
        const snapClaim=snapshot?.claims.find(c=>c.sentence===r.sentence&&c.span[0]===r.start)
        return <article key={r.start} className="claim-sheet-card">
        <div className="claim-sheet-card-head">
          <strong>第 {r.sentence} 句</strong>
          <span className="claim-verdict-badge" data-verdict={hasUnresolved?'待人工复核':r.verdict}>{hasUnresolved?`${r.verdict} · AI分歧`:r.verdict}</span>
          <small>裁决：{r.decision} · {signoffText}</small>
        </div>
        <p><strong>原句：</strong>{r.text}</p>
        {snapClaim?.identity&&<p><small>证据标识：{snapClaim.identity.objectKind} {snapClaim.identity.objectId} · {snapClaim.identity.ym} · {snapClaim.identity.zone} · {snapClaim.identity.metric}{snapClaim.identity.sceneId?` · 场景 ${snapClaim.identity.sceneId}`:''}{snapClaim.identity.reportPageRef?` · ${snapClaim.identity.reportPageRef}`:''}</small></p>}
        {r.zoneChecks&&r.zoneChecks.length>0&&<div className="research-table" style={{margin:'6px 0'}}>
          <table>
            <thead><tr><th>区域</th><th>原句</th><th>月报原值</th><th>核对</th></tr></thead>
            <tbody>{r.zoneChecks.map((z,zi)=><tr key={zi}><td>{z.zone}</td><td>{z.claimed}</td><td>{z.actual}</td><td>{z.matched?'相符':'矛盾'}</td></tr>)}</tbody>
          </table>
        </div>}
        {rowConflicts.map(c=><p key={c.index} className="claim-issue">
          <strong>规则与 AI 分歧：</strong>规则判定「{c.ruleVerdict}」 vs AI 解析「{c.aiVerdict}」（{c.aiReason}）{c.choice?` · 人工暂选：${c.choice==='ai'?'AI 要素':'规则解析'}`:' · 尚未选择'}
        </p>)}
        {snapClaim?.aiIncrement&&<p><strong>AI 增量补充：</strong>{snapClaim.aiIncrement}</p>}
        {r.citationKeys&&r.citationKeys.length>0&&<div className="claim-sheet-cites">
          <strong>原件与格网出处：</strong>
          {r.citationKeys.map((k,ki)=><p key={ki}>{formatCitationKey(k)}{k.type==='monthly'&&k.href?<> · <a href={k.href} target="_blank" rel="noreferrer">原件链接</a></>:null}</p>)}
        </div>}
        {r.handbook&&<>
          <div className="claim-atomic-grid">
            <span><small>时间</small>{r.handbook.atomicFacts.time??'—'}</span>
            <span><small>空间</small>{r.handbook.atomicFacts.space??'—'}</span>
            <span><small>指标</small>{r.handbook.atomicFacts.metric??'—'}</span>
            <span><small>统计</small>{r.handbook.atomicFacts.stat??'—'}</span>
            <span><small>分母/基期</small>{r.handbook.atomicFacts.denominator??'—'}</span>
          </div>
          {r.handbook.triggerWords.length>0&&<p><small>触发词：</small>{r.handbook.triggerWords.join('、')}</p>}
          <div className="claim-sheet-cites">
            <strong>原件出处：</strong>
            {r.handbook.citations.map(c=><p key={c.code}><b>{c.code}</b> {c.label}（{c.pageRef}）—— {c.quote}</p>)}
          </div>
          {r.handbook.conflictPassages&&<div className="claim-conflict-grid">
            <div><small>{r.handbook.conflictPassages[0].location}</small><p>{r.handbook.conflictPassages[0].text}</p></div>
            <div><small>{r.handbook.conflictPassages[1].location}</small><p>{r.handbook.conflictPassages[1].text}</p></div>
          </div>}
          {r.handbook.missingEvidence.length>0&&<p className="claim-issue"><strong>缺失证据：</strong>{r.handbook.missingEvidence.join('；')}</p>}
        </>}
        {!r.handbook&&r.gaps.length>0&&<p className="claim-issue"><strong>核查要点：</strong>{r.gaps.join('；')}</p>}
        {(r.replacement||r.suggestion)&&<p><strong>最小改写：</strong>{r.replacement||r.suggestion}</p>}
        {r.reason&&<p><strong>裁决理由：</strong>{r.reason}</p>}
      </article>})}
    </div>

    <footer className="claim-sheet-foot">
      <button type="button" onClick={async()=>{
        try{await navigator.clipboard.writeText(markdown);setCopied(true);setTimeout(()=>setCopied(false),2000)}catch{}
      }}><Copy size={15}/> {copied?'已复制核查单':'复制核查单 Markdown'}</button>
      <button type="button" onClick={()=>downloadText(`滇池简报一页核查单-v${version}.md`,markdown,'text/markdown;charset=utf-8')}>
        <Download size={15}/> 下载核查单 (.md)
      </button>
      <button type="button" className="claim-action" onClick={()=>window.print()}>
        <Printer size={15}/> 打印 / 另存 PDF
      </button>
    </footer>
  </dialog>
}
