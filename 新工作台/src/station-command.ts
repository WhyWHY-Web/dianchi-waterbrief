import type {AgentReply} from './ecology-types'
import type {EcologyHistory,YearMetric} from '../server/year-types.ts'
import {inStudyYear,windowLabel} from '../server/study-window.ts'
import {annualLabels,reading,valuesFor} from './year-series.ts'

export const terrainExample='定位到 2020—2025 年绿度降幅最大的站点，打开双年对比并切到三维地形'
type Request={base:number;year:number;metric:YearMetric;ascending:boolean;terrain:boolean}
const explain=(answer:string):AgentReply=>({answer,mode:'local',evidence:[]})

// View commands are resolved from observed station values only. A refusal or a
// question about capabilities should never move the user's workspace.
export function stationRequest(question:string):Request|AgentReply|undefined {
  const q=question.replace(/\s/g,'')
  if(!/(?:打开|切换?|显示|定位|飞到|跳到|调出|展开|查看|带我去|找出)/.test(q)||
     !/(?:双年|两年对比|三维|3d)/i.test(q)||!/(?:降幅|跌幅|下降|降低|减少|增幅|升幅|上升|增加|增长|涨幅)/.test(q))return
  if(/(?:不要|先不|别|不用|禁止|不必|不想|能否|是否|怎么|如何|能不能|可以吗|会不会|假如|如果|暂不|不需要|请勿)/.test(q))
    return explain('已保留当前视图。需要执行时，请直接说出起止年份、指标和要定位的站点范围。')
  const years=q.match(/\d{4}/g)?.map(Number)??[]
  if(years.length!==2||years.some(y=>!inStudyYear(y))||years[0]>=years[1])
    return explain('请在 '+windowLabel+' 年的档案内指定两个年份，先写基年，再写较晚的年份。')
  const metrics=([['ndvi',/绿度|植被长势|ndvi/i],['temp',/气温|温度/],['precip',/降水|雨量/],['eei',/eei|生态筛查指数/i]] as const)
    .filter(([,pattern])=>pattern.test(q))
  const down=/降幅|跌幅|下降|降低|减少/.test(q),up=/增幅|升幅|上升|增加|增长|涨幅/.test(q)
  if(metrics.length!==1||up===down||!/(?:最[大多快]|最[为]?明显|最严重|第一|最大幅)/.test(q)||!/(?:站|测点)/.test(q)||
    /(?:子流域|范围内|所选|选中|分区|上游|中游|下游|仅限|林格|前[二三四五\d]|百分|比率|幅度最小|预测|概率|原因|归因|每年|同比|逐年|月|日)/.test(q))
    return explain('可按全流域可比站点的年度读数差定位。请指定一项指标（绿度、年降水、年均气温或 EEI）和最大升幅或降幅。')
  return {base:years[0],year:years[1],metric:metrics[0][0],ascending:up,terrain:/三维|3d/i.test(q)}
}

export function stationResult(request:Request,history:EcologyHistory,question:string):AgentReply {
  const {base,year,metric,ascending,terrain}=request
  const frame=history.frames.find(item=>item.year===year)
  if(frame?.before!==base||!history.frames.some(item=>item.year===base))
    return explain('档案对照年份没有匹配，请重新载入历年变化后再试。')
  if(history.stations.some(s=>question.includes(s.name))||/附近|周边|区内|两站|几站|这[些几]/.test(question))
    return explain('你指定了局部范围。请先比较所选站点，或明确要求在全流域站点中定位。')
  const rows=valuesFor(history,year,metric,'pair').filter((row):row is typeof row & {delta:number}=>
    row.delta!==null&&Number.isFinite(row.delta))
  if(!rows.length)return explain('两年没有共同有效的站点，无法比较。')
  const best=ascending?Math.max(...rows.map(s=>s.delta)):Math.min(...rows.map(s=>s.delta))
  if(ascending?best<=0:best>=0)return explain(`两年均有读数的 ${rows.length} 站中没有${ascending?'上升':'下降'}的站点。`)
  const ties=rows.filter(row=>row.delta===best)
  const winner=ties[0],meta=annualLabels[metric]
  const answer=`${base}—${year} 年，${rows.length}/${history.stations.length} 站可比。${ties.map(s=>s.name).join('、')}的${meta.name}${ties.length>1?'并列':''}${ascending?'升':'降'}幅最大，差值 ${reading(metric,best,true)}${meta.unit}。`+
    (ties.length>1?'按档案顺序展示首站。':'')
  return {answer,mode:'local',evidence:[
    {label:winner.name+' · '+meta.short,detail:`${base} 年 ${reading(metric,winner.prior)} → ${year} 年 ${reading(metric,winner.current)}${meta.unit}。按末年减基年比较。`},
    {label:'年度档案',detail:meta.source+(frame.sha256?' · SHA-256 '+frame.sha256:'')},
  ],action:{type:'showYearPair',stationId:winner.id,year,compareYear:base,metric,view:terrain?'model':'flat'}}
}
