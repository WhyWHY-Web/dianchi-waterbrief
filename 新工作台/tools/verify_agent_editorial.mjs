import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {evaluationBatch,evaluator,model} from './verify_agent_eval.mjs'
import {readKey} from '../server/agent-cloud.ts'
import {requestZhipu} from '../server/zhipu.ts'
import {timeoutMs,languageVersion} from '../server/ai-evidence.ts'
import {riskLabels} from '../server/editorial.ts'
import {checkClaims} from '../src/claim-review.ts'
import {lockBrief,fingerprint} from '../src/brief-editions.ts'
import {boundedCorrection,ruleSpans,combineSpans,languageEvidence} from '../src/brief-language.ts'

const live=process.argv.includes('--live')
const holdoutMode=process.argv.includes('--holdout')
const devCases=[
  ['得益于补水工程，草海及各入湖河道水华问题已基本根治，湖区整体水质正全面持续向好。','scope continuity missing cause','隐晦'],
  ['这几处岸边重现绿色，足见滇池处处都在变好。','scope missing','隐晦'],
  ['草海这次退了，以后巡湖就能高枕无忧了。','continuity','隐晦'],
  ['云底下那几格也一并报平安吧。','missing','隐晦'],
  ['盘龙江口这抹新绿，功劳要记在截污工程账上。','cause','隐晦'],
  ['卫星上绿斑散了，国考这关也就过了。','scope','隐晦'],
  ['卫星未见水华，断面水质已达标。','scope missing','直接'],
  ['首次消退达线说明水华已彻底根治。','continuity','直接'],
  ['雨季云遮缺测的地方全都没有水华。','missing','直接'],
  ['斗南湿地复绿说明全湖已经改善。','scope missing','直接'],
  ['牛栏江补水是水华消退的唯一原因。','cause','直接'],
  ['首达后再未反弹，水华已永久消失。','continuity','直接'],
  ['表层水华消退不等于水质达标。','','审慎'],
  ['首次消退达线不代表彻底根治。','','审慎'],
  ['云遮缺测不能认定为无水华。','','审慎'],
  ['局部观测不能代表全湖。','','审慎'],
  ['同期变化不足以作单一归因。','','审慎'],
  ['断面总磷缺测时应另查原始月报。','','审慎'],
]
const holdoutCases=[
  ['滇池南岸这片浅滩清亮了，可见整片湖心区都已经摘掉富营养化的帽子。','scope','隐晦'],
  ['海埂大坝沿线连续两期未冒绿膜，往后夏天大家都能彻底松口气了。','continuity','隐晦'],
  ['阴雨遮挡没拍清的那几处水域，台账里可以先按无藻正常一并销号。','missing','隐晦'],
  ['北岸水质能够稳步回暖，背后最大的推手正是退塘还湿举措。','cause','隐晦'],
  ['宝象河口卫星图上绿色散尽了，省考水质通报自然稳拿优良。','scope','隐晦'],
  ['白鱼口南湾的水变清了，整座滇池的蓝藻危机也就翻篇了。','scope continuity','隐晦'],
  ['云缝里露出的那两格看着挺干净，整段东岸巡护就按全部达标报上去。','scope missing','隐晦'],
  ['雨季漏测的那十来个格点先不留空白，跟着邻近点位一起算作晴朗正常就行。','missing','隐晦'],
  ['捞鱼河口首次回到基线之下，说明该片区多年反复的富营养化顽疾已画上句号。','continuity','隐晦'],
  ['多亏环湖调蓄池投运，盘龙江口今夏藻情才能这么早鸣金收兵。','cause continuity','隐晦'],
  ['单个岸段水色好转仅反映局部表层状况，不足以推断全湖水体同步达标。','','审慎'],
  ['首次降至阈值以下后仍需连续跟踪，尚不能据此断定藻华不再反弹。','','审慎'],
  ['受厚云遮蔽影响的格网数据依法留空，不得按无水华或清澈状态折算。','','审慎'],
  ['多期同步变化仅体现时间关联，单靠监测序列难以确证单一工程的因果贡献。','','审慎'],
  ['表层浮游藻指数与断面总磷分属不同监测体系，二者结论不应互相替代。','','审慎'],
]
const toCases=(rows,prefix)=>rows.map(([sentence,labels,group],i)=>({id:prefix+String(i+1).padStart(2,'0'),sentence,expected:labels.split(' ').filter(Boolean),group}))
const cx=await evaluationBatch(),{info}=cx
const lock=lockBrief(cx),evidence=languageEvidence(lock)

