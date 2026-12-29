import {isDianchiRun} from '../server/brief-facts.ts'
import {demoDraft,lakeDraft} from './claim-state.ts'
import {patrolRun} from './recovery-view.ts'
import type {Context} from './recovery-data.ts'

export type PendingDraft={id:number;text:string;runId?:string;cloud?:boolean;source?:'entry'|'assistant'}
export function briefExamples(cx?:Pick<Context,'info'|'visible'>){
  if(!cx||isDianchiRun(cx.info)){
    const basic=[
      {label:'消退与云遮',text:lakeDraft},
      {label:'表层与水质',text:'卫星未见表层水华，国考断面水质已稳定达到Ⅳ类。'},
      {label:'治理成效',text:'得益于补水工程，草海及各入湖河道水华问题已基本根治，湖区整体水质正全面持续向好。'},
      {label:'隐晦缺测 · 构造样例',text:'阴雨遮挡没拍清的那几处水域，台账里可以先按无藻正常一并销号。'},
    ]
    return {basic,prose:basic.slice(2)}
  }
  const shigu=!cx||cx.info.runId===patrolRun
  const name=shigu?'石鼓':cx!.info.name
  const confirmed=cx?.visible.filter(c=>c.confirm!==null).length??0
  const unknown=cx?.visible.filter(c=>c.status==='unknown').length??0
  const basic=[
    {label:'示例 1 · 夸大恢复',text:shigu?demoDraft:confirmed?confirmed+'格已经完全恢复。':'本批林格已经完全恢复。'},
    {label:'示例 2 · 缺测臆断',text:shigu?'5格首次达线，4格缺测未定。R16C11 已完全恢复。缺数据的四格肯定越来越糟。':unknown?'缺测的'+unknown+'格肯定持续退化。':'没有达线的林格肯定越来越糟。'},
    {label:shigu?'示例 3 · 单因归因':'示例 3 · 数量写反',text:shigu?'R16C10 的林地退化完全由本次干旱造成。':unknown+'格首次达线，'+confirmed+'格缺测未定。'},
  ]
  const prose=[
    {label:'政务简报 · 治理成效',text:'经过各方努力，'+name+'受灾林区已基本走出旱情阴霾，局部绿意正加速回归，整体生态向好态势不可逆转。'},
    {label:'工作通报 · 巡护总结',text:'得益于持续巡护，'+name+'林区正全面焕发生机，前期监测到的好转势头已稳固下来。'},
    {label:'口头汇报 · 阶段进展',text:'前阵子掉了绿的那些地方都缓过来了，剩下几处就算没拍清，也差不多可以放心了。'},
  ]
  return {basic,prose}
}
