import {observeFrame} from './resize-frame.ts'
import {lazy,Suspense,useEffect,useMemo,useRef,useState} from 'react'
import {ArrowUpRight,ChartNoAxesCombined,ChevronLeft,ChevronRight,ClipboardList,Download,Info,MapPinned,Maximize2,Minimize2,Pause,Play,TriangleAlert} from 'lucide-react'
import {studyWindow,studyYears,windowLabel} from '../server/study-window.ts'
import {assessPeriod,type PeriodAssessment as Summary,type PeriodScope} from '../server/period-assessment.ts'
import type {EcologyHistory,YearMetric} from '../server/year-types.ts'
import type {AreaInfo} from '../server/recovery-types.ts'
import type {MapConfig,Station} from './data'
import {fixedReference,mapMetrics,mapModes,stationFilters,type ChangeView,type StudyView,type StationFilter} from './recovery-view'
import {useRecovery} from './recovery-data'
import {Feedback,Modal} from './RecoveryEvidence'
import {StationCheck} from './AssessmentReview'
import {annualCsv,annualLabels,matchesStation,metricAlert,modes,reading,sourceConflicts,valuesFor,type Mode,type YearRow} from './year-series'
import {downloadText} from './assessment-export'
import YearMap from './YearMap'
import YearTraces from './YearTraces'
import {PeriodAssessment,ScopePicker} from './PeriodAssessment'
import './year-explorer.css'

const YearTerrain=lazy(()=>import('./YearTerrain'))
type Props={view:StudyView;change:ChangeView;map?:MapConfig;stations?:Station[];areas?:AreaInfo[]
  onAssess:()=>void;onSample:(area:AreaInfo)=>void}
const {to,from}=studyWindow
const modeHints:Record<Mode,string>={
  previous:'对比相邻前一年的变化幅度',
  level:'查看当年原始监测读数',
  difference:'对比固定基年（如 2015 年）的累计变化',
  pair:'左右并排显示两个年份，支持联动缩放与拖拽'
}
const side=(n:number|null)=>n===null?'missing':n<0?'down':n>0?'up':'same'

function TimeRail({year,mode,seek,playing,play,history,summary,metric}:{
  year:number;mode:Mode;seek:(n:number)=>void;playing:boolean;play:()=>void;history:EcologyHistory;summary:Summary;metric:YearMetric
}){
  const {series,n}=summary.metrics.find(m=>m.metric===metric)!
  const label=summary.name+(summary.scope==='station'?'':'均值')
  const timeline=history.frames.map((frame,i)=>{
    const current=series[i],prior=series[history.frames.findIndex(f=>f.year===frame.before)]
    const level=mode==='level'||mode==='pair'
    const v=level?current:current==null||prior==null?null:Number((current-prior).toFixed(9))
    const value=reading(metric,v,!level)
    return {year:frame.year,value,sign:level?'level':side(v),
      label:label+' · '+n+' 站 · '+frame.year+' 年 '+annualLabels[metric].short+' '+(level?'年度值':modes[mode])+' '+value+' '+annualLabels[metric].unit}
  })
  return <div className="yr-time" role="group" aria-label="逐年回放">
    <button className="yr-run" onClick={play} aria-label={playing?'暂停年份回放':'播放年份变化'}>{playing?<Pause/>:<Play/>}<span>{playing?'暂停':'回放'}</span></button>
    <span className="yr-series-name">{label}<small>{summary.scope!=='station'&&n+' 站 · '}{mode==='pair'?'年度值':modes[mode]}</small></span>
    <button aria-label="上一年" disabled={year===from} onClick={()=>seek(year-1)}><ChevronLeft/></button>
    <div className="yr-years">{timeline.map(t=><button key={t.year} aria-label={String(t.year)} aria-current={t.year===year?'date':undefined}
      onClick={()=>seek(t.year)} title={t.year===from&&mode==='previous'?'研究窗内无上年':t.label}>
      {t.year}<small data-sign={t.sign}>{t.value}</small>
    </button>)}</div>
    <select className="yr-pick-year" aria-label="选择回放年份" value={year} onChange={e=>seek(+e.target.value)}>
      {studyYears.map(y=><option key={y} value={y}>{y} 年</option>)}
    </select>
    <button aria-label="下一年" disabled={year===to} onClick={()=>seek(year+1)}><ChevronRight/></button>
  </div>
}

