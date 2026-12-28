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

export {lakeRefusal,localQuestion,clarification} from './brief-facts.ts'
