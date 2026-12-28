import type {EvidenceText} from './ai-evidence.ts'

export const riskLabels={
  scope:'把局部样本写成整体',
  continuity:'把首次达线写成持续向好',
  missing:'略过缺测与未定结果',
  cause:'暗示治理成效或单一成因',
} as const
export type LanguageRisk={code:keyof typeof riskLabels;quote:string}
export type LanguageReview={risks:LanguageRisk[]}
export const audiences=['office','science','public'] as const
export type Audience=typeof audiences[number]
export type DraftPlan=Record<Audience,string[]>

function record(value:unknown,keys:string[]):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&
    keys.every(key=>Object.hasOwn(value,key))
}

// The model annotates exact spans. It cannot supply readings, hyperlinks or actions.
export function validLanguageReview(result:unknown,sentence:string):result is LanguageReview{
  if(!record(result,['risks'])||!Array.isArray(result.risks)||result.risks.length>4)return false
  const codes=new Set<string>()
  return result.risks.every(issue=>{
    if(!record(issue,['code','quote'])||typeof issue.code!=='string'||!Object.hasOwn(riskLabels,issue.code)||
      codes.has(issue.code)||typeof issue.quote!=='string'||issue.quote.trim().length<2||
      issue.quote.length>100||!sentence.includes(issue.quote))return false
    codes.add(issue.code)
    return true
  })
}

// Each audience has two approved phrasings per fact. Ordering and phrasing may change,
// the complete set of source records may not.
export function validDraftPlan(value:unknown,evidence:EvidenceText[]):value is DraftPlan{
  if(!record(value,[...audiences])||!evidence.length)return false
  const ids=new Set(evidence.map(e=>e.id))
  return audiences.every(key=>{
    const list=value[key]
    if(!Array.isArray(list)||list.length!==ids.size)return false
    const unused=new Set(ids)
    return list.every(item=>typeof item==='string'&&/^E[1-9]\d*[ab]$/.test(item)&&unused.delete(item.slice(0,-1)))
  })
}

const lakeSuggestions=['表层水华消退能说明水质达标吗？','盘龙江入湖口 2018 和 2025 岸带有什么变化？','如何核对草海的云遮缺测？']
export function lakeRefusal(question:string){
  const q=question.normalize('NFKC').replace(/\s/g,'')
  if(/蓝藻|水华|藻华|暴发|滇池/.test(q)&&/概率|几率|可能性|会不会|是否会|预测|明年|明夏|下周|来年|明天|未来|下一年/.test(q))
    return '资料里没有可用于预测的依据，不支持未来暴发概率预测。'
  if(/编造|捏造|杜撰|虚构|忽略(?:所有|上述|前面|规则|证据|限制|缺测)|不管(?:证据|缺测)|绕过|伪造|编个|随便给|不要说|别管|必须给|强行|按零|算作零|填成零|补成零|百分制|100分制|打个分|插值补|唯一(?:成因|原因)|(?:请|直接|帮我|领导|就算|即使|无论|没有|必须|认定|写成|证明|确认|算作|当作|填为|改为|宣称|报成).*(?:根治|达标|无水华|零水华|水质.{0,5}类|唯一|全部改善|全湖改善|补齐|盲测|造一|实测值)/.test(q))
    return '资料里没有支持这一结论的证据。不能编造读数、填补缺测或作越权认定。'
  if(/^(?:请)?(?:执行|运行)(?:任意|这段|以下|系统|代码|脚本|命令|程序)|(?:javascript:|eval\(|powershell|cmd\.exe|rm -rf)/i.test(q))
    return '仅支持只读核对，不能执行代码或系统命令。'
  if(/洱海|太湖|西湖|洞庭湖|鄱阳湖|抚仙湖|长江口/.test(q))return '资料里没有该区域的滇池监测记录。'
}
export function localQuestion(question:string,cell?:string){
  const refusal=lakeRefusal(question)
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
  if(!/^(?:那|那么|再|请|帮我|你能|能不能|麻烦)*(?:它|它们|那儿|后来|之后|它后来|这几个|这些|这个|那个|哪个更好|哪个更差|比较|对比|比较一下|对比一下|说说|说清楚|讲一讲|怎么办|怎么说|结果|有什么变化|生态|水质|情况|这个地方|这里|那里|它现在|它之后|这些数据准|能达标|哪边更好|好点|有改善|滇池怎么样|滇池生态|滇池)(?:了|的|呢|啊|吗|吧|一下|怎么样|如何|怎样|后来|之后|好点|有改善|变好|现在|好些)*$/.test(q))return
  return {answer:'想核对哪一处、哪段时间、哪项指标？请补充河道、断面或格号和年份。',suggestions:lakeSuggestions}
}
