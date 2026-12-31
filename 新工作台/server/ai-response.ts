import {exact, type AIRequest, type EvidenceText, validRewrite, validFinding} from './ai-evidence.ts'
import {validOutput} from './ai-request.ts'
import {lakeLimits,lakeRisks,lakeTopic,validExtractedClaims} from './claim-analysis.ts'
import {inspectLakeExtractedClaims,lakeClaimKinds,lakeClaimMetrics,lakeClaimScopes} from './lake-claim-schema.ts'
import {localQuestion} from './editorial.ts'

export function answerFacts(evidence:EvidenceText[]){
  if(evidence.some(e=>lakeTopic.test(e.text))){
    return evidence.flatMap(({id,text})=>text.length<300&&/\p{Script=Han}/u.test(text)
      ?[{key:id+'.1',id,text:text.replace(/。?$/,'。')}]:[])
  }
  return evidence.flatMap(row=>row.text.split(/[。！？；;\n]/).map(t=>t.trim()).filter(Boolean)
    .flatMap((text,index)=>text.length<300&&/\p{Script=Han}/u.test(text)
      ?[{key:row.id+'.'+(index+1),id:row.id,text:text+'。'}]:[]))
}

// Give the editor alternatives assembled only from the current observation set.
// A choice is a semantic decision. Names, dates and counts always travel together.
export function reviewChoices(evidence:EvidenceText[]){
  const get=(id:string)=>evidence.find(e=>e.id===id)?.text
  const choices:Record<string,string>={}
  const sentence=(s:string)=>s.replace(/。$/,'').replaceAll('。','，')+'。'
  const summary=get('summary'),limits=get('limits')
  if(summary&&isLakeEvidence(evidence)){
    choices.batch=sentence(summary)
    for(const [name,text] of Object.entries(lakeLimits))
      if(evidence.some(e=>e.text.includes(text)))choices[name]=text+'。'
    for(const e of evidence.filter(e=>e.id.startsWith('followup/')))choices['follow_'+e.id.slice(9)]=sentence(e.text)
    return choices
  }
  if(summary)choices.batch=sentence(summary)
  if(limits)choices.limits=sentence(limits)
  if(summary&&limits)choices.combined=sentence(summary.replace(/。$/,'')+'；'+limits)
  for(const item of evidence){
    const cell=item.id.split('/')[1]
    if(item.id.startsWith('event/'))choices['event_'+cell]=sentence(item.text.split('。')[0])
    if(item.id.startsWith('followup/')){
      const observations=item.text.split('。')
      const first=observations.find(s=>s.includes('首次达线'))
      const later=observations.find(s=>s.includes('再次低于回升线'))
      if(first)choices['follow_'+cell]=sentence([first,later].filter(Boolean).join('，'))
    }
    if(item.id.startsWith('prior/'))choices['prior_'+cell]=sentence(item.text)
  }
  return choices
}

function unsupportedAssertion(text:string){
  return !/不能|不代表|不等于|不说明|不足以|不能认定|并非|无法|没有证据/.test(text)&&
    /完全恢复|100[%％]\s*恢复|仍在退化|一直保持稳定|旱灾造成|干旱造成|导致.{0,6}林损|受灾地块|林损.{0,8}稳定|(?:大部分|全部|所有).{0,18}(?:缓过来|好转|恢复|转好)/.test(text)
}

function quoteSlots(sentence:string){
  const parts=sentence.match(/[^。！？；，,;!?\n]{2,100}/gu)??[]
  return Object.fromEntries(parts.map((text,i)=>['S'+(i+1),text.trim()]).filter(([,s])=>s.length>=2))
}

