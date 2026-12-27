import type {EvidenceText} from './ai-evidence.ts'

export const riskLabels={
  scope:'把局部样本写成整体',
  continuity:'把首次回升写成持续向好',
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

export function localQuestion(question:string,cell?:string){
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
  if(!/^(?:那|那么|再|请|帮我|你能|能不能|麻烦)*(?:它|它们|那儿|后来|之后|它后来|这几个|这些|这个|那个|哪个更好|哪个更差|比较|对比|比较一下|对比一下|说说|说清楚|讲一讲|怎么办|怎么说|结果|有什么变化)(?:了|的|呢|啊|吗|吧|一下|怎么样|如何)*$/.test(q))return
  const grid=cell&&/^R\d+C\d+$/.test(cell)?cell:'R16C11'
  return {
    answer:'想核对哪一处、哪段时间？可以选一个具体问题，或补充站名、格号和年份。',
    suggestions:[cell?'查看 '+grid+' 首次达线后的随访记录':'石鼓 2025 年的降水和气温各是多少？',
      cell?'这批林格中哪些仍然缺测？':'比较石鼓 2020 年和 2025 年的植被绿度',
      '2020 到 2025 年全流域站点 NDVI 降幅前三站是哪几个？'],
  }
}
