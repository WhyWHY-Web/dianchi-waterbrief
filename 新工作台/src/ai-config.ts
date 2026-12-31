import {claimParserTimeoutMs as sharedParserTimeoutMs,desktopEvidenceEndpoint,desktopEvidenceOrigin,services,timeoutMs,type AIRequest} from '../server/ai-evidence.ts'

const env=(import.meta as {env?:Record<string,string|boolean|undefined>}).env??{}
const hasDom=typeof location!=='undefined'&&typeof document!=='undefined'
const nativeService=!!env.PROD&&hasDom&&desktopEvidenceOrigin(location.origin)&&document.documentElement.dataset.jinshaMode!=='public'
const url=(typeof env.VITE_AI_PROXY_URL==='string'?env.VITE_AI_PROXY_URL.trim():'')||(nativeService?desktopEvidenceEndpoint:'')
const model=typeof env.VITE_AI_MODEL==='string'?env.VITE_AI_MODEL.trim():''
export const activeUrl=()=>{
  if(url)return url
  const override=(globalThis as {__JINSHA_TEST_AI_URL__?:unknown}).__JINSHA_TEST_AI_URL__
  return typeof override==='string'?override:''
}
export const aiConfigured=!!url
export const isAiConfigured=()=>!!activeUrl()
export const aiClaimParserDefaultFlag=env.VITE_AI_CLAIM_PARSER==='1'||(hasDom&&new URLSearchParams(location.search).get('ai_parser')==='1')
export const reviewModel=model||services[1]
export const claimParserModel=model||services[1]
export const reviewTimeoutMs=timeoutMs
export const claimParserTimeoutMs=sharedParserTimeoutMs
export const unavailable='本地规则核查'

export const reviewProgress=['本地核查已就绪，正在送审','正在比对原句与证据',`仍在核对，${reviewTimeoutMs/1000} 秒内未完成将保留本地结论`] as const

export type FailureKind='connection'|'timeout'|'format'|'validation'|'rate_limit'|'cancelled'|'upstream'
export type HttpRequestRecord={
  task:AIRequest['task']
  httpStatus:number|null
  ok:boolean
  elapsedMs:number
  isRetry?:boolean
  modelAttempts?:number
  traceId?:string
  clientSentAt?:string
  clientReceivedAt?:string
  workerMs?:number|null
  upstreamMs?:number|null
  stage?:string
  failureKind?:FailureKind
  error?:string
}
export type ReviewAttemptStage='sent_pending'|'timeout_fallback'|'received_rejected'|'received_adopted'
export class AICallError extends Error{
  httpStatus:number|null
  httpRequests:HttpRequestRecord[]
  traceId?:string
  failureKind?:FailureKind
  upstreamStatus?:number|null
  upstreamCode?:string
  constructor(message:string,httpStatus:number|null,httpRequests:HttpRequestRecord[],failureKind?:FailureKind,upstreamStatus?:number|null,upstreamCode?:string){
    super(message)
    this.httpStatus=httpStatus
    this.httpRequests=httpRequests
    this.traceId=httpRequests.at(-1)?.traceId
    this.failureKind=failureKind??httpRequests.at(-1)?.failureKind
    this.upstreamStatus=upstreamStatus??null
    this.upstreamCode=upstreamCode
  }
}
