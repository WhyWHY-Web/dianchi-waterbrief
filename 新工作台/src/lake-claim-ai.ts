import {lakeLimits,type LakeRisk} from '../server/claim-analysis.ts'
import {inspectLakeExtractedClaims,type LakeClaimKind,type LakeExtractedClaim} from '../server/lake-claim-schema.ts'
import {lakeStep,type LakeCell} from '../server/brief-facts.ts'
import {extractLakeClaimsRaw,type HttpRequestRecord} from './ai-client.ts'
import {checkClaims,compareNumericReading,type ClaimRow,type Verdict} from './claim-review.ts'
import {findLakeReport} from './lake-reports.ts'
import type {Context} from './recovery-data.ts'

export type LakeAiOverlay={
  quote:string
  extracted:LakeExtractedClaim
  ruleVerdict:Verdict
  aiVerdict:Verdict
  aiRiskCode:LakeRisk|'numeric'|'boundary_caution'|null
  aiReason:string
  aiSuggestion:string
  aiNextStep:string
  parseSource:'规则与 AI 一致'|'AI 解析'|'解析不一致'
  conflictReason?:string
}

export type LakeAiRunResult={
  claims:LakeExtractedClaim[]
  overlays:Record<number,LakeAiOverlay>
  extras:LakeAiOverlay[]
  model:string
  traceId:string
  elapsedMs:number
  fromCache:boolean
  dropped:{index:number;reason:string}[]
  httpRequests:HttpRequestRecord[]
  conflictsCount:number
}

function claimKindToTag(kind:LakeClaimKind):LakeRisk|'numeric'|'boundary_caution'|null{
  switch(kind){
    case 'water_quality_pass':return 'quality'
    case 'scope_overclaim':return 'scope'
    case 'relapse_or_continuity':return 'continuity'
    case 'missing_as_normal':return 'missing'
    case 'causal_attribution':return 'cause'
    case 'numeric_reading':return 'numeric'
    case 'boundary_caution':return 'boundary_caution'
    default:return null
  }
}

function rowToTag(row:ClaimRow):LakeRisk|'numeric'|'boundary_caution'|null{
  if(row.lakeRisks?.length)return row.lakeRisks[0]
  if(row.verdict==='矛盾'&&row.refs.length>0&&(row.understanding.cells.length||/FAI|NDVI/i.test(row.text)))return 'numeric'
  switch(row.understanding.claim){
    case 'unit_overclaim':return 'quality'
    case 'extent_overclaim':return 'scope'
    case 'stable_after_reach':
    case 'complete_recovery':
    case 'relapse':return 'continuity'
    case 'gap':return 'missing'
    case 'causal':return 'cause'
    case 'boundary_caution':return 'boundary_caution'
    default:return null
  }
}

function resolveFrameFromPeriod(cx:Context,period:string|null):{frame:number;step:number|null}{
  const {info}=cx
  if(!period)return {frame:-1,step:null}
  if(/^\d{4}-\d{2}$/.test(period)){
    const idx=info.frames.findIndex(f=>f.start.slice(0,7)===period)
    return {frame:idx,step:idx>=0?lakeStep(info,idx):null}
  }
  const m=period.match(/^第(\d+)期$/)
  if(m){
    const s=Number(m[1])
    const idx=info.frames.findIndex((_,i)=>lakeStep(info,i)===s)
    return {frame:idx,step:idx>=0?s:null}
  }
  return {frame:-1,step:null}
}

