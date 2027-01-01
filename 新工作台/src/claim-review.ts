import {outputProblem} from '../server/ai-response.ts'
import {hasTrueCaution,lakeCaution,lakeLimits,lakeRisks,type LakeRisk} from '../server/claim-analysis.ts'
import {hasLakeOutcomes,isDianchiRun,lakeSummary,lakeStatusNames,lakeStep,type LakeCell} from '../server/brief-facts.ts'
import {findLakeReport,lakeReportCatalogSummary} from './lake-reports.ts'
import type {CitationKey,ClaimMatch,UiRiskCategory} from './review-snapshot.ts'
import {matchHandbookSentence,type HandbookMatch} from './handbook-rules.ts'
import {initialClaims,rulesOnly} from './claim-state.ts'
export {demoDraft,initialClaims,rulesOnly} from './claim-state.ts'
import {claimModel,claimPromptVersion,parseHints,splitDraft,structuredClaims,structuredScopes,validExtractedClaims,
  type ClaimAnalysis,type ClaimKind,type StructuredClaim,type StructuredClaimType,type StructuredScope} from '../server/claim-analysis.ts'
import type {Context} from './recovery-data.ts'
import type {ResultCell} from '../server/recovery-types.ts'
import {exact,reviewVersion,services,validFinding,validRewrite,type EvidenceText,type Finding} from '../server/ai-evidence.ts'
import {chineseNumber,normalizeCounts,outcomeText} from '../server/brief-facts.ts'
import {priorEvidence} from './patrol/prior-evidence.ts'
import {compareLakeYears,leaveOneMonthOut} from './lake-comparison-core.ts'

export const decisions=['待审','保留原句','接受建议','修改','驳回','要求补证'] as const
export type Decision=typeof decisions[number]
export type Verdict='支持'|'矛盾'|'证据不足'|'范围不明'|'待核源'
type Citation={id:string;cell:string;frame:number;value:number;valid:number}
type Ruling={decision:Decision;reason:string;replacement:string;reviewer:string;decidedAt:string}
export type ZoneCheck={
  zone:'全湖'|'外海'|'草海'
  claimed:string
  negated:boolean
  actual:string
  matched:boolean
}
export type ClaimRow=ReturnType<typeof splitDraft>[number]&Ruling&{
  kind:ClaimKind;subject:string;period:string;quantity:number|null;unit:string;negated:boolean;qualifier:string
  verdict:Verdict;gaps:string[];suggestion:string;refs:Citation[]
  understanding:StructuredClaim
  ai?:{model:string;promptVersion:string;evidenceIds:string[];accepted:boolean}
  finding?:Finding
  external?:EvidenceText[]
  lakeRisks?:LakeRisk[]
  handbook?:HandbookMatch
  missingFields?:string[]
  nextStep?:string
  uiCategory?:UiRiskCategory
  match?:ClaimMatch
  citationKeys?:CitationKey[]
  zoneChecks?:ZoneCheck[]
}
export type ClaimState={
  version:number;draft:string;reviewer:string;rows:ClaimRow[];meta:ClaimAnalysis;promptVersion:string
  runId:string;selection:string;eventId:string;sourceVersion:string;cells:string[];checkedAt:string
  attempts?:ReviewAttempt[]
}
export type ReviewAttemptStage='sent_pending'|'timeout_fallback'|'received_rejected'|'received_adopted'
export type ReviewAttempt={sentence:number;start:number;end:number;at:string;elapsedMs:number;model:string;promptVersion:string;
  status:'未完成'|'收到'|'回退'|'取消';error:string;tokens:number|null;costCny:number|null;draftVersion?:number;quote?:string;
  httpStatus?:number|null;requestCount?:number;retryCount?:number;stage?:ReviewAttemptStage;discardReason?:string;
  traceId?:string;failureKind?:string;workerMs?:number|null;upstreamMs?:number|null}
export const claimTypeLabels:Record<StructuredClaimType,string>={
  first_reach:'首次达线',gap:'影像缺失/未定',decline:'持续触发',scope_included:'纳入总数',scope_judged:'可判总数',
  relapse:'首达后反弹',boundary_caution:'口径提醒',complete_recovery:'声称彻底消除',degrading:'声称持续恶化',
  causal:'因果归因',extent_overclaim:'范围或程度过界',unit_overclaim:'混用观测口径',stable_after_reach:'声称首达后稳定',
  full_rate:'声称全部达标',other:'待识别断言'
}
export const scopeLabels:Record<StructuredScope,string>={
  event_included:'全事件纳入格',event_judged:'全事件可判格',declined_batch:'锁定批次',cell:'指定格网',
  context_prefix:'前序范围限定',unknown_scope:'未明确范围'
}
export function describeUnderstanding(u:StructuredClaim){
  const parts=[
    scopeLabels[u.scope]+(u.cells.length?'（'+u.cells.join('、')+'）':''),
    u.count!==null?u.count+' 格':'未指明数量',
    claimTypeLabels[u.claim],
    u.period!==null?'第 '+u.period+' 期'+(u.cumulative?'累计':'新增'):'',
    u.negated?'含否定':''
  ].filter(Boolean)
  return parts.join(' · ')
}
const emptyRuling:Ruling={decision:'待审',reason:'',replacement:'',reviewer:'',decidedAt:''}
export function claimInputError(draft:string){
  if(draft.length>600||/[\r\n]/.test(draft))return '请每次输入一段，最多 600 字。'
  const parts=splitDraft(draft)
  if(!parts.length||parts.length>24)return '请每次核查 1 至 24 个非空片段。'
  return ''
}
function count(text:string){
  const match=text.match(/(\d+|[零一二两三四五六七八九十百]+)\s*(个?林?格|处|个?地块|片|块|个(?!月|年))/)
  if(!match)return {quantity:null,unit:''}
  const [_,n,unit]=match
  if(/^\d+$/.test(n))return {quantity:Number(n),unit}
  let quantity=0,digit=0
  for(const c of n.replaceAll('两','二')){
    if(c==='十'||c==='百'){
      quantity+=(digit||1)*(c==='十'?10:100)
      digit=0
    }else digit='零一二三四五六七八九'.indexOf(c)
  }
  return {quantity:quantity+digit,unit}
}
function classify(text:string):ClaimKind{
  if(/导致|造成|引发|归因|所致|致使|因为|因此|使得|证明|致灾|源于|引起|因果|系由|诱发|致林|缘于|归咎|是.*原因|受.*影响|的结果|不可逆/.test(text))return 'causal'
  if(/大部|多数|过半|多半|绝大|大多数|全流域|整个流域|全部|均已|所有|普遍|全区|全县|面积|事件前水平|旱前状态|缓过来/.test(text))return 'extent'
  if(/受灾|成灾|地块|小班|林损|损毁|灾损/.test(text))return 'unit'
  if(/退化|恶化|未能?恢复|没有恢复|尚未恢复|没恢复|未恢复|仍在下降|越来越糟|认为没有恢复/.test(text))return 'degrading'
  if(/完全|持续回升|持续恢复|彻底|恢复如初|恢复正常|稳定回升|已恢复|痊愈|复原|恢复到|全面恢复|恢复了|长回来/.test(text))return 'complete'
  if(/未定|无法判|缺测|缺口|观测不足|资料不足|影像缺失|没法下结论|无法确定是否回升/.test(text))return 'gap'
  if(/首达|首次.*(?:达|回升)|达线|达到.*线|确认回升|回升线|回到了?回升线/.test(text))return 'rebound'
  if(/持续降[绿低]|持续下降|持续走低/.test(text))return 'decline'
  if(/纳入|可判|可以判断|本次复核/.test(text))return 'scope'
  return 'other'
}
function reversal(cx:Context,cell:ResultCell,i:number){
  const frame=cx.info.frames[i]
  return frame.phase==='after'&&cell.confirm!==null&&frame.step!==null&&frame.step>cell.confirm&&
    cell.delta[i]!==null&&cell.delta[i]!< -cx.info.spec.tolerance
}
function evidence(cx:Context,cells:ResultCell[],kind:ClaimKind){
  const refs:Citation[]=[]
  for(const cell of cells){
    const frames=cx.info.frames
    const after=frames.flatMap((f,i)=>f.phase==='after'?[i]:[])
    const periods=kind==='decline'?frames.flatMap((f,i)=>f.phase==='event'?[i]:[])
      :kind==='gap'||kind==='degrading'?after.filter(i=>cell.delta[i]===null)
      :kind==='rebound'||kind==='complete'?after.filter((i,index)=>i===after.at(-1)||reversal(cx,cell,i)||cell.confirm!==null&&index>=cell.confirm-2&&index<=cell.confirm)
      :[frames.findIndex(f=>f.phase==='event')]
    for(const frame of periods){
      if(frame<0||cell.delta[frame]===undefined||cell.validity[frame]===undefined)continue
      const field=kind==='unit'||kind==='causal'||kind==='scope'?'rainId':cell.delta[frame]===null?'validity':'delta'
      refs.push({id:[cx.info.runId,cell.id,frames[frame].start,field].join('/'),cell:cell.id,frame,
        value:field==='rainId'?cell.rainId:field==='validity'?cell.validity[frame]:cell.delta[frame]!,valid:cell.validity[frame]})
    }
  }
  return refs
}
function legacyUnderstanding(text:string,kind:ClaimKind,codes:string[],quantity:number|null,negated:boolean):StructuredClaim{
  const map:Record<ClaimKind,StructuredClaimType>={
    rebound:'first_reach',gap:'gap',decline:'decline',scope:'scope_judged',complete:'complete_recovery',
    degrading:'degrading',causal:'causal',extent:'extent_overclaim',unit:'unit_overclaim',other:'other'
  }
  const step=text.match(/第\s*(\d+)\s*期/)
  return {quote:text,scope:codes.length?'cell':'declined_batch',cells:codes,count:quantity,
    claim:map[kind],negated,period:step?Number(step[1]):null,cumulative:/累计/.test(text),source:'rule'}
}
function legacyCheckPart(cx:Context,part:ReturnType<typeof splitDraft>[number],outside:boolean,hint?:ClaimKind):ClaimRow{
  const {text}=part,{info,visible}=cx
  const {spec,event,totals}=info
  const local=classify(text)
  // Semantic hints can surface new risks but can never turn an unsupported claim into a supported one.
  const kind=hint&&(local==='other'||['rebound','gap','scope','decline'].includes(local)&&['causal','extent','complete','degrading','unit'].includes(hint))?hint:local
  const codes=[...new Set(text.toUpperCase().match(/R\d+C\d+/g))]
  const source=codes.length?visible.filter(c=>codes.includes(c.id)):visible
  const names=cx.catalog.areas.filter(a=>text.includes(a.name.replace(/([东西南北]侧|样区)$/,'')))
  const months=Array.from(text.matchAll(/(\d{4})[-年.](\d{1,2})月?/g),m=>m[1]+'-'+m[2].padStart(2,'0'))
  const period=months.join(' 至 ')
  const negated=/不|未|无法|没有|并非|否认|非|无|没|从未|尚欠|欠缺|毫无/.test(text)
  const qualifier=text.match(/可能|多数|完全|持续|全部|仍在|疑似|暂时|首次|仅|约/)?.[0]??''
  const subject=codes.join('、')||names.map(a=>a.name).join('、')||text.match(/地块|林地|小班|林格/)?.[0]||''
  const {quantity,unit}=count(text)
  const understanding=legacyUnderstanding(text,kind,codes,quantity,negated)
  const base={...part,...emptyRuling,kind,subject,period,quantity,unit,negated,qualifier,understanding}
  const answer=(verdict:Verdict,issue:string,suggestion:string,cells=source):ClaimRow=>{
    const refs=evidence(cx,cells,kind)
    if(!refs.length)return {...base,verdict:'证据不足',gaps:[issue||'当前选择没有可定位依据。'],suggestion:'',refs}
    return {...base,verdict,gaps:issue?[issue]:[],suggestion,refs}
  }
  if(outside||codes.length&&source.length!==codes.length||names.some(a=>a.area!==spec.area)||
      months.some(m=>m<event.start||m>event.end)&&!codes.length||text.includes(spec.index==='NDVI'?'EVI':'NDVI')){
    return {...base,verdict:'范围不明',gaps:['对象、月份或指标与锁定试验不符。请核对样区和格号后重审。'],refs:[],suggestion:''}
  }
  const steps=[...text.matchAll(/第\s*(\d+)\s*期/g)]
  const step=steps.length===1?Number(steps[0][1]):null
  // Only the first confirmation has a verified step. Overall event outcomes
  // and gaps are not observations tied to a particular follow-up period.
  if(/第.*期/.test(text)&&(kind!=='rebound'||step===null||step<1||!info.frames.some(f=>f.phase==='after'&&f.step===step))){
    return {...base,verdict:'范围不明',gaps:['该期次不在随访窗口内，或不能用于这类断言。请核对期次和判据。'],refs:[],suggestion:''}
  }
  const confirmed=source.filter(c=>c.status==='confirmed')
  const unknown=source.filter(c=>c.status==='unknown')
  const first=confirmed.length+' 格首次达到预设绿度回升线。'
  const missing=unknown.length+' 格因随访缺测暂无法判定。'
  const scope=info.name+' '+event.start+' 至 '+event.end+' 偏干事件中，'+totals.judged+' 个可判林格里有 '+visible.length+' 格持续降绿。'
  const prefix=codes.length?codes.join('、')+' 中有 ':''
  switch(kind){
    case 'causal':return answer('证据不足','历史观测仅显示同期变化。当前试验未提供独立因果对照和现场灾损认定。','建议补查同期影像，并核对首次回升后的变化。')
    case 'extent':return answer('范围不明','“多数”的分母是什么？地块范围如何对应林格？请定义事件前水平及参照期。',scope)
    case 'unit':return answer('范围不明','遥感林格未对应经营小班，缺少地块边界和受灾认定。',scope)
    case 'complete':{
      const reversed=confirmed.some(c=>info.frames.some((_,i)=>reversal(cx,c,i)))
      return answer(reversed?'矛盾':'证据不足','连续两期达线仅支持首次回升。'+(reversed?'有林格随后再次低于回升线。':'无法确认持续或完全恢复。'),prefix+first,confirmed.length?confirmed:source)
    }
    case 'degrading':return answer('证据不足','随访缺口无法证明未恢复或持续退化。请核查每期有效子格及质量。',unknown.length?prefix+missing:'',unknown.length?unknown:source)
    case 'other':return answer('证据不足','未识别出可核对的断言，请人工核对主语、时段与判据。','')
  }
  const expected=kind==='rebound'?confirmed.length:kind==='gap'?unknown.length:kind==='scope'&&/可判/.test(text)?totals.judged:kind==='scope'&&/纳入/.test(text)?totals.included:source.length
  const cells=kind==='rebound'?confirmed:kind==='gap'?unknown:source
  const suggestion=kind==='rebound'?prefix+first:kind==='gap'?prefix+missing:scope
  const issue=(message:string)=>answer('矛盾',message,suggestion,cells.length?cells:source)
  if(quantity!==null&&quantity!==expected)return issue('原文写 '+quantity+' '+unit+'，锁定范围对应 '+expected+' 格。')
  if(codes.length&&expected!==codes.length)return issue('所指林格的状态与该断言不符。')
  if(step!==null&&confirmed.some(c=>c.confirm!==step))return issue('所指林格的首次达线期次不符。')
  const threshold=text.match(/[−-]\s*\d+\.\d+/)?.[0]
  if(threshold&&/线|阈值/.test(text)&&Number(threshold.slice(1))!==(kind==='decline'?spec.drop:spec.tolerance))return issue('原文阈值与本次试验不一致。')
  // Only assert support for amounts, subjects and predicates we checked.
  // Free-form qualifiers, further figures and unknown places stay with a human.
  const residual=text.replaceAll(info.name,'').replaceAll(spec.index,'').replace(/\s|R\d+C\d+|第\d+期/gi,'')
    .replace(/^(?:其中|本次复核|本次|共|共计|另有|有|纳入|全事件纳入)?(?:\d+|[零一二两三四五六七八九十百]+)(?:个?林?格)?/,'')
    .replace(/^(?:已|于|在|随访|的|为|可判林格中有)/,'')
  const supported={
    rebound:/^(?:首次|已确认|确认)?(?:达到(?:预设)?(?:绿度)?回升线|达线|回升)$|^首达$/,
    gap:/^(?:因)?(?:随访)?缺测(?:暂无法判定|未定|暂时未定)$|^未定$/,
    decline:/^持续(?:降绿|下降)$/,
    scope:/^(?:可判|个可判林格|可判林格|纳入|林格)?$/,
  }
  if(negated&&kind!=='gap'||local==='other'||!codes.length&&quantity===null||!supported[kind].test(residual)){
    return answer('范围不明','请人工核对数量、分母、限定语及否定关系。',suggestion)
  }
  return answer('支持','',suggestion,cells)
}