export function isLakeEvidence(evidence:EvidenceText[]){
  return evidence.some(e=>e.id==='criteria'&&lakeTopic.test(e.text))
}
function withheld(question:string){
  return localQuestion(question)||Array.from(question.matchAll(/(?:19|20)\d{2}/g)).some(m=>+m[0]<2015||+m[0]>2025)
}
function lakeKeys(sentence:string,evidence:EvidenceText[],choices:Record<string,string>){
  const same=(s:string)=>s.replace(/[\s，,。；;]/g,'')
  const approved=evidence.some(e=>e.id==='checked/original'&&same(e.text)===same(sentence))
  const clauseRisks=sentence.split(/[，,；;。]/).flatMap(s=>lakeRisks(s))
  const fullRisks=lakeRisks(sentence)
  const risks=[...new Set([...clauseRisks,...fullRisks])]
  if(approved&&!risks.length)return ['keep']
  const cells=[...new Set(sentence.toUpperCase().match(/R\d+C\d+/g)??[])]
  if(cells.length)return cells.length===1&&Object.hasOwn(choices,'follow_'+cells[0])?['follow_'+cells[0]]:[]
  if(risks.length)return risks.filter(k=>Object.hasOwn(choices,k))
  return Object.keys(choices).filter(k=>!k.startsWith('follow_'))
}
export function modelData(input:AIRequest){
  const {task,model,includeUsage,protocol,...data}=input
  if(input.task==='extract-lake-claims'){
    return {
      sentence:input.sentence,
      allowed:{
        scopes:lakeClaimScopes,
        metrics:lakeClaimMetrics,
        claims:lakeClaimKinds,
        periodRange:'2015-01..2025-12 或 第1期..第132期',
      },
    }
  }
  if(input.task==='language-review')return {evidence:input.evidence,segments:quoteSlots(input.sentence)}
  if(input.task==='assistant-answer'&&protocol===3){
    if(withheld(input.question))return {question:input.question,facts:[],context:'范围、证据或所指对象不足，只能空选。'}
    const facts=answerFacts(input.evidence)
    // Put shared lake evidence first, keeping identifiers identical to the validator's.
    if(facts.length&&input.evidence.some(e=>lakeTopic.test(e.text))){
      return {facts:Object.fromEntries(facts.map(({key,text})=>[key,text])),question:input.question}
    }
    return {question:input.question,facts:facts.map(({key,text})=>({key,text}))}
  }
  if(input.task==='review-sentence'&&protocol===3){
    // Avoid sending dozens of unrelated readings when a summary suffices.
    const facts=input.evidence.filter(e=>!/^[a-f\d]{16,64}\//.test(e.id)&&e.id!=='checked/original')
    if(facts.some(e=>e.id==='summary')){
      const choices=reviewChoices(facts)
      const keys=Object.keys(choices)
      if(isLakeEvidence(facts)){
        // Each allowed value already contains the complete verified rewrite.
        // Keep source rows local for validation instead of repeating them upstream.
        const allowedKeys=lakeKeys(input.sentence,input.evidence,choices)
        const options=Object.fromEntries(allowedKeys.map(key=>[key,key==='keep'?input.sentence:choices[key]]))
        return {sentence:input.sentence,choices:options,allowedKeys}
      }
      const allowedKeys=unsupportedAssertion(input.sentence)?keys:['keep',...keys]
      return {sentence:input.sentence,choices,evidence:facts,allowedKeys}
    }
  }
  return data
}

export function normalizeOutput(input:AIRequest,result:unknown):unknown{
  if(input.task==='extract-lake-claims'&&result&&typeof result==='object'&&!Array.isArray(result)){
    const rawClaims=(result as {claims?:unknown}).claims
    if(Array.isArray(rawClaims)){
      const normSent=input.sentence.normalize('NFKC')
      const bareYearRe=/^(?:201[5-9]|202[0-5])\s*年?$/
      const yearSpanRe=/^(?:201[5-9]|202[0-5])\s*年?\s*[-—~至到]\s*(?:201[5-9]|202[0-5])\s*年?$/
      const hasAnyYearOrStep=/\d{4}|第\s*\d{1,3}\s*期/
      const claims=rawClaims.map(item=>{
        if(!item||typeof item!=='object'||Array.isArray(item))return item
        const obj={...(item as Record<string,unknown>)}
        if(typeof obj.period==='string'){
          const p=obj.period.normalize('NFKC').trim()
          if(!p||p==='null'||bareYearRe.test(p)||yearSpanRe.test(p)||!hasAnyYearOrStep.test(p)){
            obj.period=null
          }else{
            const m=p.match(/^(\d{4})[-年./](\d{1,2})月?$/)
            if(m){
              const y=Number(m[1]),mo=Number(m[2]),mp=String(mo).padStart(2,'0')
              if(y>=2015&&y<=2025&&mo>=1&&mo<=12){
                const groundedYm=normSent.includes(m[1])&&(normSent.includes(`${mo}月`)||normSent.includes(`${m[1]}-${mp}`)||normSent.includes(`${m[1]}/${mp}`)||normSent.includes(`${m[1]}.${mp}`))
                if(!groundedYm)obj.period=null
              }
            }
          }
        }
        if(typeof obj.value==='number'&&Number.isFinite(obj.value)){
          obj.value=String(obj.value)
        }
        return obj
      })
      return {claims}
    }
  }
  if(input.task==='assistant-answer'&&input.protocol===3&&(lakeTopic.test(input.question)||withheld(input.question)||input.evidence.some(e=>lakeTopic.test(e.text)))){
    if(!exact(result,['select'])||!Array.isArray(result.select)||result.select.length>6||
      (withheld(input.question)&&result.select.length>0))return null
  }
  if(input.task==='assistant-answer'&&exact(result,['select'])&&Array.isArray(result.select)){
    const facts=new Map(answerFacts(input.evidence).map(f=>[f.key,f]))
    if(new Set(result.select).size!==result.select.length)return null
    return {parts:result.select.map(key=>{
      const f=facts.get(key)
      return f?{id:f.id,text:f.text}:null
    })}
  }
  if(input.task==='language-review'){
    const keys=['scope','continuity','missing','cause']
    if(input.protocol===3&&!exact(result,keys))return null
    if(exact(result,keys)){
      if(keys.some(k=>typeof result[k]!=='string'||result[k]!==''&&!Object.hasOwn(quoteSlots(input.sentence),result[k] as string)))return null
      const slots=quoteSlots(input.sentence)
      return {risks:keys.filter(k=>result[k]!==''&&result[k]!==null).map(code=>{
        const id=result[code]
        return {code,quote:typeof id==='string'&&Object.hasOwn(slots,id)?slots[id]:id}
      })}
    }
  }
  if(input.task!=='review-sentence')return result
  const plain=(s:string)=>s.replace(/[\s，,。]/g,'')
  if(input.protocol===3&&isLakeEvidence(input.evidence)){
    const choices=reviewChoices(input.evidence)
    if(!exact(result,['use'])||typeof result.use!=='string'||!lakeKeys(input.sentence,input.evidence,choices).includes(result.use))return null
    return result.use==='keep'?{issue:null}:{rewrite:choices[result.use],reason:'按锁定的格网记录和观测范围核对，保留证据限制。'}
  }
  const checked=input.evidence.find(e=>e.id==='checked/original')
  if(checked&&plain(checked.text)===plain(input.sentence))return {issue:null}
  if(result&&typeof result==='object'&&!Array.isArray(result)){
    const obj={...result} as Record<string,unknown>
    if(input.protocol===3&&(exact(obj,['use','reason'])||exact(obj,['use']))&&typeof obj.use==='string'){
      if(obj.use==='keep')return {issue:null}
      const choices=reviewChoices(input.evidence)
      if(!Object.hasOwn(choices,obj.use))return null
      if(plain(choices[obj.use])===plain(input.sentence))return {issue:null}
      const reason=obj.use==='batch'?'按本次样区和持续降绿林格的实际随访结局表述，保留未定状态。':
        obj.use==='limits'?'同期观测缺少独立因果对照，不能直接认定灾损。':
        obj.use==='combined'?'同时保留本批随访结果和因果判断的限制。':
        obj.use.startsWith('event_')?'以该格事件期的绿度变化方向为准。':
        obj.use.startsWith('prior_')?'请核对事件前影像，避免把既有现象当成新变化。':'按随访顺序核对首次达线和此后的实际读数。'
      return {rewrite:choices[obj.use],reason}
    }
    if(Object.hasOwn(obj,'claims')&&!validExtractedClaims(obj.claims,input.sentence))delete obj.claims
    if(typeof obj.rewrite==='string')obj.rewrite=obj.rewrite.replace(/(\d+)\s*格林地/g,'$1 个林格')
    return obj
  }
  return result
}

export function outputProblem(input:AIRequest,value:unknown):string{
  if(!validOutput(input,value)){
    if(input.task==='assistant-answer')return '仅可选择 facts 已有的 key，各选一次。无依据时输出 {"select":[]}。'
    if(input.task==='compose-briefs')return '三个文体都必须把每个 E 编号各用一次，每个编号末尾加 a 或 b，不可输出正文。'
    if(input.task==='language-review')return '四个字段必须齐全。值只能填 segments 中存在的 S 编号或空字符串，禁止填证据编号或复制原文。'
    if(input.task==='extract-claims')return '核对枚举和必填项，quote 必须原样截取。'
    if(input.task==='extract-lake-claims'){
      const inspected=inspectLakeExtractedClaims((value as {claims?:unknown}|null)?.claims,input.sentence)
      const detail=inspected.schemaError||inspected.dropped.map(d=>d.reason).join(',')||'unknown'
      return `校验未通过（${detail}）。仅返回 {"claims":[...]}，10个必填键不可增删（禁止verdict/evidence/rewrite），quote 逐字截取自原文，cells 仅填原文显式 RxxCxx，无具体YYYY年MM月或第N期时 period 必须填 null，value 必须出现在 quote 中。`
    }
    const rewrite=(value as {rewrite?:unknown})?.rewrite
    if(typeof rewrite==='string'&&rewrite.split(/[。！？!?]+/).filter(s=>s.trim()).length!==1)
      return '改写必须是一个完整句子，内部用逗号，句末只用一个句号。'
    return '改写要简短，按原文使用一个句子。只用证据中的原始数字和格号，不能编造、照抄问题或加入百分比。'
  }
  if(input.task==='assistant-answer'&&input.protocol===3){
    const {parts}=value as {parts:EvidenceText[]}
    if(withheld(input.question)&&parts.length)return '指代不明确，不得猜测。只返回空选择。'
    if(lakeTopic.test(input.question)||input.evidence.some(e=>lakeTopic.test(e.text))){
      const facts=answerFacts(input.evidence)
      if(new Set(parts.map(p=>p.id+'\n'+p.text)).size!==parts.length||
        parts.some(p=>!facts.some(f=>p.id===f.id&&p.text===f.text)))return '请保留完整的观测范围、反弹和缺测说明，每条事实只选一次。'
    }
  }
  if(input.task!=='review-sentence'||input.protocol!==3)return ''
  const {sentence,evidence}=input
  const noIssue=exact(value,['issue'])||exact(value,['issue','claims'])
  if(isLakeEvidence(evidence)){
    const choices=reviewChoices(evidence)
    const allowed=lakeKeys(sentence,evidence,choices)
    if(noIssue)return allowed.includes('keep')?'':'不能保留缺乏依据的原句，请选择 allowedKeys 中的纠正键。'
    return allowed.some(k=>k!=='keep'&&choices[k]===(value as {rewrite:string}).rewrite)?'':'仅可使用原句对应的完整候选，不可变更数字、时段或结论。'
  }
  if(noIssue&&evidence.some(e=>e.id==='checked/original'))return ''
  const summary=evidence.find(e=>e.id==='summary')?.text??''
  const ids=sentence.toUpperCase().match(/R\d+C\d+/g)??[]
  const negated=/不能|不代表|不等于|不说明|不足以|不能认定|并非|无法|没有证据/.test(sentence)
  if(noIssue){
    if(unsupportedAssertion(sentence)){
      const follow=ids.find(id=>evidence.some(e=>e.id==='followup/'+id&&e.text.includes('再次低于回升线')))
      const key=follow?'follow_'+follow:evidence.some(e=>e.id==='limits')?/[0-9一二三四五六七八九十]+\s*(格|处)/.test(sentence)?'combined':'limits':'batch'
      return '原句越过观测依据，不能保留。请复查 '+key+' 能否纠正该误读，输出 {"use":"所选键名"}。'
    }
    return ''
  }
  if(!validRewrite(value,sentence,evidence)&&!validFinding(value,evidence))return '缺少有效的改写或依据。'
  const text=value.rewrite.replace(/\s/g,'')
  const site=summary.split(/\s/)[0]
  const statedSite=text.match(/^([\p{Script=Han}]{2,8})(?:样区|南侧|北侧|研究区)/u)?.[1]
  if(site&&statedSite&&!site.includes(statedSite)&&!['本次','当前','本次事件'].includes(statedSite))
    return '地点与本次观测不一致。只用 choices 中本次样区的材料，不要复制原句地名。'
  if(!ids.length&&evidence.some(e=>e.id==='limits')&&/因果|导致|造成|引起|归因/.test(sentence)&&!negated&&
    !/同期|对照|灾损认定|不足以|不能/.test(text))return '缺少因果证据，选择 limits 或 combined 保留无法认定的限定。'
  for(const id of ids){
    const follow=evidence.find(e=>e.id==='followup/'+id)?.text
    if(follow&&!text.includes(id))return '原句的具体格号必须保留。'
    if(follow?.includes('再次低于回升线')&&/完全恢复|稳定|再未回落/.test(sentence)&&
      !/再次低于|再度低于|回落/.test(text))return '首达后又低于回升线，必须选 follow_'+id+'。'
    for(const match of text.matchAll(/第(\d+)期(?:同季偏差为?|NDVI同季偏差为?|首次达线|再次低于回升线)(-?\d+\.\d+)?/g)){
      if(!follow)continue
      const facts=follow.replace(/\s/g,'').split('。').filter(s=>s.startsWith(id+'第'+match[1]+'期'))
      if(!facts.length||match[2]&&!facts.some(f=>f.endsWith('为'+match[2]))||
        /首次达线|再次低于回升线/.test(match[0])&&!facts.includes(id+match[0]))return '格号、期次与偏差或达线结论必须对应同一条随访记录。'
    }
  }
  if(!ids.length&&summary){
    for(const [quantity,label] of [[/(\d+)(?:个(?:林格)?|格)(?:曾|已)?首次达线/g,'首次达线'],
      [/(\d+)(?:个(?:林格)?|格)(?:随访)?缺测未定/g,'缺测未定'],[/(\d+)(?:个(?:林格)?|格)持续降绿/g,'持续降绿']] as const){
      for(const m of text.matchAll(quantity)){
        if(!new RegExp('(?:^|[^0-9])'+m[1]+'格'+label).test(summary.replace(/\s/g,'')))return '请重新比对 summary 中各结局的格数，不能对调首次达线、缺测和持续降绿的数量。'
      }
    }
  }
  return ''
}
