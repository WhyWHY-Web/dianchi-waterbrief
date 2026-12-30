import {useEffect,useMemo,useState} from 'react'
import {normalizeCounts,periodCounts} from '../server/brief-facts.ts'
import type {ClaimRow} from './claim-review.ts'
import {formatEvidenceLabel} from './evidence-label.ts'
import {summarizeBatchGaps} from './lake-gaps.ts'
import type {Context} from './recovery-data.ts'

export default function EvidenceList({cx,row,revised=false}:{cx:Context;row:ClaimRow;revised?:boolean}){
  const {spec,frames}=cx.info
  const [focus,setFocus]=useState('')
  const [query,setQuery]=useState('')
  const [limit,setLimit]=useState(40)
  useEffect(()=>{setQuery('');setLimit(40)},[row.start,row.text])
  const cells=new Map(cx.visible.map(c=>[c.id,c]))
  const step=normalizeCounts(row.text).match(/第(\d+)期/)
  const counts=row.kind==='rebound'&&!row.subject.match(/R\d+C\d+/)&&step?
    periodCounts(cx.visible,frames,frames.findIndex(f=>f.phase==='after'&&f.step===Number(step[1]))):null
  const needle=query.trim().toLowerCase()
  const filteredRefs=useMemo(()=>!needle?row.refs:row.refs.filter(ref=>{
    const frame=frames[ref.frame]
    return ref.cell.toLowerCase().includes(needle)||(frame&&(frame.start+' '+frame.end).toLowerCase().includes(needle))
  }),[row.refs,frames,needle])
  const shownRefs=filteredRefs.slice(0,limit)
  const batchGaps=useMemo(()=>summarizeBatchGaps(cx.visible,frames),[cx.visible,frames])
  const validSlots=batchGaps.validSlots
  const missingSlots=batchGaps.missingSlots
  return <section aria-label="审稿证据">
    {!revised&&!row.refs.length
      ?<h4>批次级证据 · 未绑定单格</h4>
      :<h4>{revised?'修订依据 · '+row.verdict:'逐期证据'} · {row.refs.length} 条</h4>}
    {revised?<p>{row.text}</p>:<>
      <p>核对 {cells.size} 个 250 m 格网的 {spec.index} 观测。缺测不推断为无水华，断面水质另查月报。</p>
    </>}
    {counts&&<p>整批 {counts.total} 格 · 第 {counts.step} 期新增 {counts.new} 格，累计 {counts.cumulative} 格首次达线，当期 {counts.valid}/{counts.total} 格有效。</p>}
    {!row.refs.length?(!revised
      ?((row.understanding.cells.length>0||/R\d+C\d+/i.test(row.text))
        ?<p>未能将该句绑定到已锁定批次中的对应格网或期次记录，请按右侧核查说明补充格号、期次或改写。</p>
        :<p>本句未指定单个格网，按当前锁定批次核对：<strong>{cells.size} 格 × {frames.length} 月</strong>，有效 {validSlots.toLocaleString('en-US')} 个格期、缺测 {missingSlots.toLocaleString('en-US')} 个格期{batchGaps.knownTotal>0?`（${batchGaps.breakdownText}）`:''}（本句属于全湖范围或云遮缺测口径风险，点左侧地图任意格网可查当月实测）。</p>)
      :<p>当前修订句暂未匹配到可定位的格网记录，请核对格号或观测范围。</p>):<>
      <small>选择一条记录可定位到对应格网和日期。</small>
      {row.refs.length>20&&<input type="search" className="claim-ref-search" aria-label="按格号或年月筛选证据" placeholder="找格号或月份，如 R01C10、2025-07" value={query} onChange={e=>{setQuery(e.target.value);setLimit(40)}}/>}
      <div className="claim-refs">
        {shownRefs.map(ref=>{
          const frame=frames[ref.frame],cell=cells.get(ref.cell)!
          if(!cell||!frame)return <p key={ref.id}>无法定位引用，请核对批次。</p>
          return <button type="button" key={ref.id} aria-pressed={focus===ref.id} title={ref.id}
            onClick={()=>{setFocus(ref.id);cx.change({cell:ref.cell,frame:ref.frame})}}>
            <span><b>{ref.cell}</b> · {frame.start} 至 {frame.end}</span>
            <span>{spec.index} <strong>{cell.level[ref.frame]?.toFixed(5)??'缺测'}</strong></span>
          </button>
        })}
        {!shownRefs.length&&<small>未找到匹配「{query.trim()}」的逐期记录。</small>}
      </div>
      {filteredRefs.length>shownRefs.length&&<button type="button" className="claim-refs-more" onClick={()=>setLimit(n=>n+40)}>
        再看 40 条（已显示 {shownRefs.length} / {filteredRefs.length} 条）
      </button>}
      {focus&&<small>证据编号 {formatEvidenceLabel(focus)}</small>}
    </>}
    {row.external?.map(e=><div key={e.id} className="claim-counter">
      <h4>早于事件的影像反证</h4><p>{e.text}</p>
      <p>下一步核对历史地表用途与巡护记录，再对照北部林缘和南部林冠。</p>
      <button type="button" onClick={()=>cx.change({patrol:'site'})}>查看日期影像与共同像元表</button>
      <small>证据 {formatEvidenceLabel(e.id)} · {cx.info.spec.version}</small>
    </div>)}
  </section>
}
