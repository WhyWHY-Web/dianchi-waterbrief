import {useEffect,useState,useRef} from 'react'
import {Download,ShieldCheck} from 'lucide-react'
import {dependencies,version} from '../package.json'
import {downloadText} from './assessment-export'
import type {Dashboard} from './data'
import type {AssessmentReport} from './ecology-types'
import {checkMaterial,checkMovie,declarations,materials,packName,rulesUrl,type Movie} from './submission-check'
import online from './data/llm-eval-report.json'
import editorial from './data/editorial-eval.json'
import holdout from './data/editorial-holdout-eval.json'
import './compliance.css'

const introduction='【痛点与问题】基层河长办撰写滇池水华与入湖河道生态简报时，将表层蓝藻“短暂消退”误写为“水质稳定达标”，把雨季云遮造成的“遥感缺测”臆断为“无水华”，或用局部湿地复绿代替全流域改善，且大模型易编造断面数字。【设计思路】面向“人工智能+公共应用”，构建“确定性规则硬校验+大模型语用审稿+人工裁决+跨机复算”的神经符号闭环。【技术方案】依托经海口、螳螂川和普渡河汇入金沙江的滇池小流域（2920km²），拟用2015–2025年Sentinel-2遥感（FAI水华/MNDWI水体/NDVI岸带）、公开国控及盘龙江等入湖断面月报与7天风温预报，支持草海—外海北岸250m格网追踪、环湖5点实地CSV补证、公文越权四维拆解、一数三稿溯源、1页PDF与10文件SHA-256交接包，断网时以本地规则核查。'
const dimensions=[
  ['需求洞察与场景价值',15,'基层河长办如何识别把云遮写成无水华的简报'],
  ['人工智能技术应用水平',20,'规则、语义审稿、证据回查与人工处置'],
  ['应用实用性与可行性',30,'离线核查、实地记录和真人配对试用的实际进度'],
  ['创新性与完成度',15,'河道、岸带、湖体分开取证，同批证据生成三种稿件'],
  ['综合价值',20,'展示漏报、误报及可复算的交接文件，试用效果以完整配对为准'],
] as const
const marks=[
  '标识字样按生成程度选用“AI 生成”或“部分 AI 生成”。',
  '使用宋体，保证对比度和可读性，避开正文。',
  '图片在画面边角标明，保留核心元素。',
  '视频与动图从首帧至末帧持续在边角标明。',
  '系统与界面在显著位置或随附说明中标明。',
  '文字逐段标明，或在文末列明涉及章节与占比。仅辅助校对、翻译或排版也要在附录说明。',
]
const assets=[
  ['界面与地图','React '+dependencies.react+'（MIT）、MapLibre GL JS '+dependencies['maplibre-gl']+'（BSD-3-Clause）、Lucide React '+dependencies['lucide-react']+'（ISC）。版本范围来自 npm。'],
  ['交接与字体','jsPDF、fflate（MIT），Noto Sans SC（OFL）。宋体采用设备字体。'],
  ['生成工具','OpenAI Codex 辅助开发。智谱按授权核对脱敏语句与证据，模型版本以本次记录为准。'],
  ['遥感与地形','Copernicus Sentinel-2 / Earth Search、Mapzen Terrarium / SRTM。影像许可、日期与覆盖范围按各包清单核对。'],
  ['水质与气象','断面来源按原月报核对。昆明站气象与 Open-Meteo 预报按站点、日期和有效期引用。'],
]
const blanks=['断面月报及公开来源，未取得的月份保留缺测','DC-01 至 DC-05 的真实观测和脱敏照片','真人配对原始记录、耗时与独立复核意见','团队实名、分工、授权和人工核实的 AI 贡献占比']
const legacy=editorial.runId==='14bd85748b407ac0b91c13b462f01f43'

function Trials(){
  const [values,change]=useState(['','','','',''])
  const labels=['匿名编号','手工查表用时（秒）','会审用时（秒）','手工错误数','会审错误数']
  const complete=/^[a-zA-Z][a-zA-Z0-9_-]{0,11}$/.test(values[0])&&values.slice(1).every((s,i)=>s!==''&&Number.isFinite(+s)&&(i<2?+s>0:Number.isInteger(+s)&&+s>=0))
  return <details><summary>真人盲测记录</summary>
    <p>取得同意后，交替安排同一人的两种方法。由独立复核人检查范围、水质、缺测与归因。仅在本页填写，离开前下载。</p>
    <div className="submission-inputs">{labels.map((l,i)=><label key={l}>{l}<input type={i?'number':'text'} min={0} maxLength={12} value={values[i]} onChange={e=>change(values.map((s,j)=>i===j?e.target.value:s))}/></label>)}</div>
    <button disabled={!complete} onClick={()=>downloadText('匿名配对记录.json',JSON.stringify(Object.fromEntries(labels.map((k,i)=>[k,i?Number(values[i]):values[i]])),null,2),'application/json')}>下载本次配对记录</button>
    <small>{complete?'仅为一组手工录入，需与原始记录独立核对。':'尚无完整配对。匿名编号以字母开头，限 12 位字母、数字、下划线或短横线。'}</small>
  </details>
}