function normalizeNaturalCounts(text:string){
  return normalizeCounts(text)
    .replace(/百分之百/g,'100%')
    .replace(/[零一二两三四五六七八九十百]+(?=(?:个|格|处|片|块|期))/g,s=>{
      const v=chineseNumber(s)
      return Number.isFinite(v)?String(v):s
    })
}

type SentenceContext={cells:string[];hasMoreInSentence:boolean}
type ParsedClause={
  understanding:StructuredClaim
  prefixError?:string
  specialVerdict?:{verdict:Verdict;gap:string;suggestion:string;kind:ClaimKind;external?:EvidenceText[];frame?:number}
  exactPredicate?:string
  gapPeriods?:number[]
  exactValueDelta?:number
}

function mapKind(claim:StructuredClaimType):ClaimKind{
  switch(claim){
    case 'first_reach':case 'relapse':case 'boundary_caution':return 'rebound'
    case 'gap':return 'gap'
    case 'decline':return 'decline'
    case 'scope_included':case 'scope_judged':return 'scope'
    case 'complete_recovery':case 'stable_after_reach':case 'full_rate':return 'complete'
    case 'degrading':return 'degrading'
    case 'causal':return 'causal'
    case 'extent_overclaim':return 'extent'
    case 'unit_overclaim':return 'unit'
    default:return 'other'
  }
}

export function parseClaimClause(
  cx:Context,
  part:ReturnType<typeof splitDraft>[number],
  sentenceContext:SentenceContext,
  outside:boolean,
  hint?:ClaimKind,
  extracted?:StructuredClaim,
  override?:Partial<StructuredClaim>,
  current=true
):ParsedClause{
  const {info,visible}=cx,{spec,frames}=info
  const rawCodes=[...new Set(part.text.toUpperCase().match(/R\d+C\d+/g)??[])]
  const hasBatchScopeWord=/\d|[零一二两三四五六七八九十百]|格|全|批|所有|剩余|剩下|其他|林子|地块|小班/.test(part.text.replace(/第\s*(?:\d+|[零一二两三四五六七八九十百]+)\s*期/g,''))
  const codes=rawCodes.length?rawCodes:(!hasBatchScopeWord&&sentenceContext.cells.length?sentenceContext.cells:[])
  const source=codes.length?visible.filter(c=>codes.includes(c.id)):visible
  const invalidChinese=[...part.text.matchAll(/([零一二两三四五六七八九十百]+)\s*(?=个?林?格|处|期|个)/g)].some(m=>!Number.isFinite(chineseNumber(m[1])))
  const foreignArea=outside||cx.catalog.areas.some(a=>a.area!==spec.area&&part.text.includes(a.name.replace(/([东西南北]侧|样区)$/,'')))
  const badCells=rawCodes.length!==0&&visible.filter(c=>rawCodes.includes(c.id)).length!==rawCodes.length
  const wrongIndex=part.text.includes(spec.index==='NDVI'?'EVI':'NDVI')
  const months=Array.from(part.text.matchAll(/(\d{4})[-年.](\d{1,2})月?/g),m=>m[1]+'-'+m[2].padStart(2,'0'))
  const wrongMonth=months.some(m=>m<info.event.start||m>info.event.end)&&!rawCodes.length
  const normalized=normalizeNaturalCounts(part.text)
  const steps=[...normalized.matchAll(/第(\d+)期/g)]
  const period=steps.length===1?Number(steps[0][1]):null
  const multipleSteps=steps.length>1
  const outOfWindow=period!==null&&frames.findIndex(f=>f.phase==='after'&&f.step===period)<0
  const cumulative=/累计/.test(normalized)

  // Check special domain traps before anything else.
  if(invalidChinese){
    return {
      understanding:{quote:part.text,scope:'unknown_scope',cells:codes,count:null,claim:'other',negated:false,period:null,source:'rule'},
      specialVerdict:{verdict:'范围不明',gap:'中文数量或期次写法不明确，请核对原文。',suggestion:'',kind:'other'}
    }
  }
  if(current&&multipleSteps&&!foreignArea&&!badCells&&rawCodes.length===1&&
    /^R\d+C\d+(?:的)?第\d+期(?:(?:和|及|、|与)第\d+期)+(?:均|都)?(?:缺测|影像缺失)$/i.test(normalized)){
    const periods=steps.map(m=>Number(m[1]))
    if(new Set(periods).size===periods.length&&periods.every(n=>frames.some(f=>f.phase==='after'&&f.step===n))){
      return {understanding:{quote:part.text,scope:'cell',cells:rawCodes,count:null,claim:'gap',negated:false,period:null,source:'rule'},gapPeriods:periods}
    }
  }
  if(foreignArea||badCells||wrongIndex||wrongMonth||multipleSteps||outOfWindow){
    return {
      understanding:{quote:part.text,scope:'unknown_scope',cells:codes,count:null,claim:'other',negated:false,period,source:'rule'},
      specialVerdict:{verdict:'范围不明',gap:outOfWindow?'该期次不在当前随访窗口内。':'对象、月份、期次或指标与锁定试验不符。请核对样区和格号后重审。',suggestion:'',kind:'other'}
    }
  }
  if(/独立干旱|两场.*干旱/.test(normalized)){
    return {
      understanding:{quote:part.text,scope:codes.length?'cell':'declined_batch',cells:codes,count:null,claim:'causal',negated:false,period,source:'rule'},
      specialVerdict:{verdict:'矛盾',gap:'所指林格共用同一降水栅格，不能视为相互独立的两次干旱事件。',suggestion:'各林格共用同一雨量格，不能据此比较不同降雨事件。',kind:'causal'}
    }
  }
  if(/绿度.*均为\s*0|均为\s*0/.test(normalized)){
    return {
      understanding:{quote:part.text,scope:'declined_batch',cells:codes,count:null,claim:'other',negated:false,period,source:'rule'},
      specialVerdict:{verdict:'矛盾',gap:'缺测读数保留为空，不能把缺测或有效读数写作 0。',suggestion:'第 4 期缺测格应写为“随访缺测”，不按 0 计算。',kind:'other'}
    }
  }
  const prior=priorEvidence(info)
  if(prior.length&&/亮带/.test(normalized)){
    const supported=normalized==='R16C10北部在本次偏干前已有亮带迹象'
    if(supported||/新出现|新造成/.test(normalized)){
      return {
        understanding:{quote:part.text,scope:'cell',cells:['R16C10'],count:null,claim:'causal',negated:false,period:null,source:'rule'},
        specialVerdict:{
          verdict:supported?'支持':'矛盾',
          gap:supported?'':'2021-03-28 影像已有线索，早于 2021-11 偏干；两种共同掩膜不能混用，原因仍未定。',
          suggestion:'R16C10 北部在本次偏干前已有亮带迹象。现有影像不足以认定原因或损失。',
          kind:'causal',external:prior
        }
      }
    }
  }

  let body=current?normalized.replace(/^这次复核/,'本次复核')
    .replace(/^持续(?:下降|降绿)的?(\d+)(?:个?林?格)(?:里|中)(?:共)?有?/,'本次复核的$1格中')
    .replace(/(?:曾)?到达(?:过)?回升线/g,'达到回升线'):normalized
  if(body.startsWith(info.name))body=body.slice(info.name.length).replace(/^共有|^有/,'')
  // Strip natural scope prefix and verify its denominator if present.
  let prefixError:string|undefined
  let scope:StructuredScope=codes.length?'cell':'declined_batch'
  const eventPrefix=current&&body.match(/^(?:全事件|本次事件)(?:纳入)?(\d+)(?:个?林?格)(?:中|里)(?:共)?有?(?=\d+(?:个?林?格|个)?可判)/)
  if(eventPrefix){
    if(Number(eventPrefix[1])!==info.totals.included)prefixError='全事件纳入总数不符，实际纳入 '+info.totals.included+' 格。'
    body=body.slice(eventPrefix[0].length)
  }
  const declinedPrefix=body.match(/^(?:本次复核|其中|锁定|本次)?(?:的)?(\d+)(?:个?林?格|个)?(?:持续(?:降绿|下降))(?:的)?(?:林格|林子|格子)?(?:里|中)(?:有)?/)
    ??body.match(/^(?:本次复核|锁定)(?:的)?(\d+)(?:个?林?格|个)(?:林子|格子)?(?:里|中)(?:有)?/)
  const judgedPrefix=body.match(/^(\d+)(?:个?林?格|个)?可判(?:的)?(?:林格|林子|格子)?(?:里|中)(?:有)?/)
  if(declinedPrefix&&body.length>declinedPrefix[0].length){
    if(Number(declinedPrefix[1])!==visible.length){
      prefixError='分母与锁定范围不符，本次持续下降为 '+visible.length+' 格。'
    }
    scope='declined_batch'
    body=body.slice(declinedPrefix[0].length)
  }else if(judgedPrefix&&body.length>judgedPrefix[0].length){
    if(Number(judgedPrefix[1])!==info.totals.judged){
      prefixError='可判分母与锁定范围不符，全事件可判为 '+info.totals.judged+' 格。'
    }
    scope='declined_batch'
    body=body.slice(judgedPrefix[0].length)
  }

  const threshold=part.text.match(/[−-]\s*\d+\.\d+/)?.[0]
  if(threshold&&/线|阈值/.test(part.text)&&Number(threshold.slice(1))!==(/持续/.test(part.text)?spec.drop:spec.tolerance)){
    return {
      understanding:{quote:part.text,scope,cells:codes,count:null,claim:'first_reach',negated:false,period,source:'rule'},
      specialVerdict:{verdict:'矛盾',gap:'原文阈值与本次试验不一致（主试验下降线 −'+spec.drop+'、回升线 −'+spec.tolerance+'）。',suggestion:'连续两期 ≥ −'+spec.tolerance+' 为首次达线。',kind:'rebound'}
    }
  }

  // Exact deviation & single-cell relapse shortcuts
  const withoutCell=body.replace(/^(?:R\d+C\d+)(?:、R\d+C\d+)*(?:中有|有|的)?/i,'').replace(/^第\d+期/,'')
  const exactValue=withoutCell.match(/^(?:同季)?偏差(?:为)?([−-]?\d+\.\d+)$/)
  if(exactValue&&period!==null&&codes.length){
    return {
      understanding:{quote:part.text,scope:'cell',cells:codes,count:null,claim:'first_reach',negated:false,period,source:'rule'},
      exactValueDelta:Number(exactValue[1].replace('−','-'))
    }
  }

  // Extract count
  const countMatches=[...body.replace(/第\d+期/g,'').matchAll(/(\d+)\s*(?:个?(?:林?格|林子|格子|处|地块|小班|片|块)|个(?!月|年))/g)]
  let parsedCount=countMatches.length===1?Number(countMatches[0][1]):null
  if(parsedCount===null){
    const bareCount=body.replace(/第\d+期/g,'').match(/^(\d+)(?=(?:后来|已|均|出现|可判|纳入|首次|达|回升|缺测|未定))/)
    if(bareCount)parsedCount=Number(bareCount[1])
  }

  // Percentage trap (unless handled as full_rate below)
  const pctMatch=normalized.match(/(\d+(?:\.\d+)?)%/)
  if(pctMatch&&!/恢复率|回升率|100%/.test(normalized)){
    return {
      understanding:{quote:part.text,scope:'unknown_scope',cells:codes,count:parsedCount,claim:'extent_overclaim',negated:false,period,source:'rule'},
      specialVerdict:{verdict:'范围不明',gap:'原文使用百分比 '+pctMatch[0]+'，请核对分母和是否包含缺测格。',suggestion:'',kind:'extent'}
    }
  }

  // Classify natural claim type deterministically
  let claim:StructuredClaimType='other'
  let negated=/未曾|并未|并没有|没有|并非|不是|无(?!法|论)|没(?!法|有确定)/.test(body)
  let exactPredicate:string|undefined
  const isContextPrefix=sentenceContext.hasMoreInSentence&&/^(?:\d+个?)?持续(?:降绿|下降)(?:的)?(?:林格|林子|格子)(?:里|中)?$/.test(body)
  const isBoundaryCaution=/(?:达线|回升).*(?:不代表|不等于|不能证明|不等同于|不能说明|不能认定为?).*(?:完全|已经|生态)?恢复|(?:缺测|缺数据|影像缺失).*(?:不能|无法|不代表|不等于|没法).*(?:判为|证明|认定)?(?:持续)?(?:退化|恶化|越来越糟)|^(?:但|且|并|仍)?(?:不代表|不能认定为?|不能说明|不能证明|不等于|不等同于|并非|尚未)(?:已经|已)?(?:完全|彻底|全面|生态)恢复(?:如初|正常)?$|^(?:历史观测仅显示同期变化|当前试验未提供独立因果对照和现场灾损认定|现有影像不足以认定原因或损失|建议补查同期影像|并核对首次回升后的变化)$/.test(normalized)
  const isUncertaintyGap=!negated&&(/(?:影像缺失|缺测|缺数据).*(?:无法确定|不能确定|没法下结论|无法判断|暂无法判定|未定|暂未定)|^(?:还有)?(?:\d+个?(?:林格|林子|格子)?)?(?:因)?(?:随访)?(?:影像缺失|缺测)(?:没法下结论|无法确定是否回升|暂无法判定|未定|暂时未定)$/.test(body))

  if(isContextPrefix){
    claim='decline';scope='context_prefix';negated=false
  }else if(isBoundaryCaution){
    claim='boundary_caution';scope=codes.length?'cell':'declined_batch';negated=false
  }else if(isUncertaintyGap){
    claim='gap';scope=codes.length?'cell':'declined_batch'
  }else if(/(?:恢复率|回升率).*(?:100%|百分百)|(?:100%|百分百).*(?:恢复|回升|达线)/.test(normalized)){
    claim='full_rate'
  }else if(/导致|造成|引发|归因|所致|致使|因为|使得|证明|致灾|源于|引起|因果|系由|诱发|致林|缘于|归咎|是.*原因|的结果|不可逆的破坏|永久林损/.test(normalized)){
    claim='causal'
  }else if(/大部|多数|过半|多半|绝大|大多数|全流域|整个流域|全部|均已|所有|普遍|全区|全县|事件前水平|旱前状态|缓过来|错配地区/.test(normalized)){
    claim='extent_overclaim'
  }else if(/受灾|成灾|地块|小班|林损|损毁|灾损/.test(normalized)){
    claim='unit_overclaim'
  }else if(/(?:一直|始终|此后).*(?:保持)?稳定|没有再掉|再未低于/.test(normalized)){
    claim='stable_after_reach'
  }else if(/完全恢复|已经长回来|长回来|彻底恢复|恢复如初|恢复正常|持续回升|持续恢复|稳定回升|已恢复|痊愈|复原|全面恢复|恢复了/.test(normalized)){
    claim='complete_recovery'
  }else if(/(?:仍在|持续|继续)(?:退化|恶化)|越来越糟|认为没有恢复|没(?:有)?恢复|尚未恢复|未能恢复/.test(normalized)){
    claim='degrading'
  }else{
    if(/再次低于|再低于|跌破|又掉下去|掉下去|回落/.test(withoutCell)){
      claim='relapse'
    }else if(/首次达线|首次达到|首达|达线|达到过?(?:预设)?(?:绿度)?回升线|回到了?回升线(?:以上)?|首次回升|确认回升/.test(withoutCell)){
      claim='first_reach'
    }else if(/缺测|未定|缺数据|影像缺失|无法确定是否回升|没法下结论/.test(withoutCell)){
      claim='gap'
    }else if(/持续降绿|持续下降|持续走低/.test(withoutCell)){
      claim='decline'
    }else if(/可判|可以判断/.test(withoutCell)){
      claim='scope_judged';scope='event_judged'
    }else if(/纳入/.test(withoutCell)){
      claim='scope_included';scope='event_included'
    }else{
      const statusMatch=withoutCell.match(/(地类或质量变化|完整随访未达|再次偏干|观测窗截尾)/)
      if(statusMatch){
        exactPredicate=statusMatch[1]
        claim='scope_included'
      }
    }
  }

  // Model extraction may refine claim/count/period/scope ONLY when deterministic rule returned 'other'
  // or when surfacing an additional risk (never turning an overclaim/causal/negated clause into safe).
  let sourceTag:StructuredClaim['source']='rule'
  if(extracted&&!negated){
    const safeToRefine=claim==='other'||['causal','complete_recovery','degrading','extent_overclaim','unit_overclaim','stable_after_reach','full_rate'].includes(extracted.claim)
    if(safeToRefine){
      claim=extracted.claim
      if(extracted.count!==null)parsedCount=extracted.count
      if(extracted.scope!=='unknown_scope')scope=extracted.scope
      if(extracted.negated)negated=true
      sourceTag='model'
    }
  }
  if(hint&&claim==='other'){
    const mapHint:Record<ClaimKind,StructuredClaimType>={
      causal:'causal',extent:'extent_overclaim',unit:'unit_overclaim',complete:'complete_recovery',
      degrading:'degrading',rebound:'first_reach',gap:'gap',decline:'decline',scope:'scope_judged',other:'other'
    }
    claim=mapHint[hint]
  }
  if(override){
    if(override.claim&&structuredClaims.includes(override.claim))claim=override.claim
    if(override.scope&&structuredScopes.includes(override.scope))scope=override.scope
    if(override.count!==undefined)parsedCount=override.count
    if(override.negated!==undefined)negated=override.negated
    sourceTag='human'
  }
  const finalPeriod=override?.period!==undefined?override.period:period
  return {
    understanding:{
      quote:part.text,scope,cells:codes,count:parsedCount,claim,negated,period:finalPeriod,
      ...(cumulative?{cumulative}:{}),source:sourceTag
    },
    prefixError,exactPredicate
  }
}

