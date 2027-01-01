import {useMemo} from 'react'
import {use as useCharts} from 'echarts/core'
import {ScatterChart} from 'echarts/charts'
import type {EChartsOption} from 'echarts'
import {DashboardChart} from './DashboardChart'
import type {AnnualLakeStat,LakeYearComparison,ShoreComparisonSummary} from './lake-comparison'

useCharts([ScatterChart])

export type FaiPoint=AnnualLakeStat
export type NdviPoint={year:number;value:number|null;validCount?:number;validMonths?:number}
export type PrecipPoint={year:number;value:number|null;temp:number|null;ghcn:number|null}
export type LakeReportItem={month:string;publishedAt:string;sourceUrl:string;conditions:Record<string,string>;trophic:string}

const qualityScore:Record<string,number>={'优':1,'良好':2,'轻度污染':3,'中度污染':4,'重度污染':5}
const gradeNames:Record<number,string>={1:'优',2:'良好',3:'轻度',4:'中度',5:'重度'}

export default function LakeCharts({year,base,compareScope='both',lakeComparison,shoreSummary,faiAnnual,ndviAnnual,precipAnnual,lakeReports,onSelectYear,theme='dark'}:{
  year:number;base:number
  compareScope?:'both'|'paired'|'all'
  lakeComparison?:LakeYearComparison
  shoreSummary?:ShoreComparisonSummary
  faiAnnual:FaiPoint[]
  ndviAnnual:NdviPoint[]
  precipAnnual:PrecipPoint[]
  lakeReports:LakeReportItem[]
  onSelectYear:(y:number)=>void
  theme?:'dark'|'light'
}){
  const isLight=theme==='light'
  const ink=isLight?'#334e54':'#a9c5c2'
  const inkStrong=isLight?'#0f2027':'#eaf4f2'
  const axisBorder=isLight?'rgba(15,32,39,0.22)':'rgba(168,212,206,0.22)'
  const tipBase={
    backgroundColor:isLight?'rgba(255,255,255,0.98)':'rgba(9,17,22,0.96)',
    borderColor:isLight?'rgba(15,118,110,0.4)':'rgba(56,217,184,0.4)',
    borderWidth:1,
    textStyle:{color:isLight?'#0f2027':'#eaf4f2',fontSize:13.5},
    confine:true,
  }
  const axisLabel={color:ink,fontSize:13.5}
  const splitLine={lineStyle:{color:isLight?'rgba(15,32,39,0.10)':'rgba(168,212,206,0.10)',type:'dashed' as const}}
  const curFai=faiAnnual[year-2015]
  const curNdvi=ndviAnnual[year-2015]
  const curPrecip=precipAnnual[year-2015]
  const yearReport=lakeReports.filter(r=>r.month.startsWith(String(year))).at(-1)

  const faiOption=useMemo<EChartsOption>(()=>({
    animationDuration:360,
    axisPointer:{link:[{xAxisIndex:'all'}]},
    grid:[
      {left:54,right:18,top:34,height:'40%'},
      {left:54,right:18,top:'66%',height:'22%'},
    ],
    tooltip:{
      ...tipBase,
      trigger:'axis',
      formatter:(raw:unknown)=>{
        const list=Array.isArray(raw)?raw:[]
        const idx=(list[0] as {dataIndex?:number}|undefined)?.dataIndex??0
        const d=faiAnnual[idx]
        if(!d)return ''
        const note=d.noData?'（全年无有效影像，缺测）':d.lowCoverage?`（仅 ${d.validMonths}/12 个有效月，低覆盖不排名）`:`（${d.validMonths}/12 个有效月）`
        let pairedLine=''
        if(lakeComparison&&(d.year===base||d.year===year)){
          const r=d.year===base?lakeComparison.paired.baseRate:lakeComparison.paired.targetRate
          const h=d.year===base?lakeComparison.paired.baseHigh:lakeComparison.paired.targetHigh
          pairedLine=`<br/>同格同月共同样本（${base} vs ${year}）：${r!=null?`${h}/${lakeComparison.paired.commonCount} (${r.toFixed(2)}%)`:'零交集'}`
        }
        return `<b>${d.year} 年（表层光学筛查）</b>${note}<br/>全样本 FAI ≥ P80：${d.value!=null?`${d.highCount}/${d.validCount} (${d.value.toFixed(2)}%)`:'缺测'}<br/>有效覆盖率：${d.coverage!=null?d.coverage.toFixed(1)+'%':'0.0%'}${pairedLine}`
      },
    },
    legend:{top:0,left:'center',itemWidth:12,itemHeight:6,textStyle:{color:ink,fontSize:13}},
    xAxis:[
      {type:'category',gridIndex:0,data:faiAnnual.map(d=>String(d.year)),axisLabel:{show:false},axisLine:{lineStyle:{color:axisBorder}},axisTick:{show:false}},
      {type:'category',gridIndex:1,data:faiAnnual.map(d=>d.noData?`${d.year}\n缺测`:d.lowCoverage?`${d.year}\n${d.validMonths}/12月`:String(d.year)),axisLabel:{...axisLabel,fontSize:12,lineHeight:14},axisLine:{lineStyle:{color:axisBorder}},axisTick:{show:false}},
    ],
    yAxis:[
      {type:'value',gridIndex:0,name:'高值%',nameGap:8,nameTextStyle:{color:ink,fontSize:12.5},axisLabel,splitLine,min:0},
      {type:'value',gridIndex:1,name:'覆盖%',nameGap:8,nameTextStyle:{color:ink,fontSize:12.5},axisLabel,splitLine,min:0,max:100,interval:50},
    ],
    series:[
      {
        name:'全样本 FAI ≥ P80 占比',
        type:'bar',
        xAxisIndex:0,
        yAxisIndex:0,
        barMaxWidth:20,
        data:faiAnnual.map(d=>({
          value:d.value,
          itemStyle:{
            color:d.lowCoverage?'#8a9ba8':d.year===year?'#f0a34b':d.year===base?'#58b4e8':'#38d9b8',
            borderRadius:[4,4,0,0],
            opacity:d.year===year?1:d.lowCoverage?0.6:0.82,
          },
        })),
      },
      ...(compareScope!=='all'&&lakeComparison&&!lakeComparison.zeroIntersection?[{
        name:'同格同月共同样本',
        type:'scatter' as const,
        xAxisIndex:0,
        yAxisIndex:0,
        symbol:'diamond',
        symbolSize:11,
        itemStyle:{color:'#f43f5e',borderColor:'#ffffff',borderWidth:1.5},
        data:faiAnnual.map(d=>d.year===base?lakeComparison.paired.baseRate:d.year===year?lakeComparison.paired.targetRate:null),
      }]:[]),
      {
        name:'当年有效覆盖率',
        type:'line',
        xAxisIndex:1,
        yAxisIndex:1,
        smooth:0.25,
        symbol:'circle',
        symbolSize:6,
        lineStyle:{color:'#58b4e8',width:2},
        areaStyle:{color:'rgba(88,180,232,0.16)'},
        itemStyle:{color:'#58b4e8'},
        data:faiAnnual.map(d=>d.coverage),
      },
    ],
  }),[faiAnnual,year,base,compareScope,lakeComparison,isLight])

  const ndviOption=useMemo<EChartsOption>(()=>({
    animationDuration:360,
    grid:{left:54,right:36,top:34,bottom:28},
    tooltip:{
      ...tipBase,
      trigger:'axis',
      formatter:(raw:unknown)=>{
        const list=Array.isArray(raw)?raw:[]
        const idx=(list[0] as {dataIndex?:number}|undefined)?.dataIndex??0
        const d=ndviAnnual[idx]
        if(!d)return ''
        const pairedInfo=shoreSummary&&shoreSummary.pairedCount>0&&(d.year===base||d.year===year)
          ?`<br/>同格同月配对样本均值（${shoreSummary.pairedCount} 对）：${(d.year===base?shoreSummary.pairedBaseMean:shoreSummary.pairedTargetMean)?.toFixed(5)}`
          :''
        return `<b>${d.year} 年岸带 NDVI</b><br/>全年度有效样本均值：${d.value!=null?`${d.value.toFixed(5)}（${d.validCount??'—'} 格期 / ${d.validMonths??'—'} 月）`:'该河道无对应岸带格网'}${pairedInfo}<br/>口径：Sentinel-2 20 m（与表层水华分列）`
      },
    },
    legend:{top:0,left:'center',itemWidth:12,itemHeight:6,textStyle:{color:ink,fontSize:13}},
    xAxis:{type:'category',data:ndviAnnual.map(d=>String(d.year)),axisLabel,axisLine:{lineStyle:{color:axisBorder}},axisTick:{show:false}},
    yAxis:{type:'value',axisLabel:{...axisLabel,formatter:(v:number)=>v.toFixed(2)},splitLine,scale:true},
    series:[
      {
        name:'全年度有效样本均值',
        type:'line',
        smooth:0.28,
        symbol:'circle',
        symbolSize:7,
        lineStyle:{color:isLight?'#0f766e':'#38d9b8',width:2.4},
        areaStyle:{color:{type:'linear',x:0,y:0,x2:0,y2:1,colorStops:[{offset:0,color:'rgba(56,217,184,0.30)'},{offset:1,color:'rgba(56,217,184,0.02)'}]}},
        itemStyle:{color:(p:{dataIndex:number})=>{const y=ndviAnnual[p.dataIndex]?.year;return y===year?'#d97706':y===base?'#2563eb':isLight?'#0f766e':'#38d9b8'}},
        data:ndviAnnual.map(d=>d.value),
        markLine:{
          silent:true,
          symbol:'none',
          label:{color:inkStrong,fontSize:12,formatter:'{b}'},
          lineStyle:{type:'dashed',width:1.2},
          data:[
            ...(base>=2015&&base<=2025?[{name:`对照 ${base}`,xAxis:String(base),lineStyle:{color:'#58b4e8'},label:{position:'insideStartTop' as const,align:(base<=year?'right':'left') as 'left'|'right',distance:4}}]:[]),
            ...(year>=2015&&year<=2025?[{name:`查看 ${year}`,xAxis:String(year),lineStyle:{color:'#f0a34b'},label:{position:'insideEndTop' as const,align:(year>=2024?'right':'left') as 'left'|'right',distance:4}}]:[]),
          ],
        },
      },
      ...(shoreSummary&&shoreSummary.pairedCount>0?[{
        name:`配对样本均值 (${shoreSummary.pairedCount} 对)`,
        type:'scatter' as const,
        symbol:'diamond',
        symbolSize:11,
        itemStyle:{color:'#f43f5e',borderColor:'#ffffff',borderWidth:1.5},
        data:ndviAnnual.map(d=>d.year===base?shoreSummary.pairedBaseMean:d.year===year?shoreSummary.pairedTargetMean:null),
      }]:[]),
    ],
  }),[ndviAnnual,shoreSummary,year,base,isLight])

  const climateOption=useMemo<EChartsOption>(()=>({
    animationDuration:360,
    axisPointer:{link:[{xAxisIndex:'all'}]},
    grid:[
      {left:54,right:18,top:34,height:'40%'},
      {left:54,right:18,top:'66%',height:'22%'},
    ],
    tooltip:{
      ...tipBase,
      trigger:'axis',
      formatter:(raw:unknown)=>{
        const list=Array.isArray(raw)?raw:[]
        const idx=(list[0] as {dataIndex?:number}|undefined)?.dataIndex??0
        const d=precipAnnual[idx]
        if(!d)return ''
        return `<b>${d.year} 年气象对账（分行独立量纲）</b><br/>ERA5-Seamless 降水：${d.value!=null?d.value.toFixed(1)+' mm':'缺测'}<br/>ERA5-Seamless 均温：${d.temp!=null?d.temp.toFixed(2)+' °C':'缺测'}<br/>NOAA 昆明站：${d.ghcn!=null?d.ghcn.toFixed(1)+' mm':'当年非完整年不补'}`
      },
    },
    legend:{top:0,left:'center',itemWidth:12,itemHeight:6,textStyle:{color:ink,fontSize:13}},
    xAxis:[
      {type:'category',gridIndex:0,data:precipAnnual.map(d=>String(d.year)),axisLabel:{show:false},axisLine:{lineStyle:{color:axisBorder}},axisTick:{show:false}},
      {type:'category',gridIndex:1,data:precipAnnual.map(d=>String(d.year)),axisLabel:{...axisLabel,fontSize:12.5},axisLine:{lineStyle:{color:axisBorder}},axisTick:{show:false}},
    ],
    yAxis:[
      {type:'value',gridIndex:0,name:'mm',nameGap:8,nameTextStyle:{color:ink,fontSize:12.5},axisLabel,splitLine,min:0},
      {type:'value',gridIndex:1,name:'°C',nameGap:8,nameTextStyle:{color:ink,fontSize:12.5},axisLabel,splitLine,scale:true},
    ],
    series:[
      {
        name:'ERA5 降水',
        type:'bar',
        xAxisIndex:0,
        yAxisIndex:0,
        barMaxWidth:18,
        data:precipAnnual.map(d=>({
          value:d.value,
          itemStyle:{color:d.year===year?'#58b4e8':'rgba(88,180,232,0.52)',borderRadius:[4,4,0,0]},
        })),
      },
      {
        name:'NOAA 实测',
        type:'scatter',
        xAxisIndex:0,
        yAxisIndex:0,
        symbolSize:8,
        itemStyle:{color:'#f0a34b',borderColor:'#081015',borderWidth:1.5},
        data:precipAnnual.map(d=>d.ghcn),
      },
      {
        name:'ERA5 均温',
        type:'line',
        xAxisIndex:1,
        yAxisIndex:1,
        smooth:0.3,
        symbol:'circle',
        symbolSize:6,
        lineStyle:{color:'#38d9b8',width:2.2},
        itemStyle:{color:'#38d9b8'},
        data:precipAnnual.map(d=>d.temp),
      },
    ],
  }),[precipAnnual,year,isLight])

  const meeOption=useMemo<EChartsOption>(()=>({
    animationDuration:360,
    grid:{left:54,right:36,top:34,bottom:28},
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
    legend:{top:0,left:'center',itemWidth:12,itemHeight:6,textStyle:{color:ink,fontSize:13}},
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
      <div className="dc-row"><h3>FAI ≥ P80 格期占比（分图拆轴）</h3><strong>{year} · {curFai?.value!=null?`${curFai.value.toFixed(2)}%（${curFai.highCount}/${curFai.validCount}）`:'缺测'}</strong></div>
      {!hasFai?<p>正在读取 281 格 × 132 月 FAI 归档…</p>:<>
        <div style={{height:280}}><DashboardChart option={faiOption} label="FAI 相对高值年度占比与有效覆盖率" onPick={name=>{const y=Number(String(name).slice(0,4));if(Number.isInteger(y))onSelectYear(y)}}/></div>
        <small>研究窗 2015–2025（首个有效月 2017-12）。2015–2016 缺测；2017 有效 1/12 月、2022 有效 257/3,372 格期，低覆盖年份不排名。上图为高值占比、下图为同年份有效覆盖率（{curFai?.coverage?.toFixed(1)??'0.0'}%）。</small>
      </>}
    </section>
    <section className="dc-paper">
      <div className="dc-row"><h3>岸带 NDVI（全年度 vs 配对样本）</h3><strong>{year} 全年度 {curNdvi?.value!=null?curNdvi.value.toFixed(5):'无对应格网'}{shoreSummary&&shoreSummary.pairedCount>0?` · 配对 ${shoreSummary.pairedTargetMean?.toFixed(5)}`:''}</strong></div>
      {!hasNdvi?<p>所选河道暂无 200 m 岸带格网；当前岸带档案覆盖盘龙江、斗南湿地与捞鱼河（63 格共 3,568 有效 / 4,748 缺测，50/63 格满足双期 ≥12 有效月，因未校准湿地阈值状态保持 insufficient）。</p>:<>
        <div style={{height:260}}><DashboardChart option={ndviOption} label="岸带 NDVI 年度均值与配对均值" onPick={name=>{const y=Number(String(name).slice(0,4));if(Number.isInteger(y))onSelectYear(y)}}/></div>
        <small>全年度有效样本均值（{year} 年 {curNdvi?.validCount??0} 个有效格期）与 {base}–{year} 年同格同月配对均值（{shoreSummary?.pairedCount??0} 对）口径不同，已分开标注；未校准湿地恢复阈值，状态保持 insufficient。</small>
      </>}
    </section>
    <section className="dc-paper">
      <div className="dc-row"><h3>滇池年降水与气温（分行独立量纲）</h3><strong>{year} · {curPrecip?.value!=null?`${curPrecip.value.toFixed(1)} mm / ${curPrecip.temp?.toFixed(1)??'—'} °C`:'读取中'}</strong></div>
      {!hasClimate?<p>正在读取 Open-Meteo ERA5-Seamless 与 NOAA GHCN 昆明站档案…</p>:<>
        <div style={{height:280}}><DashboardChart option={climateOption} label="滇池年降水与气温" onPick={name=>{const y=Number(String(name).slice(0,4));if(Number.isInteger(y))onSelectYear(y)}}/></div>
        <small>上图为降水（mm：ERA5-Seamless 24.88°N, 102.70°E 与 NOAA 昆明站 CHM00056778，2025 非完整年不补全），下图为均温（°C）。单位不同已分行绘制，悬停同步。</small>
      </>}
    </section>
    <section className="dc-paper">
      <div className="dc-row"><h3>生态环境部湖体月报</h3><strong>{yearReport?`${yearReport.month} · 全湖 ${yearReport.conditions['全湖']} / 草海 ${yearReport.conditions['草海']}`:`${year} · 抓取窗 2020–2025`}</strong></div>
      {!lakeReports.length?<p>尚无生态环境部湖体月报记录。</p>:<>
        <div style={{height:260}}><DashboardChart option={meeOption} label="生态环境部湖体月报水质演变" onPick={name=>{const y=Number(String(name).slice(0,4));if(Number.isInteger(y))onSelectYear(y)}}/></div>
        <small>实线全湖、虚线草海（{lakeReports.length} 期官方 PDF 实析）；15 个逐断面实测值缺口保持诚实标注，不分摊。</small>
      </>}
    </section>
  </div>
}
