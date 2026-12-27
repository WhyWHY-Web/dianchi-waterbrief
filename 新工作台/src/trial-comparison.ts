import type {RunInfo,ResultCell} from '../server/recovery-types.ts'
import {patrolRun} from './recovery-view.ts'
import {csvField} from './assessment-export.ts'

export const trialMethods=['手工查表','使用工作台'] as const
export const trialChecks=['范围与分母','首次达线和回落','缺测处理','归因边界']
export const trialTask='根据石鼓南侧偏干事件的 9 个持续降绿林格和 8 期随访，独立写一段 120 字以内的情况简报。说明样本范围、恢复进展、未定结果及可作出的判断。'
export const trialKey='jinsha-comparison-v1-'+patrolRun
export type TrialEntry={seconds:string;start:number|null;checks:string[]}
export function emptyTrials():TrialEntry[]{
  return Array.from({length:6},()=>({seconds:'',start:null,checks:trialChecks.map(()=>'')}))
}
export function parseTrials(raw:string|null):TrialEntry[]{
  if(!raw)return emptyTrials()
  const rows:TrialEntry[]=JSON.parse(raw)
  if(!Array.isArray(rows)||rows.length!==6||rows.some(row=>!row||
    typeof row.seconds!=='string'||!/^\d{0,6}$/.test(row.seconds)||
    row.start!==null&&(!Number.isSafeInteger(row.start)||row.start<=0)||
    !Array.isArray(row.checks)||row.checks.length!==trialChecks.length||
    row.checks.some(v=>!['','准确','错漏'].includes(v))))throw Error('试用数据格式异常，已停止写入。')
  return rows
}
export const complete=(row:TrialEntry)=>row.start===null&&Number(row.seconds)>0&&row.checks.every(Boolean)
export function trialSummary(rows:TrialEntry[]){
  const pairs=[0,2,4].filter(i=>complete(rows[i])&&complete(rows[i+1]))
  const results=trialMethods.map((method,k)=>{
    const group=pairs.map(i=>rows[i+k])
    const total=group.reduce((sum,r)=>sum+Number(r.seconds),0)
    const errors=group.flatMap(r=>r.checks).filter(v=>v==='错漏').length
    return {method,meanSeconds:pairs.length?Number((total/pairs.length).toFixed(1)):null,errors,assessed:pairs.length*trialChecks.length}
  })
  return {paired:pairs.length,results}
}
export function trialTable(info:RunInfo,cells:ResultCell[]){
  const batch=cells.filter(c=>c.decline!==null)
  const after=info.frames.flatMap((f,index)=>f.phase==='after'&&f.step!==null?[{...f,index}]:[])
  if(info.runId!==patrolRun||batch.length!==9||after.length!==8||new Set(batch.map(c=>c.id)).size!==9||
    batch.some(c=>after.some(f=>c.delta[f.index]===undefined)))throw Error('试用批次不完整，无法生成对照表。')
  const lines=[
    ['试用任务',trialTask],
    ['观测范围',info.name,info.event.start,info.event.end,'纳入格数',info.totals.included,'可判格数',info.totals.judged],
    ['口径','连续两期同季偏差 ≥ −'+info.spec.tolerance+' 记首次达线，缺测不补值。未提供现场因果对照。'],
    ['运行编号',info.runId],
    ['林格','随访期','开始日期','结束日期','同季偏差','观测状态'],
    ...batch.flatMap(c=>after.map(f=>[c.id,f.step,f.start,f.end,c.delta[f.index]??'',c.delta[f.index]===null?'缺测':'有效'])),
  ]
  return '\uFEFF'+lines.map(row=>row.map(v=>csvField(String(v))).join(',')).join('\r\n')+'\r\n'
}