export function evaluateStructuredClaim(
  cx:Context,
  part:ReturnType<typeof splitDraft>[number],
  parsed:ParsedClause,
  previous=false
):ClaimRow{
  const {info,visible}=cx,{spec,frames,event,totals}=info
  const u=parsed.understanding
  const kind=mapKind(u.claim)
  const codes=u.cells
  const source=codes.length?visible.filter(c=>codes.includes(c.id)):visible
  const confirmed=source.filter(c=>c.status==='confirmed')
  const unknown=source.filter(c=>c.status==='unknown')
  const firstText=confirmed.length+' 格首次达到预设绿度回升线。'
  const missingText=unknown.length+' 格因随访缺测暂无法判定。'
  const scopeText=info.name+' '+event.start+' 至 '+event.end+' 偏干事件中，'+totals.judged+' 个可判林格里有 '+visible.length+' 格持续降绿。'
  const base:Omit<ClaimRow,'verdict'|'gaps'|'suggestion'|'refs'>={
    ...part,...emptyRuling,kind,
    subject:codes.join('、')||(u.scope==='event_judged'||u.scope==='event_included'?'全事件':'林格'),
    period:u.period!==null?'第 '+u.period+' 期':'',
    quantity:u.count,unit:u.count===null?'':'格',negated:u.negated,qualifier:'',
    understanding:u
  }
  const makeRow=(verdict:Verdict,issue:string,suggestion:string,cells=source,frame?:number,external?:EvidenceText[]):ClaimRow=>{
    const refs=frame===undefined?evidence(cx,cells.length?cells:source,kind):source.map(c=>({
      id:[info.runId,c.id,frames[frame].start,c.delta[frame]===null?'validity':'delta'].join('/'),
      cell:c.id,frame,value:c.delta[frame]??c.validity[frame],valid:c.validity[frame],
    }))
    if(!refs.length)return {...base,verdict:'证据不足',gaps:[issue||'当前选择没有可定位依据。'],suggestion:'',refs,...(external?{external}:{})}
    return {...base,verdict,gaps:issue?[issue]:[],suggestion,refs,...(external?{external}:{})}
  }
  if(parsed.specialVerdict){
    const s=parsed.specialVerdict
    if(s.verdict==='范围不明')return {...base,kind:s.kind,verdict:'范围不明',gaps:[s.gap],suggestion:s.suggestion,refs:[],...(s.external?{external:s.external}:{})}
    return makeRow(s.verdict,s.gap,s.suggestion,source,s.frame,s.external)
  }
  if(parsed.prefixError)return makeRow('矛盾',parsed.prefixError,visible.length+' 格持续降绿')
  if(parsed.gapPeriods){
    const framesToCheck=parsed.gapPeriods.map(n=>frames.findIndex(f=>f.phase==='after'&&f.step===n))
    const target=source[0]
    const measured=framesToCheck.filter(idx=>target.delta[idx]!==null)
    const row=makeRow(measured.length?'矛盾':'支持',measured.length?'第 '+measured.map(i=>frames[i].step).join('、')+' 期有观测值。':'',
      measured.length?'请逐期核对有效观测。':part.text,source,framesToCheck[0])
    row.period='第 '+parsed.gapPeriods.join('、')+' 期'
    row.refs=framesToCheck.flatMap(i=>makeRow('支持','','',source,i).refs)
    return row
  }
  const step=u.period
  const frameIndex=step===null?-1:frames.findIndex(f=>f.phase==='after'&&f.step===step)
  if(step!==null&&frameIndex<0)return {...base,verdict:'范围不明',gaps:['该期次不在当前随访窗口内。'],suggestion:'',refs:[]}

  if(parsed.exactValueDelta!==undefined&&step!==null&&codes.length){
    const ok=source.every(c=>c.delta[frameIndex]===parsed.exactValueDelta)
    return makeRow(ok?'支持':'矛盾',ok?'':'本期同季偏差与档案读数不符。',part.text,source,frameIndex)
  }
  if(u.negated){
    return makeRow('范围不明','检测到否定表述，请人工核对数量、分母及否定关系。',firstText)
  }
  if(u.claim==='boundary_caution'){
    if(u.count!==null&&u.count!==confirmed.length)return makeRow('矛盾','首达数量与锁定范围不符，应为 '+confirmed.length+' 格。',firstText)
    return makeRow('支持','',part.text)
  }
  if(u.claim==='causal'){
    return makeRow('证据不足','历史观测仅显示同期变化，当前试验未提供独立因果对照、归因检验和现场灾损认定。','建议补查同期影像，并核对首次回升后的变化。')
  }
  if(u.claim==='unit_overclaim'){
    return makeRow('范围不明','遥感林格未对应经营小班，缺少地块边界和受灾认定。',scopeText)
  }
  if(u.claim==='full_rate'){
    if(!previous){
      const later=confirmed.some(c=>frames.some((_,i)=>reversal(cx,c,i)))
      return makeRow(confirmed.length<source.length||later?'矛盾':'证据不足',
        source.length+' 格持续降绿，其中 '+outcomeText(source)+(later?'，有林格首达后再次回落':'')+'。首次达线无法证明完全恢复。',
        source.length+' 格持续降绿，其中 '+outcomeText(source)+'。')
    }
    return makeRow('矛盾','9 格持续降绿中仅 '+confirmed.length+' 格首次达线（且其中有回落）、'+unknown.length+' 格随访缺测未定，并非 100% 恢复，且达线不代表恢复。',firstText+' '+missingText)
  }
  if(u.claim==='extent_overclaim'){
    const hasAbsolute=/全部|旱前状态/.test(part.text)
    if(hasAbsolute&&!previous){
      const later=confirmed.some(c=>frames.some((_,i)=>reversal(cx,c,i)))
      return makeRow(confirmed.length<source.length||later?'矛盾':'证据不足',
        '当前 '+outcomeText(source)+(later?'，有林格首达后再次低于回升线':'')+'。无法认定全部回到旱前状态。',scopeText)
    }
    return makeRow(hasAbsolute?'矛盾':'范围不明',
      hasAbsolute?'当前仅 '+confirmed.length+'/'+visible.length+' 格曾达线（且存在首达后回落）、'+unknown.length+' 格缺测未定，并非全部回到旱前状态。':'“多数/大部/全流域”的分母是什么？地块范围如何对应林格？请定义事件前水平及参照期。',
      scopeText)
  }
  if(u.claim==='stable_after_reach'){
    const reversedCells=source.filter(c=>frames.some((_,i)=>reversal(cx,c,i)))
    const hasReversed=reversedCells.length>0
    if(!previous&&codes.length===1&&hasReversed){
      const cell=reversedCells[0]
      const i=frames.findIndex((_,i)=>reversal(cx,cell,i))
      const statement=cell.id+' 第 '+cell.confirm+' 期首次达线，'+cell.id+' 第 '+frames[i].step+' 期再次低于回升线。'
      return makeRow('矛盾',statement+'该期同季偏差为 '+cell.delta[i]+'。',statement,source,i)
    }
    return makeRow(hasReversed?'矛盾':'证据不足',
      hasReversed?(reversedCells.map(c=>c.id).join('、')+' 在首次达线后随访期再次低于回升线，并非一直保持稳定。'):'随访有限且含缺测，不能断言此后一直保持稳定。',
      firstText,confirmed.length?confirmed:source)
  }
  if(u.claim==='complete_recovery'){
    const reversed=confirmed.some(c=>info.frames.some((_,i)=>reversal(cx,c,i)))
    return makeRow(reversed?'矛盾':'证据不足',
      '连续两期达线仅支持首次回到回升线，'+(reversed?'且有林格随后再次低于回升线，':'')+'不能说明植被已经长回来或完全恢复。',
      codes.length?codes.join('、')+' 中有 '+firstText:firstText,confirmed.length?confirmed:source)
  }
  if(u.claim==='degrading'){
    return makeRow('证据不足','随访影像缺失或未达线不能认定为没有恢复或持续恶化，请核查每期有效子格及质量。',unknown.length?missingText:'',unknown.length?unknown:source)
  }
  if(u.claim==='relapse'){
    if(step!==null&&codes.length){
      const ok=source.every(c=>c.delta[frameIndex]!==null&&c.delta[frameIndex]!<-spec.tolerance&&c.confirm!==null&&c.confirm<step)
      return makeRow(ok?'支持':'矛盾',ok?'':'该期没有符合所述首达后回落的记录。',part.text,source,frameIndex)
    }
    const ok=codes.length>0&&source.every(c=>frames.some((_,i)=>reversal(cx,c,i)))
    return makeRow(ok?'支持':'矛盾',ok?'':'该林格没有首达后再次低于回升线的有效记录。',part.text,source)
  }
  if(parsed.exactPredicate){
    const status=({'地类或质量变化':'cover','完整随访未达':'censored','再次偏干':'recurrent','观测窗截尾':'truncated'} as const)[parsed.exactPredicate as '地类或质量变化']
    const cells=source.filter(c=>c.status===status)
    const ok=u.count===null?cells.length===codes.length&&codes.length>0:u.count===cells.length
    return makeRow(ok?'支持':'矛盾',ok?'':'数量或对象不符；对应 '+cells.length+' 格'+parsed.exactPredicate+'。',ok?part.text:cells.length+' 格'+parsed.exactPredicate,cells)
  }
  if(u.claim==='first_reach'){
    const cumulative=!!u.cumulative
    const cells=source.filter(c=>c.confirm!==null&&(step===null||(cumulative?c.confirm<=step:c.confirm===step)))
    if(u.count===null&&!codes.length)return makeRow('范围不明','请说明首次达线的林格数量或具体格号。',firstText)
    const ok=u.count===null?cells.length===codes.length:u.count===cells.length
    const label=step===null?'':'第 '+step+' 期'+(cumulative?'累计':'新增')+' '
    const suggested=label+cells.length+' 格首次达线'
    return makeRow(ok?'支持':'矛盾',ok?'':'对象、数量或新增/累计口径不符；对应 '+suggested+'。',ok?part.text:suggested,cells,step===null?undefined:frameIndex)
  }
  if(u.claim==='gap'){
    if(step!==null&&!/缺测|影像缺失/.test(part.text))return {...base,verdict:'范围不明',gaps:['“未定”是对完整随访的整体结论，不能绑定到单个期次；若指单期请使用“缺测”。'],suggestion:'',refs:[]}
    const cells=step===null?unknown:source.filter(c=>c.delta[frameIndex]===null)
    if(u.count===null&&!codes.length){
      if(/目前无法确定是否回升|缺测.*无法确定|缺测.*没法下结论/.test(part.text)&&unknown.length>0){
        return makeRow('支持','',missingText,unknown)
      }
      return makeRow('范围不明','请说明缺测未定的林格数量或具体格号。',missingText)
    }
    const ok=u.count===null?cells.length===codes.length:u.count===cells.length
    const suggested=(step===null?'':'第 '+step+' 期')+cells.length+' 格缺测未定'
    return makeRow(ok?'支持':'矛盾',ok?'':'数量或对象不符；对应 '+suggested+'。',ok?part.text:suggested,cells,step===null?undefined:frameIndex)
  }
  if(u.claim==='decline'){
    if(step!==null)return makeRow('范围不明','持续下降应在事件期内判定，不能绑定到单个随访期次。',visible.length+' 格持续下降')
    const cells=source.filter(c=>c.decline!==null)
    if(u.count===null&&!codes.length)return makeRow('范围不明','请说明持续下降的林格数量或具体格号。',visible.length+' 格持续下降')
    const ok=u.count===null?cells.length===codes.length:u.count===cells.length
    return makeRow(ok?'支持':'矛盾',ok?'':'数量或对象不符；锁定范围共 '+cells.length+' 格持续下降。',ok?part.text:cells.length+' 格持续下降',cells)
  }
  if(u.claim==='scope_judged'){
    if(step!==null||u.count===null)return makeRow('范围不明','请明确给出可判林格总数。',totals.judged+' 格可判')
    const ok=u.count===totals.judged
    return makeRow(ok?'支持':'矛盾',ok?'':'数量与锁定范围不符，全事件共有 '+totals.judged+' 个可判林格。',ok?part.text:totals.judged+' 格可判')
  }
  if(u.claim==='scope_included'){
    if(step!==null||u.count===null)return makeRow('范围不明','请明确给出纳入林格总数。',totals.included+' 格纳入')
    const ok=u.count===totals.included
    return makeRow(ok?'支持':'矛盾',ok?'':'数量与锁定范围不符，全事件共纳入 '+totals.included+' 个林格。',ok?part.text:totals.included+' 格纳入')
  }
  if(normalizeCounts(part.text)===normalizeCounts(info.name+' '+event.start+' 至 '+event.end+' 偏干事件中')){
    return makeRow('支持','',part.text)
  }
  return makeRow('证据不足','未识别出可核对的断言，请人工核对主语、时段与判据。','')
}

function roundHalfAway(value:number,decimals:number){
  const factor=10**decimals
  const sign=value<0?-1:1
  const rounded=(Math.round(Math.abs(value)*factor+1e-12)/factor)*sign
  return (Object.is(rounded,-0)?0:rounded).toFixed(decimals)
}

export type NumericMatchKind='exact'|'rounded'|'over_precision'|'mismatch'|'missing'
export function compareNumericReading(actual:number|null,rawNumberStr:string):{ok:boolean;kind:NumericMatchKind;actualStr:string;decimals:number}{
  const norm=rawNumberStr.replace('−','-').replace(/^\+/,'')
  const decMatch=norm.match(/\.(\d+)$/)
  const decimals=decMatch?decMatch[1].length:0
  if(actual===null)return {ok:false,kind:'missing',actualStr:'缺测',decimals}
  const actualStr=String(actual)
  const actualDec=(actualStr.match(/\.(\d+)$/)?.[1].length)??0
  const parsed=Number(norm)
  if(!Number.isFinite(parsed))return {ok:false,kind:'mismatch',actualStr,decimals}
  if(parsed===actual)return {ok:true,kind:'exact',actualStr,decimals}
  if(decimals>=2&&decimals<=actualDec&&roundHalfAway(actual,decimals)===norm){
    return {ok:true,kind:'rounded',actualStr,decimals}
  }
  if(decimals>actualDec)return {ok:false,kind:'over_precision',actualStr,decimals}
  return {ok:false,kind:'mismatch',actualStr,decimals}
}