function StationTable({rows,active,metric,year,before,pick,highlight,hover,review,filter,selectFilter,download}:{
  rows:YearRow[];active:string;metric:YearMetric;year:number;before:number|null;pick:(s:string)=>void
  highlight?:string;hover:(s?:string)=>void;review:(s:string)=>void;filter:StationFilter
  selectFilter:(filter:StationFilter)=>void;download:(sorted:YearRow[])=>void
}){
  const body=useRef<HTMLDivElement>(null)
  const [order,sort]=useState('river')
  const sorted=order==='river'?rows:[...rows].sort((a,b)=>order==='alert'?
    (b.review?.flags.length??0)-(a.review?.flags.length??0):
    (b.delta===null?-1:Math.abs(b.delta))-(a.delta===null?-1:Math.abs(a.delta)))
  useEffect(()=>{
    const area=body.current!,el=area.querySelector<HTMLTableRowElement>('[aria-selected="true"]')
    if(!el)return
    const reveal=()=>{
      const box=area.getBoundingClientRect(),row=el.getBoundingClientRect()
      if(row.top<box.top+34||row.bottom>box.bottom)area.scrollTop+=row.top-box.top-box.height*.45
    }
    reveal()
    const observer=observeFrame(reveal)
    observer.observe(area)
    return ()=>observer.disconnect()
  },[active,order,rows])
  return <div className="yr-list">
    <div className="yr-list-title">
      <select aria-label="站点资料筛选" value={filter} onChange={e=>selectFilter(e.target.value as StationFilter)}>
        {Object.entries(stationFilters).filter(([value])=>['all','flagged','green'].includes(value)).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
      <select aria-label="站点表顺序" value={order} onChange={e=>sort(e.target.value)}>
        <option value="change">变化幅度</option><option value="alert">异常提示</option><option value="river">流域上下游</option>
      </select>
      <button disabled={!rows.length} onClick={()=>download(sorted)} title={year+' 年 · '+stationFilters[filter]+' · 同地图及表格'}>导出当前 {rows.length} 站</button>
    </div>
    <div ref={body} className="yr-rows" onPointerLeave={()=>hover()}>
      <table aria-label="年度站点对照表">
        <thead><tr><th>站点</th><th>{before??'对照'}</th><th>{year}</th><th>变化差值</th><th>异常提示</th></tr></thead>
        <tbody>{sorted.map(s=><tr key={s.id} data-station={s.id} aria-selected={s.id===active} data-hover={s.id===highlight}
          onPointerEnter={()=>hover(s.id)} onClick={()=>pick(s.id)}>
          <th scope="row"><button aria-label={'选择'+s.name} onFocus={()=>hover(s.id)} onBlur={()=>hover()}>{s.name}</button></th>
          <td>{reading(metric,s.prior)}</td><td>{reading(metric,s.current)}</td>
          <td data-sign={side(s.delta)}>{reading(metric,s.delta,true)}</td>
          <td><button aria-label={'查看'+s.name+'核查依据'} title={s.review?.flags.map(f=>f.message).join('。')||'输入核查'}
            onClick={e=>{e.stopPropagation();review(s.id)}}>
            {!s.review?'缺':s.review.flags.length?<><TriangleAlert/>{s.review.flags.length} 项</>:'0 项'}
          </button></td>
        </tr>)}</tbody>
      </table>
      {!rows.length&&<p className="yr-no-flags">本期没有符合条件的站点，请切换年份或显示全部站。</p>}
    </div>
  </div>
}

function Explorer({view,change,map,stations,history,mode,onAssess,onSample,areas}:{history:EcologyHistory;mode:Mode}&Props){
  const year=view.trendYear??to,metric=view.trendMetric??'ndvi'
  const frame=history.frames.find(f=>f.year===year)!
  const {before}=frame
  const terrain=mode==='pair'&&view.trendTerrain==='station'&&before!==null
  const [playing,setPlaying]=useState(false)
  const [highlight,hover]=useState<string>()
  const [open,show]=useState(false)
  const [overview,setOverview]=useState(false)
  const [caliberOpen,setCaliberOpen]=useState(false)
  const [onboardOpen,setOnboardOpen]=useState(()=>{
    try{return window.localStorage.getItem('jinsha-onboard-v1')!=='0'}catch{return false}
  })
  const dismissOnboard=()=>{setOnboardOpen(false);try{window.localStorage.setItem('jinsha-onboard-v1','0')}catch{}}
  const [toast,setToast]=useState('')
  const showToast=(msg:string)=>{
    setToast(msg)
    window.setTimeout(()=>setToast(cur=>cur===msg?'':cur),3200)
  }
  const filter=view.trendFilter??'all'
  const selectFilter=(next:StationFilter)=>{setPlaying(false);hover(undefined);change({trendFilter:next==='all'?undefined:next})}
  const [wide,expand]=useState(false)
  const [shelfOpen,setShelfOpen]=useState(true)
  const expandButton=useRef<HTMLButtonElement>(null)
  const meta=annualLabels[metric]
  const archive=useMemo(()=>valuesFor(history,year,metric,mode),[history,year,metric,mode])
  const rows=useMemo(()=>archive.filter(row=>matchesStation(row,filter)),[archive,filter])
  const anchor=archive.find(row=>row.id===view.trendStation)??archive.find(row=>row.id==='shigu')??archive[0]
  const s=rows.includes(anchor)?anchor:rows[0]??anchor
  useEffect(()=>{
    if(s!==anchor)change({trendStation:s.id})
  },[s,anchor])
  const warning=metricAlert(s,metric)
  const conflicts=sourceConflicts(s)
  const comparable=rows.flatMap(r=>{
    const d=r.review?.delta
    return d?.eei!=null&&d.ndvi!==null?[d.eei*d.ndvi]:[]
  })
  const opposite=comparable.filter(product=>product<0).length
  const scope=view.trendScope??'station'
  const summary=useMemo(()=>assessPeriod(history,scope,s.id),[history,scope,s.id])
  const choose=(trendScope:PeriodScope)=>{setPlaying(false);change({trendScope})}
  const locate=(trendMetric:YearMetric,trendBase:number,trendYear:number)=>{
    setOverview(false)
    change({trendMode:'pair',trendBase,trendYear,trendMetric,trendFilter:undefined},true)
  }
  const sample=areas?.find(area=>area.area===s.id)
  const counts={up:rows.filter(r=>r.delta!==null&&r.delta>0).length,down:rows.filter(r=>r.delta!==null&&r.delta<0).length,
    same:rows.filter(r=>r.delta===0).length,alerts:archive.filter(r=>matchesStation(r,'flagged')).length}
  const valid=rows.filter(r=>r.value!==null).length
  const select=(trendMetric:YearMetric)=>{setPlaying(false);change({trendMetric})}
  const pick=(trendStation:string)=>{
    setPlaying(false)
    hover(undefined)
    change({trendStation,trendScope:scope==='zone'?'zone':'station'})
  }
  const seek=(trendYear:number)=>{setPlaying(false);change({trendYear})}
  const play=()=>{
    if(!playing&&year===to)change({trendYear:mode==='previous'?from+1:from})
    setPlaying(!playing)
  }
  useEffect(()=>{
    if(!playing)return
    if(year===to){setPlaying(false);return}
    const timer=setTimeout(()=>change({trendYear:year+1}),1550)
    return ()=>clearTimeout(timer)
  },[playing,year,view])
  useEffect(()=>{
    const pause=()=>{if(document.hidden||document.querySelector('dialog[open]'))setPlaying(false)}
    const esc=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!open&&!overview){
        setPlaying(false)
        if(wide){expand(false);expandButton.current?.focus()}
      }
    }
    document.addEventListener('visibilitychange',pause)
    document.addEventListener('keydown',esc)
    return ()=>{document.removeEventListener('visibilitychange',pause);document.removeEventListener('keydown',esc)}
  },[wide,open,overview])
  const audit=(trendStation:string)=>{setPlaying(false);change({trendStation});show(true)}
  const source='数据截至 '+to+' 年（MOD13Q1 年度合成） · '+meta.source+(history.revision?' · 修订版 '+history.revision:'')
  const hasStationIssue=Boolean(warning||conflicts.length>0||matchesStation(s,'missing')||!s.review)
  return <section className="yr-explorer" aria-label={windowLabel+' 生态环境评估'} data-wide={wide}>
    <header className="yr-heading">
      <div><h2><MapPinned/>{windowLabel} 生态环境评估</h2></div>
      <div className="yr-controls">
        <button className="yr-period" title="查看全流域 2015–2025 全期综合对比与子流域覆盖" onClick={()=>{setPlaying(false);setOverview(true)}}><ChartNoAxesCombined/>全期评估</button>
        <select aria-label="地图年度指标" value={metric} onChange={e=>select(e.target.value as YearMetric)}>
          {(['ndvi','precip','temp','eei'] as const).map(m=><option key={m} value={m}>{{ndvi:'植被长势 NDVI',precip:'年降水量',temp:'年均气温',eei:'综合生态指数 EEI'}[m]}</option>)}
        </select>
        <div className="yr-modes">{mapModes.map(m=><button key={m} aria-pressed={m===mode}
          title={modeHints[m]}
          onClick={()=>{setPlaying(false);change({trendMode:m,trendTerrain:undefined,
            ...(m==='pair'&&view.trendBase===undefined?{trendBase:before??to}:{})})}}>{modes[m]}</button>)}</div>
        {fixedReference(mode)&&<select aria-label="固定基年" value={view.trendBase??from} onChange={e=>{setPlaying(false);change({trendBase:+e.target.value})}}>
          {studyYears.map(y=><option key={y} value={y}>相对 {y}</option>)}
        </select>}
        <button title="查看数据口径、尺度和指标反向说明" aria-label="口径说明" onClick={()=>{setPlaying(false);setCaliberOpen(true)}}><Info/></button>
        <button title={'导出全部档案 · '+archive.length+' 站 × '+history.frames.length+' 年'} aria-label="导出历年 CSV" onClick={()=>{downloadText('金沙江站点-'+windowLabel+'.csv',annualCsv(history,mode),'text/csv;charset=UTF-8');showToast('已导出全期 CSV 档案（'+archive.length+' 站 × '+history.frames.length+' 年）')}}><Download/></button>
        <button ref={expandButton} title="放大或还原地图" aria-label={wide?'还原年度地图':'放大年度地图'} onClick={()=>expand(!wide)}>{wide?<Minimize2/>:<Maximize2/>}</button>
      </div>
    </header>
    {toast&&<div className="yr-note-toast" role="status">{toast}</div>}
    {onboardOpen&&!wide&&!terrain&&<div className="yr-onboard" role="region" aria-label="快速上手指引">
      <span><strong>快速上手</strong>① 点地图圆点或右侧按钮聚焦中下游看 20 站变化 → ② 切「生态评估」看三维地形 → ③ 点「森林会审」核查简报</span>
      <button type="button" onClick={dismissOnboard}>不再提示</button>
    </div>}
    <TimeRail year={year} mode={mode} seek={seek} playing={playing} play={play} history={history} summary={summary} metric={metric}/>
    {view.trendStation&&view.trendStation!==anchor.id&&<p role="alert">链接站点不在档案中，当前展示 {anchor.name}。</p>}
    <div className="yr-body">
      <div className="yr-scope">
        <header><strong>{meta.name} · {modes[mode]}{meta.unit?' / '+meta.unit:''}</strong>
          <div className="yr-counts" aria-live={playing?'off':'polite'}>
            <span>{mode==='pair'?'两期可比':'有效'} <b>{mode==='pair'?counts.up+counts.down+counts.same:valid}/{rows.length}</b> 站</span>
            {before===null?<span>研究窗内无上年，不能计算同比</span>:before===year?<span>当前年即基年，请切换年份比较</span>:<>
              <span>同站比较</span><span data-sign="up">升 <b>{counts.up}</b></span>
              <span data-sign="down">降 <b>{counts.down}</b></span><span>持平 <b>{counts.same}</b></span>
            </>}
          </div>
          {mode==='pair'&&before!==null&&<button type="button" className="yr-terrain-switch" aria-pressed={terrain}
            onClick={()=>{setPlaying(false);change({trendTerrain:terrain?undefined:'station'})}}>{terrain?'返回双图对比':'查看三维地形'}</button>}
        </header>
        {terrain&&rows.length&&map&&stations?<Suspense fallback={<p role="status">正在加载站点地形…</p>}>
          <YearTerrain config={map} stations={stations} rows={rows} current={s} before={before} year={year} metric={metric} pick={pick}/>
        </Suspense>:rows.length?<YearMap map={map} year={year} before={before} rows={rows} active={s.id} mode={mode} metric={metric} pick={pick} hover={hover} highlight={highlight} basinCount={history.basinCount} wide={wide}/>:
          <div className="yr-no-flags" role="status" data-stations="0">{year} 年 · {stationFilters[filter]} · 0 站</div>}
      </div>
      <aside>
        {rows.length>0&&<div className="yr-focus">
          <div className="yr-locale">
            <h3>{s.name}<small>{s.zone} · {s.elevation.toLocaleString('zh-CN')} m</small></h3>
            <button onClick={()=>audit(s.id)}><ClipboardList/>资料核查</button>
          </div>
          <div className="yr-numbers">
            <span>{year} 年 {meta.short}<b>{reading(metric,s.current)} <small>{meta.unit}</small></b></span>
            <span>{before?before+' 年':'无对照'}<b>{reading(metric,s.prior)}</b></span>
            <span>变化差值<b data-sign={side(s.delta)}>{reading(metric,s.delta,true)}</b></span>
          </div>
          {warning&&<div className="yr-caution"><TriangleAlert/><span>{warning.message.replace('需核对同季影像和质量掩膜','请核对同季影像质量')}</span></div>}
          {hasStationIssue&&<div className="yr-caution">{s.review?(conflicts.length?'资料冲突 '+conflicts.length+' 项':'')+(conflicts.length&&matchesStation(s,'missing')?' · ':'')+(matchesStation(s,'missing')?'存在缺测月份或记录不足':''):'缺少资料核查记录'}</div>}
        </div>}
        <StationTable rows={rows} year={year} before={before} metric={metric} active={s.id} pick={pick} hover={hover} highlight={highlight} review={audit}
          filter={filter} selectFilter={selectFilter} download={sorted=>{downloadText('金沙江站点-'+year+'-'+stationFilters[filter]+'-'+sorted.length+'站.csv',annualCsv(history,mode,{year,filter,metric,rows:sorted}),'text/csv;charset=UTF-8');showToast('已导出当前 '+sorted.length+' 站对照表 CSV')}}/>
        <div className="yr-audit-count">
          <button title="同步筛选地图、站点表和当前导出" aria-pressed={filter!=='all'} onClick={()=>selectFilter(filter==='all'?'flagged':'all')}>
            {filter!=='all'?'显示全部 '+archive.length+' 站':(before??year)+' → '+year+'：'+counts.alerts+' 站需复核'}</button>
          {sample&&rows.length>0&&<button onClick={()=>onSample(sample)} title="切换到独立林格试验，事件年份与年度站点数据分开">查看{sample.name}林格<ArrowUpRight/></button>}
        </div>
      </aside>
    </div>
    {!wide&&<section className="yr-shelf">
      <header><ScopePicker scope={scope} station={s} choose={choose}/>
        <h3>年度序列</h3><span>滚轮/点选联动 · 实线为当前年</span>
        {!!comparable.length&&before!==year&&opposite>0&&<button type="button" onClick={()=>setCaliberOpen(true)} title="查看植被长势与 EEI 指标反向原因">{opposite}/{comparable.length} 站指标反向 · 口径</button>}
        <button type="button" onClick={()=>setShelfOpen(v=>!v)} aria-expanded={shelfOpen}>{shelfOpen?'收起趋势':'展开趋势'}</button>
      </header>
      {shelfOpen&&<YearTraces history={history} summary={summary} year={year} metric={metric} select={select} seek={seek}/>}
    </section>}
    {caliberOpen&&<Modal title="历年监测数据口径说明" close={()=>setCaliberOpen(false)}>
      <p><b>数据来源与修订：</b>{source}。</p>
      <p><b>交互与空间尺度边界：</b>滚轮可定点缩放地图、拖拽平移，点击站点圆点同步联动趋势；站点值为站周缓冲区观测，森林小格（约 463 m）为独立网格追踪，两者尺度不同，站点读数也不代表全子流域整体均值。</p>
      {!!comparable.length&&before!==year&&<p><b>指标差异提示：</b>图中 {opposite}/{comparable.length} 站出现植被绿度（NDVI）与 EEI 生态筛查指数变化反向。原因是 EEI 主要由降水和气温驱动，而 NDVI 仅反映地表植被绿度，两者反映的生态维度不同。</p>}
      <p><b>图例与摘要校验：</b>带小三角的站点代表触发本指标年度突变提示；当前帧 SHA-256 <code>{frame.sha256??'缺失'}</code>。</p>
    </Modal>}
    {overview&&<PeriodAssessment summary={summary} station={s} choose={choose} locate={locate} close={()=>setOverview(false)}/>}
    {open&&<Modal title={s.name+' · '+year+' 年站点资料核查'} close={()=>show(false)}>
      {s.review?<StationCheck record={s.review} rainSha256={history.rainSha256}/>:<p>评估或对照输入不完整，无法核验该期变化。</p>}
      <p className="yr-hash">{history.method} · 评估 SHA-256 <code>{frame.sha256??'缺失'}</code></p>
      <div className="yr-actions">
        <button onClick={onAssess}>查看本站生态评估与来源<ArrowUpRight/></button>
      </div>
    </Modal>}
  </section>
}