const requirements=[
  '报名系统填写 50–500 字方案说明。解决方案用 Word，20 M 以内，A4、小四宋体、1.5 倍行距，一级标题加粗，图表附编号和标题。',
  '选拔赛视频用真实运行画面连续录屏，MP4、至少 720P、不超过 180 秒和 300 M。可以简要解说，不得剪辑拼接。',
  '生成内容按附件三标识。视频边角从首帧到末帧清晰显示宋体“AI生成”或“部分AI生成”。文字逐段标注或在文末列出章节和占比。',
  '其他证明材料选传，20 M 以内。总决赛答辩 PPT 上限 30 M。各阶段提交 ZIP 不超过 400 M。',
]

function LocalFile({kind,zip}:{kind:keyof typeof materials;zip:string}){
  const [file,setFile]=useState<File>()
  const [movie,setMovie]=useState<Movie>()
  const {label,limit,accept}=materials[kind]
  const error=file?checkMaterial(kind,file,zip):''
  useEffect(()=>{
    if(kind!=='video'||!file||error)return
    const url=URL.createObjectURL(file)
    const video=document.createElement('video')
    video.preload='metadata'
    video.onloadedmetadata=()=>setMovie({duration:video.duration,width:video.videoWidth,height:video.videoHeight})
    video.onerror=()=>setMovie({duration:0,width:0,height:0})
    video.src=url
    return ()=>{
      video.onloadedmetadata=null
      video.onerror=null
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    }
  },[file,error,kind])
  const issue=error||(movie?checkMovie(movie):'')
  return <label>{label} · {limit} M 以内
    <input type="file" accept={accept} onChange={e=>{setMovie(undefined);setFile(e.target.files?.[0])}}/>
    {file&&<small role="status" data-issue={!!issue}>
      {(file.size/1_000_000).toFixed(2)} MB
      {!!movie?.width&&Number.isFinite(movie.duration)&&' · '+movie.width+' × '+movie.height+' · '+movie.duration.toFixed(2)+' 秒'}
      {' · '+(issue||(kind==='video'&&!movie?'正在读取参数…':'所检参数符合要求'))}
    </small>}
  </label>
}

