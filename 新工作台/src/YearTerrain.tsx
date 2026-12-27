import {useMemo,useState} from 'react'
import type {MapConfig,Station} from './data'
import type {YearMetric} from '../server/year-types.ts'
import {annualLabels,reading,type YearRow} from './year-series'
import {TerrainMap} from './TerrainMap'

export default function YearTerrain({config,stations,rows,current,pick,before,year,metric}:{
  config:MapConfig;stations:Station[];rows:YearRow[];current:YearRow;pick:(id:string)=>void
  before:number;year:number;metric:YearMetric
}){
  const [flat,setFlat]=useState(false)
  const visible=useMemo(()=>stations.filter(s=>rows.some(r=>r.id===s.id)),[stations,rows])
  const selected=visible.find(s=>s.id===current.id)
  const marks=useMemo(()=>Object.fromEntries(rows.map(s=>[s.id,{reading:reading(metric,s.delta,true),priority:s.id===current.id?1:0}])),[rows,current.id,metric])
  const valid=rows.filter(s=>s.delta!==null)
  const rank=current.delta===null||current.delta===0?null:
    1+valid.filter(row=>current.delta!<0?row.delta!<current.delta!:row.delta!>current.delta!).length
  const tied=valid.filter(s=>s.delta===current.delta).length>1
  const {short,unit}=annualLabels[metric]
  return <div className="yr-terrain" role="region" aria-label="站点地形与双年证据">
    <div className="yr-terrain-values" aria-live="polite">
      <b>{current.name} · {short}</b>
      <span>{before} 年 {reading(metric,current.prior)}{unit} → {year} 年 {reading(metric,current.current)}{unit}</span>
      <strong data-sign={current.delta===null?'missing':current.delta<0?'down':'up'}>差值 {reading(metric,current.delta,true)}{unit}</strong>
      {rank!==null&&<span>可比 {valid.length} 站 · {current.delta!<0?'降':'升'}幅{tied?'并列':''}第 {rank}</span>}
    </div>
    <div className="yr-terrain-map">
      {selected?<TerrainMap config={config} stations={visible} selected={selected} scene="dashboard" relief rivers border
        expanded={false} entire={false} initialView={{lon:selected.lon,lat:selected.lat,zoom:9}} onSelect={station=>pick(station.id)} marks={marks} focusTick={1}
        online={false} flat={flat} onFlatChange={setFlat} drawing={false} onBounds={()=>{}}/>:
        <p role="status">未找到此站的地图坐标，仍可核对双年读数。</p>}
    </div>
    <small>{annualLabels[metric].source}。地形仅供定位，底图年份与两期观测分开。</small>
  </div>
}
