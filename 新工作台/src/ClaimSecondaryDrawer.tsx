import {useState} from 'react'
import type {Context} from './recovery-data.ts'
import {briefExamples} from './brief-examples.ts'
import {WALKTHROUGH_STEPS} from './handbook-rules.ts'

export type DraftHistoryItem={id:string;at:string;draft:string;summary:string}

export default function ClaimSecondaryDrawer({
  cx,
  disabled,
  issued,
  aiSummary,
  historyList,
  onSelectExample,
  onSelectHistory,
  onClearHistory,
  onInspectAiDemo,
}:{
  cx:Context
  disabled:boolean
  issued?:boolean
  aiSummary:string
  historyList:DraftHistoryItem[]
  onSelectExample:(id:string,text:string)=>void
  onSelectHistory:(draft:string)=>void
  onClearHistory:()=>void
  onInspectAiDemo?:()=>void
}){
  const [walkIdx,setWalkIdx]=useState<number|null>(null)
  const examples=briefExamples(cx)
  return <div style={{display:'grid',gap:10}}>
    <p className="claim-ai-division">{aiSummary}</p>
    <div className="claim-walkthrough" role="region" aria-label="90 秒 4 句核心问题演练">
      <div className="claim-walkthrough-head">
        <strong>90 秒 4 句核查演练（手册案例闭环）</strong>
        <small>{walkIdx!==null?WALKTHROUGH_STEPS[walkIdx].takeaway:'点下面 4 步依次体验：口径纠偏 → 正确放行 → 待核源挂起 → 外推拦截 + 一页核查单'}</small>
      </div>
      <div className="claim-walkthrough-steps">
        {WALKTHROUGH_STEPS.map((w,wi)=><button type="button" key={w.id} aria-pressed={walkIdx===wi} disabled={disabled}
          onClick={()=>{setWalkIdx(wi);onSelectExample('walk-'+w.id,w.sentence)}}>
          <span>{w.stepLabel}</span> · {w.title}
        </button>)}
      </div>
    </div>
    <div className="claim-samples" role="group" aria-label="公开构造测试样句">
      <button type="button" disabled={disabled} onClick={()=>onSelectExample('four-demo','草海水华暂时消退说明滇池水质已稳定达标。云遮缺测说明没有水华。斗南湿地复绿证明全流域都改善了。水华减少完全是补水工程的功劳。')}>四处越界 · 构造简报</button>
      {examples.basic.filter(s=>!/石鼓|林格|林地|干旱/.test(s.text)).map(s=><button type="button" key={s.label} disabled={disabled} onClick={()=>onSelectExample('basic-'+s.label,s.text)}>{s.label}</button>)}
      {examples.prose.filter(s=>!/石鼓|林格|林地|干旱/.test(s.text)).map(s=><button type="button" key={s.label} disabled={disabled} onClick={()=>onSelectExample('prose-'+s.label,s.text)}>{s.label}</button>)}
      {onInspectAiDemo&&<button type="button" className="claim-ai-demo-btn" disabled={disabled||issued} onClick={onInspectAiDemo}>AI 补充示例 →</button>}
    </div>
    {historyList.length>0&&!issued&&<div className="claim-history">
      <strong>最近核查记录（{historyList.length} 条）</strong>
      <div className="claim-history-list">
        {historyList.map(item=><div key={item.id} className="claim-history-item">
          <div><small>{new Date(item.at).toLocaleString('zh-CN')} · {item.summary}</small><p>{item.draft.slice(0,56)}{item.draft.length>56?'…':''}</p></div>
          <button type="button" disabled={disabled} onClick={()=>onSelectHistory(item.draft)}>载入复核</button>
        </div>)}
        <button type="button" onClick={onClearHistory}>清空历史记录</button>
      </div>
    </div>}
  </div>
}