export default function ComplianceCenter({onModels,showEvaluation}:{
  showEvaluation?:boolean
  data?:Dashboard|null;report?:AssessmentReport|null;onModels:()=>void
}){
  const evaluation=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{if(showEvaluation)evaluation.current?.scrollIntoView({block:'start'})},[showEvaluation])
  const [work,setWork]=useState('')
  const [team,setTeam]=useState('')
  const [direction,setDirection]=useState('人工智能+公共应用')
  const [draft,setDraft]=useState(introduction)
  const zip=packName(direction,work,team)
  const length=Array.from(draft.replace(/\s/g,'')).length
  function exportList(){
    const text=['# 滇池河湖生态会审 · 提交核对草稿','工作台 '+version,'规则原件 '+rulesUrl,
      '## 方案说明参考稿（须按实际覆盖期和功能核实）',draft,
      '## 五维自查',...dimensions.map(row=>row.join('　')),'## 第三方资产',...assets.map(row=>row.join('　')),
      '## 提交文件',...requirements,'## 附件二',...declarations,'## 附件三',...marks,
      '## 待人工补录清单',...blanks.map(s=>'- [ ] '+s),'部分 AI 生成。采用前请由团队逐项核实。']
    downloadText('滇池-赛项核对草稿.md',text.join('\n\n'),'text/markdown;charset=utf-8')
  }
  return <div className="compliance-center" aria-label="赛项合规与权威指标核对">
    <article className="sheet-card">
      <div className="management-section-title">
        <h3><ShieldCheck size={18}/> 第十八届蓝桥杯“人工智能+”多学科创新应用专项赛</h3>
        <a href={rulesUrl} target="_blank" rel="noreferrer">通知与规则原件（RAR）</a>
      </div>
      <p>全国选拔赛 · 仅在本机核对。名称、文件和说明不上传，离开本页前请保存说明草稿。最终以报名系统和最新通知为准。</p>
      <div className="research-actions">
        <a href="?board=study&mode=recovery&pane=meeting&demo=1" target="_blank" rel="noreferrer">另开三分钟实录引导</a>
        <button type="button" onClick={onModels}>返回签发与交接</button>
        <button type="button" disabled={length<50||length>500} onClick={exportList}><Download size={15}/>导出核对草稿</button>
      </div>
    </article>
    <article className="sheet-card">
      <h3 ref={evaluation}>审稿对照与试用</h3>
      <p>{legacy?'金沙江历史对照，滇池尚待独立评测。':'构造样本，仅说明本批次结果。'}{editorial.cases.length} 句，按风险项计数。</p>
      <table><thead><tr><th>方法</th><th>命中 / 参考</th><th>漏报</th><th>误报</th></tr></thead>
        <tbody>{editorial.groups.map(row=><tr key={row.arm}><td>{row.arm==='model'?'模型':row.arm==='rules'?'规则':'组合'}</td><td>{row.hits} / {row.expected}</td><td>{row.missed}</td><td>{row.falsePositives}</td></tr>)}</tbody></table>
      <p>独立未见 Holdout 盲试 · {holdout.cases.length} 句隐晦与审慎对照（未对规则代码调参，按风险项计数）。</p>
      <table><thead><tr><th>方法</th><th>命中 / 参考</th><th>漏报</th><th>误报</th><th>数字越界</th></tr></thead>
        <tbody>{holdout.groups.map(row=>{const label=row.arm==='rules'?'规则':row.arm==='model'?'裸模型':row.arm==='protocolProposed'?'Protocol v3 提议':'严格组合';return <tr key={row.arm}><td>{label}</td><td>{row.hits} / {row.expected}</td><td>{row.missed}</td><td>{row.falsePositives}</td><td>{row.outside}</td></tr>})}</tbody></table>
      <p>{online.generatedAt.slice(0,10)} · {online.model} · {JSON.stringify(online.cases).includes('滇池')?'含滇池题':'原版固定题'}，通过 {online.counts.passedCount}/{online.totalQuestions}，限定检查发现编造 {online.counts.fabricatedCount} 项。未覆盖其他问题。</p>
      <Trials/>
    </article>
    <article className="sheet-card">
      <h3>全国选拔赛五维对照</h3>
      <table><tbody>{dimensions.map(([key,n,detail])=><tr key={key}><th>{key}（{n} 分）</th><td>{detail}</td></tr>)}</tbody></table>
      <details><summary>第三方资产台账</summary><table><tbody>{assets.map(([key,detail])=><tr key={key}><th>{key}</th><td>{detail}</td></tr>)}</tbody></table>
      <a href="https://gitee.com/why20060912/dianchi-evidence" target="_blank" rel="noreferrer">Gitee 项目仓库</a></details>
    </article>
    <article className="sheet-card">
      <p>参考稿按设计范围编写。请先核对实际覆盖期、断面缺口和实测情况，再用于申报。</p>
      <div className="management-section-title"><h3>方案说明与提交包</h3>
        <span role="status">{length} / 500 字 · {length<50?'还差 '+(50-length)+' 字':length>500?'超出 '+(length-500)+' 字':'字数适中'}（不计空白）</span></div>
      <textarea aria-label="方案说明草稿" value={draft} placeholder="概述使用场景、具体痛点、解决思路和技术路线…" onChange={e=>setDraft(e.target.value)}/>
      <ol>{requirements.map(r=><li key={r}>{r}</li>)}</ol>
      <div className="submission-inputs">
        <label>报名方向<input value={direction} maxLength={60} onChange={e=>setDirection(e.target.value)}/></label>
        <label>作品名称<input value={work} maxLength={60} onChange={e=>setWork(e.target.value)}/></label>
        <label>队伍名称<input value={team} maxLength={60} onChange={e=>setTeam(e.target.value)}/></label>
      </div>
      <p>文件名　<code>{zip||'方向-作品名称-队伍名称.zip'}</code>{!zip&&'　请补全名称，避免使用文件名禁用字符。'}</p>
      <div className="submission-inputs">
        <LocalFile kind="document" zip={zip}/><LocalFile kind="video" zip={zip}/><LocalFile kind="zip" zip={zip}/>
      </div>
      <small>仅检查扩展名、大小、ZIP 名称及浏览器可读取的视频参数。内容、连续性和全程标识需人工核对。大小按十进制 MB 预留余量。</small>
    </article>
    <article className="sheet-card">
      <h3>解决方案中应写明的八项声明</h3>
      <p>规则附件二要求写入解决方案，无需单独填表或签字。提交即视为作出承诺，请全体成员先核实。</p>
      <ol>{declarations.map(d=><li key={d}>{d}</li>)}</ol>
      <h3>附件三 · 六类标识核对</h3><ol>{marks.map(m=><li key={m}>{m}</li>)}</ol>
      <h3>待人工补录清单</h3><ul>{blanks.map(m=><li key={m}>{m}</li>)}</ul>
    </article>
  </div>
}