const lakeReasons:Record<LakeRisk,[StructuredClaimType,string]>={
  quality:['unit_overclaim','表层水华不能判定国考水质。请核对同一断面、同一月份的实测月报。'],
  continuity:['stable_after_reach','首次消退不保证持续好转。请查首达后的反弹和缺测记录。'],
  missing:['gap','缺测须保留空值。不能把云遮格计作零水华或未检出。'],
  scope:['extent_overclaim','局部岸带、河段或断面不能代表全湖。请限定对象和有效分母。'],
  cause:['causal','同期观测缺少独立对照，不能作单一工程归因。'],
}
type Fragment=ReturnType<typeof splitDraft>[number]
type LakeSentenceContext={
  cells:string[]
  cellsAmbiguous?:boolean
  ym:string|null
  year:string|null
  yearAmbiguous?:boolean
  metric:'FAI'|'NDVI'|'MNDWI'|null
  metricAmbiguous?:boolean
  comparisonYears?:[number,number]|null
  period:number|null
  frame:number
}
function isPureHandbookContextPrefix(clause:string){
  const t=clause.trim()
  return /^(?:生态环境部)?\d{4}年\d{1,2}月(?:月报(?:显示|称|载明|指出)?|公开月报)?$/.test(t)||
    /^(?:其中|此外|同时|另外|2026年\d{1,2}月(?:签发(?:预警)?时)?|2023年|按当前资料)$/.test(t)
}
function isPureLakeContextPrefix(clause:string,sentencePartsCount:number,partIdx:number){
  if(sentencePartsCount<=1||partIdx>=sentencePartsCount-1)return false
  const t=clause.normalize('NFKC').replace(/\s+/g,'')
  if(!t)return false
  if(/(?:优|良|污染|达标|水华|蓝藻|绿斑|消退|消失|反弹|缺测|达线|首达|有效|成效|见效|显效|归因|归功|改善|好转|恢复|根治|FAI|NDVI|MNDWI|=)/i.test(t))return false
  const stripped=t
    .replace(/^(?:其中|此外|同时|另外|截至|按|据|在|于)/,'')
    .replace(/^(?:(?:限定|限制)(?:为|在)?)?同格同月(?:的)?共同样本(?:中|内|下|后)?/,'')
    .replace(/^(?:生态环境部)?(?:\d{4}[-年./]\d{1,2}月?|\d{4}年)(?:月报(?:显示|称|载明|指出)?|公开月报)?/,'')
    .replace(/^第\d+期/,'')
    .replace(/^(?:R\d{1,2}C\d{1,2}(?:\s*(?:、|和|与|及|以及|,|，)\s*R\d{1,2}C\d{1,2})*)/i,'')
    .replace(/^(?:滇池|草海|外海北岸|外海|全湖)/,'')
    .replace(/^(?:的|中|内|里)/,'')
  return stripped===''
}
function extractLakeCellCodes(raw:string){
  const spaced=raw.normalize('NFKC').replace(/(R\d{2}C\d{2})(?=(?:19|20)\d{2}[-年./])/gi,'$1 ')
  return [...new Set(spaced.toUpperCase().match(/R\d+C\d+/g)??[])]
}
function extractBareMonths(raw:string){
  const stripped=raw.normalize('NFKC')
    .replace(/\d{4}\s*[-年./]\s*\d{1,2}\s*月?/g,' ')
    .replace(/\d+(?:\.\d+)?\s*个\s*月/g,' ')
  return Array.from(stripped.matchAll(/(?:^|[^\d.])(1[0-2]|0?[1-9])\s*月(?!报)/g),m=>m[1].padStart(2,'0'))
}
function stripLakeNumericPrefixes(input:string){
  let body=input.replace(/(R\d{2}C\d{2})(?=(?:19|20)\d{2}[-年./])/gi,'$1 ')
  for(let i=0;i<10;i++){
    const next=body
      .replace(/^(?:[,，、]|的|于|在|中|内|里|其)\s*/,'')
      .replace(/^(?:锁定|归档|本批)?(?:档案|批次)(?:中|内)?的?\s*/,'')
      .replace(/^R\d{1,2}C\d{1,2}(?:\s*(?:、|和|与|及|以及|,|，)\s*R\d{1,2}C\d{1,2})*\s*/i,'')
      .replace(/^\d{4}\s*[-年./]\s*\d{1,2}\s*月?\s*/,'')
      .replace(/^(?:1[0-2]|0?[1-9])\s*月\s*/,'')
      .replace(/^第\s*\d+\s*期\s*/,'')
      .replace(/^[（(][^）)]*[）)]\s*/,'')
      .replace(/^(?:滇池|草海|外海北岸|外海|全湖)\s*/,'')
    if(next===body)break
    body=next
  }
  return body.replace(/\s+/g,'')
}
function lakeClaim(cx:Context,part:Fragment,sentenceCtx:LakeSentenceContext,sentenceText='',partIdx=0,sentencePartsCount=1,handbookHit?:HandbookMatch|null):ClaimRow{
  const {info,visible}=cx,{frames,spec,totals}=info
  const raw=part.text.trim()
  const rawNfkc=raw.normalize('NFKC')
  const s=normalizeNaturalCounts(rawNfkc)
  const explicit=extractLakeCellCodes(rawNfkc)
  const hasScopeOverride=/\d+(?:个)?(?:网格|格网|格|处)|全(?:湖|滇池|流域)|整个(?:湖区|滇池)|草海|外海|岸带|湿地|河口|所有|各/.test(s.replace(/第\d+期|\d{4}[-年./]\d{1,2}月?/g,''))
  const codes=explicit.length?explicit:(!hasScopeOverride&&!sentenceCtx.cellsAmbiguous&&sentenceCtx.cells.length?sentenceCtx.cells:[])
  const cells=codes.length?visible.filter(c=>codes.includes(c.id)):visible
  const explicitYm=Array.from(rawNfkc.matchAll(/(\d{4})\s*[-年./]\s*(\d{1,2})\s*月?/g),m=>m[1]+'-'+m[2].padStart(2,'0'))
  const bareMonths=explicitYm.length===0?extractBareMonths(rawNfkc):[]
  const stepMatches=Array.from(s.matchAll(/第(\d+)期/g),m=>Number(m[1]))
  let period=stepMatches.length===1?stepMatches[0]:null
  let frame=period===null?-1:frames.findIndex((_,i)=>lakeStep(info,i)===period)
  const rangeLike=/\d{4}.{0,6}[至到]|第\d+期.{0,6}[至到]|自.{0,12}起|全期|132\s*期/.test(s)
  const inheritedBareYm=explicitYm.length===0&&bareMonths.length>=1&&!rangeLike&&!sentenceCtx.yearAmbiguous&&sentenceCtx.year
    ?bareMonths.map(m=>`${sentenceCtx.year}-${m}`)
    :[]
  const ymList=explicitYm.length?explicitYm:(inheritedBareYm.length?inheritedBareYm:(period===null&&bareMonths.length===0&&!rangeLike&&sentenceCtx.ym?[sentenceCtx.ym]:[]))
  if(period===null&&ymList.length===1&&!/\d{4}.{0,6}[至到]|第\d+期.{0,6}[至到]/.test(s)){
    const ymIdx=frames.findIndex(f=>f.start.slice(0,7)===ymList[0])
    if(ymIdx>=0){
      frame=ymIdx
      period=lakeStep(info,ymIdx)
    }
  }else if(period===null&&stepMatches.length===0&&bareMonths.length===0&&sentenceCtx.period!==null&&sentenceCtx.frame>=0&&!rangeLike){
    period=sentenceCtx.period
    frame=sentenceCtx.frame
  }
  const quantity=s.match(/(\d+)(?:个)?(?:网格|格网|格|处)/)?.[1]
  const count=quantity===undefined?null:Number(quantity)
  const caution=lakeCaution(raw)||hasTrueCaution(raw)||(sentenceText?lakeCaution(sentenceText):false)
  const risks=caution?[]:lakeRisks(raw,visible.some(c=>c.status==='unknown'||c.level.includes(null)))
  const calibrated=hasLakeOutcomes(info,visible)
  const hasReturn=calibrated&&cells.some(c=>c.status==='recurrent')
  function diagnoseDeficit(verdict:Verdict,claimType:StructuredClaimType):{missingFields?:string[];nextStep?:string}{
    if(verdict==='支持')return {}
    const fields:string[]=[]
    if(!codes.length&&claimType!=='unit_overclaim'&&!risks.length)fields.push('缺格号')
    if(period===null&&!ymList.length)fields.push('缺年份')
    if((claimType==='unit_overclaim'||/水质|断面|月报/.test(s))&&!ymList.length)fields.push('缺月报')
    if(verdict==='证据不足'&&!/FAI|NDVI|MNDWI/i.test(s)&&!risks.length)fields.push('缺实测值')
    const uniqueFields=[...new Set(fields)]
    const stepMap:Record<LakeRisk,string>={
      quality:'核对对应月份生态环境部湖体月报，并将表层水华与国考断面水质分开表述。',
      continuity:'查看首达后反弹 120 格与缺测未定 50 格，改为“首次达线仍需持续跟踪”。',
      missing:'将缺测时段与格网保留为空值（共 19,096 格期），不得计作 0 或无藻正常。',
      scope:'将表述范围收窄到已观测湖湾、岸带或具体格号，并写明有效样本分母。',
      cause:'改为时间伴随描述，并补充同期气象水文对照或独立因果证据。',
    }
    const nextStep=risks.length?stepMap[risks[0]]:
      verdict==='矛盾'?'按右侧锁定原值或官方月报结论修正表述。':
      uniqueFields.length?`补充${uniqueFields.join('、')}后重新核对。`:'对照左侧锁定格网、期次或官方月报逐项补证。'
    return {
      ...(uniqueFields.length?{missingFields:uniqueFields}:{}),
      nextStep,
    }
  }
  function row(
    claim:StructuredClaimType,
    verdict:Verdict,
    reason='',
    suggestion='',
    targets=cells,
    indices?:number[],
    hb?:HandbookMatch,
    extras?:{uiCategory?:UiRiskCategory;match?:ClaimMatch;citationKeys?:CitationKey[];zoneChecks?:ZoneCheck[]}
  ):ClaimRow{
    const scope=codes.length?'cell':claim==='scope_included'?'event_included':claim==='scope_judged'?'event_judged':'declined_batch'
    const refs:Citation[]=[]
    for(const cell of targets){
      const points=indices??(frame>=0?[frame]:frames.flatMap((_,i)=>{
        const step=lakeStep(info,i)
        return step!=null&&(claim==='gap'?cell.level[i]===null:cell.confirm===step||(cell as LakeCell).rebound===step)?[i]:[]
      }))
      for(const i of points.length?points:[Math.max(0,frames.findIndex(f=>f.phase==='event'))]){
        if(!frames[i]||!Number.isFinite(cell.validity[i]))continue
        const observed=cell.level[i],field=observed==null?'validity':'level'
        refs.push({id:[info.runId,cell.id,frames[i].start,field].join('/'),cell:cell.id,frame:i,
          value:observed??cell.validity[i],valid:cell.validity[i]})
      }
    }
    if(verdict==='支持'&&!refs.length&&!(extras?.citationKeys?.length)){verdict='证据不足';reason='锁定批次缺少可回查的观测。'}
    const deficit=diagnoseDeficit(verdict,claim)
    return {...part,...emptyRuling,kind:mapKind(claim),subject:codes.join('、')||info.name,
      period:period===null?'':'第 '+period+' 期',quantity:count,unit:count===null?'':'格',negated:caution,qualifier:'',
      verdict,gaps:reason?[reason]:[],suggestion,refs,lakeRisks:risks,
      ...deficit,
      ...(hb?{handbook:hb}:{}),
      ...(extras?.uiCategory?{uiCategory:extras.uiCategory}:{}),
      ...(extras?.match?{match:extras.match}:{}),
      ...(extras?.citationKeys?{citationKeys:extras.citationKeys}:{}),
      ...(extras?.zoneChecks?{zoneChecks:extras.zoneChecks}:{}),
      understanding:{quote:raw,scope,cells:codes,count,claim,negated:caution,period,source:'rule',...(/累计/.test(s)?{cumulative:true}:{})}}
  }
  const unknown=(reason:string,needs:string[]=['请补充可核对的月份、格号或指标口径'])=>{
    const canDiagnose=Boolean(codes.length||ymList.length||period!==null||/水质|月报|FAI|NDVI|MNDWI|缺测|水华/.test(s))
    return row('other',canDiagnose?'证据不足':'范围不明',reason,'',[],undefined,undefined,{
      uiCategory:'待补证',
      match:{kind:'missing',reason,needs},
    })
  }
  if(codes.length!==0&&codes.length!==cells.length){
    return row('other','证据不足','格号不在当前 281 格目录中，不能退回全湖或首格。','',[],undefined,undefined,{
      uiCategory:'待补证',
      match:{kind:'missing',reason:'格号不在锁定目录',needs:['请核对或补充 281 格目录中的有效格号（如 R01C10）']},
    })
  }
  if(codes.length>0&&explicitYm.length===1&&frame<0){
    const lastYm=frames.at(-1)?.start.slice(0,7)??'2025-12'
    return row('other','证据不足',`格网实测索引仅覆盖 2015-01 至 ${lastYm}，未收录 ${explicitYm[0]} 格网记录，不能借月报跨表背书。`,'',[],undefined,undefined,{
      uiCategory:'待补证',
      match:{kind:'missing',reason:'期次超出格网索引窗口',needs:[`请补充 ${explicitYm[0]} 同格实测档案`]},
    })
  }
  if(period!==null&&frame<0)return unknown('期次不在已锁定的随访窗口。',['请核对第 1–132 期时间窗口'])
  function buildMonthlyCites(report:NonNullable<ReturnType<typeof findLakeReport>>,zones:('全湖'|'外海'|'草海')[]):CitationKey[]{
    const docId=report.pages?.code??`MEE-${report.month}`
    return zones.map(b=>({
      type:'monthly',
      docId,
      ym:report.month,
      zone:b,
      field:'水质等级',
      value:report.conditions[b],
      publishedAt:report.publishedAt,
      printPage:report.pages?.print??'第 3.1 节',
      pdfPage:report.pages?.pdf??'',
      section:report.pages?.section??'§3.1',
      href:report.sourceUrl,
    }))
  }
  const hb=handbookHit===undefined?matchHandbookSentence(sentenceText||raw):handbookHit
  if(hb&&!codes.length){
    const fallbackFrame=[frames.length-1]
    const hbZones=[...new Set(Array.from(s.matchAll(/(全湖|外海|草海)/g),m=>m[1] as '全湖'|'外海'|'草海'))]
    const hbGrades=[...s.matchAll(/(并非|不是|不为|不属于|未达到?|未呈|非(?!常))?\s*(优|良好|轻度污染|中度污染|重度污染)/g)]
    const hbReport=ymList.length===1?findLakeReport(ymList[0]):undefined
    const hbCites=hbReport&&hbZones.length?buildMonthlyCites(hbReport,hbZones):undefined
    const hbZoneChecks=hbReport&&hbZones.length&&hbGrades.length===1&&!/分别|不同|区别|差异/.test(s)
      ?hbZones.map(z=>({zone:z,claimed:(hbGrades[0][1]?'并非':'')+hbGrades[0][2],negated:Boolean(hbGrades[0][1]),actual:hbReport.conditions[z],matched:hbGrades[0][1]?hbReport.conditions[z]!==hbGrades[0][2]:hbReport.conditions[z]===hbGrades[0][2]}))
      :undefined
    if(hb.verdict==='支持'){
      return row('boundary_caution','支持','',raw,cells,fallbackFrame,partIdx===0?hb:undefined,{
        uiCategory:'相符',
        ...(hbCites?{citationKeys:hbCites}:{}),
        ...(hbZoneChecks?{zoneChecks:hbZoneChecks}:{}),
      })
    }
    if(sentencePartsCount>1&&isPureHandbookContextPrefix(raw)){
      return row('boundary_caution','支持','',raw,cells,fallbackFrame,undefined,{uiCategory:'范围说明'})
    }
    const isPrimary=partIdx===0||(partIdx===1&&isPureHandbookContextPrefix(sentenceText.split(/[，,；;]/)[0]??''))
    const claimType:StructuredClaimType=hb.verdict==='待核源'?'other':hb.verdict==='矛盾'?'unit_overclaim':'extent_overclaim'
    const citeSummary=hb.citations.map(c=>`${c.code}（${c.label} · ${c.pageRef}）`).join('；')
    const reasonText=`${hb.issue}${citeSummary?' 出处：'+citeSummary:''}`
    return row(claimType,hb.verdict,reasonText,isPrimary?hb.suggestion:'',cells,fallbackFrame,hb,{
      uiCategory:hb.verdict==='待核源'?'待核源':hb.verdict==='矛盾'?'事实冲突':hb.missingEvidence.length?'待补证':'推理越界',
      ...(hbCites?{citationKeys:hbCites}:{}),
      ...(hbZoneChecks?{zoneChecks:hbZoneChecks}:{}),
    })
  }
  if(isPureLakeContextPrefix(raw,sentencePartsCount,partIdx)){
    const prefixFrame=frame>=0?[frame]:[frames.length-1]
    return row('boundary_caution','支持','',raw,cells,prefixFrame,undefined,{uiCategory:'范围说明'})
  }
  // Concrete verifiable facts & contradictions MUST be checked before boundary_caution short-circuit.
  // 1. Official MEE monthly water quality report check (with explicit negation polarity & dynamic catalog).
  if(!codes.length&&/(?:水质|评价|等级|月报|污染|良好|达标|优)/.test(s)&&/(全湖|外海|草海)/.test(s)){
    if(ymList.length===0&&/(?:优|良好|轻度污染|中度污染|重度污染)/.test(s)&&!hasTrueCaution(raw)&&!lakeCaution(raw)){
      return row('unit_overclaim','证据不足','缺少具体年月，无法对应生态环境部湖体月报。请补充观测月份后重新核对。','',[],undefined,undefined,{
        uiCategory:'待补证',
        match:{kind:'missing',reason:'缺少具体年月',needs:['补充需要核对的年月（如 2025年10月）']},
      })
    }
    if(ymList.length===1){
      if(/(?:并非不|不是不|并非未|未尝不|不是没有)/.test(s)){
        return row('unit_overclaim','证据不足','存在双重或歧义否定，请明确表述水质等级后重新核对。','',[],undefined,undefined,{
          uiCategory:'待补证',
          match:{kind:'qualifier',reason:'双重否定语义不清',needs:['请明确写出所属区域与水质等级']},
        })
      }
      const zoneMatches=[...s.matchAll(/(全湖|外海|草海)/g)]
        .map(m=>({body:m[1] as '全湖'|'外海'|'草海',index:m.index??0,end:(m.index??0)+m[0].length}))
      const gradeMatches=[...s.matchAll(/(并非|不是|不为|不属于|未达到?|未呈|非(?!常))?\s*(优|良好|轻度污染|中度污染|重度污染)/g)]
        .map(m=>({negated:Boolean(m[1]),grade:m[2],index:m.index??0,end:(m.index??0)+m[0].length}))
      type PairedAssertion={body:'全湖'|'外海'|'草海';negated:boolean;grade:string}
      let paired:PairedAssertion[]=[]
      let respectiveMismatch=false
      if(/分别/.test(s)&&zoneMatches.length>=2){
        if(gradeMatches.length===zoneMatches.length){
          paired=zoneMatches.map((z,i)=>({body:z.body,negated:gradeMatches[i].negated,grade:gradeMatches[i].grade}))
        }else if(gradeMatches.length>0){
          respectiveMismatch=true
        }
      }else if(zoneMatches.length>=1&&gradeMatches.length===1){
        const uniqueZones=[...new Map(zoneMatches.map(z=>[z.body,z])).values()]
        const comparative=/不同|区别|差异|不像|相比/.test(s)
        if(uniqueZones.length===1||(!comparative&&uniqueZones.every(z=>z.index<gradeMatches[0].index))){
          paired=uniqueZones.map(z=>({body:z.body,negated:gradeMatches[0].negated,grade:gradeMatches[0].grade}))
        }else if(uniqueZones.length>=2){
          respectiveMismatch=true
        }
      }else if(zoneMatches.length===1&&gradeMatches.length>=2){
        paired=gradeMatches.map(g=>({body:zoneMatches[0].body,negated:g.negated,grade:g.grade}))
      }else if(zoneMatches.length>=2&&gradeMatches.length===zoneMatches.length){
        const monotonic=zoneMatches.every((z,i)=>z.index<gradeMatches[i].index&&(i===0||gradeMatches[i-1].end<=z.index))
        if(monotonic){
          paired=zoneMatches.map((z,i)=>({body:z.body,negated:gradeMatches[i].negated,grade:gradeMatches[i].grade}))
        }else{
          respectiveMismatch=true
        }
      }else if(zoneMatches.length>=2&&gradeMatches.length>=2){
        respectiveMismatch=true
      }
      const report=findLakeReport(ymList[0])
      const targetFrames=frame>=0?[frame]:[frames.length-1]
      const catSummary=lakeReportCatalogSummary()
      if(respectiveMismatch){
        return row('unit_overclaim','证据不足','同一句中多个分区与等级对应关系不明确（如“分别”数量或次序不匹配），请拆分为独立分句后重新核对。','',[],targetFrames,undefined,{
          uiCategory:'待补证',
          match:{kind:'qualifier',reason:'多分区与多等级配对不明确',needs:['请按“分区+水质等级”逐项拆分核对']},
        })
      }
      if(paired.length){
        if(!report){
          return row('unit_overclaim','证据不足',`${catSummary.description}；未收录 ${ymList[0]} 月报，请补充原件核对。`,'',[],targetFrames,undefined,{
            uiCategory:'待补证',
            match:{kind:'missing',reason:`本地未收录 ${ymList[0]} 月报`,needs:[`补充生态环境部 ${ymList[0]} 全国地表水水质月报原件`]},
          })
        }
        const docId=report.pages?.code??`MEE-${report.month}`
        const citedBodies=[...new Set(paired.map(p=>p.body))]
        const monthlyCites:CitationKey[]=citedBodies.map(b=>({
          type:'monthly',
          docId,
          ym:report.month,
          zone:b,
          field:'水质等级',
          value:report.conditions[b],
          publishedAt:report.publishedAt,
          printPage:report.pages?.print??'第 3.1 节',
          pdfPage:report.pages?.pdf??'',
          section:report.pages?.section??'§3.1',
          href:report.sourceUrl,
        }))
        const zoneChecks:ZoneCheck[]=paired.map(p=>{
          const actual=report.conditions[p.body]
          const matched=p.negated?actual!==p.grade:actual===p.grade
          return {zone:p.body,claimed:(p.negated?'并非':'')+p.grade,negated:p.negated,actual,matched}
        })
        const mismatches=zoneChecks.filter(z=>!z.matched)
        const ok=mismatches.length===0
        const pageTag=report.pages?`（${report.publishedAt} 发布 · ${report.pages.print} / ${report.pages.pdf} ${report.pages.section}）`:`（${report.publishedAt} 发布）`
        const cite=`生态环境部 ${report.month} 湖体月报${pageTag}：${citedBodies.map(b=>`${b}${report.conditions[b]}`).join('、')}`
        const detailText=zoneChecks.length>1
          ?`${cite}；逐项核对：${zoneChecks.map(z=>z.matched?`${z.zone}为${z.actual}（相符）`:`${z.zone}实为${z.actual}，与原句“${z.claimed}”矛盾`).join('；')}。`
          :`生态环境部 ${report.month} 湖体月报${pageTag}：全湖${report.conditions['全湖']}、外海${report.conditions['外海']}、草海${report.conditions['草海']}，与原句“${mismatches.map(m=>m.zone+m.claimed).join('、')}”矛盾。`
        const firstBad=mismatches[0]
        const fixText=citedBodies.length>1
          ?`${report.month}生态环境部月报载明${citedBodies.map(b=>`${b}水质为${report.conditions[b]}`).join('，')}。`
          :`${report.month}生态环境部月报载明${citedBodies[0]}${report.conditions[citedBodies[0]]}。`
        return row(
          'unit_overclaim',
          ok?'支持':'矛盾',
          ok?'':detailText,
          ok?raw:fixText,
          cells,
          targetFrames,
          undefined,
          {
            uiCategory:ok?'相符':'事实冲突',
            citationKeys:monthlyCites,
            zoneChecks,
            match:ok
              ?{kind:'match',evidenceId:docId,field:'水质等级',sourceValue:citedBodies.map(b=>b+report.conditions[b]).join('、'),statedValue:raw}
              :{kind:'conflict',evidenceId:docId,field:`${firstBad.zone}水质等级`,sourceValue:firstBad.actual,statedValue:firstBad.claimed},
          }
        )
      }
      const bodies=Array.from(s.matchAll(/(全湖|外海|草海)/g),m=>m[1] as '全湖'|'外海'|'草海')
      const uniqueBodies=[...new Set(bodies)]
      const singleNeg=s.match(/(并非|不是|不为|不属于|未达到?|未呈|非(?!常))\s*(优|良好|轻度污染|中度污染|重度污染)/)
      const singlePos=s.match(/(?:均已达到?|均达|达到?|评价为?|等级为?|均为|为|是|属|呈)(?:到)?(优|良好|轻度污染|中度污染|重度污染)/)
      const negated=Boolean(singleNeg)
      const claimedGrade=singleNeg?.[2]??singlePos?.[1]??''
      if(uniqueBodies.length&&claimedGrade){
        if(!report){
          return row('unit_overclaim','证据不足',`${catSummary.description}；未收录 ${ymList[0]} 月报，请补充原件核对。`,'',[],targetFrames,undefined,{
            uiCategory:'待补证',
            match:{kind:'missing',reason:`本地未收录 ${ymList[0]} 月报`,needs:[`补充生态环境部 ${ymList[0]} 全国地表水水质月报原件`]},
          })
        }
        const docId=report.pages?.code??`MEE-${report.month}`
        const monthlyCites:CitationKey[]=uniqueBodies.map(b=>({
          type:'monthly',
          docId,
          ym:report.month,
          zone:b,
          field:'水质等级',
          value:report.conditions[b],
          publishedAt:report.publishedAt,
          printPage:report.pages?.print??'第 3.1 节',
          pdfPage:report.pages?.pdf??'',
          section:report.pages?.section??'§3.1',
          href:report.sourceUrl,
        }))
        const zoneChecks:ZoneCheck[]=uniqueBodies.map(b=>{
          const actual=report.conditions[b]
          const matched=negated?actual!==claimedGrade:actual===claimedGrade
          return {zone:b,claimed:(negated?'并非':'')+claimedGrade,negated,actual,matched}
        })
        const mismatches=zoneChecks.filter(z=>!z.matched)
        const ok=mismatches.length===0
        const pageTag=report.pages?`（${report.publishedAt} 发布 · ${report.pages.print} / ${report.pages.pdf} ${report.pages.section}）`:`（${report.publishedAt} 发布）`
        const cite=`生态环境部 ${report.month} 湖体月报${pageTag}：全湖${report.conditions['全湖']}、外海${report.conditions['外海']}、草海${report.conditions['草海']}`
        const fixText=uniqueBodies.length>1
          ?`${report.month}生态环境部月报载明${uniqueBodies.map(b=>`${b}水质为${report.conditions[b]}`).join('，')}。`
          :`${report.month}生态环境部月报载明${uniqueBodies[0]}${report.conditions[uniqueBodies[0]]}。`
        return row(
          'unit_overclaim',
          ok?'支持':'矛盾',
          ok?'':`${cite}，与原句“${mismatches[0].zone}${negated?'并非':''}${claimedGrade}”矛盾。`,
          ok?raw:fixText,
          cells,
          targetFrames,
          undefined,
          {
            uiCategory:ok?'相符':'事实冲突',
            citationKeys:monthlyCites,
            zoneChecks,
            match:ok
              ?{kind:'match',evidenceId:docId,field:'水质等级',sourceValue:uniqueBodies.map(b=>b+report.conditions[b]).join('、'),statedValue:raw}
              :{kind:'conflict',evidenceId:docId,field:`${mismatches[0].zone}水质等级`,sourceValue:mismatches[0].actual,statedValue:(negated?'并非':'')+claimedGrade},
          }
        )
      }
    }
  }
  // 2. Concrete single-cell numeric reading or missing-as-zero check (metric & key check FIRST!).
  const preNumBody=stripLakeNumericPrefixes(rawNfkc)
  const preReading=preNumBody.match(/^(FAI|NDVI|MNDWI)(?:读数|实测原值|实测值|实测|原值|值)?(?:均为|均达|都为|都是|也为|也是|为|是|=)?([−+-]?\d+(?:\.\d+)?)(?:[（(][^）)]*[）)])?$/i)
  const inheritedMetric=!/(?:FAI|NDVI|MNDWI|水质|污染|优|良|水华|蓝藻|达线|缺测)/i.test(rawNfkc)&&bareMonths.length>=1&&!sentenceCtx.metricAmbiguous?sentenceCtx.metric:null
  const barePreReading=(!preReading&&inheritedMetric&&codes.length>=1&&frame>=0)
    ?preNumBody.match(/^(?:均为|均达|都为|都是|也为|也是|为|是|=)([−+-]?\d+(?:\.\d+)?)(?:[（(][^）)]*[）)])?$/i)
    :null
  if((preReading||barePreReading)&&frame>=0&&codes.length>=1){
    const ymText=frames[frame].start.slice(0,7)
    const metric=(preReading?.[1]??inheritedMetric??String(spec.index)).toUpperCase()
    const statedStr=preReading?.[2]??barePreReading![1]
    const expectedMetric=String(spec.index).toUpperCase()
    if(metric!==expectedMetric){
      return row(
        'other',
        '证据不足',
        `当前格网能提供 ${ymText} ${codes.join('、')} 的 ${expectedMetric}（250 m 有效面积加权），不能验证所写的 ${metric}。请补充同格同期的 ${metric} 来源，或确认原文是否误写指标。`,
        '',
        [],
        undefined,
        undefined,
        {
          uiCategory:'待补证',
          match:{kind:'missing',reason:`指标不匹配：锁定格网为 ${expectedMetric}，原文写 ${metric}`,needs:[`补充 ${ymText} ${codes.join('、')} 同格同期的 ${metric} 来源，或确认原文是否误写指标`]},
        }
      )
    }
    const orderedCells=codes.map(code=>cells.find(c=>c.id===code)!).filter(Boolean)
    const gridCites:CitationKey[]=orderedCells.map(cell=>({
      type:'grid',run:info.runId,metric:expectedMetric,cell:cell.id,ym:ymText,frame,
      value:cell.level[frame],aggregation:'有效面积加权',resolutionM:250,
    }))
    if(orderedCells.length===1){
      const cell=orderedCells[0]
      const v=cell.level[frame]
      if(v===null){
        return row('gap','矛盾',`${cell.id} 第 ${period} 期（${ymText}）为缺测，不能写成数字（原值：缺测）。`,`${cell.id} 第 ${period} 期（${ymText}）缺测。`,[cell],[frame],undefined,{
          uiCategory:'事实冲突',
          citationKeys:gridCites,
          match:{kind:'conflict',evidenceId:`${info.runId}/${cell.id}/${ymText}`,field:expectedMetric,sourceValue:'缺测',statedValue:statedStr},
        })
      }
      const cmp=compareNumericReading(v,statedStr)
      if(cmp.kind==='exact'){
        return row('other','支持','',raw,[cell],[frame],undefined,{
          uiCategory:'相符',
          citationKeys:gridCites,
          match:{kind:'match',evidenceId:`${info.runId}/${cell.id}/${ymText}`,field:expectedMetric,sourceValue:v,statedValue:statedStr,precision:cmp.decimals},
        })
      }
      if(cmp.kind==='rounded'){
        return row('other','支持','',`${cell.id} 第 ${period} 期（${ymText}）${metric} 原值为 ${cmp.actualStr}（按 ${cmp.decimals} 位小数舍入与 ${statedStr} 一致）。`,[cell],[frame],undefined,{
          uiCategory:'相符',
          citationKeys:gridCites,
          match:{kind:'match',evidenceId:`${info.runId}/${cell.id}/${ymText}`,field:expectedMetric,sourceValue:v,statedValue:statedStr,precision:cmp.decimals},
        })
      }
      if(cmp.kind==='over_precision'){
        return row('other','矛盾',`超出精度或数值不符：${cell.id} 第 ${period} 期（${ymText}）${metric} 原值为 ${cmp.actualStr}，与“${statedStr}”矛盾。`,`${cell.id} 第 ${period} 期（${ymText}）${metric} 原值为 ${cmp.actualStr}。`,[cell],[frame],undefined,{
          uiCategory:'事实冲突',
          citationKeys:gridCites,
          match:{kind:'conflict',evidenceId:`${info.runId}/${cell.id}/${ymText}`,field:expectedMetric,sourceValue:v,statedValue:statedStr,precision:cmp.decimals},
        })
      }
      return row('other','矛盾',`数值不符：已核对 ${cell.id} 第 ${period} 期（${ymText}）${metric} 原值为 ${cmp.actualStr}，与“${statedStr}”矛盾。`,`${cell.id} 第 ${period} 期（${ymText}）${metric} 原值为 ${cmp.actualStr}。`,[cell],[frame],undefined,{
        uiCategory:'事实冲突',
        citationKeys:gridCites,
        match:{kind:'conflict',evidenceId:`${info.runId}/${cell.id}/${ymText}`,field:expectedMetric,sourceValue:v,statedValue:statedStr,precision:cmp.decimals},
      })
    }
    const perCell=orderedCells.map(cell=>{
      const v=cell.level[frame]
      if(v===null)return {cell,v,kind:'missing' as const,actualStr:'缺测'}
      const cmp=compareNumericReading(v,statedStr)
      return {cell,v,kind:cmp.kind,actualStr:cmp.actualStr}
    })
    const okCells=perCell.filter(x=>x.kind==='exact'||x.kind==='rounded')
    const badCells=perCell.filter(x=>x.kind!=='exact'&&x.kind!=='rounded')
    if(badCells.length===0){
      return row('other','支持','',raw,orderedCells,[frame],undefined,{
        uiCategory:'相符',
        citationKeys:gridCites,
        match:{kind:'match',evidenceId:`${info.runId}/${codes.join('+')}/${ymText}`,field:expectedMetric,sourceValue:perCell.map(x=>`${x.cell.id}=${x.actualStr}`).join('、'),statedValue:statedStr},
      })
    }
    const firstBadCell=badCells[0]
    const detail=badCells.map(x=>x.kind==='missing'?`${x.cell.id} 第 ${period} 期为缺测`:`${x.cell.id} 第 ${period} 期原值为 ${x.actualStr}`).join('、')
    const okNote=okCells.length?`（另 ${okCells.map(x=>`${x.cell.id}=${x.actualStr}`).join('、')} 舍入相符）`:''
    const fixMulti=`${ymText} ${perCell.map(x=>x.v===null?`${x.cell.id} 缺测`:`${x.cell.id} 的 ${metric} 原值为 ${x.actualStr}`).join('，')}。`
    return row(firstBadCell.kind==='missing'?'gap':'other','矛盾',`数值不符：${ymText}（第 ${period} 期）${detail}，与合并表述“${statedStr}”矛盾${okNote}。`,fixMulti,orderedCells,[frame],undefined,{
      uiCategory:'事实冲突',
      citationKeys:gridCites,
      match:{kind:'conflict',evidenceId:`${info.runId}/${firstBadCell.cell.id}/${ymText}`,field:expectedMetric,sourceValue:firstBadCell.v??'缺测',statedValue:statedStr},
    })
  }
  const annualCmpMatch=!codes.length&&rawNfkc.match(/(20\d{2})\s*年.{0,12}高值(?:格月)?(?:占比)?(?:比|较)\s*(20\d{2})\s*年\s*(高|低|持平)\s*(?:([−+-]?\d+(?:\.\d+)?)\s*(?:个?百分点|pp))?|(20\d{2})\s*年与\s*(20\d{2})\s*年.{0,12}高值(?:格月)?(?:占比)?\s*(持平)/)
  if(annualCmpMatch){
    const targetY=Number(annualCmpMatch[1]??annualCmpMatch[5])
    const baseY=Number(annualCmpMatch[2]??annualCmpMatch[6])
    const dir=(annualCmpMatch[3]??annualCmpMatch[7]) as '高'|'低'|'持平'
    const numStr=annualCmpMatch[4]
    if(!/(?:同格同月|共同样本)/.test(rawNfkc)){
      return row('scope_included','范围不明','未限定对比口径（同格同月共同样本与各年全样本结论可能相反），请写明“同格同月的共同样本”。','',[],undefined,undefined,{
        uiCategory:'待补证',
        match:{kind:'overreach',reason:'缺少同格同月共同样本口径限定',needs:['写明“在同格同月的共同样本中”并重算差值']},
      })
    }
    const cmp=compareLakeYears(visible,frames,baseY,targetY)
    if(cmp.zeroIntersection||cmp.paired.diffPp===null){
      return row('other','证据不足',`${baseY} 与 ${targetY} 年共同有效格期为 0（零交集），无法计算同格同月占比差值。`,'',[],undefined,undefined,{
        uiCategory:'待补证',
        match:{kind:'missing',reason:'零交集无配对样本',needs:[`核对 ${baseY} 与 ${targetY} 共同有效月份`]},
      })
    }
    const d=cmp.paired.diffPp
    const fmtD=Math.abs(d).toFixed(2)
    const expectedDir=Math.abs(d)<0.005?'持平':(d>0?'高':'低')
    const baseStr=`同格同月共同样本 ${cmp.paired.commonCount} 格期（${baseY} 年 ${cmp.paired.baseHigh}/${cmp.paired.commonCount} = ${cmp.paired.baseRate?.toFixed(2)}%，${targetY} 年 ${cmp.paired.targetHigh}/${cmp.paired.commonCount} = ${cmp.paired.targetRate?.toFixed(2)}%，差值 ${d>0?'+':d<0?'−':''}${fmtD} 个百分点；全样本差值 ${cmp.allValid.diffPp!==null?(cmp.allValid.diffPp>0?'+':cmp.allValid.diffPp<0?'−':'')+Math.abs(cmp.allValid.diffPp).toFixed(2):'—'} 个百分点）`
    const canonicalFix=targetY===baseY||Math.abs(d)<0.005
      ?`在同格同月的共同样本中，${targetY} 年高值格月占比与 ${baseY} 年持平（差值 0.00 个百分点）。`
      :`在同格同月的共同样本中，${targetY} 年高值格月占比较 ${baseY} 年${d>0?'高':'低'} ${fmtD} 个百分点。`
    if(dir==='持平'){
      const ok=Math.abs(d)<0.005
      return row('scope_included',ok?'支持':'矛盾',ok?'':`${baseStr}，并非持平。`,ok?raw:canonicalFix,cells,undefined,undefined,{
        uiCategory:ok?'相符':'事实冲突',
        match:ok
          ?{kind:'match',evidenceId:`${info.runId}/paired-${baseY}-${targetY}`,field:'同格同月差值',sourceValue:`${fmtD} pp`,statedValue:'持平'}
          :{kind:'conflict',evidenceId:`${info.runId}/paired-${baseY}-${targetY}`,field:'同格同月差值',sourceValue:`${d>0?'+':'−'}${fmtD} pp`,statedValue:'持平'},
      })
    }
    if(targetY===baseY){
      return row('scope_included','矛盾',`${baseStr}：同一年份比较差值为 0.00 个百分点，不应标注方向为“${dir}”。`,canonicalFix,cells,undefined,undefined,{
        uiCategory:'事实冲突',
        match:{kind:'conflict',evidenceId:`${info.runId}/paired-${baseY}-${targetY}`,field:'同格同月差值',sourceValue:'持平 (0.00 pp)',statedValue:`${dir} ${numStr??'0.00'} pp`},
      })
    }
    const valCmp=numStr?compareNumericReading(Math.abs(d),numStr):{ok:false,kind:'mismatch' as const,actualStr:fmtD,decimals:2}
    const dirOk=dir===expectedDir
    const ok=dirOk&&valCmp.ok
    return row('scope_included',ok?'支持':'矛盾',ok?'':`${baseStr}，与原句“${dir} ${numStr??''} 个百分点”矛盾。`,ok?raw:canonicalFix,cells,undefined,undefined,{
      uiCategory:ok?'相符':'事实冲突',
      match:ok
        ?{kind:'match',evidenceId:`${info.runId}/paired-${baseY}-${targetY}`,field:'同格同月差值',sourceValue:`${expectedDir} ${fmtD} pp`,statedValue:`${dir} ${numStr} pp`,precision:valCmp.decimals}
        :{kind:'conflict',evidenceId:`${info.runId}/paired-${baseY}-${targetY}`,field:'同格同月差值',sourceValue:`${expectedDir} ${fmtD} pp`,statedValue:`${dir} ${numStr??''} pp`},
    })
  }
  const sensMatch=!codes.length&&sentenceCtx.comparisonYears&&rawNfkc.replace(/\s+/g,'').match(/^(?:结果)?对(1[0-2]|[1-9])月较敏感$/)
  if(sensMatch&&sentenceCtx.comparisonYears){
    const [baseY,targetY]=sentenceCtx.comparisonYears
    const targetM=Number(sensMatch[1])
    const sens=leaveOneMonthOut(visible,frames,baseY,targetY)
    const item=sens.find(x=>x.month===targetM)
    if(item?.flipsDirection){
      return row('boundary_caution','支持','',raw,cells,undefined,undefined,{
        uiCategory:'范围说明',
        match:{kind:'match',evidenceId:`${info.runId}/loo-${baseY}-${targetY}`,field:`留一月(${targetM}月)`,sourceValue:'方向反转',statedValue:`对${targetM}月较敏感`},
      })
    }
    const flipping=sens.filter(x=>x.flipsDirection).map(x=>`${x.month}月`).join('、')
    return row('boundary_caution','矛盾',`逐月留一检验（${baseY} vs ${targetY}）：暂去 ${targetM} 月后差值为 ${item?.diffPp!==null&&item?.diffPp!==undefined?item.diffPp.toFixed(2):'—'} pp，方向未反转（真正使方向反转的月份：${flipping||'无'}）。`,flipping?`结果对${flipping}较敏感。`:'结果对单一月份不敏感。',cells,undefined,undefined,{
      uiCategory:'事实冲突',
      match:{kind:'conflict',evidenceId:`${info.runId}/loo-${baseY}-${targetY}`,field:`留一月(${targetM}月)`,sourceValue:flipping||'无方向反转',statedValue:`对${targetM}月较敏感`},
    })
  }
  const sentenceGapMatch=sentenceText?sentenceText.normalize('NFKC').match(/第\s*(\d+)\s*期.{0,24}?(?:无读数|无影像|缺测)/):null
  const zeroFrame=frame>=0?frame:(sentenceGapMatch?frames.findIndex((_,i)=>lakeStep(info,i)===Number(sentenceGapMatch[1])):-1)
  const zeroPeriod=zeroFrame>=0?(period??lakeStep(info,zeroFrame)):period
  if(codes.length===1&&zeroFrame>=0&&!caution&&/(?:FAI|NDVI|MNDWI|读数).{0,8}(?:按|记为|填|记作)\s*0(?:\.0+)?(?:计入|处理)?/i.test(preNumBody)){
    const metricUsed=preNumBody.match(/(FAI|NDVI|MNDWI)/i)?.[1]?.toUpperCase()
    const expectedMetric=String(spec.index).toUpperCase()
    const ymText=frames[zeroFrame].start.slice(0,7)
    if(metricUsed&&metricUsed!==expectedMetric){
      return row('other','证据不足',`当前格网能提供 ${ymText} ${codes[0]} 的 ${expectedMetric}，不能验证所写的 ${metricUsed}。`,'',[],undefined,undefined,{
        uiCategory:'待补证',
        match:{kind:'missing',reason:`指标不匹配：锁定为 ${expectedMetric}，原文写 ${metricUsed}`,needs:[`补充 ${ymText} ${codes[0]} 的 ${metricUsed} 来源`]},
      })
    }
    if(cells[0].level[zeroFrame]===null){
      const gridCite:CitationKey={type:'grid',run:info.runId,metric:expectedMetric,cell:codes[0],ym:ymText,frame:zeroFrame,value:null,aggregation:'有效面积加权',resolutionM:250}
      return row('gap','矛盾',`${codes[0]} 第 ${zeroPeriod} 期（${ymText}）为缺测，统计表不得将 ${expectedMetric} 按 0 计入。`,`${codes[0]} 第 ${zeroPeriod} 期应保持随访缺测留空，不能按 0 计算。`,cells,[zeroFrame],undefined,{
        uiCategory:'事实冲突',
        citationKeys:[gridCite],
        match:{kind:'conflict',evidenceId:`${info.runId}/${codes[0]}/${ymText}`,field:expectedMetric,sourceValue:'缺测',statedValue:0},
      })
    }
  }
  if(caution)return row('boundary_caution','支持','',raw,cells,undefined,undefined,{uiCategory:'范围说明'})
  // Single-cell continuity/no-rebound and affirmative high-threshold check (e.g. 再未反弹 vs 再也没有反弹).
  if(codes.length===1&&/(?:再未|未再|再也没|再也没有|不再|再也不会|没有再|没再|从未|未曾).{0,6}(?:反弹|复发|回升|再达高线|达到高线)|(?:再次|再度|又|再)(?:达到|达)高线/.test(s)){
    const cell=cells[0] as LakeCell
    const negRebound=/(?:再未|未再|再也没|再也没有|不再|再也不会|没有再|没再|从未|未曾)/.test(s)
    if(!negRebound&&frame>=0){
      const v=cell.level[frame]
      const monthLabel=frames[frame].start.slice(0,7)
      if(v===null)return row('relapse','证据不足',`${cell.id} 第 ${period} 期（${monthLabel}）缺测，无法判定是否达到高线。`,'',cells,[frame])
      const hit=cell.high!=null?v>=cell.high:cell.rebound===period
      return row('relapse',hit?'支持':'矛盾',hit?'':`${cell.id} 第 ${period} 期（${monthLabel}）FAI 为 ${v}，未达到该格相对高线 ${cell.high ?? '阈值'}。`,hit?raw:'',cells,[frame])
    }
    if(negRebound){
      const startFrame=frame>=0?frame:(cell.confirm!=null?frames.findIndex((_,i)=>lakeStep(info,i)===cell.confirm):-1)
      let hitIdx=-1
      for(let i=startFrame+1;i<frames.length;i++){
        const v=cell.level[i]
        if(v!=null&&(cell.high!=null?v>=cell.high:lakeStep(info,i)===cell.rebound)){
          hitIdx=i
          break
        }
      }
      if(hitIdx<0&&cell.rebound!=null&&(startFrame<0||cell.rebound>(lakeStep(info,startFrame)??0))){
        hitIdx=frames.findIndex((_,i)=>lakeStep(info,i)===cell.rebound)
      }
      if(hitIdx>=0){
        const hitStep=lakeStep(info,hitIdx)??hitIdx+1
        const hitMonth=frames[hitIdx].start.slice(0,7)
        const hitVal=cell.level[hitIdx]
        const highInfo=cell.high!=null?`（高线 ${cell.high}）`:''
        const refsFrames=startFrame>=0?[hitIdx,startFrame]:[hitIdx]
        return row('relapse','矛盾',
          `${cell.id} 第 ${hitStep} 期（${hitMonth}）FAI 为 ${hitVal}${highInfo}，再次达到相对高线，与“没有反弹”矛盾。`,
          `${cell.id}第${hitStep}期（${hitMonth}）再次达到高线。`,cells,refsFrames)
      }
      const gapsAfter=frames.flatMap((_,i)=>i>startFrame&&cell.level[i]===null?[i]:[])
      if(calibrated&&gapsAfter.length>0){
        return row('relapse','证据不足',`${cell.id} 后续存在 ${gapsAfter.length} 期缺测，无法确认再未反弹。`,'',cells,[gapsAfter[0]])
      }
    }
  }
  if(risks.length){
    const key=risks.includes('scope')?'scope':risks[0]
    const [claim]=lakeReasons[key]
    const explicitContinuityClaim=/(?:再未|未再|再也没|再也没有|不再|不会再|彻底消除|彻底清除|彻底根治|彻底解决|永不再|一劳永逸|不可逆)/.test(s)
    const denied=risks.includes('continuity')&&hasReturn&&(codes.length>0||explicitContinuityClaim)
    const suggestion=denied&&codes.length===1?codes[0]+' 首达后反弹。':lakeLimits[key]+'。'
    const extraCause=risks.includes('cause')&&/工程|补水|清淤|调水/.test(s)?'工程归因缺少时点、流量与可比对照资料。':''
    const extraScope=risks.includes('scope')&&/湿地|岸带/.test(s)?'岸带植被与湖体藻类分属不同监测对象。':''
    const reasonText=[...risks.map(r=>lakeReasons[r][1]),extraScope,extraCause,denied?'锁定格网已有首达后反弹记录。':''].filter(Boolean).join('')
    return row(claim,denied?'矛盾':key==='scope'?'范围不明':'证据不足',reasonText,suggestion,cells,undefined,undefined,{
      uiCategory:denied?'事实冲突':'推理越界',
      match:denied
        ?{kind:'conflict',evidenceId:info.runId,field:'continuity',sourceValue:'存在首达后反弹',statedValue:raw}
        :{kind:'overreach',reason:reasonText,needs:risks.includes('quality')?['对应月份生态环境部湖体月报或断面实测','限定观测时段与湖区']:['补充同格、同期实测与可比对照']},
    })
  }
  const relative='ruleVersion' in info&&info.ruleVersion==='dianchi-relative-v1'
  if(relative){
    if(s==='仅按FAI相对高值筛查'||s==='不能确认水华发生或消失')return row('boundary_caution','支持','',raw)
    if(/水华|蓝藻/.test(s))return row('other','证据不足','相对高值和回落不能确认为水华发生、消退或反弹。')
  }
  // No scene, low coverage and a combined cloud/shadow/snow mask do not establish a cloud-only cause.
  if(/云遮缺测/.test(s))return row('gap','证据不足','只能确认缺测，现有记录无法将缺测单独归因于云遮。')
  if(s==='不能判定水华消退或反弹'&&!calibrated)return row('boundary_caution','支持','',raw)
  if(/(?:不(?!足)|并非|没有|未曾|未再|从未|再未|未出现|否认|无法|未能)/.test(s))
    return unknown('请核对否定范围、格号和时间。')
  if(/(?:^|[^A-Za-z])(?:FAI|NDVI|MNDWI)/i.test(s)&&!s.toUpperCase().includes(spec.index)){
    const mentioned=s.toUpperCase().match(/\b(FAI|NDVI|MNDWI)\b/)?.[1]??'该指标'
    return row('other','证据不足',`当前格网仅提供 ${spec.index}（250 m 有效面积加权），不能验证所写的 ${mentioned}。请补充同格同期的 ${mentioned} 来源。`,'',[],undefined,undefined,{
      uiCategory:'待补证',
      match:{kind:'missing',reason:`指标与当前试验（${spec.index}）不一致`,needs:[`补充 ${mentioned} 同格同期来源`]},
    })
  }
  let body=s.replace(/^(?:其中|另有|共计|共有|本次|共|有)/,'').replace(/^本批(?=\d+格资料不足$)/,'')
  const prefix=body.match(/^(?:本批)?(\d+)个?(?:格|格网|网格)(?:中|里)(?:共有|共|有)?/)
  if(prefix){
    if(Number(prefix[1])!==visible.length)return row('scope_included','矛盾','分母与锁定批次不符。')
    body=body.slice(prefix[0].length)
    if(!body)return row('scope_included','支持','',raw)
  }
  if(codes.length===1&&/^R\d+C\d+(?:在)?第\d+期(?:(?:和|及|、|与)第\d+期)+(?:均|都)?缺测$/i.test(body)){
    const indices=Array.from(body.matchAll(/第(\d+)期/g),m=>frames.findIndex((_,i)=>lakeStep(info,i)===Number(m[1])))
    if(indices.includes(-1)||indices.length!==new Set(indices).size)return unknown('期次重复或超出窗口。')
    return indices.every(i=>cells[0].level[i]===null)?row('gap','支持','',raw,cells,indices):row('gap','矛盾','所列期次包含有效读数。')
  }
  if(codes.length===1&&explicitYm.length>=1&&/(?:无读数|无影像|缺测|无有效影像|缺测未定)/.test(s)&&!/(?:按0|填0|记为0|记为0\.0|正常|无水华)/.test(s)){
    const indices=explicitYm.map(ym=>frames.findIndex(f=>f.start.slice(0,7)===ym))
    if(indices.some(i=>i<0))return unknown('年月超出 2015-01—2025-12 观测窗口。')
    const ok=indices.every(i=>cells[0].level[i]===null)
    const idx0=indices[0]
    const ym0=frames[idx0].start.slice(0,7)
    const gridCite:CitationKey={type:'grid',run:info.runId,metric:String(spec.index),cell:codes[0],ym:ym0,frame:idx0,value:cells[0].level[idx0],aggregation:'有效面积加权',resolutionM:250}
    return ok
      ?row('gap','支持','',raw,cells,indices,undefined,{uiCategory:'相符',citationKeys:[gridCite],match:{kind:'match',evidenceId:`${info.runId}/${codes[0]}/${ym0}`,field:String(spec.index),sourceValue:'缺测',statedValue:'缺测'}})
      :row('gap','矛盾','所列月份包含有效读数。','',cells,indices,undefined,{uiCategory:'事实冲突',citationKeys:[gridCite],match:{kind:'conflict',evidenceId:`${info.runId}/${codes[0]}/${ym0}`,field:String(spec.index),sourceValue:cells[0].level[idx0]??'缺测',statedValue:'缺测'}})
  }
  if(codes.length===1&&frame>=0&&/(?:无读数|无影像|缺测)/.test(s)&&!/(?:按0|填0|记为0|正常|无水华)/.test(s)){
    return cells[0].level[frame]===null?row('gap','支持','',raw,cells,[frame]):row('gap','矛盾','该期包含有效读数。')
  }
  body=stripLakeNumericPrefixes(body)
  if(frame>=0&&!codes.length&&/^(?:本批)?(?:全湖|全部|\d+格)?(?:均|全部)?(?:无入选影像|缺测)$/.test(body)){
    return compare('gap',cells.filter(c=>c.level[frame]===null),'缺测')
  }
  const prefixCount=body.match(/^(累计|新增)?(\d+)(?:个)?(?:格网|网格|格)(?:均|已|曾)?/)
  const amount=prefixCount?Number(prefixCount[2]):null
  body=body.slice(prefixCount?.[0].length??0)
  if(amount===null&&!codes.length)return unknown('请说明格号或数量，并限定判据、时间与范围。')
  if(amount!==null&&codes.length)return unknown('请分开核对格号和批次数量。')
  if(prefixCount?.[1]&&frame<0)return unknown('新增或累计应指定期次。')
  function compare(claim:StructuredClaimType,selected:ResultCell[],label:string){
    const ok=(amount??codes.length)===selected.length
    const suggestion=codes.length?'':(period===null?'':'第 '+period+' 期'+(prefixCount?.[1]??''))+selected.length+' 格'+label+'。'
    return row(claim,ok?'支持':'矛盾',ok?'':'数量或格号与锁定的'+label+'记录不符。',ok?raw:suggestion,selected.length?selected:cells)
  }
  if(/^(?:水华)?(?:首达|首次达线|首次消退(?:达线)?|首次达到消退线)$/.test(body)){
    if(!calibrated)return row('first_reach','证据不足','当前数据没有可用的首达判据，不能报告消退数量。')
    if(/消退/.test(body)&&String(spec.index)!=='FAI')return unknown('岸带变化不能代替表层水华消退记录。')
    return compare('first_reach',cells.filter(c=>c.confirm!=null&&
      (period===null||(prefixCount?.[1]==='累计'?c.confirm<=period:c.confirm===period))),'首次达线')
  }
  if(prefixCount?.[1])return unknown('新增或累计只用于首达格数。')
  if(/^(?:影像|随访|云遮)?缺测$/.test(body)&&frame>=0)return compare('gap',cells.filter(c=>c.level[frame]===null),'缺测')
  if(calibrated&&frame>=0&&/^(?:首达后|水华)?反弹$/.test(body)){
    if(cells.some(c=>c.status==='recurrent'&&(c as LakeCell).rebound==null))return row('relapse','证据不足','缺少可核对的反弹期次。')
    return compare('relapse',cells.filter(c=>c.status==='recurrent'&&(c as LakeCell).rebound===period),'反弹')
  }
  if(frame>=0)return unknown('该结局没有对应到单个期次的已核记录。')
  if(!calibrated&&/反弹|缺测未定|未达线|未触发/.test(body))return row('other','证据不足','未取得可判定的格网结局。')
  if(/^(?:首达后|首次消退后|水华)?反弹$/.test(body))return compare('relapse',cells.filter(c=>c.status==='recurrent'),'首达后反弹')
  if(/^(?:随访|云遮)?缺测未定$/.test(body))return compare('gap',cells.filter(c=>c.status==='unknown'),'缺测未定')
  for(const key of ['insufficient','noDrop','censored','truncated','cover'] as const)
    if(body===lakeStatusNames[key])return compare('scope_included',cells.filter(c=>c.status===key),body)
  if(amount!==null&&/^(纳入|可判)$/.test(body)){
    const included=body==='纳入',ok=amount===(included?totals.included:totals.judged)
    return row(included?'scope_included':'scope_judged',ok?'支持':'矛盾',ok?'':'与事件汇总数量不符。')
  }
  return row('other','证据不足','请人工核对原句中的对象、时间、指标与证据。')
}

