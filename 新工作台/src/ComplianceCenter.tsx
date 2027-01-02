import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import {Database,Download,ShieldCheck} from 'lucide-react'
import {dependencies,version} from '../package.json'
import {downloadText} from './assessment-export'
import {isPublicBuild} from './public-mode'
import type {Dashboard} from './data'
import type {AssessmentReport} from './ecology-types'
import type {Context} from './recovery-data.ts'
import online from './data/llm-eval-report.json'
import editorial from './data/editorial-eval.json'
import holdout from './data/editorial-holdout-eval.json'
import './compliance.css'

const HandbookBench=lazy(()=>import('./HandbookBench.tsx'))

const dataSources=[
  ['表层水华格网（FAI）','草海与外海北岸 250 m · 281 格 × 132 月（2015–2025）','Sentinel-2 L2A + SCL 云掩膜；有效 17,996 / 缺测 19,096，仅作光学高值筛查'],
  ['入湖河口岸带（NDVI）','盘龙江 / 斗南湿地 / 捞鱼河 200 m · 63 格','有效 3,568 / 缺测 4,748；50/63 格双期 ≥12 有效月，阈值未标定故保持 insufficient'],
  ['多光谱遥感样本库','草海 / 海埂北岸 / 捞鱼河口（20 m GeoTIFF）','S2C_T48RTN_20251231T034151_L2A 同步产出 FAI、NDVI、MNDWI 共 9 组栅格'],
  ['三维地形与离线底图','覆盖全滇池与西山（z13 全湖 + z14 三处样区 + z12 DEM；另有按需在线高清底图开关）','EOxCloudless 2024 (CC BY-NC-SA 4.0)、Mapzen Terrarium / SRTM、ESA WorldCover 2021 (CC BY 4.0) 与 OSM (ODbL)；离线包不含 Esri 离线切片'],
  ['流域边界与河网','2,956.59 km² 滇池封闭流域与主要入湖河道','HydroBASINS + 自然地理矢量校准'],
  ['逐日降水与气温','2015–2025 完整 4,018 天 + 昆明站实测对照','Open-Meteo ERA5-Seamless (24.88°N, 102.70°E) + NOAA GHCN CHM00056778'],
  ['生态环境部湖体月报','2020–2025 年 24 期《全国地表水环境质量状况》','官方 PDF 解析全湖/外海/草海级别与营养状态；15 断面逐月记录保持真实缺口不分摊'],
] as const

const assets=[
  ['前端与三维地理','React '+dependencies.react+'（MIT）、MapLibre GL JS '+dependencies['maplibre-gl']+'（BSD-3-Clause）、Apache ECharts '+dependencies.echarts+'（Apache-2.0）、Lucide React '+dependencies['lucide-react']+'（ISC）'],
  ['交付与矢量字体','jsPDF、fflate（MIT），Noto Sans SC & Noto Serif SC（SIL OFL 1.1）'],
  ['语义核查模型','智谱 '+online.model+' 经 Protocol v3 受控代理仅核对脱敏语句与可溯源公开证据池，禁止输出证据外数字'],
  ['开源仓库镜像','GitHub (WhyWHY-Web/dianchi-waterbrief) · Gitee (why20060912/dianchi-evidence)'],
] as const

const legacy=editorial.runId==='14bd85748b407ac0b91c13b462f01f43'

function Trials(){
  const [values,change]=useState(['','','','',''])
  const labels=['盲测代号','人工查表耗时（秒）','工作台核查耗时（秒）','人工错漏数','工作台错漏数']
  const complete=/^[a-zA-Z][a-zA-Z0-9_-]{0,11}$/.test(values[0])&&values.slice(1).every((s,i)=>s!==''&&Number.isFinite(+s)&&(i<2?+s>0:Number.isInteger(+s)&&+s>=0))
  return <details style={{marginTop:12}}><summary>同行盲测配对记录表</summary>
    <p>组织独立复核人对照相同简报样本完成人工查表与系统辅助对照，填写后可在本机下载配对 JSON。</p>
    <div className="submission-inputs">{labels.map((l,i)=><label key={l}>{l}<input type={i?'number':'text'} min={0} maxLength={12} value={values[i]} onChange={e=>change(values.map((s,j)=>i===j?e.target.value:s))}/></label>)}</div>
    <button disabled={!complete} onClick={()=>downloadText('滇池盲测配对记录.json',JSON.stringify(Object.fromEntries(labels.map((k,i)=>[k,i?Number(values[i]):values[i]])),null,2),'application/json')}>下载本次配对记录</button>
    <small>{complete?'已填写完整配对，可下载用于离线复核统计。':'尚未填写完整。盲测代号需以字母开头，限 12 位字母、数字、下划线或短横线。'}</small>
  </details>
}

