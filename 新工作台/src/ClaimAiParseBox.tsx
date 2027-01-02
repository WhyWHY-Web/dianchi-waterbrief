import type {Verdict} from './claim-review.ts'
import type {LakeAiOverlay} from './lake-claim-ai.ts'
import {activeUrl,isAiConfigured} from './ai-config.ts'

export function ClaimAiConfirm({
  reviewModel,
  timeoutSec,
  draft,
  canSubmit,
  onConfirm,
  onCancel,
}:{
  reviewModel:string
  timeoutSec:number
  draft:string
  canSubmit:boolean
  onConfirm:()=>void
  onCancel:()=>void
}){
  const configured=isAiConfigured()
  const proxyUrl=activeUrl()
  return <div className="claim-send-confirm" role="region" aria-label="AI 结构化解析发送确认">
    <strong>{configured?'AI 结构化解析（实验性）· 发送前确认（尚未发出任何网络请求）':'AI 结构化解析 · 当前版本未配置模型代理'}</strong>
    <ul>
      <li>代理通道：{configured
        ?<><code>{proxyUrl}</code>（受控代理转发 {reviewModel}，单次超时 {timeoutSec} 秒自动回落本地规则）</>
        :'当前站点未配置 AI 代理，仅运行本地规则核查（无外发通道）'}</li>
      <li>发送字段：{configured?`仅发送当前脱敏原句（${draft.length} 字），不传 281 格档案与用户身份`:'不发送任何文本到云端，全部保留在浏览器本地'}</li>
      <li>约束：模型只抽 <code>quote / scope / cells / period / metric / value / claim</code>；不许造数、不许越界、不许判对错，与规则冲突时并列展示</li>
    </ul>
    {configured&&<div className="claim-send">
      <p>{draft.trim()||'请先输入脱敏简报文本再发送。'}</p>
    </div>}
    <div className="claim-ai-controls">
      {configured&&<button type="button" className="claim-action" disabled={!canSubmit} onClick={onConfirm}>确认执行 AI 结构化解析</button>}
      <button type="button" onClick={onCancel}>{configured?'取消（仅用本地规则）':'关闭'}</button>
    </div>
  </div>
}

export function ClaimAiConflict({
  ruleVerdict,
  ruleGap,
  aiOverlay,
  conflictChoice,
  onChooseConflict,
}:{
  ruleVerdict:Verdict
  ruleGap?:string
  aiOverlay:LakeAiOverlay
  conflictChoice?:'rule'|'ai'
  onChooseConflict?:(choice:'rule'|'ai')=>void
}){
  if(aiOverlay.parseSource!=='解析不一致')return null
  return <div className="claim-conflict-grid" role="region" aria-label="规则与 AI 解析不一致">
    <div>
      <small>规则解析 · {ruleVerdict}</small>
      <p>{ruleGap||'规则未发现具体越界或按泛化口径处理。'}</p>
      {onChooseConflict&&<button type="button" aria-pressed={conflictChoice==='rule'} onClick={()=>onChooseConflict('rule')}>
        {conflictChoice==='rule'?'已选规则解析':'采信规则解析'}
      </button>}
    </div>
    <div>
      <small>AI 解析 · {aiOverlay.aiVerdict}{aiOverlay.aiRiskCode?`（${aiOverlay.aiRiskCode}）`:''}</small>
      <p>{aiOverlay.aiReason}</p>
      {onChooseConflict&&<button type="button" aria-pressed={conflictChoice==='ai'} onClick={()=>onChooseConflict('ai')}>
        {conflictChoice==='ai'?'已选 AI 要素':'采信 AI 结构化要素'}
      </button>}
    </div>
  </div>
}

export function ClaimAiExtras({extras}:{extras:LakeAiOverlay[]}){
  if(!extras.length)return null
  return <div className="claim-ai-box" role="region" aria-label="AI 结构化解析额外识别片段">
    <strong>AI 额外识别待核片段（未匹配原规则句段，不自动改判）：</strong>
    {extras.map((ex,ei)=><p key={ei}>「{ex.quote}」 → {ex.aiVerdict}（{ex.aiRiskCode??ex.extracted.claim}）：{ex.aiNextStep}</p>)}
  </div>
}

export function ClaimAiIncrementCard({
  ruleVerdict,
  ruleGap,
  aiOverlay,
  droppedCount = 0,
}:{
  ruleVerdict:Verdict
  ruleGap?:string
  aiOverlay:LakeAiOverlay
  droppedCount?:number
}){
  const agree=aiOverlay.parseSource!=='解析不一致'&&aiOverlay.aiVerdict===ruleVerdict
  const sourceBadge=aiOverlay.parseSource==='解析不一致'?'规则与 AI 分歧（人工裁决）':agree?'与本地规则一致 · 无额外越界':`AI 语义补充 · ${aiOverlay.parseSource}`
  return <div className="claim-ai-box" role="region" aria-label="规则与 AI 语义对照增量">
    <div className="claim-ai-head">
      <strong>AI 新增了什么 / 哪里不同（规则 vs AI 语义对照）</strong>
      <span className="claim-ai-badge">{sourceBadge}</span>
    </div>
    <p style={{margin:'4px 0'}}><small>本地规则已检出：</small><b>{ruleVerdict}</b> · {ruleGap||'未触发规则矛盾'}</p>
    <p style={{margin:'4px 0'}}><small>AI 语义补充（关联片段「{aiOverlay.quote}」）：</small>{agree?'未发现规则之外的新增越界；保留本地规则结论。':`${aiOverlay.aiVerdict} — ${aiOverlay.aiReason}`}</p>
    {aiOverlay.extracted.relation_spans&&<p style={{margin:'4px 0'}}><small>跨句关联识别：</small>由「{aiOverlay.extracted.relation_spans[0]}」推至「{aiOverlay.extracted.relation_spans[1]}」</p>}
    {droppedCount>0&&<p style={{margin:'4px 0'}}><small>校验防线：已丢弃 {droppedCount} 条未通过原文子串 / 白名单校验的 AI 输出。</small></p>}
  </div>
}

export function ClaimAiFields({aiOverlay}:{aiOverlay:LakeAiOverlay}){
  return <details className="claim-structured-details">
    <summary>解析字段（来源：{aiOverlay.parseSource}）</summary>
    <div className="claim-atomic-grid">
      <span><small>作用域</small>{aiOverlay.extracted.scope}</span>
      <span><small>格号</small>{aiOverlay.extracted.cells.join('、')||'无'}</span>
      <span><small>期次</small>{aiOverlay.extracted.period??'无'}</span>
      <span><small>指标 / 值</small>{aiOverlay.extracted.metric}{aiOverlay.extracted.value!=null?` = ${aiOverlay.extracted.value}`:''}</span>
      <span><small>断言类目</small>{aiOverlay.extracted.claim}{aiOverlay.extracted.negated?'（否定）':''}{aiOverlay.extracted.caution?'（审慎）':''}</span>
    </div>
  </details>
}