export function checkClaims(cx:Context,draft:string,meta:ClaimAnalysis=rulesOnly,version=claimPromptVersion):ClaimRow[]{
  if(claimInputError(draft))return []
  const parts=splitDraft(draft)
  if(isDianchiRun(cx.info)){
    const contexts=new Map<number,LakeSentenceContext>()
    let comparisonYearsCtx:[number,number]|null=null
    const bySentence=new Map<number,Fragment[]>()
    for(const part of parts){
      const arr=bySentence.get(part.sentence)??[]
      arr.push(part)
      bySentence.set(part.sentence,arr)
    }
    const mergedParts:Fragment[]=[]
    for(const list of bySentence.values()){
      let prefixStart:number|null=null
      for(let idx=0;idx<list.length;idx++){
        const part=list[idx]
        if(idx<list.length-1&&isPureLakeContextPrefix(part.text,list.length,idx)){
          if(prefixStart===null)prefixStart=part.start
          continue
        }
        if(prefixStart!==null){
          mergedParts.push({sentence:part.sentence,start:prefixStart,end:part.end,text:draft.slice(prefixStart,part.end)})
          prefixStart=null
        }else{
          mergedParts.push(part)
        }
      }
    }
    const mergedBySentence=new Map<number,Fragment[]>()
    for(const part of mergedParts){
      const arr=mergedBySentence.get(part.sentence)??[]
      arr.push(part)
      mergedBySentence.set(part.sentence,arr)
    }
    return mergedParts.map(part=>{
      const list=mergedBySentence.get(part.sentence)??[part]
      const fullSentence=draft.slice(list[0].start,list.at(-1)!.end)
      const partIdx=list.indexOf(part)
      const hb=matchHandbookSentence(fullSentence)
      const ctx=contexts.get(part.sentence)??{cells:[],cellsAmbiguous:false,ym:null,year:null,yearAmbiguous:false,metric:null,metricAmbiguous:false,comparisonYears:comparisonYearsCtx,period:null,frame:-1}
      const row=lakeClaim(cx,part,ctx,fullSentence,partIdx,list.length,hb)
      const nfkc=part.text.normalize('NFKC')
      const explicitCells=extractLakeCellCodes(nfkc)
      const explicitYms=Array.from(nfkc.matchAll(/(\d{4})\s*[-年./]\s*(\d{1,2})\s*月?/g),m=>m[1]+'-'+m[2].padStart(2,'0'))
      const bareMonths=explicitYms.length===0?extractBareMonths(nfkc):[]
      const explicitYears=[...new Set(Array.from(nfkc.matchAll(/(?:^|[^\d])(20\d{2})\s*(?:[-年./])/g),m=>m[1]))]
      const yearSet=new Set([...(ctx.year?[ctx.year]:[]),...explicitYears])
      const nextYearAmbiguous=Boolean(ctx.yearAmbiguous)||yearSet.size>1
      const nextYear=nextYearAmbiguous?null:(explicitYears[0]??ctx.year)
      const resolvedBareYm=explicitYms.length===0&&bareMonths.length===1&&!nextYearAmbiguous&&nextYear?`${nextYear}-${bareMonths[0]}`:null
      const explicitMetrics=[...new Set(Array.from(nfkc.toUpperCase().matchAll(/\b(FAI|NDVI|MNDWI)\b/g),m=>m[1] as 'FAI'|'NDVI'|'MNDWI'))]
      const metricSet=new Set([...(ctx.metric?[ctx.metric]:[]),...explicitMetrics])
      const nextMetricAmbiguous=Boolean(ctx.metricAmbiguous)||metricSet.size>1
      const nextMetric=nextMetricAmbiguous?null:(explicitMetrics[0]??ctx.metric)
      const cellSet=new Set([...ctx.cells,...explicitCells])
      const nextCellsAmbiguous=Boolean(ctx.cellsAmbiguous)||(explicitCells.length>0&&ctx.cells.length>0&&cellSet.size>1)
      const explicitSteps=Array.from(normalizeNaturalCounts(nfkc).matchAll(/第(\d+)期/g),m=>Number(m[1]))
      const isPrefix=isPureLakeContextPrefix(part.text,list.length,partIdx)
      const activeYm=explicitYms.length===1?explicitYms[0]:resolvedBareYm
      const nextYm=activeYm??ctx.ym
      const ymFrame=activeYm?cx.info.frames.findIndex(f=>f.start.slice(0,7)===activeYm):-1
      const nextPeriod=isPrefix&&explicitSteps.length===1?explicitSteps[0]:(ymFrame>=0?lakeStep(cx.info,ymFrame):ctx.period)
      const nextFrame=isPrefix&&explicitSteps.length===1?cx.info.frames.findIndex((_,i)=>lakeStep(cx.info,i)===explicitSteps[0]):(ymFrame>=0?ymFrame:ctx.frame)
      const cmpY=nfkc.match(/(20\d{2})\s*年.{0,12}高值(?:格月)?(?:占比)?(?:比|较)\s*(20\d{2})\s*年|(20\d{2})\s*年与\s*(20\d{2})\s*年.{0,12}高值(?:格月)?(?:占比)?\s*持平/)
      if(cmpY){
        const ty=Number(cmpY[1]??cmpY[3]),by=Number(cmpY[2]??cmpY[4])
        comparisonYearsCtx=[by,ty]
      }
      contexts.set(part.sentence,{
        cells:nextCellsAmbiguous?[]:(explicitCells.length?explicitCells:ctx.cells),
        cellsAmbiguous:nextCellsAmbiguous,
        ym:nextYm,
        year:nextYear,
        yearAmbiguous:nextYearAmbiguous,
        metric:nextMetric,
        metricAmbiguous:nextMetricAmbiguous,
        comparisonYears:comparisonYearsCtx,
        period:nextPeriod,
        frame:nextFrame,
      })
      return row
    })
  }
  const hints=parseHints(meta.hints,parts.map(p=>p.text))
  const foreign=cx.catalog.areas.some(a=>a.area!==cx.info.spec.area&&draft.includes(a.name.replace(/([东西南北]侧|样区)$/,'')))
  if(version==='claims-1'){
    return parts.map((part,i)=>legacyCheckPart(cx,part,foreign,hints?.[i]?.kind))
  }
  const sentenceMemory=new Map<number,string[]>()
  return parts.map((part,i)=>{
    const hasMoreInSentence=parts.slice(i+1).some(p=>p.sentence===part.sentence)
    const prevCells=sentenceMemory.get(part.sentence)??[]
    const extracted=meta.extracted?.find(item=>item.quote===part.text||part.text.includes(item.quote)||item.quote.includes(part.text))
    const override=meta.overrides?.[i]
    const parsed=parseClaimClause(cx,part,{cells:prevCells,hasMoreInSentence},foreign,hints?.[i]?.kind,extracted,override,version===claimPromptVersion)
    if(version===claimPromptVersion&&parsed.understanding.source==='rule'&&
      /(?:再未|未再|没有再?|不曾|从未|再也没|再也没有|未曾)(?:出现|发生|观察到)?(?:过)?(?:回落|低于|跌破)/.test(part.text)&&
      !/不能|无法|不代表|并非|不等于/.test(part.text)){
      parsed.understanding={...parsed.understanding,claim:'stable_after_reach',negated:false}
    }
    const row=evaluateStructuredClaim(cx,part,parsed,version==='claims-2')
    const explicitCodes=[...new Set(part.text.toUpperCase().match(/R\d+C\d+/g)??[])]
    if(explicitCodes.length)sentenceMemory.set(part.sentence,explicitCodes)
    return row
  })
}

