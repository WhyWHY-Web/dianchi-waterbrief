import {H03_AI_REPLAY} from './ai-demo-replay.ts'
import {ruleSpans} from './brief-language.ts'
import type {ClaimRow} from './claim-review.ts'

export default function H03ReplayPanel({
  rows,
  hasGaps,
  aiCandidateCount,
  humanAckDone,
  showReplayBox,
  h03ReplayAck,
  onToggleAck,
}:{
  rows:ClaimRow[]
  hasGaps:boolean
  aiCandidateCount:number
  humanAckDone:boolean
  showReplayBox:boolean
  h03ReplayAck:boolean
  onToggleAck:()=>void
}){
  const ruleRiskCount=ruleSpans(rows,hasGaps).length
  return <div className="claim-ai-triage" role="region" aria-label="AI 辅助边界三段式">
    <div className="claim-ai-triage-row">
      <span>规则风险 {ruleRiskCount} 项</span>
      <span>AI 补充 {aiCandidateCount} 项（仅作候选，不自动改判）</span>
      <span>人工确认：{humanAckDone?'已确认':'待确认'}</span>
    </div>
    {showReplayBox&&<div className="claim-ai-replay">
      <div className="claim-ai-replay-head">
        <strong>AI 补充 · 示例回放记录（非实时）</strong>
        <small>模型 {H03_AI_REPLAY.model} · 记录日期 {H03_AI_REPLAY.recordedAt} · 数字越界 {H03_AI_REPLAY.outsideCount} 处</small>
      </div>
      <ul>
        {H03_AI_REPLAY.risks.map(item=><li key={item.code}><b>{item.label}</b>：「{item.quote}」—— {item.detail}</li>)}
      </ul>
      <p className="claim-ai-replay-rewrite">示例建议改写：{H03_AI_REPLAY.rewrite}</p>
      <div className="claim-ai-supplement-actions">
        <button type="button" aria-pressed={h03ReplayAck} onClick={onToggleAck}>
          {h03ReplayAck?'已人工确认候选':'确认候选待复核'}
        </button>
        <small>此卡片展示真实模型留档结果（断网亦可查看）；点击下方「确认发送到云端复核」可发起实时模型校验。</small>
      </div>
    </div>}
  </div>
}