export default function YearExplorer(props:Props){
  const mode=props.view.trendMode??'previous'
  const base=fixedReference(mode)?'?baseYear='+(props.view.trendBase??from):''
  const {value,error,retry}=useRecovery<EcologyHistory>('/api/ecology/history'+base)
  if(!value)return <Feedback error={error} retry={retry} label="正在核对历年站点与气候档案…"/>
  if(!value.stations.length||value.frames.length!==studyYears.length||!studyYears.every((y,i)=>value.frames[i].year===y)||
    value.frames.some(f=>new Set(f.points.map(p=>p.id)).size!==f.points.length))
    return <Feedback error={{message:'站点或年度档案不完整，请重新读取。'}} retry={retry}/>
  return <Explorer {...props} history={value} mode={mode}/>
}

import type {RemoteFocusTarget} from './MonitoringOverview.tsx'
import {useLake} from './Meeting'
import {ForecastPane} from './ForecastPane'
import {annualLakeStats,compareLakeYears,compareShoreNdvi,leaveOneMonthOut} from './lake-comparison'
const Basin=lazy(()=>import('./TerrainMap').then(m=>({default:m.LakeTerrain})))
const LakeCharts=lazy(()=>import('./LakeCharts'))
const rivers=[['panlongjiang','盘龙江'],['dounan','斗南湿地'],['laoyuhe','捞鱼河'],['baoxianghe','宝象河'],['chuanfanghe','船房河'],['xinyunlianghe','新运粮河']]
const dates=Array.from({length:11},(_,i)=>2015+i)
type Monthly={month:string;sectionId:string;TP:number|null;sourceUrl?:string;waterClass?:string}
type LakeReport={month:string;publishedAt:string;sourceUrl:string;conditions:Record<string,string>;trophic:string}
type Era5Year={year:number;precipitationMm:number|null;tempMeanC:number|null;validPrecipDays?:number;totalDays?:number}
type ComparisonScope='both'|'paired'|'all'
export function LakeYears({lake,station,onStation,years,onBack,onInspectCell,onOpenFieldData,onOpenRemotePixel,onSendToReview,focusTarget,theme='dark'}:{years:{year:number;base:number};lake:ReturnType<typeof useLake>;station:string;onStation:(s:string)=>void;onBack?:()=>void;onInspectCell?:(cellId:string,frameIndex:number)=>void;onOpenFieldData?:()=>void;onOpenRemotePixel?:(target:Omit<RemoteFocusTarget,'tick'>)=>void;onSendToReview?:(text:string)=>void;focusTarget?:{cell:string;frame:number;tick:number}|null;theme?:'dark'|'light'}){
  const shore=useLake('shore')
  const water=useRecovery<{records?:Monthly[];lakeReports?:LakeReport[]}>('/api/water-quality')
  const climate=useRecovery<{source?:string;years?:Era5Year[]}>('/api/dianchi-climate')
  const rain=useRecovery<{snapshot?:{stations:{name:string;recent:{date:string;element:string;value:number}[]}[]}}>('/api/live/observations')
  const [year,setYear]=useState(years.year)
  const [base,setBase]=useState(years.base)
  const [compareScope,setCompareScope]=useState<ComparisonScope>('both')
  const [copiedScope,setCopiedScope]=useState(false)
  const [reportScope,setReportScope]=useState<'year'|'all'>('year')
  const [copiedReportMonth,setCopiedReportMonth]=useState('')
  useEffect(()=>{setYear(years.year);setBase(years.base)},[years])
  const series=water.value?.records??[]
  const lakeReports=water.value?.lakeReports??[]
  const sites=Array.from(new Set(series.map(r=>r.sectionId)))
  const records=series.filter(r=>r.sectionId===station)
  const bank=shore.rows?.filter(c=>c.sector===station)??[]
  const calendar=shore.info?.frames.map(p=>p.start.slice(0,7))??[]
  const stationRain=rain.value?.snapshot?.stations.find(s=>/昆明|KUNMING/i.test(s.name))?.recent??[]
  const lakeFrames=lake.info?.frames??[]
  const lakeRows=lake.rows??[]
  const frameLabels=useMemo(()=>lakeFrames.map(f=>f.start.slice(0,7)),[lakeFrames])
  const [monthIdx,setMonthIdx]=useState<number|undefined>(undefined)
  useEffect(()=>{
    if(!focusTarget?.tick||!lakeFrames.length)return
    const idx=Math.max(0,Math.min(lakeFrames.length-1,focusTarget.frame))
    setMonthIdx(idx)
    const fy=Number(lakeFrames[idx]?.start.slice(0,4))
    if(Number.isInteger(fy)&&fy>=2015&&fy<=2025)setYear(fy)
  },[focusTarget?.tick,lakeFrames])
  useEffect(()=>{
    if(!lakeFrames.length)return
    setMonthIdx(prev=>{
      if(prev!=null&&lakeFrames[prev]?.start.startsWith(String(year)))return prev
      const idx=lakeFrames.map((f,i)=>f.start.startsWith(String(year))?i:-1).filter(i=>i>=0).at(-1)
      return idx??Math.max(0,lakeFrames.length-1)
    })
  },[year,lakeFrames])
  const faiAnnual=useMemo(()=>annualLakeStats(lakeRows,lakeFrames,dates),[lakeRows,lakeFrames])
  const lakeComparison=useMemo(()=>compareLakeYears(lakeRows,lakeFrames,base,year),[lakeRows,lakeFrames,base,year])
  const monthlySensitivity=useMemo(()=>leaveOneMonthOut(lakeRows,lakeFrames,base,year),[lakeRows,lakeFrames,base,year])
  const shoreSummary=useMemo(()=>compareShoreNdvi(bank,calendar,base,year,dates),[bank,calendar,base,year])
  const ghcnRain=dates.map(y=>{
    const obs=stationRain.filter(r=>r.element==='PRCP'&&r.date.startsWith(String(y)))
    return new Set(obs.map(r=>r.date)).size===(y%4===0?366:365)&&obs.every(r=>Number.isFinite(r.value))?obs.reduce((s,r)=>s+r.value,0):null
  })
  const era5Years=climate.value?.years??[]
  const precipAnnual=dates.map(y=>{
    const row=era5Years.find(r=>r.year===y)
    return {year:y,value:row?.precipitationMm??null,temp:row?.tempMeanC??null,ghcn:ghcnRain[y-2015]}
  })
  const ndviAnnual=shoreSummary.annual.map(a=>({year:a.year,value:a.mean,validCount:a.validCount,validMonths:a.validMonths}))
  const activeIdx=monthIdx??Math.max(0,lakeFrames.length-1)
  const frameLabel=frameLabels[activeIdx]??`${year}-12`
  const fmtRate=(r:number|null)=>r!=null?`${r.toFixed(2)}%`:'缺测'
  const fmtDiff=(d:number|null)=>d!=null?`${d>0?'上升':'下降'} ${Math.abs(d).toFixed(2)} 个百分点`:'不可比'
  const dualSummaryText=`${base} vs ${year} 年 FAI ≥ P80 占比：全样本 ${lakeComparison.allValid.base.highCount}/${lakeComparison.allValid.base.validCount} (${fmtRate(lakeComparison.allValid.base.rate)}) → ${lakeComparison.allValid.target.highCount}/${lakeComparison.allValid.target.validCount} (${fmtRate(lakeComparison.allValid.target.rate)})，${fmtDiff(lakeComparison.allValid.diffPp)}；同格同月共同样本 ${lakeComparison.paired.baseHigh}/${lakeComparison.paired.commonCount} (${fmtRate(lakeComparison.paired.baseRate)}) → ${lakeComparison.paired.targetHigh}/${lakeComparison.paired.commonCount} (${fmtRate(lakeComparison.paired.targetRate)})，${fmtDiff(lakeComparison.paired.diffPp)}。`
  return <>
    <Suspense fallback={<div className="dc-obs-stage"><p role="status" style={{padding:'24px'}}>正在初始化三维滇池观测台…</p></div>}>
      <Basin cells={lakeRows} frames={frameLabels} frameIndex={activeIdx} frameLabel={frameLabel}
        shoreCells={shore.rows ?? []} shoreFrames={calendar} lakeReports={lakeReports}
        compareYears={{base,target:year}} selectedCellId={focusTarget?.cell} focusTick={focusTarget?.tick} onOpenFieldData={onOpenFieldData}
        onOpenRemotePixel={onOpenRemotePixel}
        onBack={onBack} onInspectCell={onInspectCell} onFrameChange={idx=>{
        setMonthIdx(idx)
        const fy=Number(frameLabels[idx]?.slice(0,4))
        if(Number.isInteger(fy)&&fy>=2015&&fy<=2025&&fy!==year)setYear(fy)
      }}/>
    </Suspense>
    <div className="dc-obs-drawer">
      <div className="dc-obs-bar">
        <div className="dc-row">
          <select aria-label="入湖河道或断面" value={station} onChange={e=>onStation(e.target.value)}>
            {rivers.map(([id,name])=><option value={id} key={id}>{name}</option>)}
            {sites.filter(id=>!rivers.some(r=>r[0]===id)).map(id=><option key={id}>{id}</option>)}
          </select>
          <label>对照年 <select aria-label="对照年份" value={base} onChange={e=>setBase(+e.target.value)}>{dates.map(y=><option key={y}>{y}</option>)}</select></label>
          <label>查看年 <select aria-label="查看年份" value={year} onChange={e=>setYear(+e.target.value)}>{dates.map(y=><option key={y}>{y}</option>)}</select></label>
          <div className="dc-compare-switch" role="group" aria-label="比较范围">
            {([['both','并列对照'],['paired','仅共同样本'],['all','仅当年全样本']] as const).map(([mode,label])=>
              <button key={mode} type="button" aria-pressed={compareScope===mode} onClick={()=>setCompareScope(mode)}>{label}</button>
            )}
          </div>
          <button type="button" onClick={()=>{setBase(2024);setYear(2025);setCompareScope('both')}}>看 2024 vs 2025 样本反转</button>
          <button type="button" onClick={()=>{setBase(year);setYear(base)}} title="互换对照年与查看年">互换年份</button>
        </div>
        <small style={{margin:0,color:'var(--ui-ink-2)'}}>{shoreSummary.pairedCount?`岸带配对样本（${base} vs ${year}）：${shoreSummary.pairedCount} 对，NDVI 均值 ${shoreSummary.pairedBaseMean?.toFixed(5)} → ${shoreSummary.pairedTargetMean?.toFixed(5)}（区别于全年度有效样本均值）`:'所选河道缺少对应岸带格网，请选盘龙江、斗南湿地或捞鱼河。'}</small>
      </div>
      <section id="sample-reversal" className="dc-paper dc-compare-card" aria-label="同格同月样本范围对照">
        <div className="dc-row">
          <div>
            <h3>{base} vs {year} 年 FAI ≥ P80 比较范围核查</h3>
            <small>同一批 281 格网按未舍入比例计算百分点差值；达到相对高值不代表现场确认水华，缺测不补值。</small>
          </div>
          <button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(dualSummaryText);setCopiedScope(true);setTimeout(()=>setCopiedScope(false),2200)}catch{}}}>{copiedScope?'已复制双口径说明':'复制双口径说明'}</button>
        </div>
        {lakeComparison.directionReversed&&<p className="dc-compare-warn" role="status">
          <strong>结论对样本范围敏感：</strong>全样本为{fmtDiff(lakeComparison.allValid.diffPp)}，同格同月共同样本为{fmtDiff(lakeComparison.paired.diffPp)}，建议简报同时列出两种口径，暂缓给出改善或恶化判断。
        </p>}
        {lakeComparison.zeroIntersection&&<p className="dc-compare-warn" role="status">
          {base} 与 {year} 年共同有效格期为 0（零交集），缺测保留为空，无法比较同格同月变化。
        </p>}
        <div className="research-table">
          <table>
            <thead>
              <tr><th>比较范围</th><th>{base} 年（高值 / 有效）</th><th>{year} 年（高值 / 有效）</th><th>差值 / 说明</th></tr>
            </thead>
            <tbody>
              {(compareScope==='both'||compareScope==='all')&&<tr>
                <th>各年全部有效格期</th>
                <td>{lakeComparison.allValid.base.highCount} / {lakeComparison.allValid.base.validCount.toLocaleString('en-US')}（{fmtRate(lakeComparison.allValid.base.rate)}）</td>
                <td>{lakeComparison.allValid.target.highCount} / {lakeComparison.allValid.target.validCount.toLocaleString('en-US')}（{fmtRate(lakeComparison.allValid.target.rate)}）</td>
                <td><b>{fmtDiff(lakeComparison.allValid.diffPp)}</b></td>
              </tr>}
              {(compareScope==='both'||compareScope==='paired')&&<tr>
                <th>两年共同有效格期（同格同月）</th>
                <td>{lakeComparison.paired.baseHigh} / {lakeComparison.paired.commonCount.toLocaleString('en-US')}（{fmtRate(lakeComparison.paired.baseRate)}）</td>
                <td>{lakeComparison.paired.targetHigh} / {lakeComparison.paired.commonCount.toLocaleString('en-US')}（{fmtRate(lakeComparison.paired.targetRate)}）</td>
                <td><b>{fmtDiff(lakeComparison.paired.diffPp)}</b></td>
              </tr>}
              {compareScope==='both'&&<tr>
                <th>仅当年有读数的独有样本</th>
                <td>{lakeComparison.uniqueOnly.baseOnlyHigh} / {lakeComparison.uniqueOnly.baseOnlyCount.toLocaleString('en-US')}</td>
                <td>{lakeComparison.uniqueOnly.targetOnlyHigh} / {lakeComparison.uniqueOnly.targetOnlyCount.toLocaleString('en-US')}</td>
                <td>独有样本构成差异导致全样本比例偏移</td>
              </tr>}
            </tbody>
          </table>
        </div>
        {!lakeComparison.zeroIntersection&&(()=>{
          const janItem=monthlySensitivity.find(m=>m.month===1)
          const sameYear=base===year
          const bars=[
            {label:'全部有效格月',detail:`${lakeComparison.allValid.base.highCount}/${lakeComparison.allValid.base.validCount} (${fmtRate(lakeComparison.allValid.base.rate)}) → ${lakeComparison.allValid.target.highCount}/${lakeComparison.allValid.target.validCount} (${fmtRate(lakeComparison.allValid.target.rate)})`,diff:lakeComparison.allValid.diffPp},
            {label:'同格同月',detail:`${lakeComparison.paired.baseHigh}/${lakeComparison.paired.commonCount} (${fmtRate(lakeComparison.paired.baseRate)}) → ${lakeComparison.paired.targetHigh}/${lakeComparison.paired.commonCount} (${fmtRate(lakeComparison.paired.targetRate)})`,diff:lakeComparison.paired.diffPp},
            ...(janItem?[{label:'配对后暂去 1 月（仅敏感性检验）',detail:`${janItem.baseHigh}/${janItem.commonCount} (${fmtRate(janItem.baseRate)}) → ${janItem.targetHigh}/${janItem.commonCount} (${fmtRate(janItem.targetRate)})`,diff:janItem.diffPp}]:[]),
          ].filter((b):b is {label:string;detail:string;diff:number}=>b.diff!=null)
          const maxAbs=Math.max(2,4,...bars.map(b=>Math.ceil(Math.abs(b.diff))))
          const W=660,labelW=225,zeroX=labelW+(W-labelW-90)*0.45,scalePx=((W-labelW-90)*0.46)/maxAbs
          const pairedDiff=lakeComparison.paired.diffPp??0
          const phrase=sameYear||Math.abs(pairedDiff)<0.005
            ?`在同格同月的共同样本中，${year} 年高值格月占比与 ${base} 年持平（差值 0.00 个百分点）。尚不能据此判断全湖水质变化或治理成效。`
            :`在同格同月的共同样本中，${year} 年高值格月占比较 ${base} 年${pairedDiff>0?'高':'低'} ${Math.abs(pairedDiff).toFixed(2)} 个百分点。${janItem?.flipsDirection?'结果对 1 月较敏感，尚不能据此判断全湖水质变化或治理成效。':'尚不能据此单独判断全湖水质长期趋势。'}`
          return <div className="dc-div-chart" data-testid="statistical-reversal-chart">
            <div className="dc-row" style={{justifyContent:'space-between',alignItems:'center',gap:8}}>
              <strong>{base} → {year} 同零线方向发散对照（单位：百分点 pp）</strong>
              <div className="dc-row" style={{gap:6}}>
                {onSendToReview&&<button type="button" className="claim-action" onClick={()=>onSendToReview(phrase)}>带出处去核查 →</button>}
                <button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(phrase);setCopiedScope(true);setTimeout(()=>setCopiedScope(false),2200)}catch{}}}>复制规范简报措辞</button>
              </div>
            </div>
            {sameYear
              ?<p role="status" style={{margin:'8px 0',fontSize:13,color:'var(--ui-ink-2)'}}>同一对照年份（{base} vs {year}）：各项口径差值均为 <strong>0.00 个百分点（持平）</strong>，请选择不同年份比较方向变化。</p>
              :<svg viewBox={`0 0 ${W} ${bars.length*42+32}`} role="img" aria-label={`${base} 与 ${year} 三口径差值零线发散条形图`}>
              <line x1={zeroX} y1={8} x2={zeroX} y2={bars.length*42+8} stroke="var(--ui-ink-2)" strokeWidth="1.2" strokeDasharray="3 2"/>
              <text x={zeroX} y={bars.length*42+25} textAnchor="middle" fontSize="11" fill="var(--ui-muted)">0</text>
              {[-2,2,4].filter(v=>Math.abs(v)<=maxAbs).map(tick=><g key={tick}>
                <line x1={zeroX+tick*scalePx} y1={8} x2={zeroX+tick*scalePx} y2={bars.length*42+8} stroke="var(--ui-line)" strokeWidth="1"/>
                <text x={zeroX+tick*scalePx} y={bars.length*42+25} textAnchor="middle" fontSize="11" fill="var(--ui-muted)">{tick>0?`+${tick}`:`−${Math.abs(tick)}`}</text>
              </g>)}
              {bars.map((b,bi)=>{
                const y=bi*42+12
                const isFlat=Math.abs(b.diff)<0.005
                const w=isFlat?0:Math.max(4,Math.abs(b.diff)*scalePx)
                const x=b.diff>=0?zeroX:zeroX-w
                const fill=isFlat?'var(--ui-muted)':(b.diff>=0?'var(--ui-alert)':'var(--ui-accent)')
                const signStr=isFlat?'持平 0.00':`${b.diff>0?'+':b.diff<0?'−':''}${Math.abs(b.diff).toFixed(2)}`
                return <g key={b.label}>
                  <text x={0} y={y+12} fontSize="12.5" fontWeight="600" fill="var(--ui-ink)">{b.label}</text>
                  <text x={0} y={y+27} fontSize="11" fill="var(--ui-muted)">{b.detail}</text>
                  {w>0&&<rect x={x} y={y+6} width={w} height={18} rx="4" fill={fill} opacity="0.88"/>}
                  <text x={b.diff>=0?zeroX+w+8:zeroX-w-8} y={y+19} textAnchor={b.diff>=0?'start':'end'} fontSize="12" fontWeight="700" fill={fill}>{signStr}</text>
                </g>
              })}
            </svg>}
            <small style={{color:'var(--ui-ink-2)'}}>建议简报措辞：「{phrase}」（注：去掉 1 月仅作敏感性检验，并非建议剔除数据。）</small>
          </div>
        })()}
        {!lakeComparison.zeroIntersection&&<details>
          <summary>逐月敏感性检验（留一月法 · 检验哪个月份左右全年方向）</summary>
          <small style={{display:'block',margin:'6px 0'}}>请完整保留全部月份；此检验只用来说明结论依赖哪些月份，严禁用来挑选有利结果。</small>
          <div className="research-table">
            <table>
              <thead><tr><th>去掉月份</th><th>剩余共同格期</th><th>{base} 年高值</th><th>{year} 年高值</th><th>剩余配对差值</th><th>方向变化</th></tr></thead>
              <tbody>{monthlySensitivity.map(item=><tr key={item.month} data-flipped={item.flipsDirection||undefined}>
                <td>{item.month} 月</td>
                <td>{item.commonCount.toLocaleString('en-US')}</td>
                <td>{item.baseHigh}（{fmtRate(item.baseRate)}）</td>
                <td>{item.targetHigh}（{fmtRate(item.targetRate)}）</td>
                <td>{fmtDiff(item.diffPp)}</td>
                <td>{item.flipsDirection?'方向反转':'方向不变'}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </details>}
      </section>
      <Suspense fallback={<div className="dc-trends"><section className="dc-paper"><svg viewBox="0 0 1 1" style={{height:220}}/></section><section className="dc-paper"><svg viewBox="0 0 1 1" style={{height:220}}/></section><section className="dc-paper"><svg viewBox="0 0 1 1" style={{height:220}}/></section><section className="dc-paper"><svg viewBox="0 0 1 1" style={{height:220}}/></section></div>}>
        <LakeCharts theme={theme} year={year} base={base} compareScope={compareScope} lakeComparison={lakeComparison} shoreSummary={shoreSummary} faiAnnual={faiAnnual} ndviAnnual={ndviAnnual} precipAnnual={precipAnnual} lakeReports={lakeReports} onSelectYear={setYear}/>
      </Suspense>
      <details className="dc-paper" open>
        <summary>生态环境部湖体月报与断面核对（{reportScope==='all'?`全部 ${lakeReports.length} 期`:`${year} 年 ${lakeReports.filter(r=>r.month.startsWith(String(year))).length} 期`}）</summary>
        <div className="dc-row" style={{marginTop:10}}>
          <div className="dc-compare-switch" role="group" aria-label="月报显示范围">
            <button type="button" aria-pressed={reportScope==='year'} onClick={()=>setReportScope('year')}>{year} 年</button>
            <button type="button" aria-pressed={reportScope==='all'} onClick={()=>setReportScope('all')}>全部 {lakeReports.length} 期（2020–2025）</button>
          </div>
          <small style={{color:'var(--ui-muted)'}}>官方月报按全湖、外海、草海整湖体发布；单断面实测若公开缺测则诚实留白。</small>
        </div>
        {(()=>{
          const shownReports=(reportScope==='all'?lakeReports:lakeReports.filter(r=>r.month.startsWith(String(year)))).slice().reverse()
          const yearRecords=records.filter(r=>r.month.startsWith(String(year))&&(r.TP!=null||r.waterClass!=null))
          const stationName=rivers.find(([id])=>id===station)?.[1]??station
          return <>
            {shownReports.length>0?<div className="research-table" style={{marginTop:8}}>
              <table>
                <thead><tr><th>期次</th><th>全湖</th><th>外海</th><th>草海</th><th>营养状态</th><th>原件</th><th>引文</th></tr></thead>
                <tbody>{shownReports.map(r=>{
                  const quote=`据生态环境部 ${r.month}《全国地表水环境质量状况》月报（发布于 ${r.publishedAt}）：滇池全湖${r.conditions['全湖']}，外海${r.conditions['外海']}，草海${r.conditions['草海']}，${r.trophic}。`
                  return <tr key={r.month}>
                    <td><b>{r.month}</b></td>
                    <td>{r.conditions['全湖']}</td>
                    <td>{r.conditions['外海']}</td>
                    <td>{r.conditions['草海']}</td>
                    <td>{r.trophic}</td>
                    <td><a href={r.sourceUrl} target="_blank" rel="noreferrer">原件 PDF（{r.publishedAt}）</a></td>
                    <td><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(quote);setCopiedReportMonth(r.month);setTimeout(()=>setCopiedReportMonth(m=>m===r.month?'':m),2000)}catch{}}}>{copiedReportMonth===r.month?'已复制':'复制引文'}</button></td>
                  </tr>
                })}</tbody>
              </table>
            </div>:<p style={{marginTop:8}}>{year} 年暂无已收录的生态环境部滇池湖体月报，可切换「全部 {lakeReports.length} 期」查阅 2020–2025 年已公开期次。</p>}
            {yearRecords.length>0?<div className="research-table" style={{marginTop:10}}>
              <table>
                <thead><tr><th>{stationName} · 月份</th><th>总磷 mg/L</th><th>水质类别</th><th>来源</th></tr></thead>
                <tbody>{yearRecords.map(r=><tr key={r.month}><td>{r.month}</td><td>{r.TP?.toFixed(3)??'缺测'}</td><td>{r.waterClass??'缺测'}</td><td>{r.sourceUrl?.startsWith('https://')?<a href={r.sourceUrl} target="_blank" rel="noreferrer">月报原件</a>:'—'}</td></tr>)}</tbody>
              </table>
            </div>:<div className="dc-compare-warn" style={{marginTop:10,display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:8}}>
              <span><strong>{stationName} {year} 年单断面逐月实测：</strong>12 个月公开归档均缺测（不插值、不拿湖体整湖评价直接冒充断面实测）。</span>
              {onOpenFieldData&&<button type="button" onClick={onOpenFieldData}>去录入本单位实测断面数据 →</button>}
            </div>}
          </>
        })()}
      </details>
      <ForecastPane/>
    </div>
  </>
}
