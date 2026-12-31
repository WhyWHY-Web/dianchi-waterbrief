import {riskLabels,type LanguageRisk,type LanguageReview} from '../server/editorial.ts'
import type {ClaimRow} from './claim-review.ts'
import type {BriefLock} from './brief-editions.ts'

export type RiskCode=keyof typeof riskLabels
export type Insight=LanguageRisk&{origin:'规则'|'模型'|'规则与模型'}
export const prosePattern=/处处|各处|每个湖湾|各湖湾|变好|高枕无忧|一劳永逸|报平安|没拍清|过关|考核|缺测|水华|蓝藻|云遮|反弹|国考|达标|根治|全湖|整体|全面|局部|态势|走出|阴霾|成效|焕发|努力|得益|治理|好转|向好|大部分|稳固|加速|不可逆|缓过来|差不多|放心|改善|显效|功劳|基本|稳中|回暖|见效|明显/

export function languageEvidence(lock:BriefLock){
  return lock.sources.map(s=>({id:s.id,text:s.source}))
}

function missingNote(lock:BriefLock){
  return lock.sources.find(s=>s.title==='巡湖补查')?.source??'缺测应保留为空。'
}
export function riskDetails(lock:BriefLock){
  if(lock.snapshot.schema==='dianchi-brief-1')return {
    scope:'只说明已观测的湖湾或岸带，表层变化不能替代断面水质。',
    continuity:lock.sources[1].source,
    missing:missingNote(lock),
    cause:'同期变化无法证明任何一项工程是唯一成因。',
  }
  const {name,totals}=lock.snapshot
  return {
    scope:`${name}有 ${totals.judged} 个可判林格，只跟踪其中持续降绿的 ${totals.declined} 格，不能外推整片林区。`,
    continuity:lock.sources.find(s=>s.title==='首达后回落')?.source??'连续两期过线只记录第一次回升，还不足以认定持续好转。',
    missing:`仍有 ${lock.checklist.length} 格因随访影像不全无法判断，需另列补查。`,
    cause:'同期观察缺少独立对照，不能把变化归于某项措施或单一原因。',
  }
}

// Keep the local verdict and the editorial hint distinct. A rhetorical
// extrapolation cannot turn an unknown reading into a verified observation.
const cautious=/不能|不可|不应|不要|不得|无法|不代表|不意味着|不等于|未必|并非|不足以|尚无|没有证据|休想|能否|是否|有待|还需|仍需|需另查|应另查|请核对|难以确证|不应互相替代|依法留空|应保留|禁止|严禁|切忌|暂不|需限定|暂不判断/
const wholeLake=/全湖|整个湖区|全滇池|滇池(?:各处|处处)|(?:各个?|每个|所有)(?:湖湾|河口|断面|入湖河道)|湖区各处/
const improvement=/转好|好转|变好|改善|转清|变清|复绿|向好/
const obscured=/云(?:层|底|遮|下)|缺测|无影像|没拍清|看不清/
const assured=/报平安|报作正常|算安全|记为正常|安然无恙|没问题|无需补查/
const lasting=/高枕无忧|一劳永逸|永无后患|一去不返|无需再(?:监测|巡湖)/
const credit=/(?:功劳|成效|成绩).{0,8}(?:归|记|算|靠)|(?:记|算)在.{1,14}(?:账上|头上)|(?:完全|全|全部|主要|都|均)(?:是|靠|归因于|取决于|归功于).{1,24}(?:功劳|成效|贡献|结果)/
const assessment=/(?:国考|断面考核|水质考核).{0,12}(?:过关|通过|过了|没问题|合格)/

function lakeEditorialCodes(row:ClaimRow,hasGaps:boolean){
  const text=row.text.replace(/\s/g,'')
  if(row.verdict==='支持'||row.understanding.negated||cautious.test(text))return new Set<RiskCode>()
  const codes=new Set<RiskCode>(row.lakeRisks?.map(r=>r==='quality'?'scope':r))
  if(wholeLake.test(text)&&improvement.test(text)){
    codes.add('scope')
    if(hasGaps&&!/未定|不含缺测|仅限有效/.test(text))codes.add('missing')
  }
  if(assessment.test(text)&&!/(?:未|没有|不)(?:过关|通过|过了|合格)/.test(text))codes.add('scope')
  if(lasting.test(text))codes.add('continuity')
  if(obscured.test(text)&&assured.test(text))codes.add('missing')
  if(credit.test(text))codes.add('cause')
  return codes
}

