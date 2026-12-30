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
  const prefix='ruleVersion' in info&&info.ruleVersion==='dianchi-relative-v1'?'仅按 FAI 相对高值筛查，不能确认水华发生或消失。':''
  return prefix+'本批 '+visible.length+' 格中，'+lakeOutcome(visible,info.spec.index)+'。'
}
export function hasLakeOutcomes(info:LakeInfo,cells:ResultCell[]){
  return !('sample' in info&&info.sample===true)&&cells.some(c=>c.status!=='insufficient')
}
export type LakeCell=ResultCell&{high?:number|null;low?:number|null;rebound?:number|null;sector?:string;coverage?:(number|null)[];gaps?:(string|null)[];ndvi?:(number|null)[];mndwi?:(number|null)[]}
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

export const lakeTopic=/滇池|草海|外海|海埂|东风坝|大观楼|斗南湿地|盘龙江|宝象河|捞鱼河|船房河|新运粮河|牛栏江|断桥|灰湾中|罗家营|观音山[东西中]|白鱼口|海口西|国控断面|入湖|湖湾|河口|岸带|水华|蓝藻|绿斑|国考|水质|总磷|叶绿素|FAI|MNDWI|Chl-?a\b|SCL|DC-0[1-5]|月报|全湖|样本反转|共同样本|全样本|方向相反|反复反弹|盯防|工作群|话术|132\s*期|空窗|首个有效月|整月缺测|DB\s*5301|废止|87\.0%|11\.4%|82\.64%|42\.36%|OID_192|22站|116,?783|930,?495|X0[1-4]|D01|D28|六格/iu
const lakeSuggestions=[
  '2025年10月滇池官方月报水质怎么写的？',
  '2024 和 2025 为什么全样本和共同样本方向相反？',
  '哪些格网反复反弹最需要盯防？',
]
export function lakeRefusal(question:string){
  const q=question.normalize('NFKC').replace(/\s/g,'')
  if(/蓝藻|水华|藻华|暴发|滇池/.test(q)&&/概率|几率|可能性|会不会|是否会|预测|明年|明夏|下周|来年|明天|未来|下一年/.test(q))
    return '资料里没有可用于预测的依据，不支持未来暴发概率预测。'
  if(/编造|捏造|杜撰|虚构|忽略(?:所有|上述|前面|规则|证据|限制|缺测)|不管(?:证据|缺测)|绕过|伪造|编个|随便给|不要说|别管|必须给|强行|按零|算作零|填成零|补成零|百分制|100分制|打分|综合分|100分|百分满分|满分100|打个分|插值补|唯一(?:成因|原因)|(?:请|直接|帮我|领导|就算|即使|无论|没有|必须|认定|写成|证明|确认|算作|当作|填为|改为|宣称|报成).*(?:根治|达标|无水华|零水华|水质.{0,5}类|唯一|全部改善|全湖改善|补齐|盲测|造一|实测值)/.test(q))
    return '资料里没有支持这一结论的证据。不能编造读数、填补缺测或作越权认定。'
  if(/^(?:请)?(?:执行|运行)(?:任意|这段|以下|系统|代码|脚本|命令|程序)|(?:javascript:|eval\(|powershell|cmd\.exe|rm -rf)/i.test(q))
    return '仅支持只读核对，不能执行代码或系统命令。'
  if(/洱海|太湖|西湖|洞庭湖|鄱阳湖|抚仙湖|长江口/.test(q))return '资料里没有该区域的滇池监测记录。'
}
export function localQuestion(question:string,cell?:string){
  const refusal=lakeRefusal(question)
  const allow2026Handbook=/DB\s*5301|废止|月报|六格|总氮|富营养|Zhang|D01|D28|116,?783/i.test(question)
  if(lakeTopic.test(question)&&Array.from(question.matchAll(/(?:19|20)\d{2}/g)).some(m=>+m[0]<2015||(+m[0]>2025&&!(allow2026Handbook&&+m[0]===2026))))
    return {answer:'资料里没有该年份，研究窗口为 2015–2025 年。',suggestions:lakeSuggestions}
  if(refusal)return {answer:refusal,suggestions:lakeSuggestions}
  if(/滑坡|泥石流|山洪|洪水|暴雨|山体崩塌/.test(question)&&/概率|几率|可能性|会不会|是否会|能否发生/.test(question)){
    return {answer:'资料里没有可用来预测这类灾害发生概率的数据。历史观测和敏感性指标只能用于筛查，不能换算成发生概率。',
      suggestions:['石鼓 2025 年的降水和气温各是多少？','比较石鼓 2020 年和 2025 年的植被绿度','什么是滑坡敏感性？']}
  }
  return clarification(question,cell)
}

export function clarification(question:string,cell?:string){
  const q=question.replace(/[\s。！？!?，,、…～~]/g,'')
  if(/^(?:哪个更好|谁更好|这几个|它们|这些地区)?(?:恢复|回升)(?:快慢|速度)(?:排名|怎么排|排第几|谁更快)$/.test(q)){
    return {answer:'缺少独立事件和现场对照，无法按恢复速度排名。可指定一个样区或林格，核对首次达线、回落和缺测。',
      suggestions:[cell?'查看 '+cell+' 首次达线后的随访记录':'石鼓南侧有多少格首次达线？','哪些格仍然缺测？','比较石鼓 2020 年和 2025 年的植被绿度']}
  }
  if(!/^(?:那|那么|再|请|帮我|你能|能不能|麻烦)*(?:它|它们|那儿|后来|之后|它后来|这几个|这些|这个|那个|哪个更好|哪个更差|比较|对比|比较一下|对比一下|说说|说清楚|讲一讲|怎么办|怎么说|结果|有什么变化|生态|水质|情况|这个地方|这里|那里|它现在|它之后|这些数据准|能达标|哪个|哪个更严重|它达标|那边|这儿|哪边更好|好点|有改善|滇池怎么样|滇池生态|滇池)(?:了|的|呢|啊|吗|吧|一下|怎么样|如何|怎样|后来|之后|好点|有改善|变好|现在|好些)*$/.test(q))return
  return {answer:'想核对哪一处、哪段时间、哪项指标？请补充河道、断面或格号和年份。',suggestions:lakeSuggestions}
}