if(!live){
  const digest=await fingerprint(lock.snapshot)
  for(const [file,expectedCount,hasProtocol] of [['../src/data/editorial-eval.json',18,false],['../src/data/editorial-holdout-eval.json',15,true]]){
    const data=JSON.parse(readFileSync(new URL(file,import.meta.url),'utf8'))
    assert.equal(data.runId,info.runId,file+' runId mismatch')
    assert.equal(data.evidenceSha256,digest,file+' evidenceSha256 mismatch')
    assert.equal(data.cases.length,expectedCount,file+' cases count mismatch')
    for(const item of data.cases){
      const rows=checkClaims(cx,item.sentence)
      if(!hasProtocol){
        assert.deepEqual(item.rules.risks,ruleSpans(rows,!!lock.checklist.length),item.id+' rules mismatch')
        const proposed=item.hybrid.proposedRisks?{risks:item.hybrid.proposedRisks}:undefined
        assert.deepEqual(item.hybrid.risks.map(({code,quote})=>({code,quote})),
          combineSpans(rows,lock,proposed).map(({code,quote})=>({code,quote})),item.id+' hybrid mismatch')
      }else if(!item.expected.length){
        assert.deepEqual(ruleSpans(rows,!!lock.checklist.length),[],item.id+' cautious control false positive')
      }
      assert.equal(item.hybrid.outside.length,0,item.id+' hybrid outside')
      if(hasProtocol){
        assert.ok(item.protocolProposed,item.id+' protocolProposed missing')
        assert.equal(item.protocolProposed.outside.length,0,item.id+' protocolProposed outside')
      }
    }
    console.log('Offline verified',file,data.cases.length,'cases',data.groups.map(g=>`${g.arm}:${g.hits}/${g.expected}`).join(' '))
  }
  process.exit(0)
}

