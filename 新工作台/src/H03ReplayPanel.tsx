import {H03_AI_REPLAY} from './ai-demo-replay.ts'
import {ruleSpans} from './brief-language.ts'
import type {ClaimRow} from './claim-review.ts'

export default function H03ReplayPanel({
  rows,
  hasGaps,
  liveState,
  liveCount,
  liveMeta,
  humanAckDone,
  showReplayBox,
  h03ReplayAck,
  onToggleAck,
}:{
  rows:ClaimRow[]
  hasGaps:boolean
  liveState:'idle'|'pending'|'succeeded'|'failed'
  liveCount:number
  liveMeta?:string
  humanAckDone:boolean
  showReplayBox:boolean
  h03ReplayAck:boolean
  onToggleAck:()=>void
}){
  const ruleRiskCount=ruleSpans(rows,hasGaps).length
  const liveLabel=liveState==='succeeded'
    ?`当前实时 AI 补充 ${liveCount} 项（${liveMeta||'实时'} · 仅作候选）`
    :liveState==='failed'
      ?'当前实时 AI 补充 0 项（云端未完成，未计入回放）'
      :liveState==='pending'
        ?'当前实时 AI：正在核查…'
        :'当前实时 AI：待发送确认（0 项）'
  return <div className="claim-ai-triage" role="region" aria-label="AI 辅助边界三段式">
    <div className="claim-ai-triage-row">
      <span>规则风险 {ruleRiskCount} 项</span>
      <span>{liveLabel}</span>
      <span>人工确认：{humanAckDone?'已确认':'待确认'}</span>
    </div>
    {showReplayBox&&<div className="claim-ai-replay">
      <div className="claim-ai-replay-head">
        <strong>示例回放留档（非实时 · 不计入当前实时统计）</strong>
        <small>AI 补充 {H03_AI_REPLAY.risks.length} 项（回放） · 模型 {H03_AI_REPLAY.model} · 记录日期 {H03_AI_REPLAY.recordedAt} · 数字越界 {H03_AI_REPLAY.outsideCount} 处</small>
      </div>
      <ul>
        {H03_AI_REPLAY.risks.map(item=><li key={item.code}><b>{item.label}</b>：「{item.quote}」—— {item.detail}</li>)}
      </ul>
      <p className="claim-ai-replay-rewrite">回放参考改写：{H03_AI_REPLAY.rewrite}</p>
      <div className="claim-ai-supplement-actions">
        <button type="button" aria-pressed={h03ReplayAck} onClick={onToggleAck}>
          {h03ReplayAck?'已人工确认回放候选':'确认回放候选待复核'}
        </button>
        <small>此卡片仅展示离线留档回放结果（断网亦可查看），与当前文本实时解析严格分开；仅当您点击「确认执行 AI 结构化解析」后才发起实时请求。</small>
      </div>
    </div>}
  </div>
}
