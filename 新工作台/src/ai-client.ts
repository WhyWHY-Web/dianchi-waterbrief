import {validAnswer,validOutput,validRequest} from '../server/ai-request.ts'
import {clarification,localQuestion, type DraftPlan, type LanguageReview} from '../server/editorial.ts'
import {outputProblem} from '../server/ai-response.ts'
import {promptVersion,desktopEvidenceEndpoint,desktopEvidenceOrigin,exact,extractLakeVersion,extractVersion,reviewVersion,services,timeoutMs,validFinding,validRewrite,
  type AIRequest,type EvidenceText,type ExtractedClaims,type Finding} from '../server/ai-evidence.ts'
import {validExtractedClaims,type StructuredClaim} from '../server/claim-analysis.ts'
import {inspectLakeExtractedClaims,type LakeExtractedClaim} from '../server/lake-claim-schema.ts'
import type {AgentReply} from './ecology-types.ts'
import {forestAnswerFacts} from '../server/brief-facts.ts'

import {
  activeUrl,aiClaimParserDefaultFlag,aiConfigured,claimParserModel,claimParserTimeoutMs,isAiConfigured,reviewModel,reviewTimeoutMs,unavailable,reviewProgress,AICallError,
  type FailureKind,type HttpRequestRecord,type ReviewAttemptStage
} from './ai-config.ts'
export {
  aiClaimParserDefaultFlag,aiConfigured,claimParserModel,claimParserTimeoutMs,isAiConfigured,reviewModel,reviewTimeoutMs,unavailable,reviewProgress,AICallError,
  type FailureKind,type HttpRequestRecord,type ReviewAttemptStage
}
const cachePrefix='jinsha-claim-ai-v4:'
const env=(import.meta as {env?:Record<string,string|boolean|undefined>}).env??{}

type ClaimCacheEntry={
  extracted?:StructuredClaim[]
  extractModel?:string
  extractTokens?:number|null
  finding?:Finding
  hasReview?:boolean
  httpStatus?:number|null
  discardReason?:string
  stage?:ReviewAttemptStage
  issueNull?:boolean
  tokens:number|null
  model:string
  cachedAt:string
}

export type ReviewSentenceResult={
  finding:Finding|undefined
  extracted?:StructuredClaim[]
  tokens:number|null
  ai:{model:string;promptVersion:string;evidenceIds:string[];accepted:boolean}
  httpStatus:number|null
  discardReason:string
  stage:ReviewAttemptStage
  issueNull?:boolean
  httpRequests:HttpRequestRecord[]
  retryCount:number
  elapsedMs:number
  fromCache:boolean
}

const memoryCache=new Map<string,ClaimCacheEntry>()
const inflightWarmups=new Map<string,Promise<void>>()
const inflightExtracts=new Map<string,Promise<{claims:StructuredClaim[];model:string;tokens:number|null;httpRequests:HttpRequestRecord[];fromCache:boolean}|null>>()
const inflightReviews=new Map<string,{signal:AbortSignal;task:Promise<ReviewSentenceResult>}>()