export function evaluateLakeExtractedClaim(
  cx:Context,
  extracted:LakeExtractedClaim,
  inheritedCells:string[]=[],
  inheritedPeriod:string|null=null
):{
  verdict:Verdict
  riskCode:LakeRisk|'numeric'|'boundary_caution'|null
  reason:string
  suggestion:string
  nextStep:string
}{
  const cells=extracted.cells.length?extracted.cells:inheritedCells
  const effectivePeriod=extracted.period??inheritedPeriod
  const {frame,step}=resolveFrameFromPeriod(cx,effectivePeriod)
  const riskCode=claimKindToTag(extracted.claim)

  const overclaimKind=['water_quality_pass','missing_as_normal','scope_overclaim','causal_attribution','relapse_or_continuity','disappearance'].includes(extracted.claim)
  const explicitCautionQuote=/(?:不能反推|不等于|不能说明|保留为空值|仍保留为空|不代表|不宜外推|需继续跟踪|待复核|尚未|仍须|尚不能)/.test(extracted.quote)
  if(extracted.caution||extracted.claim==='boundary_caution'||(extracted.negated&&overclaimKind)||(extracted.claim==='factual_observation'&&explicitCautionQuote)){
    return {
      verdict:'支持',
      riskCode:'boundary_caution',
      reason:'',
      suggestion:extracted.quote,
      nextStep:'保留审慎口径边界，无需人工补证。',
    }
  }

  if(extracted.claim==='numeric_reading'){
    if(cells.length===1&&frame>=0&&extracted.value!==null){
      const cell=cx.visible.find(c=>c.id===cells[0]) as LakeCell|undefined
      if(!cell)return {verdict:'范围不明',riskCode:'numeric',reason:'格号不在锁定 281 格批次内。',suggestion:'',nextStep:'核对格号是否在锁定 281 格清单内。'}
      const actual=cell.level[frame]
      const ym=cx.info.frames[frame].start.slice(0,7)
      if(actual===null){
        return {
          verdict:'矛盾',
          riskCode:'numeric',
          reason:`${cell.id} 第 ${step} 期（${ym}）为缺测，不能写成数字（原值：缺测）。`,
          suggestion:`${cell.id} 第 ${step} 期（${ym}）缺测。`,
          nextStep:'将数字改为“随访缺测留空”。',
        }
      }
      const cmp=compareNumericReading(actual,extracted.value)
      if(cmp.kind==='exact'||cmp.kind==='rounded'){
        return {
          verdict:'支持',
          riskCode:'numeric',
          reason:'',
          suggestion:extracted.quote,
          nextStep:'实测数值核对一致，可确认。',
        }
      }
      return {
        verdict:'矛盾',
        riskCode:'numeric',
        reason:`数值不符：${cell.id} 第 ${step} 期（${ym}）${extracted.metric} 原值为 ${cmp.actualStr}，与“${extracted.value}”矛盾。`,
        suggestion:`${cell.id} 第 ${step} 期（${ym}）原值为 ${cmp.actualStr}。`,
        nextStep:`按原值 ${cmp.actualStr} 改写并保留小数精度。`,
      }
    }
    const missingParts=[!cells.length?'缺格号':'',frame<0?'缺年份/期次':'',extracted.value===null?'缺实测值':''].filter(Boolean)
    return {
      verdict:'证据不足',
      riskCode:'numeric',
      reason:`数字核对要素不完整（${missingParts.join('、')||'待核实'}）。`,
      suggestion:'',
      nextStep:`补充 ${missingParts.join('、')||'完整格号与期次'} 后复算。`,
    }
  }

  if(extracted.claim==='missing_fact'){
    if(cells.length===1&&frame>=0){
      const cell=cx.visible.find(c=>c.id===cells[0]) as LakeCell|undefined
      if(cell){
        const actual=cell.level[frame]
        const ym=cx.info.frames[frame].start.slice(0,7)
        if(actual===null){
          return {verdict:'支持',riskCode:null,reason:'',suggestion:extracted.quote,nextStep:'实测缺测与原句一致。'}
        }
        return {
          verdict:'矛盾',
          riskCode:'missing',
          reason:`${cell.id}（${ym}）存在有效读数 ${actual}，与“缺测”不符。`,
          suggestion:`${cell.id}（${ym}）实测 FAI 为 ${actual}。`,
          nextStep:'改为引用实测 FAI 读数。',
        }
      }
    }
  }

  if(extracted.claim==='water_quality_pass'){
    const ym=effectivePeriod&&/^\d{4}-\d{2}$/.test(effectivePeriod)?effectivePeriod:null
    if(ym){
      const report=findLakeReport(ym)
      const body=extracted.scope==='caohai'?'草海':extracted.scope==='waihai'?'外海':'全湖'
      const gradeMatch=extracted.quote.match(/(优|良好|轻度污染|中度污染|重度污染)/)?.[1]
      if(report&&gradeMatch){
        const official=report.conditions[body]
        if(official===gradeMatch){
          return {verdict:'支持',riskCode:null,reason:'',suggestion:extracted.quote,nextStep:'与生态环境部月报一致。'}
        }
        return {
          verdict:'矛盾',
          riskCode:'quality',
          reason:`生态环境部 ${report.month} 月报载明滇池${body}${official}，与“${gradeMatch}”矛盾。`,
          suggestion:`${report.month}生态环境部月报载明滇池${body}${official}。`,
          nextStep:`按 ${report.month} 月报原文（${body}${official}）改写。`,
        }
      }
    }
    return {
      verdict:'证据不足',
      riskCode:'quality',
      reason:lakeLimits.quality+'。',
      suggestion:lakeLimits.quality+'。',
      nextStep:'核对同月生态环境部湖体月报或区分表层水华与断面水质。',
    }
  }

  if(extracted.claim==='relapse_or_continuity'){
    if(cells.length===1){
      const cell=cx.visible.find(c=>c.id===cells[0]) as LakeCell|undefined
      if(cell&&cell.status==='recurrent'){
        const rbMonth=cell.rebound!=null&&cx.info.frames[cell.rebound-1]?cx.info.frames[cell.rebound-1].start.slice(0,7):''
        return {
          verdict:'矛盾',
          riskCode:'continuity',
          reason:`${cell.id} 曾于第 ${cell.rebound} 期${rbMonth?`（${rbMonth}）`:''}再次达到相对高线，与“彻底根治/不再反弹”矛盾。`,
          suggestion:`${cell.id} 首达后第 ${cell.rebound} 期再次达到高线，仍需连续跟踪。`,
          nextStep:'改写为“首次达线但后续有反弹”，不得写彻底根治。',
        }
      }
    }
    if(!extracted.negated){
      const hasAnyRebound=cx.visible.some(c=>(c as LakeCell).status==='recurrent')
      return {
        verdict:hasAnyRebound?'矛盾':'证据不足',
        riskCode:'continuity',
        reason:lakeLimits.continuity+'。'+(hasAnyRebound?' 锁定批次中已有 120 格首达后反弹，且存在 50 格缺测未定。':''),
        suggestion:lakeLimits.continuity+'。',
        nextStep:'查对首达后反弹 120 格与缺测未定 50 格，保留跟踪表述。',
      }
    }
  }

  if(extracted.claim==='missing_as_normal'){
    return {
      verdict:extracted.value==='0'?'矛盾':'证据不足',
      riskCode:'missing',
      reason:lakeLimits.missing+'。缺测格期（共 19,096 条）依法留空，不可计作 0 或无藻正常。',
      suggestion:lakeLimits.missing+'。',
      nextStep:'把缺测像元或时段单列为“缺测未定/留空”，禁止销号归零。',
    }
  }

  if(extracted.claim==='scope_overclaim'){
    return {
      verdict:'范围不明',
      riskCode:'scope',
      reason:lakeLimits.scope+'。局部岸带、湿地或单格变化不能外推为全湖或全流域改善。',
      suggestion:lakeLimits.scope+'。',
      nextStep:'把表述对象收窄到具体湖湾、岸带或格号，并写明有效样本范围。',
    }
  }

  if(extracted.claim==='causal_attribution'){
    return {
      verdict:'证据不足',
      riskCode:'cause',
      reason:lakeLimits.cause+'。缺乏同期气象水文对照与工程起止时间检验。',
      suggestion:lakeLimits.cause+'。',
      nextStep:'改写为时间伴随观察，并补充对比期降水/风温或独立对照说明。',
    }
  }

  return {
    verdict:'证据不足',
    riskCode,
    reason:'请结合锁定格号、观测期次或生态环境部月报逐项核对。',
    suggestion:'',
    nextStep:'补充具体格号、年月或实测依据后复查。',
  }
}

