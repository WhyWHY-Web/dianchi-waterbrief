import type {HandbookMatch} from './handbook-rules.ts'

function HighlightTriggerText({text,triggers}:{text:string;triggers:string[]}){
  if(!triggers.length)return <>{text}</>
  const escaped=triggers.filter(Boolean).map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).sort((a,b)=>b.length-a.length)
  if(!escaped.length)return <>{text}</>
  const re=new RegExp(`(${escaped.join('|')})`,'g')
  const parts=text.split(re)
  return <>{parts.map((seg,i)=>escaped.some(t=>new RegExp('^'+t+'$').test(seg))?<mark key={i} className="claim-trigger">{seg}</mark>:<span key={i}>{seg}</span>)}</>
}

export default function ClaimHandbookCard({text,handbook}:{text:string;handbook:HandbookMatch}){
  return <div className="claim-handbook-card" aria-label="原子事实与原件出处">
    <p className="claim-trigger-line"><strong>触发词标注：</strong><HighlightTriggerText text={text} triggers={handbook.triggerWords}/></p>
    <div className="claim-atomic-grid">
      <span><small>时间</small>{handbook.atomicFacts.time??'—'}</span>
      <span><small>空间</small>{handbook.atomicFacts.space??'—'}</span>
      <span><small>指标</small>{handbook.atomicFacts.metric??'—'}</span>
      <span><small>统计</small>{handbook.atomicFacts.stat??'—'}</span>
      <span><small>分母/基期</small>{handbook.atomicFacts.denominator??'—'}</span>
    </div>
    <div className="claim-cites-box">
      <strong>原件出处（{handbook.category}）</strong>
      {handbook.citations.map(c=><p key={c.code}><b>{c.code}</b> {c.label} · <span>{c.pageRef}</span>：{c.quote}</p>)}
    </div>
    {handbook.conflictPassages&&<div className="claim-conflict-grid" role="region" aria-label="同源内部冲突对照">
      <div><small>{handbook.conflictPassages[0].location}</small><p>{handbook.conflictPassages[0].text}</p></div>
      <div><small>{handbook.conflictPassages[1].location}</small><p>{handbook.conflictPassages[1].text}</p></div>
    </div>}
    {handbook.missingEvidence.length>0&&<p className="claim-issue"><strong>缺失证据：</strong>{handbook.missingEvidence.join('；')}</p>}
    <p><small>复核指引：{handbook.recheckStep}</small></p>
  </div>
}