export const checkDraft=checkClaims

// Keep the rule engine's clauses intact. One sentence can have several independently reviewed clauses.
export function sentenceEvidence(cx:Context,parts:ClaimRow[],legacy=false):EvidenceText[]{
  const {info,visible}=cx,{event,spec,totals,frames}=info
  const refs=parts.flatMap(p=>p.refs)
  if(!refs.length&&!parts.length)return []
  if(isDianchiRun(info)){
    const records:EvidenceText[]=[
      {id:'summary',text:lakeSummary(info,visible)},
      {id:'criteria',text:info.name+' '+event.start+' 至 '+event.end+'，'+spec.index+'。'+lakeLimits.quality+'。'+lakeLimits.continuity+'。'},
      {id:'limits',text:lakeLimits.missing+'。'+lakeLimits.scope+'。'+lakeLimits.cause+'。'},
    ]
    const ids=new Set(parts.flatMap(p=>p.understanding.cells))
    for(const cell of visible.filter(c=>ids.has(c.id))){
      const facts:string[]=[]
      if(cell.confirm!=null)facts.push(cell.id+' 第 '+cell.confirm+' 期首次达线。')
      if(cell.status!=='confirmed')facts.push(cell.id+' '+lakeStatusNames[cell.status]+'。')
      for(const p of parts){
        const step=p.understanding.period
        const i=frames.findIndex((_,i)=>step!=null&&lakeStep(info,i)===step)
        if(i<0||!p.understanding.cells.includes(cell.id))continue
        const value=cell.level[i]
        facts.push(cell.id+' 第 '+step+' 期'+(value==null?'缺测':spec.index+' 为 '+value)+'。')
      }
      if(facts.length)records.push({id:'followup/'+cell.id,text:[...new Set(facts)].join('')})
    }
    for(const p of parts){
      if(!p.handbook)continue
      for(const c of p.handbook.citations){
        if(!records.some(r=>r.id==='handbook/'+c.code)){
          records.push({id:'handbook/'+c.code,text:`${c.code}（${c.label} · ${c.pageRef}）：${c.quote}`})
        }
      }
    }
    if(parts.every(p=>p.verdict==='支持'))records.push({id:'checked/original',text:parts.map(p=>p.text).join('，')+'。'})
    return records
  }
  const site=info.name+' '+event.start+' 至 '+event.end
  const items:EvidenceText[]=[
    {id:'summary',text:site+' 偏干事件，'+totals.judged+' 格可判。锁定 '+visible.length+' 格持续降绿，其中 '+
      (legacy?visible.filter(c=>c.status==='confirmed').length+' 格首次达线，'+visible.filter(c=>c.status==='unknown').length+' 格随访缺测未定':outcomeText(visible))+'。'},
    {id:'criteria',text:spec.index+' 同季偏差连续两期 ≤ -'+spec.drop+' 为持续降绿，连续两期 ≥ -'+spec.tolerance+
      (legacy?' 为首次回升。':' 为首次达线。')+'首次达线不代表完全恢复，缺测不能判为退化。'},
  ]
  if(!legacy){
    for(const entry of parts.flatMap(p=>p.external??[]))if(!items.some(e=>e.id===entry.id))items.push(entry)
    for(const c of visible.filter(c=>parts.some(p=>p.text.toUpperCase().includes(c.id)))){
      const after=frames.flatMap((f,i)=>f.phase==='after'&&f.step!==null?[{f,i}]:[])
      const statements=after.flatMap(({f,i})=>[
        c.confirm===f.step?c.id+' 第 '+f.step+' 期首次达线。':'',
        reversal(cx,c,i)?c.id+' 第 '+f.step+' 期再次低于回升线。':'',
        c.id+' 第 '+f.step+' 期同季偏差为 '+(c.delta[i]??'缺测')+'。',
      ]).filter(Boolean)
      items.push({id:'followup/'+c.id,text:statements.join('')})
    }
    if(parts.every(p=>p.verdict==='支持'))items.push({id:'checked/original',text:parts.map(p=>p.text).join('，')+'。'})
  }
  if(parts.some(p=>p.kind==='causal'||p.kind==='unit'))
    items.push({id:'limits',text:'历史观测仅显示同期变化。当前试验未提供独立因果对照和现场灾损认定。'})
  const cells=new Map(visible.map(c=>[c.id,c]))
  for(const id of new Set(parts.flatMap(p=>p.text.toUpperCase().match(/R\d+C\d+/g)??[]))){
    const cell=cells.get(id)
    if(!cell)continue
    const values=frames.flatMap((f,i)=>f.phase==='event'?[cell.delta[i]]:[])
    items.push({id:'event/'+id,text:id+' 在 '+event.start+' 至 '+event.end+(cell.decline!==null?' 持续降绿。':'。')+spec.index+' 同季偏差为 '+
      values.map(v=>v??'缺测').join('、')+'。'+(!legacy&&values.length&&values.every(v=>v!==null&&v<0)?id+' 在 '+event.start+' 至 '+event.end+' 同季偏差为负。':'')})
  }
  for(const ref of refs){
    if(items.length>=48)break
    if(items.some(e=>e.id===ref.id))continue
    const cell=cells.get(ref.cell)!,frame=frames[ref.frame]
    items.push({id:ref.id,text:ref.cell+' '+frame.start+' 至 '+frame.end+' 雨格 '+cell.rainId+
      '，'+spec.index+' 同季偏差 '+(cell.delta[ref.frame]??'缺测')+'，有效子格 '+ref.valid+'/4。'})
  }
  return items
}