function isPureDateFragment(q:string):boolean{
  const compact=q.trim().replace(/[，,；;。:\s]/g,'')
  return /^(?:截至|截止至?|至|自|到|在)?(?:\d{4}年(?:\d{1,2}月?)?|第?\d{1,3}期)(?:以?来|底|末|初)?$/.test(compact)
}

export function mergeRuleAndAiClaims(
  cx:Context,
  ruleRows:ClaimRow[],
  extracted:LakeExtractedClaim[]
):{overlays:Record<number,LakeAiOverlay>;extras:LakeAiOverlay[];conflictsCount:number}{
  const overlays:Record<number,LakeAiOverlay>={}
  const extras:LakeAiOverlay[]=[]
  let conflictsCount=0

  let inheritedCells:string[]=[]
  let inheritedPeriod:string|null=null
  const usedIndexes=new Set<number>()

  // Pre-evaluate every extracted claim in original order so inherited cells/period propagate sequentially,
  // then prioritize concrete claims over bare date fragments so prefixes don't steal merged ruleRows.
  const evaluatedList=extracted.map((claim,order)=>{
    if(claim.cells.length)inheritedCells=claim.cells
    if(claim.period)inheritedPeriod=claim.period
    return {order,claim,evaluated:evaluateLakeExtractedClaim(cx,claim,inheritedCells,inheritedPeriod),isDateOnly:isPureDateFragment(claim.quote)}
  }).sort((a,b)=>{
    if(a.isDateOnly!==b.isDateOnly)return a.isDateOnly?1:-1
    if(a.claim.needs_human!==b.claim.needs_human)return a.claim.needs_human?1:-1
    return b.claim.quote.length-a.claim.quote.length||a.order-b.order
  })

  for(const {claim,evaluated,isDateOnly} of evaluatedList){
    const matchIdx=ruleRows.findIndex((r,idx)=>!usedIndexes.has(idx)&&(
      r.text===claim.quote||(!isDateOnly&&(r.text.includes(claim.quote)||claim.quote.includes(r.text)))
    ))

    if(matchIdx<0){
      if(isDateOnly)continue
      extras.push({
        quote:claim.quote,
        extracted:claim,
        ruleVerdict:'证据不足',
        aiVerdict:evaluated.verdict,
        aiRiskCode:evaluated.riskCode,
        aiReason:evaluated.reason,
        aiSuggestion:evaluated.suggestion,
        aiNextStep:evaluated.nextStep,
        parseSource:'AI 解析',
      })
      continue
    }

    usedIndexes.add(matchIdx)
    const ruleRow=ruleRows[matchIdx]
    const ruleTag=rowToTag(ruleRow)
    const aiTag=evaluated.riskCode
    const sameCategory=ruleTag!==null&&aiTag!==null&&ruleTag===aiTag
    const compatibleVerdict=ruleRow.verdict===evaluated.verdict||(ruleRow.verdict==='范围不明'&&evaluated.verdict!=='支持'&&!ruleTag&&aiTag!==null)
    const minorGeneric=ruleRow.verdict==='范围不明'&&!ruleTag&&aiTag!==null

    let parseSource:LakeAiOverlay['parseSource']='规则与 AI 一致'
    let conflictReason:string|undefined
    if(ruleRow.verdict==='支持'&&evaluated.verdict!=='支持'){
      parseSource='解析不一致'
      conflictReason=`规则解析判定为「支持」，但 AI 结构化解析识别为「${evaluated.riskCode??claim.claim} → ${evaluated.verdict}」，并列供人工裁决。`
      conflictsCount++
    }else if(ruleRow.verdict!=='支持'&&evaluated.verdict==='支持'){
      parseSource='解析不一致'
      conflictReason=`规则解析判定为「${ruleRow.verdict}」，但 AI 结构化解析识别为审慎/实测「支持」，禁止自动放行，并列供人工裁决。`
      conflictsCount++
    }else if(!minorGeneric&&ruleTag&&aiTag&&!sameCategory&&!compatibleVerdict){
      parseSource='解析不一致'
      conflictReason=`规则标签（${ruleTag} / ${ruleRow.verdict}）与 AI 标签（${aiTag} / ${evaluated.verdict}）不一致，已并列保留。`
      conflictsCount++
    }else if(minorGeneric){
      parseSource='AI 解析'
    }

    overlays[matchIdx]={
      quote:claim.quote,
      extracted:claim,
      ruleVerdict:ruleRow.verdict,
      aiVerdict:evaluated.verdict,
      aiRiskCode:evaluated.riskCode,
      aiReason:evaluated.reason,
      aiSuggestion:evaluated.suggestion,
      aiNextStep:evaluated.nextStep,
      parseSource,
      conflictReason,
    }
  }
  return {overlays,extras,conflictsCount}
}

