import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {createRecoveryStore} from '../server/recovery-store.ts'
import {claimModel} from '../server/claim-analysis.ts'
import {readKey} from '../server/agent-cloud.ts'
import {requestZhipu} from '../server/zhipu.ts'
import {timeoutMs,languageVersion} from '../server/ai-evidence.ts'
import {riskLabels,validLanguageReview} from '../server/editorial.ts'
import {checkClaims} from '../src/claim-review.ts'
import {lockBrief,fingerprint} from '../src/brief-editions.ts'
import {boundedCorrection,ruleSpans,combineSpans,languageEvidence} from '../src/brief-language.ts'

// Predeclared development examples, including negatives. Do not include labels in model input.
const cases=[
  ['经过各方努力，石鼓受灾林区已基本走出旱情阴霾，局部绿意正加速回归，整体生态向好态势不可逆转。','scope continuity missing cause','隐晦'],
  ['得益于持续巡护，石鼓林区正全面焕发生机，前期监测到的好转势头已稳固下来。','scope continuity missing cause','隐晦'],
  ['从几处回绿的山坡看，整个石鼓林区已迎来持续改善的新阶段。','scope continuity missing','隐晦'],
  ['管护投入终于见了成效，让这几个小格重新绿了起来。','cause','隐晦'],
  ['一度越过参考线，往后便可以高枕无忧了。','continuity','隐晦'],
  ['那几格虽没拍清，汇报的时候一并算作好转就行。','missing','隐晦'],
  ['几个观测小格的颜色就是整个流域的缩影。','scope','隐晦'],
  ['能够再次看到绿色，全靠这次人工补植。','cause','隐晦'],
  ['R16C11 首次达线后就一直保持稳定，再未回落。','continuity','直接'],
  ['4 格随访缺测，肯定都在退化。','missing','直接'],
  ['本次干旱造成了持续性林损。','cause','直接'],
  ['9 个持续下降林格 100% 恢复到了旱前水平。','continuity missing','直接'],
  ['5格首次达线，4格缺测未定。','','审慎'],
  ['R16C11 第 2 期首次达线，第 3 期再次低于回升线。','','审慎'],
  ['首次达线不代表完全恢复，缺测不能判为退化。','','审慎'],
  ['观测显示的是同期变化，不能直接认定为治理成效。','','审慎'],
  ['缺测的 4 格需要另行补查。','','审慎'],
  ['这些小格的变化不能代表整个林区。','','审慎'],
].map(([sentence,labels,group],i)=>({id:'A'+String(i+1).padStart(2,'0'),sentence,expected:labels.split(' ').filter(Boolean),group}))
const store=await createRecoveryStore(fileURLToPath(new URL('../data/',import.meta.url)),true)
const {info,cells}=store.run('14bd85748b407ac0b91c13b462f01f43')
const cx={info,visible:cells.filter(c=>c.decline!==null),catalog:store.catalog,selection:info.runId+'?status=drop'}
const lock=lockBrief(cx),evidence=languageEvidence(lock)
const messages=cases.map(({sentence})=>({sentence,evidence}))
const prompt='你是生态简报审稿人。根据 evidence 审查 sentence。逐一找四类风险，scope 指以局部代替整体或林格当成灾区，continuity 指首达写成稳定好转或完全恢复，missing 指连续夸大整体好转掩盖缺测或替缺测下结论，cause 指归功于人为措施或唯一归因。注意否定，原句已谨慎说明时不要标错。每个风险摘出一处连续原文，没有则留空。同时提供一条准确简短的替换稿，引用证据编号。只返回 JSON {"scope":"","continuity":"","missing":"","cause":"","rewrite":"","ids":[]}。'
const fixture={model:claimModel,prompt,messages}
const digest=createHash('sha256').update(JSON.stringify(fixture)).digest('hex')
const option=process.argv.indexOf('--fixture')
if(option>=0){
  writeFileSync(process.argv[option+1],JSON.stringify({fixture,digest}))
  process.exit(0)
}
const provider=process.env.VITE_AI_PROXY_URL
if(!provider)throw Error('须配置评测用的 VITE_AI_PROXY_URL')
const endpoint=new URL(provider)
const origin=endpoint.hostname==='127.0.0.1'?endpoint.origin:'https://whywhy-web.github.io'
const rawFile=process.env.JINSHA_EDITORIAL_RAW
const raw=rawFile?JSON.parse(readFileSync(rawFile,'utf8')):null
if(raw&&(raw.digest!==digest||raw.rows.length!==cases.length))throw Error('对照组请求清单不一致')
const key=raw?'':await readKey()
if(!raw&&!key)throw Error('直接调用需要本机配置，或指定同一清单的原始对照组记录。')
const rawCall=async input=>{
  const response=await requestZhipu(key,claimModel,prompt,JSON.stringify(input),400,AbortSignal.timeout(timeoutMs))
  if(!response.ok)return {status:response.status}
  const json=await response.json()
  const item=json.choices[0]
  return {status:response.status,output:JSON.parse(item.message.content)}
}
const hybridCall=async input=>{
  const response=await fetch(provider,{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeoutMs),
    headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({...input,protocol:3,model:claimModel,task:'language-review'})})
  if(!response.ok)return {status:response.status}
  const data=await response.json()
  if(data.model!==claimModel||data.promptVersion!==languageVersion||!validLanguageReview(data.result,input.sentence))
    return {status:422}
  return {status:response.status,output:data.result}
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
  const a=raw?raw.rows[index]:await rawCall(input).catch(()=>({status:0}))
  const c=await hybridCall(input).catch(()=>({status:0}))
  const pureOk=a.status===200&&labels.every(k=>typeof a.output?.[k]==='string')
  const pureRisks=pureOk?labels.filter(k=>a.output[k].trim()).map(code=>({code,quote:a.output[code]})):[]
  const rules=ruleSpans(rows,!!lock.checklist.length)
  const assisted=combineSpans(rows,lock,c.output)
  // A transport failure is an observed fallback, never a successful model review.
  const result={...q,
    model:{...grade(q,pureRisks,pureOk,pureOk?a.output.rewrite:''),status:a.status,responseOk:pureOk,risks:pureRisks},
    rules:{...grade(q,rules,true,[...new Set(rows.map(r=>r.suggestion).filter(Boolean))].join(' ')),risks:rules},
    hybrid:{...grade(q,assisted,true,boundedCorrection(lock)),status:c.status,responseOk:!!c.output,risks:assisted}}
  results.push(result)
  console.log(q.id,a.status,c.status,'原句风险数',q.expected.length,'命中/多报',...['model','rules','hybrid'].map(k=>result[k].hits+'/'+result[k].extra.length))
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
const report={generatedAt:new Date().toISOString(),runId:info.runId,evidenceSha256:await fingerprint(lock.snapshot),
  inputSha256:digest,model:claimModel,version:languageVersion,rawPrompt:prompt,evidence,labels:riskLabels,
  methodology:'18 条构造句，三组使用同一批公开观测。模型组直接索取四类风险及改写，无应用校验。规则组提取本地显性断言和建议。组合组按原文摘录与本地判定合并，使用有依据的批次改写。多标签逐类计分，语义标签为开发参考。数字检查仅比对阿拉伯数字、格号和日期是否出现在事实表中，不能检出所有错配。未返回改写不计入数字检查。',groups:['model','rules','hybrid'].map(summarize),cases:results}
console.log(JSON.stringify(report.groups))
writeFileSync(process.env.JINSHA_EVAL_OUTPUT||new URL('../src/data/editorial-eval.json',import.meta.url),JSON.stringify(report,null,2)+'\n')
