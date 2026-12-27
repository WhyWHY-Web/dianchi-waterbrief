import {useEffect,useState} from 'react'
import {Download,ShieldCheck} from 'lucide-react'
import {dependencies,version} from '../package.json'
import {windowLabel} from '../server/study-window.ts'
import type {RunInfo} from '../server/recovery-types.ts'
import {downloadText} from './assessment-export'
import {isCompleteBatch,lockBrief,missingSummary} from './brief-editions'
import type {Dashboard} from './data'
import type {AssessmentReport} from './ecology-types'
import {root,useRecovery,type GridList} from './recovery-data'
import {patrolRun} from './recovery-view'
import {checkMaterial,checkMovie,declarations,materials,packName,rulesUrl,type Movie} from './submission-check'
import online from './data/llm-eval-report.json'
import './compliance.css'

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

export default function ComplianceCenter({data,report,onModels}:{
  data:Dashboard|null;report:AssessmentReport|null;onModels:()=>void
}){
  const run=useRecovery<RunInfo>(root(patrolRun),patrolRun)
  const cells=useRecovery<GridList>(root(patrolRun)+'/cells?limit=500',patrolRun)
  const [work,setWork]=useState('')
  const [team,setTeam]=useState('')
  const [direction,setDirection]=useState('人工智能+公共应用')
  const [draft,setDraft]=useState('')
  const zip=packName(direction,work,team)
  const length=Array.from(draft.replace(/\s/g,'')).length
  const info=run.value
  const grid=cells.value
  const batch=info&&grid&&grid.next===null?{
    info,visible:grid.cells.filter(c=>c.decline!==null),selection:info.runId+'?status=drop'
  }:null
  const lock=batch&&isCompleteBatch(batch)?lockBrief(batch):null
  const issue=run.error||cells.error||Boolean(info&&grid&&!lock)
  const rows=[
    ['年度档案',data?windowLabel+' 年 · '+data.stations.length+' 个研究站':'待载入站点档案'],
    ['有站点的子流域',report?report.summary.sampledBasins+' / '+report.summary.totalBasins+' 个':'待载入评估结果'],
    ...(lock?[...lock.sources.map(s=>[s.title,s.source]),['随访缺测与优先补查',missingSummary(lock)]]:[]),
    ['问答与改写复测',online.model+' · '+online.counts.passedCount+'/'+online.totalQuestions+' 题通过，仅限固定题。'],
    ['网页依赖范围','React '+dependencies.react+' · ECharts '+dependencies.echarts+' · MapLibre GL JS '+dependencies['maplibre-gl']+'。具体版本以锁文件为准。'],
  ]
  function exportList(){
    const text=['# 金沙江工作台 · 选拔赛核对草稿','工作台 '+version,'规则原件 '+rulesUrl,
      '## 资料口径','运行号 '+patrolRun,...rows.map(([name,value])=>'- '+name+'　'+value),
      '## 提交文件',...requirements.map(r=>'- '+r),'## 附件二 · 待团队确认',...declarations.map(d=>'- [ ] '+d),
      '## 方案说明草稿',draft.trim()||'待填写','核对文字由 AI 辅助整理。草稿中的人工和 AI 分工、章节及占比须由团队据实补充。']
    downloadText('金沙江-选拔赛核对草稿.md',text.join('\n\n'),'text/markdown;charset=utf-8')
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
        <button type="button" onClick={onModels}>查看模型验证和匿名试用</button>
        <button type="button" disabled={!lock||!data||!report} onClick={exportList}><Download size={15}/>导出核对草稿</button>
      </div>
    </article>
    <article className="sheet-card">
      <div className="management-section-title"><h3>核对各份材料中的数字</h3><span>{lock?lock.snapshot.name+' · 当前数据':'等待读取完整批次'}</span></div>
      {issue&&<p role="alert">无法确认完整的持续降绿批次，已暂停导出。<button type="button" onClick={()=>{run.retry();cells.retry()}}>重新读取</button></p>}
      <div className="research-table"><table aria-label="当前材料口径"><tbody>
        {rows.map(([name,value])=><tr key={name}><th scope="row">{name}</th><td>{value}</td></tr>)}
      </tbody></table></div>
      <small>石鼓主例运行号　<code>{patrolRun}</code>。导出后还需人工核对原始资料、第三方授权和试用证明。</small>
    </article>
    <article className="sheet-card">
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
    </article>
  </div>
}