// Use the same explicit-claim decisions in the interface and in the comparison study.
export function ruleSpans(rows:ClaimRow[],hasGaps:boolean):LanguageRisk[]{
  const hits=new Map<RiskCode,string>()
  function mark(code:RiskCode,text:string){
    if(!hits.has(code)&&text.trim().length>=2)hits.set(code,text.slice(0,100))
  }
  for(const row of rows){
    if(row.lakeRisks){
      for(const code of lakeEditorialCodes(row,hasGaps))mark(code,row.text)
      continue
    }
    const {claim,negated}=row.understanding
    if(negated||row.verdict==='支持'||/不能|不可据|并非|不等于|不代表|不足以|不意味着|无法|不应|尚无|未必|没有证据|有待核实/.test(row.text))continue
    if(['extent_overclaim','unit_overclaim'].includes(claim))mark('scope',row.text)
    if(['complete_recovery','stable_after_reach','full_rate'].includes(claim))mark('continuity',row.text)
    if(claim==='causal')mark('cause',row.text)
    if(/全(?:区|域|流域|面)|整个.{0,8}(?:林区|流域|样区)/.test(row.text)&&/改善|向好|好转|回绿|回升|恢复|焕发/.test(row.text)){
      mark('scope',row.text)
      if(hasGaps&&!/缺测|未定/.test(rows.map(r=>r.text).join('')))mark('missing',row.text)
    }
    if(/(?:持续|稳定|不断|始终)(?:改善|转好|向好|好转|回绿|回升)/.test(row.text))mark('continuity',row.text)
    if(hasGaps&&(/缺测|缺数据|缺失|看不清/.test(row.text)&&/恢复|退化|恶化|变好|变差/.test(row.text)||
        claim==='full_rate'||claim==='degrading'&&row.verdict==='矛盾'))mark('missing',row.text)
  }
  return Array.from(hits,([code,quote])=>({code,quote}))
}

// A verbatim quote can still be assigned to the wrong dimension. Require
// evidence for that dimension in the quoted clause before adding a model hint.
function lakeExcerpt(row:ClaimRow,{quote,code}:LanguageRisk,gaps:boolean){
  if(!row.text.includes(quote)||quote.trim().length<2||row.verdict==='支持'||row.understanding.negated)return false
  if(cautious.test(row.text))return false
  if(quote===row.text&&lakeEditorialCodes(row,gaps).has(code))return true
  switch(code){
    case 'scope':return wholeLake.test(quote)&&/代表|反映|意味着|足见|可见|推及|缩影/.test(quote)||
      /水质|国考|水体类别/.test(quote)&&/升级|放心|通关|过线|交卷|达标/.test(quote)
    case 'continuity':return /从此|今后|永远|长期|往后|再也/.test(quote)&&/放心|无忧|无虞|无须|不用|告别|不必|无需/.test(quote)
    case 'missing':return obscured.test(quote)&&/(?:照算|算成|算作|报成|补成|填作|记作).{0,6}(?:良好|达标|合格|正常|安全|无异常|清洁|零|0)/.test(quote)
    case 'cause':return /工程|建设|补水|治理|整治|截污|项目/.test(quote)&&/带来|换来|换得|促成|功臣|奏效|立功|贡献/.test(quote)
  }
}

export function combineSpans(rows:ClaimRow[],lock:BriefLock,result?:LanguageReview):Insight[]{
  const gaps=!!lock.checklist.length
  const rules=ruleSpans(rows,gaps)
  return (Object.keys(riskLabels) as RiskCode[]).flatMap<Insight>(code=>{
    const r=rules.find(x=>x.code===code)
    if(code==='missing'&&!gaps&&!rows.some(row=>row.lakeRisks?.includes('missing')))return []
    if(lock.snapshot.schema==='dianchi-brief-1'){
      const m=result?.risks.find(x=>x.code===code&&rows.some(row=>lakeExcerpt(row,x,gaps)))
      if(r)return [{...r,origin:m?.quote===r.quote?'规则与模型':'规则'}]
      return m?[{...m,origin:'模型'}]:[]
    }
    const m=result?.risks.find(x=>x.code===code&&rows.some(row=>
      (x.quote.includes(row.text)||row.text.includes(x.quote)||x.quote.split(/[，。；]/).some(p=>p.length>=2&&row.text.includes(p)))&&
      row.verdict!=='支持'&&(!row.understanding.negated||/没拍清|看不清|没有影像/.test(row.text))&&!/不能|不代表|不等于|尚无|不足以|无法|未必|并非|没有证据/.test(row.text)))
    if(!m&&!r)return []
    return [{code,quote:(m??r)!.quote,origin:m&&r?'规则与模型':m?'模型':'规则'}]
  })
}
export function boundedCorrection(lock:BriefLock){
  const [scope,results]=lock.sources
  return [scope.versions.office[1],results.versions.office[0],lock.sources.at(-1)!.versions.office[0]].join('')
}
