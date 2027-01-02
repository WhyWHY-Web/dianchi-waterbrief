export const lakeClaimScopes=['caohai','waihai','whole_lake','shore','cell','unknown_scope'] as const
export type LakeClaimScope=typeof lakeClaimScopes[number]
export const lakeClaimMetrics=['FAI','NDVI','MNDWI','water_quality','bloom','none'] as const
export type LakeClaimMetric=typeof lakeClaimMetrics[number]
export const lakeClaimKinds=[
  'disappearance','water_quality_pass','missing_as_normal','relapse_or_continuity',
  'causal_attribution','scope_overclaim','numeric_reading','first_reach',
  'missing_fact','boundary_caution','factual_observation','other',
] as const
export type LakeClaimKind=typeof lakeClaimKinds[number]
export type LakeExtractedClaim={
  quote:string
  scope:LakeClaimScope
  cells:string[]
  period:string|null
  metric:LakeClaimMetric
  value:string|null
  claim:LakeClaimKind
  negated:boolean
  caution:boolean
  needs_human:boolean
  relation_spans?:[string,string]|null
}

const lakeExtractedKeys=[
  'quote','scope','cells','period','metric','value','claim','negated','caution','needs_human',
] as const
const lakeAllowedKeys=new Set<string>([...lakeExtractedKeys,'relation_spans'])
const forbiddenJudgementKeys=new Set(['verdict','evidence','rewrite','confidence','suggestion','gaps'])

function normalizeLakePeriod(raw:unknown):string|null|false{
  if(raw===null)return null
  if(typeof raw!=='string')return false
  const t=raw.normalize('NFKC').trim()
  if(!t)return null
  const ym=t.match(/^(\d{4})[-年./](\d{1,2})月?$/)
  if(ym){
    const y=Number(ym[1]),m=Number(ym[2])
    if(y<2015||y>2025||m<1||m>12)return false
    return `${ym[1]}-${ym[2].padStart(2,'0')}`
  }
  const step=t.match(/^第?\s*(\d{1,3})\s*期$/)
  if(step){
    const n=Number(step[1])
    if(n<1||n>132)return false
    return `第${n}期`
  }
  return false
}

