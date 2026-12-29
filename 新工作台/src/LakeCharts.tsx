import {useMemo} from 'react'
import {use as useCharts} from 'echarts/core'
import {ScatterChart} from 'echarts/charts'
import type {EChartsOption} from 'echarts'
import {DashboardChart} from './DashboardChart'

useCharts([ScatterChart])

export type FaiPoint={year:number;value:number|null;coverage:number|null;highCount:number;validCount:number}
export type NdviPoint={year:number;value:number|null}
export type PrecipPoint={year:number;value:number|null;temp:number|null;ghcn:number|null}
export type LakeReportItem={month:string;publishedAt:string;sourceUrl:string;conditions:Record<string,string>;trophic:string}

const qualityScore:Record<string,number>={'优':1,'良好':2,'轻度污染':3,'中度污染':4,'重度污染':5}
const gradeNames:Record<number,string>={1:'优',2:'良好',3:'轻度',4:'中度',5:'重度'}

export default function LakeCharts({year,base,faiAnnual,ndviAnnual,precipAnnual,lakeReports,onSelectYear,theme='dark'}:{
  year:number;base:number
  faiAnnual:FaiPoint[]
  ndviAnnual:NdviPoint[]
  precipAnnual:PrecipPoint[]
  lakeReports:LakeReportItem[]
  onSelectYear:(y:number)=>void
  theme?:'dark'|'light'
}){
  const isLight=theme==='light'
  const ink=isLight?'#334e54':'#98b5b2'
  const inkStrong=isLight?'#0f2027':'#c6d8d5'
  const axisBorder=isLight?'rgba(15,32,39,0.22)':'rgba(168,212,206,0.18)'
  const tipBase={
    backgroundColor:isLight?'rgba(255,255,255,0.98)':'rgba(9,17,22,0.94)',
    borderColor:isLight?'rgba(15,118,110,0.4)':'rgba(56,217,184,0.35)',
    borderWidth:1,
    textStyle:{color:isLight?'#0f2027':'#eaf4f2',fontSize:12.5},
    confine:true,
  }
  const axisLabel={color:ink,fontSize:11.5}
  const splitLine={lineStyle:{color:isLight?'rgba(15,32,39,0.10)':'rgba(168,212,206,0.10)',type:'dashed' as const}}
  const curFai=faiAnnual[year-2015]
  const curNdvi=ndviAnnual[year-2015]
  const curPrecip=precipAnnual[year-2015]
  const yearReport=lakeReports.filter(r=>r.month.startsWith(String(year))).at(-1)

  const faiOption=useMemo<EChartsOption>(()=>({
    animationDuration:360,
    grid:{left:44,right:44,top:34,bottom:26},
    tooltip:{
      ...tipBase,
      trigger:'axis',
      formatter:(raw:unknown)=>{
        const list=Array.isArray(raw)?raw:[]
        const idx=(list[0] as {dataIndex?:number}|undefined)?.dataIndex??0
        const d=faiAnnual[idx]
        if(!d)return ''
        return `<b>${d.year} 年（表层光学筛查）</b><br/>FAI ≥ P80 占比：${d.value!=null?d.value.toFixed(1)+'%':'缺测'}<br/>有效覆盖率：${d.coverage!=null?d.coverage.toFixed(1)+'%':'—'}<br/>超 P80 格期：${d.highCount} / ${d.validCount}`
      },
    },
    legend:{top:0,left:'center',itemWidth:12,itemHeight:6,textStyle:{color:ink,fontSize:11.5}},
    xAxis:{type:'category',data:faiAnnual.map(d=>String(d.year)),axisLabel,axisLine:{lineStyle:{color:axisBorder}},axisTick:{show:false}},
    yAxis:[
      {type:'value',name:'%',nameGap:8,nameTextStyle:{color:ink,fontSize:11},axisLabel,splitLine,min:0},
      {type:'value',name:'覆盖%',nameGap:8,nameTextStyle:{color:ink,fontSize:11},axisLabel,splitLine:{show:false},min:0,max:100},
    ],
    series:[
      {
        name:'FAI ≥ P80 占比',
        type:'bar',
        barMaxWidth:20,
        data:faiAnnual.map(d=>({
          value:d.value,
          itemStyle:{
            color:d.year===year?'#f0a34b':'#38d9b8',
            borderRadius:[4,4,0,0],
            opacity:d.year===year?1:0.78,
          },
        })),
      },
      {
        name:'有效覆盖率',
        type:'line',
        yAxisIndex:1,
        smooth:0.3,
        symbol:'circle',
        symbolSize:5,
        lineStyle:{color:'#58b4e8',width:1.8,type:'dashed'},
        itemStyle:{color:'#58b4e8'},
        data:faiAnnual.map(d=>d.coverage),
      },
    ],
  }),[faiAnnual,year,isLight])

  const ndviOption=useMemo<EChartsOption>(()=>({
    animationDuration:360,
    grid:{left:48,right:16,top:26,bottom:28},
    tooltip:{
      ...tipBase,
      trigger:'axis',
      formatter:(raw:unknown)=>{
        const list=Array.isArray(raw)?raw:[]
        const idx=(list[0] as {dataIndex?:number}|undefined)?.dataIndex??0
        const d=ndviAnnual[idx]
        if(!d)return ''
        return `<b>${d.year} 年岸带 NDVI</b><br/>均值：${d.value!=null?d.value.toFixed(5):'该河道无对应岸带格网'}<br/>口径：Sentinel-2 20 m（同像元对照）`
      },
    },
    xAxis:{type:'category',data:ndviAnnual.map(d=>String(d.year)),axisLabel,axisLine:{lineStyle:{color:axisBorder}},axisTick:{show:false}},
    yAxis:{type:'value',axisLabel:{...axisLabel,formatter:(v:number)=>v.toFixed(2)},splitLine,scale:true},
    series:[
      {
        name:'岸带 NDVI',
        type:'line',
        smooth:0.28,
        symbol:'circle',
        symbolSize:7,
        lineStyle:{color:isLight?'#0f766e':'#38d9b8',width:2.4},
        areaStyle:{color:{type:'linear',x:0,y:0,x2:0,y2:1,colorStops:[{offset:0,color:'rgba(56,217,184,0.32)'},{offset:1,color:'rgba(56,217,184,0.02)'}]}},
        itemStyle:{color:(p:{dataIndex:number})=>{const y=ndviAnnual[p.dataIndex]?.year;return y===year?'#d97706':y===base?'#2563eb':isLight?'#0f766e':'#38d9b8'}},
        data:ndviAnnual.map(d=>d.value),
        markLine:{
          silent:true,
          symbol:'none',
          label:{color:inkStrong,fontSize:11,formatter:'{b}'},
          lineStyle:{type:'dashed',width:1.2},
          data:[
            ...(base>=2015&&base<=2025?[{name:`对照 ${base}`,xAxis:String(base),lineStyle:{color:'#58b4e8'}}]:[]),
            ...(year>=2015&&year<=2025?[{name:`查看 ${year}`,xAxis:String(year),lineStyle:{color:'#f0a34b'}}]:[]),
          ],
        },
      },
    ],
  }),[ndviAnnual,year,base,isLight])

  const climateOption=useMemo<EChartsOption>(()=>({
    animationDuration:360,
    grid:{left:48,right:44,top:34,bottom:26},
    tooltip:{
      ...tipBase,
      trigger:'axis',
      formatter:(raw:unknown)=>{
        const list=Array.isArray(raw)?raw:[]
        const idx=(list[0] as {dataIndex?:number}|undefined)?.dataIndex??0
        const d=precipAnnual[idx]
        if(!d)return ''
        return `<b>${d.year} 年气象对账</b><br/>ERA5-Seamless 降水：${d.value!=null?d.value.toFixed(1)+' mm':'缺测'}<br/>ERA5-Seamless 均温：${d.temp!=null?d.temp.toFixed(2)+' °C':'缺测'}<br/>NOAA 昆明站：${d.ghcn!=null?d.ghcn.toFixed(1)+' mm':'当年非完整年不补'}`
      },
    },
    legend:{top:0,left:'center',itemWidth:12,itemHeight:6,textStyle:{color:ink,fontSize:11.5}},
    xAxis:{type:'category',data:precipAnnual.map(d=>String(d.year)),axisLabel,axisLine:{lineStyle:{color:axisBorder}},axisTick:{show:false}},
    yAxis:[
      {type:'value',name:'mm',nameGap:8,nameTextStyle:{color:ink,fontSize:11},axisLabel,splitLine,min:0},
      {type:'value',name:'°C',nameGap:8,nameTextStyle:{color:ink,fontSize:11},axisLabel,splitLine:{show:false},scale:true},
    ],
    series:[
      {
        name:'ERA5 降水',
        type:'bar',
        barMaxWidth:18,
        data:precipAnnual.map(d=>({
          value:d.value,
          itemStyle:{color:d.year===year?'#58b4e8':'rgba(88,180,232,0.52)',borderRadius:[4,4,0,0]},
        })),
      },
      {
        name:'ERA5 均温',
        type:'line',
        yAxisIndex:1,
        smooth:0.3,
        symbol:'circle',
        symbolSize:5,
        lineStyle:{color:'#38d9b8',width:2},
        itemStyle:{color:'#38d9b8'},
        data:precipAnnual.map(d=>d.temp),
      },
      {
        name:'NOAA 实测',
        type:'scatter',
        symbolSize:8,
        itemStyle:{color:'#f0a34b',borderColor:'#081015',borderWidth:1.5},
        data:precipAnnual.map(d=>d.ghcn),
      },
    ],
  }),[precipAnnual,year,isLight])

  const meeOption=useMemo<EChartsOption>(()=>({
    animationDuration:360,
    grid:{left:44,right:16,top:34,bottom:26},
    tooltip:{
      ...tipBase,
      trigger:'axis',
      formatter:(raw:unknown)=>{
        const list=Array.isArray(raw)?raw:[]
        const idx=(list[0] as {dataIndex?:number}|undefined)?.dataIndex??0
        const r=lakeReports[idx]
        if(!r)return ''
        return `<b>${r.month} 生态环境部月报</b><br/>全湖：${r.conditions['全湖']} · 外海：${r.conditions['外海']}<br/>草海：${r.conditions['草海']} · 营养状态：${r.trophic}<br/>发布日期：${r.publishedAt}`
      },
    },
    legend:{top:0,left:'center',itemWidth:12,itemHeight:6,textStyle:{color:ink,fontSize:11.5}},
    xAxis:{type:'category',data:lakeReports.map(r=>r.month),axisLabel:{...axisLabel,formatter:(v:string)=>v.slice(2,7)},axisLine:{lineStyle:{color:axisBorder}},axisTick:{show:false}},
    yAxis:{type:'value',min:1,max:5,interval:1,axisLabel:{...axisLabel,formatter:(v:number)=>gradeNames[v]??''},splitLine},
    series:[
      {
        name:'全湖水质',
        type:'line',
        step:'end',
        symbol:'circle',
        symbolSize:6,
        lineStyle:{color:isLight?'#0f766e':'#38d9b8',width:2.3},
        itemStyle:{color:(p:{dataIndex:number})=>Number(lakeReports[p.dataIndex]?.month.slice(0,4))===year?'#d97706':isLight?'#0f766e':'#38d9b8'},
        data:lakeReports.map(r=>qualityScore[r.conditions['全湖']]??null),
      },
      {
        name:'草海水质',
        type:'line',
        step:'end',
        symbol:'circle',
        symbolSize:5,
        lineStyle:{color:isLight?'#c2410c':'#f0a34b',width:1.8,type:'dashed'},
        itemStyle:{color:isLight?'#c2410c':'#f0a34b'},
        data:lakeReports.map(r=>qualityScore[r.conditions['草海']]??null),
      },
    ],
  }),[lakeReports,year,isLight])

  const hasFai=faiAnnual.some(d=>d.value!==null)
  const hasNdvi=ndviAnnual.some(d=>d.value!==null)
  const hasClimate=precipAnnual.some(d=>d.value!==null||d.ghcn!==null)

  return <div className="dc-trends">
    <section className="dc-paper">
      <div className="dc-row"><h3>FAI ≥ P80 格期占比</h3><strong>{year} · {curFai?.value!=null?curFai.value.toFixed(1)+'%':'缺测'}</strong></div>
      {!hasFai?<p>正在读取 281 格 × 132 月 FAI 归档…</p>:<>
        <div style={{height:220}}><DashboardChart option={faiOption} label="FAI 相对高值年度占比" onPick={name=>{const y=Number(name);if(Number.isInteger(y))onSelectYear(y)}}/></div>
        <small>281 格 × 132 月真实聚合 · 当年有效覆盖 {curFai?.coverage?.toFixed(1)??'—'}%。表层光学相对高值筛查，非实测水华面积或水质类别。</small>
      </>}
    </section>
    <section className="dc-paper">
      <div className="dc-row"><h3>岸带 NDVI</h3><strong>{year} · {curNdvi?.value!=null?curNdvi.value.toFixed(5):'无对应格网'}</strong></div>
      {!hasNdvi?<p>所选河道暂无 200 m 岸带格网；当前岸带档案覆盖盘龙江、斗南湿地与捞鱼河（63 格共 3,568 有效 / 4,748 缺测，50/63 格满足双期 ≥12 有效月，因未校准湿地阈值状态保持 insufficient）。</p>:<>
        <div style={{height:220}}><DashboardChart option={ndviOption} label="岸带 NDVI 年度均值" onPick={name=>{const y=Number(name);if(Number.isInteger(y))onSelectYear(y)}}/></div>
        <small>63 格 200 m 岸带（3,568 有效 / 4,748 缺测，50/63 格满足双期 ≥12 有效月）；未校准湿地恢复阈值，状态保持 insufficient。</small>
      </>}
    </section>
    <section className="dc-paper">
      <div className="dc-row"><h3>滇池年降水与气温</h3><strong>{year} · {curPrecip?.value!=null?`${curPrecip.value.toFixed(1)} mm / ${curPrecip.temp?.toFixed(1)??'—'} °C`:'读取中'}</strong></div>
      {!hasClimate?<p>正在读取 Open-Meteo ERA5-Seamless 与 NOAA GHCN 昆明站档案…</p>:<>
        <div style={{height:220}}><DashboardChart option={climateOption} label="滇池年降水与气温" onPick={name=>{const y=Number(name);if(Number.isInteger(y))onSelectYear(y)}}/></div>
        <small>主柱为 Open-Meteo ERA5-Seamless（24.88°N, 102.70°E，2015–2025 完整）；NOAA GHCN 昆明站（CHM00056778）近期实测止于 2025-08-24，非完整年不计年总。</small>
      </>}
    </section>
    <section className="dc-paper">
      <div className="dc-row"><h3>生态环境部湖体月报</h3><strong>{yearReport?`${yearReport.month} · 全湖 ${yearReport.conditions['全湖']} / 草海 ${yearReport.conditions['草海']}`:`${year} · 抓取窗 2020–2025`}</strong></div>
      {!lakeReports.length?<p>尚无生态环境部湖体月报记录。</p>:<>
        <div style={{height:220}}><DashboardChart option={meeOption} label="生态环境部湖体月报水质演变" onPick={name=>{const y=Number(name.slice(0,4));if(Number.isInteger(y))onSelectYear(y)}}/></div>
        <small>实线全湖、虚线草海（{lakeReports.length} 期官方 PDF 实析）；15 个逐断面实测值缺口保持诚实标注，不分摊。</small>
      </>}
    </section>
  </div>
}
