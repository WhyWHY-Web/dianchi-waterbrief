import {validLanguageReview,validDraftPlan} from './editorial.ts'
import {piiPattern} from '../src/pii.ts'
import {localOnly,privatePattern} from './agent-analysis.ts'
import {validExtractedClaims} from './claim-analysis.ts'
import {validLakeExtractedClaims} from './lake-claim-schema.ts'
import {exact,grounded,services,validFinding,validRewrite,type AIRequest,type Answer,type EvidenceText} from './ai-evidence.ts'

function clean(value:unknown,limit:number):value is string{
  return typeof value==='string'&&!!value.trim()&&value.length<=limit&&
    !privatePattern.test(value)&&!localOnly.test(value)&&!piiPattern.test(value)&&!/[<>\u0000-\u0008\u202a-\u202e\u2066-\u2069]/u.test(value)
}
export function validRequest(value:unknown):value is AIRequest{
  if(!value||typeof value!=='object'||Array.isArray(value))return false
  const input=value as Record<string,unknown>
  const {task,protocol,includeUsage}=input
  if(!services.some(m=>m===input.model))return false
  const keys=['task','model']
  if(protocol===3)keys.push('protocol')
  if(includeUsage===true)keys.push('includeUsage')
  if(task==='extract-claims'||task==='extract-lake-claims')return exact(input,[...keys,'sentence'])&&clean(input.sentence,600)
  if(task!=='review-sentence'&&task!=='assistant-answer'&&task!=='language-review'&&task!=='compose-briefs')return false
  if(task!=='compose-briefs'){
    const field=task==='assistant-answer'?'question':'sentence'
    if(!clean(input[field],600))return false
    keys.push(field)
  }
  if(!exact(input,[...keys,'evidence']))return false
  const list=input.evidence
  const numbered=task==='assistant-answer'||task==='compose-briefs'
  return Array.isArray(list)&&list.length>0&&list.length<=(task==='compose-briefs'?8:48)&&list.every((e,i)=>
    exact(e,['id','text'])&&typeof e.id==='string'&&/^[A-Za-z0-9_./-]{1,120}$/.test(e.id)&&
    (!numbered||e.id==='E'+(i+1))&&clean(e.text,1600))&&
    new Set(list.map(e=>e.id)).size===list.length&&JSON.stringify(value).length<=12000
}

export function validAnswer(value:unknown,evidence:EvidenceText[]):value is Answer{
  return exact(value,['parts'])&&Array.isArray(value.parts)&&value.parts.length<=8&&value.parts.every(p=>{
    if(!exact(p,['id','text']))return false
    const ref=evidence.find(e=>e.id===p.id)
    return !!ref&&grounded(p.text,[ref])
  })
}
export function validOutput(input:AIRequest,result:unknown){
  if(input.task==='extract-claims'){
    return exact(result,['claims'])&&!!validExtractedClaims(result.claims,input.sentence)
  }
  if(input.task==='extract-lake-claims'){
    return exact(result,['claims'])&&!!validLakeExtractedClaims(result.claims,input.sentence)
  }
  if(input.task==='assistant-answer')return validAnswer(result,input.evidence)
  if(input.task==='language-review')return validLanguageReview(result,input.sentence)
  if(input.task==='compose-briefs')return validDraftPlan(result,input.evidence)
  if((exact(result,['issue'])||(exact(result,['issue','claims'])&&!!validExtractedClaims(result.claims,input.sentence)))&&result.issue===null)return true
  const plain=(s:string)=>s.replace(/[\s，。！？；、,.!?;“”「」]/g,'')
  if(validRewrite(result,input.sentence,input.evidence)){
    const pr=plain(result.rewrite),ps=plain(input.sentence)
    return !!pr&&pr!==ps&&!pr.includes(ps)
  }
  if(!validFinding(result,input.evidence))return false
  return !!plain(result.rewrite)&&!plain(result.rewrite).includes(plain(input.sentence))
}