export function inspectLakeExtractedClaims(
  value:unknown,
  sentence:string,
  allowedCells?:Set<string>
):{valid:LakeExtractedClaim[];dropped:{index:number;reason:string}[];schemaError?:string}{
  if(!Array.isArray(value)||!value.length||value.length>24){
    return {valid:[],dropped:[],schemaError:'claims_array_invalid'}
  }
  const valid:LakeExtractedClaim[]=[]
  const dropped:{index:number;reason:string}[]=[]
  for(const [index,rawItem] of value.entries()){
    if(!rawItem||typeof rawItem!=='object'||Array.isArray(rawItem)){
      dropped.push({index,reason:'not_object'});continue
    }
    const row=rawItem as Record<string,unknown>
    const keys=Object.keys(row)
    if(keys.some(k=>forbiddenJudgementKeys.has(k))){
      dropped.push({index,reason:'forbidden_verdict_or_evidence'});continue
    }
    if(lakeExtractedKeys.some(k=>!Object.hasOwn(row,k))||keys.some(k=>!lakeAllowedKeys.has(k))){
      dropped.push({index,reason:'schema_keys_mismatch'});continue
    }
    if(typeof row.quote!=='string'||row.quote.trim().length<2||row.quote.length>240||!sentence.includes(row.quote)){
      dropped.push({index,reason:'quote_not_substring'});continue
    }
    if(typeof row.scope!=='string'||!lakeClaimScopes.includes(row.scope as LakeClaimScope)){
      dropped.push({index,reason:'invalid_scope'});continue
    }
    if(typeof row.metric!=='string'||!lakeClaimMetrics.includes(row.metric as LakeClaimMetric)){
      dropped.push({index,reason:'invalid_metric'});continue
    }
    if(typeof row.claim!=='string'||!lakeClaimKinds.includes(row.claim as LakeClaimKind)){
      dropped.push({index,reason:'invalid_claim'});continue
    }
    if(!Array.isArray(row.cells)||row.cells.length>24){
      dropped.push({index,reason:'invalid_cells_array'});continue
    }
    const cells=[...new Set(row.cells.map(c=>typeof c==='string'?c.normalize('NFKC').trim().toUpperCase():''))]
    if(row.cells.some(c=>typeof c!=='string')||cells.some(c=>!/^R\d{2}C\d{2}$/.test(c)||(allowedCells&&!allowedCells.has(c)))){
      dropped.push({index,reason:'cell_out_of_range'});continue
    }
    const normSentenceUpper=sentence.normalize('NFKC').toUpperCase()
    if(cells.some(c=>!normSentenceUpper.includes(c))){
      dropped.push({index,reason:'cell_not_in_sentence'});continue
    }
    const period=normalizeLakePeriod(row.period)
    if(period===false){
      dropped.push({index,reason:'period_out_of_range'});continue
    }
    if(period!==null){
      const normSent=sentence.normalize('NFKC')
      if(/^\d{4}-\d{2}$/.test(period)){
        const year=period.slice(0,4),month=String(Number(period.slice(5,7))),monthPad=period.slice(5,7)
        const hasPeriod=normSent.includes(year)&&(normSent.includes(`${month}月`)||normSent.includes(`${year}-${monthPad}`)||normSent.includes(`${year}/${monthPad}`)||normSent.includes(`${year}.${monthPad}`))
        if(!hasPeriod){dropped.push({index,reason:'period_not_in_sentence'});continue}
      }else{
        const stepNum=period.slice(1,-1)
        if(!new RegExp(`第\\s*0*${stepNum}\\s*期`).test(normSent)){dropped.push({index,reason:'period_not_in_sentence'});continue}
      }
    }
    let val:string|null=null
    if(row.value!==null){
      if(typeof row.value!=='string'){dropped.push({index,reason:'invalid_value_type'});continue}
      const normVal=row.value.normalize('NFKC').trim().replace(/^[+]/,'')
      const normQuote=row.quote.normalize('NFKC')
      if(!/^[−-]?\d+(?:\.\d+)?$/.test(normVal)||(!normQuote.includes(normVal.replace('−','-'))&&!normQuote.includes(normVal))){
        dropped.push({index,reason:'hallucinated_value'});continue
      }
      val=normVal.replace('−','-')
    }
    if(typeof row.negated!=='boolean'||typeof row.caution!=='boolean'||typeof row.needs_human!=='boolean'){
      dropped.push({index,reason:'invalid_boolean'});continue
    }
    let relationSpans:[string,string]|null|undefined=undefined
    if(Object.hasOwn(row,'relation_spans')){
      if(row.relation_spans===null){
        relationSpans=null
      }else if(
        Array.isArray(row.relation_spans)&&
        row.relation_spans.length===2&&
        typeof row.relation_spans[0]==='string'&&
        typeof row.relation_spans[1]==='string'&&
        row.relation_spans[0].trim().length>=2&&
        row.relation_spans[1].trim().length>=2&&
        sentence.includes(row.relation_spans[0])&&
        sentence.includes(row.relation_spans[1])
      ){
        relationSpans=[row.relation_spans[0],row.relation_spans[1]]
      }else{
        dropped.push({index,reason:'invalid_relation_spans'});continue
      }
    }
    valid.push({
      quote:row.quote,
      scope:row.scope as LakeClaimScope,
      cells,
      period,
      metric:row.metric as LakeClaimMetric,
      value:val,
      claim:row.claim as LakeClaimKind,
      negated:row.negated,
      caution:row.caution,
      needs_human:row.needs_human,
      ...(relationSpans!==undefined?{relation_spans:relationSpans}:{}),
    })
  }
  return {valid,dropped}
}

export function validLakeExtractedClaims(value:unknown,sentence:string,allowedCells?:Set<string>):LakeExtractedClaim[]|null{
  const res=inspectLakeExtractedClaims(value,sentence,allowedCells)
  return res.valid.length&&!res.schemaError&&!res.dropped.length?res.valid:null
}