export default function ComplianceCenter({onModels,showEvaluation,cx}:{
  showEvaluation?:boolean
  data?:Dashboard|null;report?:AssessmentReport|null;onModels:()=>void;cx?:Context|null
}){
  const evaluation=useRef<HTMLDetailsElement>(null)
  const [appendixOpen,setAppendixOpen]=useState(Boolean(showEvaluation))
  useEffect(()=>{if(showEvaluation){setAppendixOpen(true);evaluation.current?.scrollIntoView({block:'start'})}},[showEvaluation])

  const devHybrid=editorial.groups.find(g=>g.arm==='hybrid')
  const holdoutProp=holdout.groups.find(g=>g.arm==='protocolProposed')
  const holdoutRules=holdout.groups.find(g=>g.arm==='rules')
  const pct=(a:number,b:number)=>b?Math.round((a/b)*100):0

  function exportAudit(){
    const text=[
      '# 滇池水华简报核查台 · 质量审计与消融报告',
      '版本 v'+version+' · 批次 '+editorial.runId,
      '## 18 句开发集对比',
      ...editorial.groups.map(g=>`- ${g.arm}: 命中 ${g.hits}/${g.expected}, 漏报 ${g.missed}, 误报 ${g.falsePositives}`),
      '## 15 句未见 Holdout 泛化消融（规则未调参）',
      ...holdout.groups.map(g=>`- ${g.arm}: 命中 ${g.hits}/${g.expected}, 漏报 ${g.missed}, 误报 ${g.falsePositives}, 数字越界 ${g.outside}`),
      `## 在线受控问答（${online.model}）`,
      `通过 ${online.counts.passedCount}/${online.totalQuestions}，数字编造 ${online.counts.fabricatedCount} 项`,
      '## 数据来源与真实缺口声明',
      ...dataSources.map(row=>`- ${row[0]}（${row[1]}）：${row[2]}`),
    ]
    downloadText('滇池工作台-质量审计报告.md',text.join('\n\n'),'text/markdown;charset=utf-8')
  }

  return <div className="compliance-center" aria-label="质量审计与数据溯源中心">
    <details ref={evaluation} className="audit-appendix sheet-card" open={appendixOpen} onToggle={e=>setAppendixOpen(e.currentTarget.open)}>
      <summary style={{cursor:'pointer',fontWeight:600}}>证据与基准（附录）：32 题回归基线、独立未见 Holdout 盲测、核查依据库与数据溯源（点击展开）</summary>
      <div style={{display:'grid',gap:16,marginTop:14}}>
        <article className="sheet-card">
          <div className="dc-row">
            <div>
              <h3 style={{margin:0,display:'flex',alignItems:'center',gap:8}}><ShieldCheck size={18} style={{color:'var(--ui-accent)'}}/>神经符号审稿消融与防编造评测看板</h3>
              <small>18 句固定开发集 + 30 题受控问答 + 15 句独立未见 Holdout（未针对 Holdout 调参）。</small>
            </div>
            <div className="dc-row">
              <button type="button" onClick={onModels}>返回签发与交接</button>
              <button type="button" className="claim-action" onClick={exportAudit}><Download size={15}/>导出质量审计报告</button>
            </div>
          </div>

          <div className="dc-audit-bars">
            <div className="dc-audit-bar">
              <span>开发集严格组合</span>
              <strong style={{fontSize:22,color:'var(--ui-accent)'}}>{devHybrid?`${devHybrid.hits} / ${devHybrid.expected}`:'—'}</strong>
              <div className="dc-audit-track"><div className="dc-audit-fill" style={{width:`${devHybrid?pct(devHybrid.hits,devHybrid.expected):0}%`}}/></div>
              <small>18 句固定回归，漏报 {devHybrid?.missed??0} 误报 {devHybrid?.falsePositives??0}</small>
            </div>
            <div className="dc-audit-bar">
              <span>{online.totalQuestions} 题受控问答（禁止证据外数字）</span>
              <strong style={{fontSize:22,color:'var(--ui-accent)'}}>{online.counts.passedCount} / {online.totalQuestions}</strong>
              <div className="dc-audit-track"><div className="dc-audit-fill" style={{width:`${pct(online.counts.passedCount,online.totalQuestions)}%`}}/></div>
              <small>{online.generatedAt.slice(0,10)} · {online.model}</small>
            </div>
            <div className="dc-audit-bar">
              <span>数字越界</span>
              <strong style={{fontSize:22,color:'var(--ui-accent)'}}>{online.counts.fabricatedCount + (holdoutProp?.outside??0)} 项</strong>
              <div className="dc-audit-track"><div className="dc-audit-fill" style={{width:'100%',background:'#38d9b8'}}/></div>
              <small>Protocol v3 证据池强制约束，严禁生成外部数值</small>
            </div>
          </div>

          <p><strong>怎么读：</strong>18/18 是固定开发集，不代表泛化；隐晦表达仍会漏，所以我们不自动签发。</p>
          <p>{legacy?'金沙江历史对照。':'固定开发集对照：'}{editorial.cases.length} 句，按风险项计数。</p>
          <div className="research-table"><table><thead><tr><th>方法</th><th>命中 / 参考</th><th>漏报</th><th>误报</th></tr></thead>
            <tbody>{editorial.groups.map(row=><tr key={row.arm}><td>{row.arm==='model'?'裸模型':row.arm==='rules'?'规则':'严格组合'}</td><td>{row.hits} / {row.expected}</td><td>{row.missed}</td><td>{row.falsePositives}</td></tr>)}</tbody></table></div>

          <div style={{marginTop:14}}>
            <strong>独立未见 Holdout 失败对照（说明为什么不能自动签发）</strong>
            <p>独立未见 Holdout 盲试 · {holdout.cases.length} 句隐晦与审慎对照（Protocol v3 提议 {holdoutProp?.hits??7}/{holdoutProp?.expected??13}；严格保持规则未针对 Holdout 调参，纯规则 {holdoutRules?.hits??1}/{holdoutRules?.expected??13}，按风险项计数）。</p>
            <div className="research-table"><table><thead><tr><th>方法</th><th>命中 / 参考</th><th>漏报</th><th>误报</th><th>数字越界</th></tr></thead>
              <tbody>{holdout.groups.map(row=>{const label=row.arm==='rules'?'规则（未调参）':row.arm==='model'?'裸模型':row.arm==='protocolProposed'?'Protocol v3 提议':'严格组合';return <tr key={row.arm}><td>{label}</td><td>{row.hits} / {row.expected}</td><td>{row.missed}</td><td>{row.falsePositives}</td><td>{row.outside}</td></tr>})}</tbody></table></div>
          </div>

          {!isPublicBuild() && <Trials/>}
        </article>

        <Suspense fallback={<article className="sheet-card"><p>正在加载核查依据库与 32 题回归基准…</p></article>}>
          <HandbookBench cx={cx}/>
        </Suspense>

        <article className="sheet-card" id="data-provenance">
          <h3 style={{display:'flex',alignItems:'center',gap:8}}><Database size={17} style={{color:'var(--ui-accent)'}}/>多源公开数据溯源与边界声明</h3>
          <div className="research-table"><table><thead><tr><th>数据集</th><th>时空覆盖</th><th>处理口径与实测缺口</th></tr></thead>
            <tbody>{dataSources.map(([name,scope,note])=><tr key={name}><th>{name}</th><td>{scope}</td><td>{note}</td></tr>)}</tbody></table></div>
        </article>

        <article className="sheet-card">
          <h3>开源技术栈与透明声明</h3>
          <div className="research-table"><table><tbody>{assets.map(([key,detail])=><tr key={key}><th>{key}</th><td>{detail}</td></tr>)}</tbody></table></div>
          <div className="dc-row" style={{marginTop:12}}>
            <a href="https://github.com/WhyWHY-Web/dianchi-waterbrief" target="_blank" rel="noreferrer">GitHub 独立主仓</a>
            <a href="https://gitee.com/why20060912/dianchi-evidence" target="_blank" rel="noreferrer">Gitee 独立源码快照</a>
            <small style={{margin:0}}>部分内容由 AI 在证据白名单约束下辅助审读与生成，最终结论均须人工复核后签发。</small>
          </div>
        </article>
      </div>
    </details>
  </div>
}