function inferRunId(evidence:EvidenceText[],runId?:string){
  if(runId)return runId
  const ref=evidence.find(e=>/^[a-f0-9]{16,64}\//i.test(e.id))
  return ref?ref.id.split('/')[0]:'default'
}

export function claimCacheKey(runId:string,sentence:string,evidence?:EvidenceText[]){
  return cachePrefix+JSON.stringify([reviewModel,reviewVersion,extractVersion,runId,sentence,evidence??null])
}

// Raw drafts and source observations stay in this tab's memory. Never restore unvalidated advice from storage.
function readCache(key:string){return memoryCache.get(key)}
function writeCache(key:string,patch:Partial<ClaimCacheEntry>){
  if(memoryCache.size>=48)memoryCache.delete(memoryCache.keys().next().value!)
  memoryCache.set(key,{tokens:null,model:reviewModel,...readCache(key),...patch,cachedAt:new Date().toISOString()})
}

function makeTraceId(){
  try{
    if(typeof crypto!=='undefined'&&crypto.randomUUID)return 'dc_'+crypto.randomUUID().replace(/-/g,'').slice(0,12)
  }catch{}
  return 'dc_'+Math.random().toString(36).slice(2,14)
}

function classifyFailure(status:number|null,errorCode?:string,aborted?:boolean,cancelled?:boolean,upstreamStatus?:number|null,upstreamCode?:string):FailureKind{
  if(cancelled)return 'cancelled'
  if(aborted||status===504||errorCode==='timeout')return 'timeout'
  if(status===429||upstreamStatus===429||upstreamCode==='1305')return 'rate_limit'
  if(errorCode==='invalid-json'||errorCode==='incomplete')return 'format'
  if(errorCode==='validation'||status===422)return 'validation'
  if(status===null||errorCode==='connection')return 'connection'
  return 'upstream'
}

async function generate(input:AIRequest,signal:AbortSignal,onRequest?:(rec:HttpRequestRecord)=>void,customDeadlineMs?:number){
  const endpointUrl=activeUrl()
  input={...input,includeUsage:true,protocol:3}
  if(!validRequest(input))throw new AICallError('内容含隐私、缺少证据或超出发送范围',null,[],'validation')
  if(!endpointUrl||(typeof navigator!=='undefined'&&navigator.onLine===false)){
    throw new AICallError('离线或未配置模型代理',null,[],'connection')
  }
  if(!(env.DEV&&endpointUrl==='/__jinsha_ai')){
    const endpoint=new URL(endpointUrl)
    if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash){
      throw new AICallError('代理地址无效',null,[],'connection')
    }
  }
  const deadlineMs=customDeadlineMs??reviewTimeoutMs
  const stop=AbortSignal.any([signal,AbortSignal.timeout(deadlineMs)])
  const httpRequests:HttpRequestRecord[]=[]
  const traceId=makeTraceId()
  const sendOnce=async():Promise<Response>=>{
    const start=performance.now()
    const clientSentAt=new Date().toISOString()
    try{
      const resp=await fetch(endpointUrl,{method:'POST',body:JSON.stringify(input),signal:stop,
        headers:{'Content-Type':'application/json','X-Jinsha-Trace':traceId},credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
      const headerTrace=resp.headers.get('X-Jinsha-Trace')||traceId
      const workerMsRaw=resp.headers.get('X-Jinsha-Worker-Ms')
      const upstreamMsRaw=resp.headers.get('X-Jinsha-Upstream-Ms')
      const rec:HttpRequestRecord={task:input.task,httpStatus:resp.status,ok:resp.ok,
        modelAttempts:Math.min(2,Math.max(0,Number(resp.headers.get('X-Jinsha-Attempts'))||0)),
        elapsedMs:Math.round(performance.now()-start),
        traceId:headerTrace,clientSentAt,clientReceivedAt:new Date().toISOString(),
        workerMs:workerMsRaw!=null&&Number.isFinite(Number(workerMsRaw))?Number(workerMsRaw):null,
        upstreamMs:upstreamMsRaw!=null&&Number.isFinite(Number(upstreamMsRaw))?Number(upstreamMsRaw):null,
        stage:resp.headers.get('X-Jinsha-Stage')??undefined,
        ...(resp.ok?{}:{failureKind:classifyFailure(resp.status),error:'HTTP '+resp.status})}
      httpRequests.push(rec)
      onRequest?.(rec)
      return resp
    }catch(error){
      const msg=signal.aborted?'请求已取消':stop.aborted?'请求超过 '+deadlineMs/1000+' 秒':'网络连接失败'
      const failureKind=classifyFailure(null,undefined,stop.aborted,signal.aborted)
      const rec:HttpRequestRecord={task:input.task,httpStatus:null,ok:false,elapsedMs:Math.round(performance.now()-start),
        traceId,clientSentAt,clientReceivedAt:new Date().toISOString(),failureKind,error:msg}
      httpRequests.push(rec)
      onRequest?.(rec)
      throw new AICallError(msg,null,httpRequests,failureKind)
    }
  }
  const response=await sendOnce()
  const data:unknown=await response.json().catch(()=>null)
  if(stop.aborted){
    const fk=classifyFailure(null,undefined,true,signal.aborted)
    throw new AICallError(signal.aborted?'请求已取消':'请求超时',null,httpRequests,fk)
  }
  if(!response.ok){
    const labels:Record<string,string>={validation:'改写或引用未通过证据校验',incomplete:'模型回答不完整', 'invalid-json':'返回格式无法解析',
      connection:'代理未能连接模型服务',upstream:'模型服务暂不可用',timeout:'模型服务响应超时'}
    const payload=data as {error?:string;status?:number;code?:string;traceId?:string}|null
    const error=payload?.error
    const headerUp=response.headers.get('X-Jinsha-Upstream-Status')
    const upstreamStatus=typeof payload?.status==='number'?payload.status:(headerUp!=null&&Number.isFinite(Number(headerUp))?Number(headerUp):null)
    const upstreamCode=typeof payload?.code==='string'&&payload.code.trim()?payload.code.trim():undefined
    const fk=classifyFailure(response.status,error,false,false,upstreamStatus,upstreamCode)
    if(httpRequests.length){
      httpRequests[httpRequests.length-1].failureKind=fk
      if(typeof payload?.traceId==='string'&&payload.traceId.trim())httpRequests[httpRequests.length-1].traceId=payload.traceId.trim()
    }
    const baseLabel=error&&Object.hasOwn(labels,error)?labels[error]:response.status===502?'网络连接失败或服务暂不可用':response.status===429?'请求较多，请稍后重试':
      response.status===422?'返回内容未通过校验':response.status===504?'服务响应超时':'服务暂不可用'
    const diag=[upstreamStatus!=null?'上游 HTTP '+upstreamStatus:'',upstreamCode?'错误码 '+upstreamCode:''].filter(Boolean).join(' · ')
    const label=diag?`${baseLabel}（${diag}）`:baseLabel
    throw new AICallError(label,response.status,httpRequests,fk,upstreamStatus,upstreamCode)
  }
  if((!exact(data,['model','promptVersion','result'])&&!exact(data,['model','promptVersion','result','usage']))||data.promptVersion!==promptVersion(input)||!validOutput(input,data.result)||outputProblem(input,data.result)){
    if(httpRequests.length)httpRequests[httpRequests.length-1].failureKind='validation'
    throw new AICallError('模型返回未通过代理格式或证据校验',response.status,httpRequests,'validation')
  }
  const usage=data.usage
  if(usage!==undefined&&(!exact(usage,['tokens'])||usage.tokens!==null&&(!Number.isSafeInteger(usage.tokens)||Number(usage.tokens)<0))){
    if(httpRequests.length)httpRequests[httpRequests.length-1].failureKind='format'
    throw new AICallError('返回内容未通过校验',response.status,httpRequests,'format')
  }
  if(data.model!==input.model&&!(input.task==='assistant-answer'&&input.model===services[0]&&data.model===services[1])){
    if(httpRequests.length)httpRequests[httpRequests.length-1].failureKind='validation'
    throw new AICallError('模型标识不匹配',response.status,httpRequests,'validation')
  }
  return {result:data.result,used:String(data.model),tokens:usage===undefined?null:(usage as {tokens:number|null}).tokens,httpStatus:response.status,httpRequests,traceId:httpRequests.at(-1)?.traceId??traceId}
}

export function matchEvidenceIds(rewrite:string,evidence:EvidenceText[]):string[]{
  const ids:string[]=[]
  if(evidence.some(e=>e.id==='criteria'&&/水华/.test(e.text))){
    return evidence.filter(e=>e.text.replaceAll('。','，').includes(rewrite.replaceAll('。','，'))).map(e=>e.id).slice(0,8)
  }
  const add=(id:string)=>{if(!ids.includes(id)&&evidence.some(e=>e.id===id))ids.push(id)}
  const cells=[...new Set(rewrite.toUpperCase().match(/R\d+C\d+/g)??[])]
  for(const cell of cells){
    add('followup/'+cell)
    add('event/'+cell)
  }
  if(/因果|同期|对照|灾损|独立/.test(rewrite))add('limits')
  if(/亮带|掩膜|2019|2021-03/.test(rewrite)){
    for(const e of evidence)if(e.id.startsWith('prior/'))add(e.id)
  }
  if(/首次达线|缺测|未定|持续降绿|可判|达线/.test(rewrite))add('summary')
  if(/不代表完全恢复|连续两期|回升线/.test(rewrite))add('criteria')
  if(/研究区|样区|可判|纳入|林格|降绿|下降/.test(rewrite))add('summary')
  return ids.slice(0,8)
}

export async function extractClaims(
  sentence:string,
  signal:AbortSignal,
  runId='default',
  tracker?:HttpRequestRecord[],
  onRequest?:(rec:HttpRequestRecord)=>void
):Promise<{claims:StructuredClaim[];model:string;tokens:number|null;httpRequests:HttpRequestRecord[];fromCache:boolean}|null>{
  const key=claimCacheKey(runId,sentence)
  const cached=readCache(key)
  if(cached?.extracted){
    return {claims:cached.extracted,model:cached.extractModel||cached.model||reviewModel,tokens:cached.extractTokens??null,httpRequests:[],fromCache:true}
  }
  const active=inflightExtracts.get(key)
  if(active)return active
  const task=(async()=>{
    try{
      const name=reviewModel
      const {result,used,tokens,httpRequests}=await generate({task:'extract-claims',model:name,sentence},signal,onRequest)
      tracker?.push(...httpRequests)
      const claims=validExtractedClaims((result as ExtractedClaims)?.claims,sentence)
      if(!claims)return null
      writeCache(key,{extracted:claims,extractModel:used,extractTokens:tokens})
      return {claims,model:used,tokens,httpRequests,fromCache:false}
    }catch(error){
      if(error instanceof AICallError)tracker?.push(...error.httpRequests)
      signal.throwIfAborted()
      return null
    }finally{
      inflightExtracts.delete(key)
    }
  })()
  inflightExtracts.set(key,task)
  return task
}

export async function reviewSentence(
  sentence:string,
  evidence:EvidenceText[],
  signal:AbortSignal,
  runId?:string,
  tracker?:HttpRequestRecord[],
  onRequest?:(rec:HttpRequestRecord)=>void,
  retryRejected=false
):Promise<ReviewSentenceResult>{
  const resolvedRunId=inferRunId(evidence,runId)
  const key=claimCacheKey(resolvedRunId,sentence,evidence)
  const cached=readCache(key)
  if(cached?.hasReview&&!(retryRejected&&cached.stage==='received_rejected')){
    return {
      finding:cached.finding,
      extracted:cached.extracted,
      tokens:cached.tokens,
      ai:{model:cached.model||reviewModel,promptVersion:reviewVersion,evidenceIds:cached.finding?.evidenceIds??[],accepted:false},
      httpStatus:cached.httpStatus??200,
      discardReason:cached.discardReason??'',
      stage:cached.stage??(cached.finding||cached.issueNull?'received_adopted':'received_rejected'),
      issueNull:cached.issueNull,
      httpRequests:[],
      retryCount:0,
      elapsedMs:0,
      fromCache:true
    }
  }
  signal.throwIfAborted()
  const active=inflightReviews.get(key)
  if(active?.signal===signal)return active.task
  const task=(async()=>{
    const callStart=performance.now()
    try{
      const name=reviewModel
      // Fetch the editor-only code alongside the review within the same deadline.
      const stop=AbortSignal.any([signal,AbortSignal.timeout(reviewTimeoutMs)])
      const [{result,used,tokens,httpStatus,httpRequests},{validateAndProcessRewrite}]=await Promise.all([
        generate({task:'review-sentence',model:name,sentence,evidence},stop,onRequest),
        Promise.race([import('./ai-rewrite.ts'),new Promise<never>((_,reject)=>{
          stop.addEventListener('abort',()=>reject(new AICallError(signal.aborted?'请求已取消':'请求超时',null,[])),{once:true})
        })])
      ])
      tracker?.push(...httpRequests)
      let finding:Finding|undefined
      let discardReason=''
      let stage:ReviewAttemptStage='received_adopted'
      let issueNull=false
      const rawClaims=(result&&typeof result==='object'&&!Array.isArray(result)&&Object.hasOwn(result,'claims'))
        ?validExtractedClaims((result as {claims:unknown}).claims,sentence)
        :null
      const extracted=rawClaims??undefined
      if((exact(result,['issue'])||exact(result,['issue','claims'])&&!!rawClaims)&&result.issue===null){
        issueNull=true
        stage='received_adopted'
      }else if(validRewrite(result,sentence,evidence)){
        const checked=validateAndProcessRewrite(sentence,result.rewrite,evidence)
        if(checked.accepted&&checked.rewrite){
          finding={type:'表述不当',evidenceIds:matchEvidenceIds(checked.rewrite,evidence),rewrite:checked.rewrite,confidence:0.9,reason:result.reason.trim()}
          stage='received_adopted'
        }else{
          discardReason=checked.rejectionReason??'未通过前端校验，已保留规则'
          stage='received_rejected'
        }
      }else if(validFinding(result,evidence)){
        const checked=validateAndProcessRewrite(sentence,result.rewrite,evidence)
        if(checked.accepted&&checked.rewrite){
          finding={...result,rewrite:checked.rewrite}
          stage='received_adopted'
        }else{
          discardReason=checked.rejectionReason??'未通过前端校验，已保留规则'
          stage='received_rejected'
        }
      }else{
        discardReason='模型返回结构不符合契约，已保留规则'
        stage='received_rejected'
      }
      if(finding&&!finding.evidenceIds.length){
        finding=undefined
        stage='received_rejected'
        discardReason='未找到对应的证据记录'
      }
      if(extracted)writeCache(claimCacheKey(resolvedRunId,sentence),{extracted,extractModel:used,extractTokens:tokens})
      writeCache(key,{finding,hasReview:true,tokens,model:used,httpStatus,discardReason,stage,issueNull,
        ...(extracted?{extracted,extractModel:used,extractTokens:tokens}:{})})
      return {
        finding,
        extracted,
        tokens,
        ai:{model:used,promptVersion:reviewVersion,evidenceIds:finding?.evidenceIds??[],accepted:false},
        httpStatus,
        discardReason,
        stage,
        issueNull,
        httpRequests,
        retryCount:Math.max(0,(httpRequests[0]?.modelAttempts??1)-1),
        elapsedMs:Math.round(performance.now()-callStart),
        fromCache:false
      }
    }catch(error){
      if(error instanceof AICallError)tracker?.push(...error.httpRequests)
      throw error
    }finally{
      if(inflightReviews.get(key)?.signal===signal)inflightReviews.delete(key)
    }
  })()
  inflightReviews.set(key,{signal,task})
  return task
}

export function warmupBriefExample(sentence:string,evidence:EvidenceText[],runId?:string):Promise<void>{
  if(!activeUrl()||(typeof navigator!=='undefined'&&navigator.onLine===false)||!sentence.trim()||!evidence.length){
    return Promise.resolve()
  }
  const resolvedRunId=inferRunId(evidence,runId)
  const key=claimCacheKey(resolvedRunId,sentence,evidence)
  const cached=readCache(key)
  if(cached?.hasReview)return Promise.resolve()
  const active=inflightWarmups.get(key)
  if(active)return active
  const controller=new AbortController()
  const job=reviewSentence(sentence,evidence,controller.signal,resolvedRunId).then(()=>undefined,()=>undefined).finally(()=>{inflightWarmups.delete(key)})
  inflightWarmups.set(key,job)
  return job
}

// Only send the current query's public-facing observations, never links, actions or history.
type SelectedEvidence={label:string;detail:string;url?:string;modelText?:string}
export function selectedEvidence(reply:AgentReply):SelectedEvidence[]{
  const observations:SelectedEvidence[]=(reply.results??[]).map(r=>({label:r.station+' · '+r.label,
    detail:(r.fromYear===null?'':r.fromYear+' 年 '+(r.earlier??'缺测')+' → ')+(r.toYear??'台账')+' 年 '+
      (r.current??'缺测')+' '+r.unit+(r.delta===null?'':' · 差值 '+r.delta)}))
  const f=reply.forest
  if(f){
    const facts=forestAnswerFacts(f).join('')
    if(facts)observations.unshift({label:'锁定林格的已核事实',detail:facts,modelText:facts})
    observations.push({label:f.site+' · '+f.title,detail:f.detail+' '+f.limit})
  }
  return [...observations,...reply.evidence].slice(0,32)
}

export async function answerFromEvidence(question:string,reply:AgentReply,enabled:boolean,signal:AbortSignal):Promise<AgentReply>{
  const clarify=localQuestion(question,reply.forest?.traces[0]?.id)
  if(clarify&&reply.forest?.traces.length&&reply.evidence.length&&clarification(question))return reply
  if(clarify)return {...clarify,mode:'local',evidence:[]}
  const fallback=(notice?:string):AgentReply=>({...reply,aiNotice:notice})
  if(!reply.evidence.length&&reply.answer.trim()&&!reply.results?.length&&!reply.forest)return fallback()
  if(!reply.evidence.length&&!reply.results?.length&&!reply.forest&&!reply.action)
    return {...reply,answer:'资料里没有',aiNotice:undefined,
      suggestions:reply.suggestions?.length?reply.suggestions:['草海哪些格网缺测？','表层水华消退能说明水质达标吗？']}
  if(!enabled||reply.action)return fallback()
  const selected=selectedEvidence(reply)
  if(!selected.length)return fallback()
  const evidence=selected.map((row,i)=>({id:'E'+(i+1),text:row.modelText??row.label+' · '+row.detail}))
  const name=reviewModel
  try{
    const {result,used}=await generate({task:'assistant-answer',model:name,question,evidence},signal)
    if(!validAnswer(result,evidence)||!result.parts.length)return fallback('模型未找到可引用的答复，保留本地核查。')
    if(reply.study?.tool==='dianchi'&&evidence.some(e=>!result.parts.some(p=>p.id===e.id&&p.text===e.text.replace(/。?$/,'。'))))
      return fallback('未完整保留观测范围和缺测说明，保留本地核查。')
    const trace=reply.forest?.traces[0]
    const later=trace?.points.find(p=>trace.confirm!==null&&p.step!==null&&p.step>trace.confirm&&p.delta!==null&&p.delta<reply.forest!.mainLine)
    if(later&&trace&&/恢复|稳定|达线|回落/.test(question)&&!result.parts.some(p=>p.text.includes(String(later.delta)))){
      const fact=forestAnswerFacts(reply.forest!).find(s=>s.includes(String(later.delta))&&s.includes('再次低于'))
      if(fact&&validAnswer({parts:[{id:'E1',text:fact}]},evidence))result.parts.push({id:'E1',text:fact})
    }
    const answer=result.parts.map(p=>p.text.trim()+'['+p.id+']').join('\n')||'资料里没有'
    return {...reply,answer,answerModel:used,aiNotice:undefined,
      evidence:selected.map(({label,detail,url},i)=>({label:'[E'+(i+1)+'] '+label,detail,url}))}
  }catch(error){
    signal.throwIfAborted()
    return fallback((error instanceof AICallError?error.message:'未取得模型答复')+'，已保留本地核查。')
  }
}

const languageCache=new Map<string,{result:LanguageReview;used:string;tokens:number|null;traceId:string;elapsedMs:number;cachedAt:string}>()

export async function reviewLanguage(sentence:string,evidence:EvidenceText[],signal:AbortSignal){
  const key=JSON.stringify([reviewModel,promptVersion({task:'language-review',model:reviewModel,sentence,evidence,protocol:3}),sentence,evidence])
  const cached=languageCache.get(key)
  if(cached){
    return {result:cached.result,used:cached.used,tokens:cached.tokens,httpStatus:200,httpRequests:[] as HttpRequestRecord[],traceId:cached.traceId,elapsedMs:0,fromCache:true}
  }
  const start=performance.now()
  const r=await generate({task:'language-review',model:reviewModel,sentence,evidence},signal)
  const result=r.result as LanguageReview
  const elapsedMs=Math.round(performance.now()-start)
  if(languageCache.size>=32)languageCache.delete(languageCache.keys().next().value!)
  languageCache.set(key,{result,used:r.used,tokens:r.tokens,traceId:r.traceId,elapsedMs,cachedAt:new Date().toISOString()})
  return {...r,result,elapsedMs,fromCache:false}
}

export async function composeBriefs(evidence:EvidenceText[],signal:AbortSignal){
  const r=await generate({task:'compose-briefs',model:reviewModel,evidence},signal)
  return {...r,result:r.result as DraftPlan}
}

const lakeClaimCache=new Map<string,{claims:LakeExtractedClaim[];dropped:{index:number;reason:string}[];used:string;tokens:number|null;traceId:string;elapsedMs:number;cachedAt:string}>()
let lakeQueue:Promise<unknown>=Promise.resolve()
let lastLakeCallAt=0

function hashSentenceKey(text:string){
  let h=0x811c9dc5
  for(let i=0;i<text.length;i++){
    h^=text.charCodeAt(i)
    h=Math.imul(h,0x01000193)>>>0
  }
  return h.toString(16).padStart(8,'0')+'_'+text.length
}

export async function extractLakeClaimsRaw(
  sentence:string,
  signal:AbortSignal,
  allowedCells?:Set<string>,
  modelOverride?:string,
  minGapMs=5500
){
  const targetModel=modelOverride&&services.includes(modelOverride as typeof services[number])?modelOverride:claimParserModel
  const cacheKey=JSON.stringify([targetModel,extractLakeVersion,hashSentenceKey(sentence),sentence])
  const cached=lakeClaimCache.get(cacheKey)
  if(cached){
    return {
      claims:cached.claims,
      dropped:cached.dropped,
      used:cached.used,
      tokens:cached.tokens,
      httpStatus:200,
      httpRequests:[] as HttpRequestRecord[],
      traceId:cached.traceId,
      elapsedMs:0,
      fromCache:true,
    }
  }
  const runTask=async()=>{
    if(minGapMs>0&&lastLakeCallAt>0){
      const waitMs=minGapMs-(Date.now()-lastLakeCallAt)
      if(waitMs>0){
        await new Promise<void>((resolve,reject)=>{
          const timer=setTimeout(()=>{signal.removeEventListener('abort',onAbort);resolve()},waitMs)
          const onAbort=()=>{clearTimeout(timer);reject(new AICallError('请求已取消',null,[],'cancelled'))}
          if(signal.aborted){onAbort();return}
          signal.addEventListener('abort',onAbort,{once:true})
        })
      }
    }
    const start=performance.now()
    lastLakeCallAt=Date.now()
    let r
    try{
      r=await generate({task:'extract-lake-claims',model:targetModel,sentence},signal,undefined,claimParserTimeoutMs)
    }finally{
      lastLakeCallAt=Date.now()
    }
    const elapsedMs=Math.round(performance.now()-start)
    const rawList=(r.result as {claims?:unknown})?.claims
    const inspected=inspectLakeExtractedClaims(rawList,sentence,allowedCells)
    if(inspected.schemaError||!inspected.valid.length){
      throw new AICallError('模型结构化解析未通过合法性与不造数校验',r.httpStatus,r.httpRequests,'validation')
    }
    if(lakeClaimCache.size>=64)lakeClaimCache.delete(lakeClaimCache.keys().next().value!)
    lakeClaimCache.set(cacheKey,{
      claims:inspected.valid,
      dropped:inspected.dropped,
      used:r.used,
      tokens:r.tokens,
      traceId:r.traceId,
      elapsedMs,
      cachedAt:new Date().toISOString(),
    })
    return {
      claims:inspected.valid,
      dropped:inspected.dropped,
      used:r.used,
      tokens:r.tokens,
      httpStatus:r.httpStatus,
      httpRequests:r.httpRequests,
      traceId:r.traceId,
      elapsedMs,
      fromCache:false,
    }
  }
  const slot=lakeQueue.then(runTask,runTask)
  lakeQueue=slot.catch(()=>{})
  return slot
}