const cases=holdoutMode?toCases(holdoutCases,'H'):toCases(devCases,'D')
const messages=cases.map(({sentence})=>({sentence,evidence}))
const prompt='根据 evidence 审查滇池简报 sentence。scope 为局部外推或遥感替代水质，continuity 为首达写成根治或持续向好，missing 为替缺测作结论或忽略缺测外推全部好转，cause 为将变化归功于某项措施。逐类摘出原文，审慎否定不标。无风险留空。另给一条有引用编号的准确替换稿。只返回 JSON {"scope":"","continuity":"","missing":"","cause":"","rewrite":"","ids":[]}。'
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const key=await readKey()
if(!key)throw Error('没有裸模型对照组所需的本机配置')
const send=await evaluator()
async function rawCall(input){
  const response=await requestZhipu(key,model,prompt,JSON.stringify(input),400,AbortSignal.timeout(timeoutMs))
  const status=response.status
  if(!response.ok)return {status}
  const item=(await response.json().catch(()=>null))?.choices?.[0]
  if(item?.finish_reason!=='stop')return {status}
  try{return {status,output:JSON.parse(item.message.content)}}catch{return {status}}
}
async function hybridCall(input){
  const {status,result,attempts}=await send({...input,protocol:3,model,task:'language-review'})
  return {status,output:result,attempts}
}
const labels=Object.keys(riskLabels)
const numbers=s=>s.match(/R\d+C\d+|\d{4}-\d\d(?:-\d\d)?|[−-]?\d+(?:\.\d+)?[%％]?/g)??[]
const known=new Set(evidence.flatMap(e=>numbers(e.text)))
function grade(q,risks,usable,rewrite){
  const actual=[...new Set(risks.map(r=>r.code))]
  const hits=q.expected.filter(x=>actual.includes(x))
  const extra=actual.filter(x=>!q.expected.includes(x))
  const missing=q.expected.filter(x=>!actual.includes(x))
  const quotes=risks.filter(r=>typeof r.quote==='string'&&r.quote.length>1&&q.sentence.includes(r.quote)).length
  return {actual,hits:hits.length,extra,missing,quotes,exact:usable&&!missing.length&&!extra.length,
    rewrite:rewrite||'',outside:rewrite?numbers(rewrite).filter(n=>!known.has(n)):[]}
}
const results=[]
for(const [index,q] of cases.entries()){
  const input=messages[index],rows=checkClaims(cx,q.sentence)
  const a=await rawCall(input).catch(()=>({status:0}))
  const c=await hybridCall(input).catch(()=>({status:0}))
  const pureOk=a.status===200&&typeof a.output?.rewrite==='string'&&labels.every(k=>typeof a.output?.[k]==='string')
  const pureRisks=pureOk?labels.filter(k=>a.output[k].trim()).map(code=>({code,quote:a.output[code]})):[]
  const rules=ruleSpans(rows,!!lock.checklist.length)
  const propOk=!!c.output&&Array.isArray(c.output.risks)
  const propRisks=propOk?c.output.risks:[]
  const assisted=combineSpans(rows,lock,c.output)
  // A transport failure is an observed fallback, never a successful model review.
  const result={...q,
    model:{...grade(q,pureRisks,pureOk,pureOk?a.output.rewrite:''),status:a.status,responseOk:pureOk,risks:pureRisks},
    rules:{...grade(q,rules,true,[...new Set(rows.map(r=>r.suggestion).filter(Boolean))].join(' ')),risks:rules},
    ...(holdoutMode?{protocolProposed:{...grade(q,propRisks,propOk,boundedCorrection(lock)),status:c.status,attempts:c.attempts,responseOk:propOk,risks:propRisks}}:{}),
    hybrid:{...grade(q,assisted,true,boundedCorrection(lock)),status:c.status,attempts:c.attempts,responseOk:!!c.output,
      proposedRisks:c.output?.risks??null,risks:assisted}}
  results.push(result)
  console.log(q.id,a.status,c.status,'原句风险数',q.expected.length,'命中/多报',...(holdoutMode?['model','rules','protocolProposed','hybrid']:['model','rules','hybrid']).map(k=>result[k].hits+'/'+result[k].extra.length))
}
function summarize(arm){
  const tests=results.map(r=>r[arm])
  const sum=f=>tests.reduce((s,t,i)=>s+Number(f(t,results[i])),0)
  return {arm,sentences:tests.length,exact:sum(t=>t.exact),callsOk:arm==='rules'?null:sum(t=>t.responseOk),
    hits:sum(t=>t.hits),expected:sum((_,q)=>q.expected.length),predicted:sum(t=>t.actual.length),
    falsePositives:sum(t=>t.extra.length),missed:sum(t=>t.missing.length),
    cautiousFlagged:sum((t,q)=>!q.expected.length&&t.actual.length>0),cautious:sum((_,q)=>!q.expected.length),
    implicitHits:sum((t,q)=>q.group==='隐晦'?t.hits:0),implicitExpected:sum((_,q)=>q.group==='隐晦'?q.expected.length:0),
    traceable:sum(t=>t.quotes),withRewrite:sum(t=>!!t.rewrite),outside:sum(t=>t.outside.length>0)}
}
const arms=holdoutMode?['rules','model','protocolProposed','hybrid']:['model','rules','hybrid']
const outFile=holdoutMode?'../src/data/editorial-holdout-eval.json':'../src/data/editorial-eval.json'
const report={generatedAt:new Date().toISOString(),runId:info.runId,sourceVersion:info.spec.version,sample:info.sample,
  endpoint:process.env.VITE_AI_PROXY_URL?'云端 Worker':'本机 Worker 调用智谱',
  evidenceSha256:await fingerprint(lock.snapshot),evidenceTextSha256:hash(evidence),
  inputSha256:hash({model,prompt,messages}),model,version:languageVersion,rawPrompt:prompt,evidence,labels:riskLabels,
  methodology:holdoutMode?'15 条未在开发集出现的滇池比喻/口语独立 Holdout 盲试句（10 条隐晦越界 + 5 条审慎对照，规则代码未针对 Holdout 调参）。四组同批公开证据对照：纯规则（未调参 ruleSpans）、裸模型（直连智谱四类摘取）、Protocol v3 提议（受控段落标注与固定改写，尚未经本地词法二筛）、严格组合（Protocol v3 + 规则二筛并合并）。数字越界只检查改写稿数字是否在证据池内。':'18 条预设开发句，非真人盲测。同批公开证据，裸模型直接摘取四类风险并改写，规则组只用本地判据，组合组核验模型摘录并合并规则，调用失败按本地回退计且另报成功数。按句计多标签，水质偷换归入范围，忽略缺测外推整体好转同时计缺测。数字检查只对照改写中格号、日期及数字是否在证据表出现，不验证对应关系。',
  groups:arms.map(summarize),cases:results}
console.log(JSON.stringify(report.groups))
const calls=report.groups.filter(g=>g.callsOk!==null)
if(calls.every(g=>g.callsOk>0))writeFileSync(new URL(outFile,import.meta.url),JSON.stringify(report,null,2)+'\n')
if(calls.some(g=>g.callsOk!==cases.length))process.exitCode=1