export function inferCrossClauseRelations(claims:LakeExtractedClaim[]):LakeExtractedClaim[]{
  if(claims.length<2)return claims
  const anchor=claims.find(c=>
    !c.caution&&(['caohai','waihai','cell','shore'].includes(c.scope)||['numeric_reading','missing_fact'].includes(c.claim))
  )??claims[0]
  return claims.map(c=>{
    if(c.relation_spans)return c
    if(c.caution)return c
    const isLeap=['scope_overclaim','water_quality_pass','causal_attribution','relapse_or_continuity','missing_as_normal'].includes(c.claim)||c.scope==='whole_lake'
    if(!isLeap||!anchor||anchor.quote===c.quote)return c
    return {...c,relation_spans:[anchor.quote,c.quote]}
  })
}

export async function extractAndMergeLakeClaims(
  cx:Context,
  draft:string,
  ruleRows:ClaimRow[],
  signal:AbortSignal,
  modelOverride?:string,
  minGapMs?:number
):Promise<LakeAiRunResult>{
  const allowedCells=new Set(cx.visible.map(c=>c.id))
  const res=await extractLakeClaimsRaw(draft,signal,allowedCells,modelOverride,minGapMs)
  const enrichedClaims=inferCrossClauseRelations(res.claims)
  const merged=mergeRuleAndAiClaims(cx,ruleRows,enrichedClaims)
  return {
    claims:enrichedClaims,
    overlays:merged.overlays,
    extras:merged.extras,
    model:res.used,
    traceId:res.traceId,
    elapsedMs:res.elapsedMs,
    fromCache:res.fromCache,
    dropped:res.dropped,
    httpRequests:res.httpRequests,
    conflictsCount:merged.conflictsCount,
  }
}