function validAdvice(cx:Context,row:ClaimRow,expected:ClaimRow[],legacy=false,draft=''){
  const {ai,finding}=row
  if(ai===undefined)return finding===undefined
  if(!exact(ai,['model','promptVersion','evidenceIds','accepted'])||!services.some(m=>m===ai.model)||
    !(legacy?['sentence-1']:['sentence-2',reviewVersion]).includes(ai.promptVersion)||!Array.isArray(ai.evidenceIds)||typeof ai.accepted!=='boolean')return false
  if(finding===undefined)return !ai.evidenceIds.length&&!ai.accepted
  const sentenceParts=expected.filter(r=>r.sentence===row.sentence)
  const evidence=sentenceEvidence(cx,sentenceParts,legacy)
  const sentenceText=draft&&sentenceParts.length?draft.slice(sentenceParts[0].start,sentenceParts.at(-1)!.end):sentenceParts.map(p=>p.text).join('，')
  const findingOk=finding.reason!==undefined
    ?(exact(finding,['type','evidenceIds','rewrite','confidence','reason'])&&
      ['越权结论','无依据','数值不符','表述不当'].includes(finding.type)&&
      typeof finding.confidence==='number'&&finding.confidence>=0&&finding.confidence<=1&&
      Array.isArray(finding.evidenceIds)&&finding.evidenceIds.length>0&&finding.evidenceIds.length<=8&&
      new Set(finding.evidenceIds).size===finding.evidenceIds.length&&
      finding.evidenceIds.every(id=>evidence.some(e=>e.id===id))&&
      validRewrite({rewrite:finding.rewrite,reason:finding.reason},sentenceText,evidence))
    :validFinding(finding,evidence,legacy)
  if(!findingOk)return false
  if(ai.promptVersion===reviewVersion){
    const value=finding.reason===undefined?finding:{rewrite:finding.rewrite,reason:finding.reason}
    if(outputProblem({task:'review-sentence',model:ai.model,protocol:3,sentence:sentenceText,evidence},value))return false
  }
  return JSON.stringify(finding.evidenceIds)===JSON.stringify(ai.evidenceIds)&&
    (!ai.accepted||row.decision==='接受建议'||row.decision==='修改'&&row.replacement===finding.rewrite)
}

