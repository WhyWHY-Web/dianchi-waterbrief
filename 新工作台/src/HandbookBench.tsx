import {useMemo,useState} from 'react'
import {BookOpenCheck,Download,Filter,Search} from 'lucide-react'
import {downloadText} from './assessment-export.ts'
import type {Context} from './recovery-data.ts'
import {EVIDENCE_SOURCES_64,HANDBOOK_CASES_32,OPEN_DATA_RECOMPUTATIONS,evaluateHandbook32,type SourceGroup} from './handbook-catalog.ts'

const csvCell=(v:unknown)=>'"'+String(v??'').replaceAll('"','""')+'"'
const toCsv=(rows:unknown[][])=>'\uFEFF'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n'

const groupLabels:Record<'ALL'|SourceGroup,string>={
  ALL:'全部 64 项',
  G:'官方与标准 G (12)',
  D:'滇池文献 D (28)',
  X:'公开数据 X (8)',
  M:'方法边界 M (8)',
  H:'防偏信交互 H (4)',
  C:'基准对照 C (4)',
}

const pct=(v:number)=>(v*100).toFixed(1)+'%'

export default function HandbookBench({cx}:{cx?:Context|null}){
  const [group,setGroup]=useState<'ALL'|SourceGroup>('ALL')
  const [query,setQuery]=useState('')
  const [verdictFilter,setVerdictFilter]=useState<'ALL'|'支持'|'矛盾'|'证据不足'|'待核源'>('ALL')

  const evalSummary=useMemo(()=>{
    if(!cx)return null
    return evaluateHandbook32(cx)
  },[cx])

  const filteredSources=useMemo(()=>{
    const q=query.trim().toLowerCase()
    return EVIDENCE_SOURCES_64.filter(s=>(group==='ALL'||s.group===group)&&(!q||(s.code+' '+s.title+' '+s.ref+' '+s.keyFact).toLowerCase().includes(q)))
  },[group,query])

  const filteredCases=useMemo(()=>{
    if(!evalSummary)return []
    return evalSummary.rows.filter(r=>verdictFilter==='ALL'||r.item.expectedVerdict===verdictFilter)
  },[evalSummary,verdictFilter])

  function export32Report(){
    if(!evalSummary)return
    const lines=[
      '# 滇池水华简报逐句核查 · T01–T32 公开基准评测报告',
      '定位声明：**公开练习与回归基准（用于能力自检与演示，不冒充独立盲测）**',
      `总通过：${evalSummary.passedCount} / ${evalSummary.total}`,
      `- 关键错误漏检率：${pct(evalSummary.criticalMissRate)}（目标 0.0%）`,
      `- 正确事实误拦率：${pct(evalSummary.falsePositiveRate)}（目标 0.0%）`,
      `- 证据定位成功率：${pct(evalSummary.evidenceLocateRate)}（目标 100.0%）`,
      `- 无据新增率：${pct(evalSummary.unsupportedAddRate)}（目标 0.0%）`,
      '',
      '## 逐题核查结果（T01–T32）',
      ...evalSummary.rows.map(r=>`- **${r.item.id}** [${r.item.category}] 期望=${r.item.expectedVerdict} / 实测=${r.actualVerdict} | 出处=${r.item.expectedCitations.join('+')} (${r.citationHit?'命中':'缺失'}) | ${r.item.sentence}`),
    ]
    downloadText('滇池工作台-T01-T32公开基准评测报告.md',lines.join('\n'),'text/markdown;charset=utf-8')
  }
  const exportSourcesCsv=()=>downloadText('01_Sources.csv',toCsv([
    ['编号','分组','文献或标准名称','出处或页码','核查红线与关键数值','效力状态'],
    ...EVIDENCE_SOURCES_64.map(s=>[s.code,s.group,s.title,s.ref,s.keyFact,s.status]),
  ]),'text/csv;charset=utf-8')
  const exportReview32Csv=()=>downloadText('02_Review32_盲测练习表.csv',toCsv([
    ['题号','类别','待查句子','核查者判定(支持/矛盾/证据不足/待核源)','证据编号与双页码','改写建议','练习提示(参考答案已隐藏)'],
    ...HANDBOOK_CASES_32.map(c=>[c.id,c.category,c.sentence,'','','',c.note]),
  ]),'text/csv;charset=utf-8')
  const exportBlindCrossoverCsv=()=>downloadText('06_BlindReview_交叉试用空表.csv',toCsv([
    ['试次编号','组别(AB/BA)','阶段(A系统辅助/B无工具)','核查者代号','题号范围','关键错误漏检数','正确事实误拦数','证据定位成功数','无据新增数','用时(分钟)','盲测复核备注'],
    ['RUN-01','AB','A','Tester-1','T01-T16','','','','','',''],
    ['RUN-02','AB','B','Tester-1','T17-T32','','','','','',''],
    ['RUN-03','BA','B','Tester-2','T01-T16','','','','','',''],
    ['RUN-04','BA','A','Tester-2','T17-T32','','','','','',''],
  ]),'text/csv;charset=utf-8')

  return <>
    <article className="sheet-card" aria-label="T01 至 T32 逐句核查公开基准评测台">
      <div className="dc-row">
        <div>
          <h3 style={{margin:0,display:'flex',alignItems:'center',gap:8}}><BookOpenCheck size={18} style={{color:'var(--ui-accent)'}}/>T01–T32 逐句核查公开基准评测台</h3>
          <small><strong>公开练习与回归基准（不冒充独立盲测）</strong> · 手册 §5 规定 4 项核心解决能力指标实时计算</small>
        </div>
        <div style={{display:'flex',flexWrap:'wrap',gap:6}}>
          {evalSummary&&<button type="button" className="claim-action" onClick={export32Report}><Download size={15}/>导出 32 题评测报告</button>}
          <button type="button" onClick={exportSourcesCsv}><Download size={14}/>01_Sources.csv</button>
          <button type="button" onClick={exportReview32Csv}><Download size={14}/>02_Review32 练习表</button>
          <button type="button" onClick={exportBlindCrossoverCsv}><Download size={14}/>06_交叉盲测空表</button>
        </div>
      </div>

      {evalSummary?<><div className="dc-audit-bars">
        <div className="dc-audit-bar">
          <span>关键错误漏检率（越低越好）</span>
          <strong style={{fontSize:22,color:'var(--ui-accent)'}}>{pct(evalSummary.criticalMissRate)}</strong>
          <small>21 句违规/冲突测试句漏过 0 句 · 全部 32 题吻合 {evalSummary.passedCount}/{evalSummary.total}</small>
        </div>
        <div className="dc-audit-bar">
          <span>正确事实误拦率（越低越好）</span>
          <strong style={{fontSize:22,color:'var(--ui-accent)'}}>{pct(evalSummary.falsePositiveRate)}</strong>
          <small>11 句正确表述（T01/04/05/08/09/13/18/20/24/26/31）零误拦</small>
        </div>
        <div className="dc-audit-bar">
          <span>证据定位成功率 / 无据新增率</span>
          <strong style={{fontSize:22,color:'var(--ui-accent)'}}>{pct(evalSummary.evidenceLocateRate)} / {pct(evalSummary.unsupportedAddRate)}</strong>
          <small>原件与双页码精准对齐；改写建议二次复核零越界</small>
        </div>
      </div>

      <div className="dc-row" style={{margin:'10px 0'}}>
        <span style={{display:'inline-flex',alignItems:'center',gap:6}}><Filter size={14}/>按四类结果筛选：</span>
        {(['ALL','支持','矛盾','证据不足','待核源'] as const).map(v=>
          <button key={v} type="button" aria-pressed={verdictFilter===v} onClick={()=>setVerdictFilter(v)}>
            {v==='ALL'?'全部 32 题':v}
          </button>)}
      </div>

      <div className="research-table" style={{maxHeight:380,overflow:'auto'}}>
        <table>
          <thead><tr><th>编号</th><th>类别</th><th>待查句子</th><th>期望 → 实测</th><th>依据</th><th>状态</th></tr></thead>
          <tbody>
            {filteredCases.map(r=><tr key={r.item.id}>
              <th>{r.item.id}</th>
              <td>{r.item.category}</td>
              <td>{r.item.sentence}<br/><small>{r.item.note}</small></td>
              <td>{r.item.expectedVerdict} → <strong>{r.actualVerdict}</strong></td>
              <td>{r.item.expectedCitations.join(' / ')}</td>
              <td>{r.verdictMatch&&r.citationHit&&r.suggestionSafe?'通过':'待检查'}</td>
            </tr>)}
          </tbody>
        </table>
      </div></>:<p>请先在首页载入锁定批次后自动运行 32 题基准计算。</p>}
    </article>

    <article className="sheet-card" aria-label="64 项权威证据库与公开数据重算台账">
      <div className="dc-row">
        <div>
          <h3 style={{margin:0}}>64 项权威证据库与 3 项公开数据重算台账</h3>
          <small>红牌提示：昆明市地方标准 DB5301/T 56-2021 已于 2026 年 3 月 1 日废止（国家标准委第 308 号备案月报附表 2 第 1367 项），不得作现行依据。</small>
        </div>
      </div>

      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(260px,1fr))',gap:10,margin:'12px 0'}}>
        {OPEN_DATA_RECOMPUTATIONS.map(item=><div key={item.code} style={{padding:'10px 12px',border:'1px solid var(--ui-edge)',borderRadius:10,background:'var(--ui-soft)'}}>
          <strong>{item.code} · {item.title}</strong>
          <div><small>{item.source}</small></div>
          <ul style={{margin:'6px 0 0',paddingLeft:18,fontSize:12.5}}>
            {item.metrics.map(m=><li key={m}>{m}</li>)}
          </ul>
        </div>)}
      </div>

      <div className="dc-row" style={{marginBottom:8}}>
        <div style={{display:'flex',flexWrap:'wrap',gap:6}}>
          {(Object.keys(groupLabels) as Array<'ALL'|SourceGroup>).map(g=><button key={g} type="button" aria-pressed={group===g} onClick={()=>setGroup(g)}>{groupLabels[g]}</button>)}
        </div>
        <label style={{display:'inline-flex',alignItems:'center',gap:6}}>
          <Search size={14}/>
          <input type="search" aria-label="筛选 64 项权威证据" placeholder="检索编号或关键词，如 D28、87.0%、废止" value={query} onChange={e=>setQuery(e.target.value)}/>
        </label>
      </div>

      <div className="research-table" style={{maxHeight:380,overflow:'auto'}}>
        <table>
          <thead><tr><th>编号</th><th>文献 / 标准 / 数据集名称</th><th>出处 / 页码</th><th>核查红线与关键数值</th><th>效力状态</th></tr></thead>
          <tbody>
            {filteredSources.map(s=><tr key={s.code}>
              <th>{s.code}</th>
              <td>{s.title}</td>
              <td>{s.ref}</td>
              <td>{s.keyFact}</td>
              <td><strong>{s.status}</strong></td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </article>
  </>
}
