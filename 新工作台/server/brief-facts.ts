import {statusNames} from './recovery-common.ts'
import type {Frame,ResultCell} from './recovery-types.ts'
import type {ForestBrief} from './agent-forest-types.ts'
export const briefStatusNames={...statusNames,confirmed:'首次达线',unknown:'缺测未定'}

type LakeInfo={name:string;spec:{area:string;index:string}}
export function isDianchiRun({spec,name}:LakeInfo){
  return /^(FAI|MNDWI)$/i.test(spec.index)||
    /^(?:dianchi|shore|dc[-_]|caohai|waihai|panlongjiang|baoxianghe|laoyuhe|chuanfanghe|xinyunlianghe|dounan)/i.test(spec.area)||
    /滇池|草海|外海|盘龙江|宝象河|捞鱼河|船房河|新运粮河|斗南湿地/.test(name)
}
export const lakeStatusNames={
  insufficient:'资料不足',noDrop:'未触发',confirmed:'首次消退达线',censored:'随访期内未达线',
  unknown:'缺测未定',recurrent:'首达后反弹',cover:'覆盖变化',truncated:'观测窗截尾'
} as const
export function lakeCounts(cells:ResultCell[]){
  const count=(status:ResultCell['status'])=>cells.filter(c=>c.status===status).length
  // An observed rebound does not erase the earlier crossing. The counts overlap.
  return {total:cells.length,first:cells.filter(c=>c.confirm!=null).length,recurrent:count('recurrent'),
    unknown:count('unknown'),censored:count('censored'),truncated:count('truncated'),
    cover:count('cover'),insufficient:count('insufficient'),noDrop:count('noDrop')}
}
export function lakeOutcome(cells:ResultCell[],index:string){
  const n=lakeCounts(cells)
  const first=index==='FAI'?'首次消退达线':'首次达线'
  return [n.first+' 格'+first,n.recurrent+' 格首达后反弹',n.unknown+' 格缺测未定',
    ...(['censored','truncated','cover','insufficient','noDrop'] as const)
      .flatMap(s=>n[s]?[n[s]+' 格'+lakeStatusNames[s]]:[])].join('，')
}
export function lakeSummary(info:LakeInfo,visible:ResultCell[]){
  if(!hasLakeOutcomes(info,visible))return '本批 '+visible.length+' 格资料不足，不能判定水华消退或反弹。'
  return '本批 '+visible.length+' 格中，'+lakeOutcome(visible,info.spec.index)+'。'
}
export function hasLakeOutcomes(info:LakeInfo,cells:ResultCell[]){
  return !('sample' in info&&info.sample===true)&&cells.some(c=>c.status!=='insufficient')
}
export type LakeCell=ResultCell&{rebound?:number|null;sector?:string;coverage?:(number|null)[];gaps?:(string|null)[];ndvi?:(number|null)[];mndwi?:(number|null)[]}
export function lakeStep(info:LakeInfo&{frames:Frame[]},i:number){
  const f=info.frames[i]
  if(!f)return null
  if(info.spec.area==='dianchi'||info.spec.area==='shore')return i+1
  return f.phase==='after'?f.step:null
}
export function outcomeText(cells:ResultCell[]){
  const labels=briefStatusNames
  return (Object.keys(labels) as (keyof typeof labels)[]).flatMap(status=>{
    const count=cells.filter(c=>c.status===status).length
    return count?[count+' 格'+labels[status]]:[]
  }).join('，')||'0 格；当前范围没有复核对象'
}
export function periodCounts(cells:ResultCell[],frames:Frame[],index:number){
  const f=frames[index]
  if(f?.phase!=='after'||f.step===null)return null
  return {step:f.step,new:cells.filter(c=>c.confirm===f.step).length,
    cumulative:cells.filter(c=>c.confirm!==null&&c.confirm<=f.step!).length,
    valid:cells.filter(c=>c.delta[index]!==null).length,total:cells.length}
}
export function chineseNumber(n:string){
  if(/^\d+$/.test(n))return Number(n)
  const value=n.replaceAll('两','二')
  if(!/^(?:[零一二三四五六七八九]|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九]百(?:零[一二三四五六七八九]|[一二三四五六七八九]十[一二三四五六七八九]?)?)$/.test(value))return NaN
  let total=0,digit=0
  for(const c of value){
    if(c==='十'||c==='百'){total+=(digit||1)*(c==='十'?10:100);digit=0}
    else digit='零一二三四五六七八九'.indexOf(c)
  }
  return total+digit
}
export function normalizeCounts(text:string){
  return text.replace(/\s+/g,'').replace(/[零一二两三四五六七八九十百]+(?=(?:个?林?格|处|期))/g,s=>String(chineseNumber(s)))
}

export function forestAnswerFacts(brief:ForestBrief){
  if(brief.tests||brief.traces.length!==1||!['cell','period','limits'].includes(brief.context.topic))return []
  const trace=brief.traces[0],point=trace.points[brief.frame]
  const facts:string[]=[]
  if(trace.confirm!==null)facts.push(`${trace.id} 第 ${trace.confirm} 期首次达线。`)
  if(point?.step!=null){
    const target=`${trace.id} 第 ${point.step} 期`
    facts.push(point.delta===null?target+'同季偏差缺测。':target+` ${brief.index} 同季偏差为 ${point.delta}。`)
    if(trace.confirm!==null&&point.step>trace.confirm&&point.delta!==null&&point.delta<brief.mainLine)
      facts.push(target+'再次低于回升线。')
  }
  // Always include the first later counterexample, even when the selected point is the first reach.
  const later=trace.points.find(p=>trace.confirm!==null&&p.step!==null&&p.step>trace.confirm&&p.delta!==null&&p.delta<brief.mainLine)
  if(later&&later!==point)facts.push(`${trace.id} 第 ${later.step} 期同季偏差为 ${later.delta}，再次低于回升线。`)
  return facts
}

// Only complete source clauses survive. A substring such as “完全恢复” inside
// “首次达线不代表完全恢复” is never a supported assertion on its own.
export function sourceClauses(text:string){
  const normalized=(s:string)=>s.replace(/\s+/g,'').replace(/^其中|^锁定|^本次复核|^随访期内/,'')
    .replace(/首次达到(?:预设)?(?:绿度)?回升线/g,'首次达线')
    .replace(/已确认回升/g,'首次达线')
    .replace(/首次回升/g,'首次达线')
    .replace(/因?随访缺测(?:暂无法判定|未定)/g,'缺测未定')
  const pieces=text.split(/[。！？；;\n]/)
  return pieces.map(normalized).filter(Boolean)
}