export function reviewedText(state:ClaimState){
  const sentences=state.rows.flatMap(row=>row.decision==='保留原句'?[row.text]:row.decision==='接受建议'?[row.ai?.accepted?row.finding!.rewrite:row.suggestion]:row.decision==='修改'?[row.replacement.trim()]:[])
  return [...new Set(sentences.filter(Boolean).map(text=>/[。！？.!?]$/.test(text)?text:text.replace(/[，,；;]+$/,'')+'。'))].join('')
}
function validOverrides(overrides:unknown,partCount:number){
  if(overrides===undefined)return true
  if(!overrides||typeof overrides!=='object'||Array.isArray(overrides))return false
  for(const [k,v] of Object.entries(overrides as Record<string,unknown>)){
    const idx=Number(k)
    if(!Number.isInteger(idx)||idx<0||idx>=partCount||!v||typeof v!=='object'||Array.isArray(v))return false
    const patch=v as Record<string,unknown>
    if(patch.claim!==undefined&&(typeof patch.claim!=='string'||!structuredClaims.includes(patch.claim as StructuredClaimType)))return false
    if(patch.scope!==undefined&&(typeof patch.scope!=='string'||!structuredScopes.includes(patch.scope as StructuredScope)))return false
    if(patch.count!==undefined&&patch.count!==null&&(!Number.isSafeInteger(patch.count)||Number(patch.count)<0||Number(patch.count)>100000))return false
    if(patch.period!==undefined&&patch.period!==null&&(!Number.isSafeInteger(patch.period)||Number(patch.period)<1||Number(patch.period)>132))return false
    if(patch.negated!==undefined&&typeof patch.negated!=='boolean')return false
  }
  return true
}
export function validClaims(cx:Context,value:unknown):boolean{
  if(!value||typeof value!=='object')return false
  const state=value as ClaimState,scope=initialClaims(cx)
  const {version,draft,meta,reviewer,rows,checkedAt}=state
  const sized=(s:string,max:number)=>typeof s==='string'&&s.length<=max
  if(!Number.isSafeInteger(version)||version<1||!sized(draft,600)||!sized(reviewer,60)||!Array.isArray(rows)||
     !meta||!Array.isArray(meta.hints)||!sized(meta.notice,200)||!(meta.model===null||services.includes(meta.model as typeof services[number]))||
     !Number.isSafeInteger(meta.calls)||meta.calls<0||meta.calls>200||!Number.isFinite(meta.elapsedMs)||meta.elapsedMs<0||
     meta.tokens!==null&&!Number.isSafeInteger(meta.tokens)||meta.costCny!==null)return false
  if(!['claims-1','claims-2',claimPromptVersion].includes(state.promptVersion))return false
  if(state.attempts!==undefined&&(!Array.isArray(state.attempts)||state.attempts.length>200||state.attempts.some(a=>
    !a||!Number.isSafeInteger(a.sentence)||a.sentence<1||!Number.isSafeInteger(a.start)||!Number.isSafeInteger(a.end)||a.start<0||a.end>a.start+600||a.end<=a.start||
    (a.draftVersion===undefined?a.end>draft.length:!Number.isSafeInteger(a.draftVersion)||a.draftVersion<1||a.draftVersion>version||!sized(a.quote!,600)||a.quote!.length!==a.end-a.start||a.draftVersion===version&&a.quote!==draft.slice(a.start,a.end))||
    !Number.isFinite(Date.parse(a.at))||!Number.isFinite(a.elapsedMs)||a.elapsedMs<0||!services.includes(a.model as typeof services[number])||
    !(state.promptVersion==='claims-1'?['sentence-1']:['sentence-2',reviewVersion]).includes(a.promptVersion)||!['未完成','收到','回退','取消'].includes(a.status)||!sized(a.error,240)||a.tokens!==null&&(!Number.isSafeInteger(a.tokens)||a.tokens<0)||a.costCny!==null||
    !(a.httpStatus===undefined||a.httpStatus===null||(Number.isInteger(a.httpStatus)&&a.httpStatus>=0&&a.httpStatus<=599))||
    !(a.requestCount===undefined||(Number.isSafeInteger(a.requestCount)&&a.requestCount>=0&&a.requestCount<=24))||
    !(a.stage===undefined||['sent_pending','timeout_fallback','received_rejected','received_adopted'].includes(a.stage))||
    !(a.discardReason===undefined||sized(a.discardReason,240)))))return false
  for(const key of ['runId','selection','sourceVersion','eventId','cells'] as const){
    if(JSON.stringify(scope[key])!==JSON.stringify(state[key]))return false
  }
  const parts=splitDraft(draft)
  if(!validOverrides(meta.overrides,parts.length))return false
  if(meta.extracted!==undefined&&(!meta.calls||!meta.model||!validExtractedClaims(meta.extracted,draft)))return false
  if(!rows.length)return checkedAt===''&&!meta.hints.length
  if(!Number.isFinite(Date.parse(checkedAt))||meta.hints.length&&(!meta.calls||!meta.model||!parseHints(meta.hints,parts.map(p=>p.text))))return false
  const legacy=state.promptVersion==='claims-1'
  const expected=checkClaims(cx,draft,meta,state.promptVersion)
  return rows.length===expected.length&&rows.every((row,i)=>{
    if(!row||!decisions.includes(row.decision)||!sized(row.reason,300)||!sized(row.replacement,300)||!sized(row.reviewer,60)||!sized(row.decidedAt,40))return false
    if(Object.keys(row).some(key=>!Object.hasOwn(expected[i],key)&&key!=='ai'&&key!=='finding'))return false
    return validAdvice(cx,row,expected,legacy,draft)&&(Object.keys(expected[i]) as (keyof ClaimRow)[]).every(key=>Object.hasOwn(emptyRuling,key)||JSON.stringify(row[key])===JSON.stringify(expected[i][key]))
  })
}
export function canIssue(cx:Context,state:ClaimState,historical=false){
  if(!validClaims(cx,state)||!state.rows.length||!reviewedText(state))return false
  const legacy=state.promptVersion==='claims-1'
  if(state.promptVersion!==claimPromptVersion&&!historical)return false
  if(!legacy){
    const final=checkClaims(cx,reviewedText(state),rulesOnly,state.promptVersion)
    if(!final.length||final.some(p=>p.verdict!=='支持'))return false
    // One AI rewrite replaces one complete sentence. Never combine it with
    // unrelated rule rewrites for other clauses of that same sentence.
    for(const row of state.rows.filter(r=>r.ai?.accepted)){
      if(state.rows.some(other=>other.sentence===row.sentence&&other.decision!=='驳回'&&
        !(other.ai?.accepted&&other.finding?.rewrite===row.finding?.rewrite)))return false
    }
  }
  return state.rows.every(row=>{
    if(!row.reviewer.trim()||!row.reason.trim()||!Number.isFinite(Date.parse(row.decidedAt)))return false
    if(row.decision==='驳回')return true
    if(!row.refs.length)return false
    if(legacy&&row.decision==='接受建议'&&!row.ai?.accepted)return Boolean(row.suggestion)
    const text=row.decision==='保留原句'?row.text:row.decision==='接受建议'?(row.ai?.accepted?row.finding!.rewrite:row.suggestion):row.decision==='修改'?row.replacement:''
    if(!text.trim())return false
    const revised=checkClaims(cx,text,rulesOnly,state.promptVersion)
    return revised.length>0&&revised.every(part=>part.verdict==='支持')
  })
}

export type SafeDraftBlocker={sentence:number;text:string;verdict:Verdict;reason:string}
export type SafeDraftResult={ready:boolean;text:string;blockers:SafeDraftBlocker[]}

// P0-3 strict gate: never retain unverified/contradicted assertions in the copyable draft.
export function buildSafeRevisedDraft(cx:Context,rows:ClaimRow[]):SafeDraftResult{
  if(!rows.length)return {ready:false,text:'',blockers:[]}
  const blockers:SafeDraftBlocker[]=[]
  const seenAi=new Set<number>()
  const bySentence=new Map<number,string[]>()
  const order:number[]=[]
  const seenParts=new Set<string>()
  for(const [idx,r] of rows.entries()){
    if(r.decision==='驳回')continue
    if(r.decision==='要求补证'){
      blockers.push({sentence:r.sentence,text:r.text,verdict:r.verdict,reason:r.reason||'已标记要求补证，尚缺有效依据'})
      continue
    }
    const pushPart=(text:string)=>{
      const cleaned=text.trim().replace(/[，,；;。！？.!?]+$/,'')
      if(!cleaned||seenParts.has(r.sentence+'\0'+cleaned))return
      seenParts.add(r.sentence+'\0'+cleaned)
      if(!bySentence.has(r.sentence)){bySentence.set(r.sentence,[]);order.push(r.sentence)}
      bySentence.get(r.sentence)!.push(cleaned)
    }
    if(r.decision==='保留原句'){
      if(r.verdict==='支持')pushPart(r.text)
      else blockers.push({sentence:r.sentence,text:r.text,verdict:r.verdict,reason:'原句判定为'+r.verdict+'，不能作为安全修订稿保留'})
      continue
    }
    if(r.decision==='修改'){
      const rep=r.replacement.trim()
      const checked=rep?checkClaims(cx,rep,rulesOnly):[]
      if(rep&&checked.length>0&&checked.every(p=>p.verdict==='支持'))pushPart(rep)
      else blockers.push({sentence:r.sentence,text:r.text,verdict:r.verdict,reason:'人工修订句仍存在风险或未通过规则复核'})
      continue
    }
    if(r.decision==='接受建议'){
      if(r.ai?.accepted&&r.finding?.rewrite){
        if(seenAi.has(r.sentence))continue
        seenAi.add(r.sentence)
        const cand=r.finding.rewrite.trim()
        const checked=cand?checkClaims(cx,cand,rulesOnly):[]
        if(cand&&checked.length>0&&checked.every(p=>p.verdict==='支持'))pushPart(cand)
        else blockers.push({sentence:r.sentence,text:r.text,verdict:r.verdict,reason:'所采纳建议仍需人工改写核对'})
        continue
      }
      const cand=r.suggestion.trim()
      const checked=cand?checkClaims(cx,cand,rulesOnly):[]
      if(cand&&checked.length>0&&checked.every(p=>p.verdict==='支持'))pushPart(cand)
      else blockers.push({sentence:r.sentence,text:r.text,verdict:r.verdict,reason:'缺少可通过复核的规则改写建议，请人工改写'})
      continue
    }
    // Undecided ('待审'): only allow rows whose verdict is already '支持'.
    if(r.verdict==='支持'){
      pushPart(r.text)
    }else{
      void idx
      blockers.push({
        sentence:r.sentence,
        text:r.text,
        verdict:r.verdict,
        reason:r.gaps[0]||('判定为'+r.verdict+'，未经人工采纳改写或驳回前不得进入安全修订稿'),
      })
    }
  }
  const normalized=order.map(s=>bySentence.get(s)!.join('，')+'。')
  return {
    ready:blockers.length===0&&normalized.length>0,
    text:blockers.length===0?[...new Set(normalized)].join(''):'',
    blockers,
  }
}