// Structured semantic test double for offline CI (--ai-flag mock) exercising the full
// closed schema validator, non-hallucination check, deterministic evaluator and conflict merger.
function simulateStructuredClaimsFromText(sentence:string):LakeExtractedClaim[]{
  const clauses=sentence.split(/[，,；;。]/).map(s=>s.trim()).filter(s=>s.length>=2)
  const list=clauses.length?clauses:[sentence.trim()]
  const normFull=sentence.normalize('NFKC')
  const cells=(normFull.toUpperCase().match(/R\d{2}C\d{2}/g)??[]).filter(Boolean)
  const ymMatch=normFull.match(/(\d{4})\s*[-年./]\s*(\d{1,2})\s*月?/)
  const stepMatch=normFull.match(/第\s*(\d{1,3})\s*期/)
  const globalPeriod=ymMatch?`${ymMatch[1]}-${ymMatch[2].padStart(2,'0')}`:stepMatch?`第${stepMatch[1]}期`:null
  const isQuotedRef=/^(?:有报道称|有人网传|有人称|网传)/.test(normFull)
  const hasEndRefutation=/缺乏.*依据|缺乏实证|不足以证明|尚不足以/.test(normFull)

  return list.map(quote=>{
    const q=quote.normalize('NFKC')
    const qCells=[...new Set(q.toUpperCase().match(/R\d{2}C\d{2}/g)??[])]
    const qYm=q.match(/(\d{4})\s*[-年./]\s*(\d{1,2})\s*月?/)
    const qStep=q.match(/第\s*(\d{1,3})\s*期/)
    const period=qYm?`${qYm[1]}-${qYm[2].padStart(2,'0')}`:qStep?`第${qStep[1]}期`:globalPeriod
    const scope=qCells.length?'cell':/草海/.test(q)?'caohai':/外海/.test(q)?'waihai':/全湖|整个湖|整座滇池|全滇池|全流域/.test(q)?'whole_lake':/湿地|岸带|河口|湾口/.test(q)?'shore':'unknown_scope'
    const numMatch=q.match(/([−-]?\d+\.\d+)/)?.[1]?.replace('−','-')??null
    const isCaution=/不等于|不能|不足以|尚不足以|禁止|保留为空值|留空|不插值|缺乏.*依据|缺乏实证|混杂影响|仍需|暂不|单看.*不足/.test(q)||(isQuotedRef&&hasEndRefutation)

    let claim:LakeClaimKind='factual_observation'
    let metric:LakeExtractedClaim['metric']='bloom'
    let value:string|null=null
    let needs_human=false

    if(isCaution){
      claim='boundary_caution';metric='none'
    }else if(/(?:FAI|NDVI|MNDWI)/i.test(q)&&numMatch&&qCells.length){
      claim='numeric_reading';metric='FAI';value=numMatch
    }else if(qCells.length&&/缺测/.test(q)&&!/按0|按无|记为0|计入/.test(q)){
      claim='missing_fact';metric='FAI'
    }else if(/水质|断面|喝上|吃水|达标|合格|过关|优类|II类|III类|良好|优/.test(q)&&!/没拍|核销|省事|勾成|平安/.test(q)){
      claim='water_quality_pass';metric='water_quality'
    }else if(/(?:云|阴雨|没拍|缺失|缺测|空窗|无影像|未采集|掩膜)/.test(q)&&/(?:按无|算作正常|填0|补录为零|销号|核销|勾成平安|视为无藻|清洁无藻|按0计|0\.0|归入达标)/.test(q)){
      claim='missing_as_normal';metric='FAI';if(q.includes('0')&&!q.includes('0.0'))value='0'
    }else if(/彻底|永久|一劳永逸|不会.*反弹|不再.*复发|不用再担心|摘了|了结|隐患完全消除|归零/.test(q)){
      claim='relapse_or_continuity';metric='bloom'
    }else if(/工程|调水|截污|清淤|措施|举措|行动|净水站|雨水|大雨|冲走|治理/.test(q)&&/(?:见效|管用|奏效|决定性|归功|得益|成效|效果|成功|缓过劲|打散|起到了)/.test(q)){
      claim='causal_attribution';metric='bloom'
    }else if(/全湖|整个湖|整座滇池|全滇池|全流域|各个湖湾|整个流域/.test(q)){
      claim='scope_overclaim';metric='bloom'
    }else{
      needs_human=true
    }

    return {
      quote,
      scope,
      cells:qCells.length?qCells:(claim==='numeric_reading'?cells:[]),
      period,
      metric,
      value,
      claim,
      negated:isCaution,
      caution:isCaution,
      needs_human,
    }
  })
}

export async function mockExtractAndMergeForEval(cx:Context,item:{sentence:string;expectRisk:boolean;expected?:string[]}){
  const ruleRows=checkClaims(cx,item.sentence)
  const rawMock=simulateStructuredClaimsFromText(item.sentence)
  const allowedCells=new Set(cx.visible.map(c=>c.id))
  const inspected=inspectLakeExtractedClaims(rawMock,item.sentence,allowedCells)
  const enriched=inferCrossClauseRelations(inspected.valid)
  const {overlays}=mergeRuleAndAiClaims(cx,ruleRows,enriched)
  return ruleRows.map((row,idx)=>{
    const ov=overlays[idx]
    if(!ov)return row
    const risks=[...new Set([...(row.lakeRisks??[]),...(ov.aiRiskCode&&ov.aiRiskCode!=='numeric'&&ov.aiRiskCode!=='boundary_caution'?[ov.aiRiskCode]:[])])]
    const effectiveVerdict=ov.parseSource==='规则与 AI 一致'||ov.parseSource==='AI 解析'?ov.aiVerdict:row.verdict
    return {
      ...row,
      verdict:effectiveVerdict,
      lakeRisks:risks.length?risks:row.lakeRisks,
      nextStep:ov.aiNextStep,
    }
  })
}
