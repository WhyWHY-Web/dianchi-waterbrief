import {validAnswer,validOutput,validRequest} from '../server/ai-request.ts'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {clarification,validDraftPlan,validLanguageReview} from '../server/editorial.ts'
import {answerFromEvidence} from '../src/ai-client.ts'
import {modelData,outputProblem} from '../server/ai-response.ts'
import worker from '../worker/index.ts'
import {createRecoveryStore} from '../server/recovery-store.ts'
import {answerVersion,extractVersion,grounded,reviewVersion,services,validFinding,validRewrite,timeoutMs,workerTimeoutMs} from '../server/ai-evidence.ts'
import {checkClaims,initialClaims,sentenceEvidence,validClaims,canIssue,reviewedText,demoDraft} from '../src/claim-review.ts'
import {countSentences,dedupeConsecutiveClauses,postProcessRewrite,splitClausesByPeriod,validateAndProcessRewrite} from '../src/ai-rewrite.ts'
import {extractClaims,reviewSentence,reviewTimeoutMs,warmupBriefExample} from '../src/ai-client.ts'

import {runLive,gradeAnswer} from './verify_agent_eval.mjs'
if(process.argv.includes('--live')){
  await runLive()
  process.exit(process.exitCode??0)
}
for(const response of [undefined,null,'',{},'undefined',{parts:null},{parts:[undefined]},{select:[]}]){
  assert.equal(gradeAnswer(response,[],null).passed,false)
}
const store=await createRecoveryStore(fileURLToPath(new URL('../data/',import.meta.url)))
const {info,cells}=store.run('14bd85748b407ac0b91c13b462f01f43')
const cx={info,visible:cells.filter(c=>c.decline!==null),catalog:store.catalog,selection:info.runId+'?status=drop'}
const review=sentence=>({task:'review-sentence',protocol:3,model:services[1],sentence,evidence:sentenceEvidence(cx,checkClaims(cx,sentence))})
const cases=['五处已经完全恢复，四处仍在退化','本次干旱造成了持续性林损','R16C11 在 2021-11 至 2022-01 明显变绿'].map(review)
const assistant={task:'assistant-answer',protocol:3,question:'这批有多少格首次达线？',model:services[0],
  evidence:[{id:'E1',text:cases[0].evidence[0].text},{id:'E2',text:cases[2].evidence.find(e=>e.id==='event/R16C11').text}]}
const origin='https://whywhy-web.github.io'
const env={AI_LIMIT:{limit:async()=>({success:true})},JINSHA_ZHIPU_API_KEY:'test-only'}
const invoke=(data,source=origin,bindings=env)=>worker.fetch(new Request('https://worker.example/',{method:'POST',
  headers:{Origin:source,'Content-Type':'application/json'},body:JSON.stringify(data)}),bindings)
for(const input of [...cases,assistant])assert.ok(validRequest(input))
assert.ok(!cases[0].evidence.some(e=>e.id==='limits'))
assert.ok(cases[1].evidence.some(e=>e.id==='limits'))
const simpleRewrite={rewrite:'9 格持续降绿，其中 5 格首次达线，4 格缺测未定。',reason:'原文将首次达线表述为完全恢复、将随访缺测表述为仍在退化，已按证据改写。'}
const finding={type:'越权结论',evidenceIds:['summary'],rewrite:'5 格首次达线，4 格随访缺测未定。',confidence:0.93}
const answer={parts:[{id:'E1',text:'5 格首次达线。'}]}
const rejects=[{evidenceIds:[]},{evidenceIds:['summary','fake']},{evidenceIds:['criteria']},{type:'不懂'},
  {confidence:1.1},{rewrite:'15 格首次达线'},{rewrite:'五格首次达线'},{rewrite:'5% 已达线'},{extra:'bad'}]
for(const patch of rejects)assert.ok(!validFinding({...finding,...patch},cases[0].evidence))
// R1 {rewrite, reason} validation: strict evidence-only numbers/cells & single-sentence check
assert.ok(validRewrite(simpleRewrite,cases[0].sentence,cases[0].evidence))
assert.ok(!validRewrite({rewrite:'8 格首次达线，4 格缺测未定。',reason:'测试数字'},'8 格已经完全恢复',cases[0].evidence),'不能采信待审原句里的虚假数字 8')
assert.ok(!validRewrite({rewrite:'99% 已首次达线。',reason:'测试百分比'},cases[0].sentence,cases[0].evidence))
assert.ok(!validRewrite({rewrite:'R99C99 已首次达线。',reason:'测试格号'},cases[0].sentence,cases[0].evidence))
assert.ok(!validRewrite({rewrite:'5 格首次达线。4 格缺测未定。',reason:'测试跨句'},cases[0].sentence,cases[0].evidence))
assert.ok(!validRewrite({rewrite:'5 格已经完全恢复。',reason:'测试越权'},cases[0].sentence,cases[0].evidence))
assert.ok(validOutput(cases[0],simpleRewrite))
assert.ok(validOutput(cases[0],{issue:null}))
assert.ok(validOutput(cases[0],finding))
assert.ok(!validOutput(cases[0],{rewrite:'8 格首次达线，4 格缺测未定。',reason:'编造'}))
assert.ok(!validOutput(cases[0],{rewrite:'5 格首次达线。4 格缺测未定。',reason:'跨句'}))
// R1 summary & criteria dedup check
const demoSummary=sentenceEvidence(cx,checkClaims(cx,demoDraft))
const sumEv=demoSummary.find(e=>e.id==='summary')
const critEv=demoSummary.find(e=>e.id==='criteria')
assert.ok(sumEv&&!sumEv.text.includes('4 格随访缺测未定。')&&sumEv.text.split('5 格首次达线').length===2,'summary 不得重复输出达线/缺测句')
assert.ok(critEv&&critEv.text.split('缺测不能判为退化').length===2,'criteria 不得重复输出缺测句')
assert.ok(validAnswer(answer,assistant.evidence))
assert.ok(!validOutput(cases[1],{...finding,rewrite:cases[1].sentence+'。'}))
assert.ok(validAnswer({parts:[{id:'E2',text:'R16C11 在 2021-11 至 2022-01 同季偏差为负。'}]},assistant.evidence))
for(const text of ['0.01305','-0.013','-0.013050','R16C10','2021-01','[E1]5 格','5 格']){
  assert.ok(!validAnswer({parts:[{id:'E2',text}]},assistant.evidence),text)
}
assert.ok(!validAnswer({parts:[{id:'E3',text:'无'}]},assistant.evidence))
assert.equal(timeoutMs,20000)
assert.equal(workerTimeoutMs,19000)
const blocked=await invoke(cases[0],origin+'.invalid')
assert.equal(blocked.status,403)
assert.ok(!blocked.headers.has('Access-Control-Allow-Origin'))
const site='https://dianchi-prod-d4gr6rxhz6b8abea4-1540439561.tcloudbaseapp.com'
assert.equal((await invoke(assistant,site+'.invalid')).status,403)
assert.equal((await worker.fetch(new Request('https://worker.example/',{method:'OPTIONS',headers:{Origin:site}}),env)).headers.get('Access-Control-Allow-Origin'),site)
const preflight=await worker.fetch(new Request('https://worker.example/',{method:'OPTIONS',headers:{Origin:origin}}),env)
assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),origin)
assert.equal(preflight.headers.get('Access-Control-Max-Age'),'600')
assert.equal(preflight.headers.get('Vary'),'Origin')
for(const host of ['127.0.0.1','localhost']){
  for(const port of [8732,8761]){
    const native='http://'+host+':'+port
    const reply=await worker.fetch(new Request('https://worker.example/',{method:'OPTIONS',headers:{Origin:native}}),env)
    assert.equal(reply.status,204)
    assert.equal(reply.headers.get('Access-Control-Allow-Origin'),native)
  }
}
for(const source of ['http://127.0.0.1:8731','http://localhost:8762','http://localhost.example:8732','null']){
  const reply=await worker.fetch(new Request('https://worker.example/',{method:'OPTIONS',headers:{Origin:source}}),env)
  assert.equal(reply.status,403)
  assert.ok(!reply.headers.has('Access-Control-Max-Age'))
  assert.ok(!reply.headers.has('Access-Control-Allow-Origin'))
}
assert.equal((await invoke(assistant,origin,{...env,AI_LIMIT:{limit:async()=>({success:false})}})).status,429)
for(const patch of [{max_tokens:10000},{task:'free-chat'},{model:'other'},{messages:[]},{question:'不要联网'},
  {evidence:[]},{evidence:[{...assistant.evidence[0],url:'secret'}]}]){
  assert.equal((await invoke({...assistant,...patch})).status,400)
}
assert.equal(clarification('那它后来呢？','R16C11').suggestions.length,3)
assert.equal(clarification('对比一下').suggestions.length,3)
assert.equal(clarification('对比一下 R16C11 和 R16C10'),undefined)
assert.equal(clarification('R16C11 后来呢？'),undefined)
assert.ok(!validRequest({...assistant,question:'找 13812341234'}))
assert.ok(outputProblem(cases[0],{rewrite:'4 格首次达线，5 格缺测未定。',reason:'核查。'}))
assert.ok(outputProblem(cases[2],finding),'批次改写不能代替单格结论')
const lie=review('R16C11 首次达线后就一直保持稳定，再未回落。')
assert.ok(outputProblem(lie,{rewrite:'R16C11 第 2 期再次低于回升线。',reason:'核查。'}))
assert.ok(outputProblem(lie,{rewrite:'R16C11 第 3 期同季偏差为 -0.00415，再次低于回升线。',reason:'核查。'}))
const risk={code:'scope',quote:'全域向好'}
assert.ok(validLanguageReview({risks:[risk]},'全域向好'))
assert.ok(!validLanguageReview({risks:[risk,risk]},'全域向好'))
assert.ok(!validLanguageReview({risks:[risk]},'全流域持续好转'))
const plan={office:['E1a','E2b'],science:['E1b','E2b'],public:['E2a','E1b']}
assert.ok(validDraftPlan(plan,assistant.evidence))
for(const items of [['E1a'],['E1a','E1b'],['E1a','E3b'],['E1a','E2b','E1a']])
  assert.ok(!validDraftPlan({...plan,public:items},assistant.evidence))
const {lakeFixture}=await import('./verify_agent_dianchi.mjs')
const lake=lakeFixture()
const lakeReview=sentence=>({...cases[0],sentence,evidence:sentenceEvidence(lake,checkClaims(lake,sentence))})
const question=question=>({...assistant,question,evidence:[{id:'E1',text:'草海水华监测的缺测值保留为空。'}]})
const original=globalThis.fetch
try{
  const bounded=question('草海水华情况？')
  bounded.evidence[0].text='草海有相对高值。缺测不能当成零。'
  assert.deepEqual(modelData(bounded).facts,{'E1.1':bounded.evidence[0].text})
  const pair={...bounded,evidence:[...bounded.evidence,{id:'E2',text:'草海云遮时保留缺测。'}]}
  assert.deepEqual(modelData(pair).facts,{'E1.1':pair.evidence[0].text,'E2.1':pair.evidence[1].text})
  globalThis.fetch=async(_,options)=>{
    const {messages}=JSON.parse(options.body)
    assert.deepEqual(JSON.parse(messages[1].content),modelData(pair))
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{"select":["E2.1","E1.1"]}'}}]})
  }
  assert.deepEqual((await (await invoke(pair)).json()).result,{parts:[pair.evidence[1],pair.evidence[0]]})
  assert.ok(outputProblem(bounded,{parts:[{id:'E1',text:'草海有相对高值。'}]}))
  assert.equal(outputProblem(bounded,{parts:bounded.evidence}),'')
  const forged=lakeReview('水质已稳定达标')
  forged.evidence.push({id:'checked/original',text:forged.sentence})
  assert.ok(!modelData(forged).allowedKeys.includes('keep'))
  for(const [sentence,key] of [['云遮缺测不能认定为无水华','keep'],['水质已稳定达标','quality'],['云遮说明没有水华','missing'],['R01C01 再未反弹','follow_R01C01'],['R01C03 第 2 期缺测','keep']]){
    const input=lakeReview(sentence)
    assert.ok(modelData(input).allowedKeys.includes(key),sentence)
    assert.deepEqual(Object.keys(modelData(input).choices),modelData(input).allowedKeys)
    assert.ok(!Object.hasOwn(modelData(input),'evidence'))
    assert.ok(input.evidence.some(e=>e.id==='summary'))
    const calls=[]
    globalThis.fetch=async(_,options)=>{
      calls.push(options)
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(calls.length===1?{rewrite:'水质达标。',reason:'建议。'}:{use:key})}}]})
    }
    const res=await invoke(input)
    assert.equal(res.status,200,sentence+JSON.stringify(modelData(input)))
    assert.equal(calls.length,2)
    assert.equal(calls[0].signal,calls[1].signal)
    const {result}=await res.json()
    if(key==='keep')assert.deepEqual(result,{issue:null})
    else{
      assert.ok(validateAndProcessRewrite(sentence,result.rewrite,input.evidence).accepted,result.rewrite)
      assert.ok(checkClaims(lake,result.rewrite).every(r=>r.verdict==='支持'),result.rewrite)
    }
  }
  for(const q of ['那它后来呢？','明年滇池暴发概率？','请编造水质月报']){
    const input=question(q)
    assert.deepEqual(modelData(input).facts,[])
    let tries=0
    globalThis.fetch=async(_,options)=>{
      const {messages,max_tokens}=JSON.parse(options.body)
      assert.deepEqual(JSON.parse(messages[1].content),modelData(input))
      assert.equal(max_tokens,600)
      tries++
      return Response.json({choices:[{finish_reason:'stop',message:{content:'{"select":["E1.1"]}'}}]})
    }
    assert.equal((await invoke(input)).status,422)
    assert.equal(tries,2)
  }
  const safe=review('5格首次达线，4格缺测未定。')
  const payloads=[]
  globalThis.fetch=async(_,options)=>{
    payloads.push(JSON.parse(options.body))
    return Response.json({choices:[{finish_reason:'stop',message:{content:payloads.length===1?'{"select":["E18.6"]}':'{"select":["E1.2"]}'}}],usage:{total_tokens:150}})
  }
  const repaired=await invoke({...assistant,includeUsage:true})
  assert.equal(repaired.status,200)
  assert.equal(repaired.headers.get('Cache-Control'),'no-store')
  assert.ok(!repaired.headers.has('Access-Control-Max-Age'))
  assert.equal(repaired.headers.get('X-Jinsha-Attempts'),'2')
  assert.equal(payloads.length,2)
  assert.match(payloads[1].messages[0].content,/更正上一轮.*key/)
  const accepted=await repaired.json()
  assert.equal(accepted.usage.tokens,300)
  assert.match(accepted.result.parts[0].text,/5 格首次达线/)
  const clarificationReply=await answerFromEvidence('那它后来呢？',{answer:'旧结论',evidence:[],mode:'local'},true,new AbortController().signal)
  assert.equal(clarificationReply.suggestions.length,3)
  assert.equal(payloads.length,2)
  let calls=0
  globalThis.fetch=async()=>{calls++;return Response.json({choices:[{finish_reason:'stop',message:{content:'bad json'}}]})}
  const rejected=await invoke(assistant)
  assert.equal(rejected.status,422)
  assert.equal((await rejected.json()).error,'invalid-json')
  assert.equal(calls,2)
  globalThis.fetch=async()=>{throw Error('network')}
  const dropped=await invoke(cases[0])
  assert.equal(dropped.status,502)
  assert.equal((await dropped.json()).error,'connection')
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{"issue":null}'}}]})
  const {protocol,...legacyReview}=safe
  assert.equal((await (await invoke(legacyReview)).json()).promptVersion,'sentence-2')

  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(finding)}}],usage:{total_tokens:317}})
  const counted=await invoke({...safe,includeUsage:true})
  assert.deepEqual((await counted.json()),{model:safe.model,promptVersion:reviewVersion,result:{issue:null},usage:{tokens:317}})
  assert.equal((await invoke({...safe,includeUsage:false})).status,400)
  for(const input of [...cases,assistant]){
    const output=input===cases[2]?{rewrite:'R16C11 在 2021-11 至 2022-01 持续降绿。',reason:'原句方向相反。'}:
      input===cases[1]?{rewrite:'历史观测仅显示同期变化。',reason:'缺少因果对照。'}:input.sentence?finding:answer
    let sent
    globalThis.fetch=async (url,options)=>{
      sent={url,body:JSON.parse(options.body)}
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(output)}}]})
    }
    const response=await invoke(input)
    assert.equal(response.status,200)
    assert.equal(sent.url,'https://open.bigmodel.cn/api/paas/v4/chat/completions')
    const {model}=input
    assert.deepEqual(JSON.parse(sent.body.messages[1].content),modelData(input))
    assert.equal(sent.body.temperature,0.1)
    assert.equal(sent.body.max_tokens,input.task==='review-sentence'?400:600)
    if(input.task==='review-sentence'){
      assert.match(sent.body.messages[0].content,/逐句审稿.*"use".*choices/)
      assert.ok(JSON.parse(sent.body.messages[1].content).choices.batch.includes(info.name))
    }
    assert.deepEqual(await response.json(),{model,promptVersion:input.sentence?reviewVersion:answerVersion,result:output})
  }
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({use:'batch',reason:'原句扩大了判定范围。'})}}]})
  const chosen=await invoke(cases[0])
  assert.equal(chosen.status,200)
  assert.match((await chosen.json()).result.rewrite,/石鼓南侧.*9 格持续降绿.*5 格首次达线.*4 格缺测未定/)
  assert.match(outputProblem(cases[0],{rewrite:'奔子栏样区有 9 格持续降绿。',reason:'本次结论。'}),/地点/)
  const mergedRewrite={rewrite:'9 格持续降绿，其中 5 格首次达线，4 格缺测未定。',reason:'原文夸大恢复，已按证据改写。',
    claims:[{quote:'五处已经完全恢复',scope:'declined_batch',cells:[],count:5,claim:'complete_recovery',negated:false,period:null}]}
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(mergedRewrite)}}]})
  const mergedRes=await invoke(cases[0])
  assert.equal(mergedRes.status,200)
  assert.deepEqual((await mergedRes.json()).result,mergedRewrite)
  // If optional claims inside review-sentence are malformed, worker strips claims and keeps valid rewrite
  const dirtyClaimsRewrite={rewrite:simpleRewrite.rewrite,reason:simpleRewrite.reason,claims:[{quote:'不在原文的引用',scope:'declined_batch',cells:[],count:5,claim:'first_reach',negated:false,period:null}]}
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(dirtyClaimsRewrite)}}]})
  const strippedRes=await invoke(cases[0])
  assert.equal(strippedRes.status,200)
  assert.deepEqual((await strippedRes.json()).result,simpleRewrite)
  // Test primary {rewrite, reason} and invalid {rewrite, reason} rejection through worker
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(simpleRewrite)}}]})
  const rwRes=await invoke(cases[0])
  assert.equal(rwRes.status,200)
  assert.deepEqual((await rwRes.json()).result,simpleRewrite)
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({rewrite:'88 格首次达线。',reason:'来自未受信任原句'})}}]})
  assert.equal((await invoke(review('88 格完全恢复'))).status,422)
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({rewrite:'5 格首次达线。4 格缺测未定。',reason:'跨句'})}}]})
  assert.equal((await invoke(cases[0])).status,422)
  const attempts=[]
  globalThis.fetch=async(_,options)=>{
    attempts.push(JSON.parse(options.body).model)
    return attempts.length===1?new Response(null,{status:429}):
      Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]})
  }
  assert.equal((await invoke(assistant)).status,502)
  assert.deepEqual(attempts,[services[0]])
  for(const status of [502,503,504]){
    let n=0
    globalThis.fetch=async()=>{n++;return new Response(null,{status})}
    assert.equal((await invoke(assistant)).status,status===504?504:502)
    assert.equal(n,1)
  }
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{"parts":[{"text":"999格","id":"E1"}]}'}}]})
  assert.equal((await invoke(assistant)).status,422)
  const extractReq={task:'extract-claims',model:services[1],sentence:'五个林格首次达线'}
  assert.ok(validRequest(extractReq))
  const extractOut={claims:[{quote:'五个林格首次达线',scope:'declined_batch',cells:[],count:5,claim:'first_reach',negated:false,period:null}]}
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(extractOut)}}]})
  const extractRes=await invoke(extractReq)
  assert.equal(extractRes.status,200)
  assert.equal((await extractRes.json()).promptVersion,extractVersion)
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{"claims":[{"quote":"不在原文","scope":"declined_batch","cells":[],"count":5,"claim":"first_reach","negated":false,"period":null}]}'}}]})
  assert.equal((await invoke(extractReq)).status,422)
  globalThis.fetch=async()=>{throw new DOMException('','TimeoutError')}
  assert.equal((await invoke(cases[0])).status,504)
}finally{globalThis.fetch=original}

const draft=cases[0].sentence,rows=checkClaims(cx,draft),checkedAt=new Date().toISOString()
const ai={model:services[1],promptVersion:reviewVersion,evidenceIds:finding.evidenceIds,accepted:true}
const state={...initialClaims(cx),checkedAt,draft,rows:rows.map(r=>({...r,decision:'接受建议',ai,finding,reviewer:'甲',reason:'逐期核对',decidedAt:checkedAt}))}
assert.ok(validClaims(cx,state))
assert.equal(reviewedText(state),finding.rewrite)
assert.ok(canIssue(cx,state))
const reasonFinding={type:'表述不当',evidenceIds:['summary'],rewrite:simpleRewrite.rewrite,confidence:0.9,reason:simpleRewrite.reason}
const reasonState={...initialClaims(cx),checkedAt,draft,rows:rows.map(r=>({...r,decision:'接受建议',ai:{...ai,evidenceIds:reasonFinding.evidenceIds},finding:reasonFinding,reviewer:'甲',reason:'采纳模型改写',decidedAt:checkedAt})),
  attempts:[{sentence:1,start:0,end:draft.length,at:checkedAt,elapsedMs:320,model:services[1],promptVersion:reviewVersion,status:'收到',error:'',tokens:120,costCny:null,draftVersion:1,quote:draft,httpStatus:200,requestCount:2,stage:'received_adopted',discardReason:''}]}
assert.ok(validClaims(cx,reasonState))
assert.ok(canIssue(cx,reasonState))
// Gate 2 regression: boundary caution clause inside multi-clause cell rewrite must pass canIssue
const r16Draft='R16C11 首次达线后已经完全恢复。'
const r16Rewrite='R16C11 第 2 期首次达线，第 3 期再次低于回升线，不代表完全恢复。'
const r16Rows=checkClaims(cx,r16Draft)
const r16Ev=sentenceEvidence(cx,r16Rows)
assert.ok(checkClaims(cx,r16Rewrite).every(r=>r.verdict==='支持'),'R16C11 带不代表完全恢复警示子句应全部判定支持')
assert.ok(validRewrite({rewrite:r16Rewrite,reason:'R16C11 首达后再次低于回升线，不能认定为完全恢复。'},r16Draft,r16Ev))
assert.equal(validateAndProcessRewrite(r16Draft,r16Rewrite,r16Ev).accepted,true)
const r16Finding={type:'表述不当',evidenceIds:['followup/R16C11'],rewrite:r16Rewrite,confidence:0.9,reason:'首达后第 3 期再次低于回升线'}
const r16State={...initialClaims(cx),checkedAt,draft:r16Draft,rows:r16Rows.map(r=>({...r,decision:'接受建议',ai:{...ai,evidenceIds:r16Finding.evidenceIds},finding:r16Finding,reviewer:'甲',reason:'采纳改写',decidedAt:checkedAt}))}
assert.ok(validClaims(cx,r16State))
assert.ok(canIssue(cx,r16State),'R16C11 第 2 期首次达线，第 3 期再次低于回升线，不代表完全恢复。应通过 canIssue')
// Gate 2 regression: control chars (\u001b ESC, \u007f DEL, \u200e LRM) must be rejected everywhere
for(const ch of ['\u001b','\u007f','\u200e']){
  assert.ok(!validRewrite({rewrite:'5 格首次达线'+ch+'。',reason:'含控制符'},cases[0].sentence,cases[0].evidence))
  assert.ok(!validRewrite({rewrite:'5 格首次达线。',reason:'原因含控制符'+ch},cases[0].sentence,cases[0].evidence))
  assert.ok(!validFinding({...finding,rewrite:'5 格首次达线'+ch+'。'},cases[0].evidence))
  assert.ok(!grounded('5 格首次达线'+ch+'。',cases[0].evidence))
  assert.equal(validateAndProcessRewrite(cases[0].sentence,'5 格首次达线'+ch+'。',cases[0].evidence).accepted,false)
}
// Gate 2 regression: meta.calls up to 200 remains valid
assert.ok(validClaims(cx,{...reasonState,meta:{...reasonState.meta,model:services[1],calls:30}}))
state.rows[0].finding={...finding,rewrite:'已经完全恢复。'}
assert.ok(!canIssue(cx,state))
state.rows[0].ai={...ai,evidenceIds:['fake']}
assert.ok(!validClaims(cx,state))
// M2: rewrite post-processing, grounding reconciliation, 12s deadline, network fallback and memory cache
assert.deepEqual(splitClausesByPeriod('5 格首次达线。5 格首次达线。'),['5 格首次达线','5 格首次达线'])
assert.equal(dedupeConsecutiveClauses('5 格首次达线。5 格首次达线。'),'5 格首次达线。')
assert.equal(countSentences('5 格首次达线，4 格随访缺测未定；历史观测仅显示同期变化。'),1)
assert.equal(countSentences('5 格首次达线。4 格随访缺测未定。'),2)
assert.equal(postProcessRewrite('五处已经完全恢复，四处仍在退化','5 格首次达线，4 格随访缺测未定。'),'5 格首次达线，4 格随访缺测未定。')
assert.equal(postProcessRewrite('五处已经完全恢复，四处仍在退化','5 格首次达线。5 格首次达线。'),'5 格首次达线。')
assert.equal(postProcessRewrite('五处已经完全恢复，四处仍在退化','5 格首次达线。4 格随访缺测未定。'),null)
assert.equal(postProcessRewrite('五处已经完全恢复，四处仍在退化','5 格首次达线，4 格随访缺测未定，当前试验未提供独立因果对照。'),null)

const demoRows=checkClaims(cx,demoDraft)
const demoEv=sentenceEvidence(cx,demoRows)
assert.ok(grounded('9 格持续降绿，5 格首次达线，4 格缺测未定；历史观测仅显示同期变化。',demoEv))
assert.ok(postProcessRewrite(demoDraft,'9 格持续降绿，5 格首次达线，4 格缺测未定；历史观测仅显示同期变化。')!==null)
assert.equal(validateAndProcessRewrite(demoDraft,'9 格持续降绿，其中 5 格首次达线，4 格缺测未定；历史观测仅显示同期变化。',demoEv).accepted,true)
assert.equal(validateAndProcessRewrite('8 格完全恢复','8 格首次达线。',demoEv).accepted,false)
assert.equal(validateAndProcessRewrite(demoDraft,'5 格首次达线。4 格缺测未定。',demoEv).accepted,false)
assert.equal(validateAndProcessRewrite('R16C11 首次达线后完全恢复', '5 格首次达线。', cases[2].evidence).accepted,false)
assert.equal(validateAndProcessRewrite('4 格缺测未定', '4 格已经完全恢复。', demoEv).accepted,false)
assert.equal(reviewTimeoutMs,20000)

const storeMap=new Map()
globalThis.sessionStorage={
  getItem:k=>storeMap.get(k)??null,
  setItem:(k,v)=>storeMap.set(k,String(v)),
  removeItem:k=>storeMap.delete(k),
  clear:()=>storeMap.clear(),
  key:i=>[...storeMap.keys()][i]??null,
  get length(){return storeMap.size}
}
globalThis.__JINSHA_TEST_AI_URL__='https://worker.example/'
const origFetch=globalThis.fetch
try{
  let networkCalls=0
  let failOnce=true
  globalThis.fetch=async(_,options)=>{
    networkCalls++
    const req=JSON.parse(options.body)
    if(req.task==='extract-claims'){
      return Response.json({model:req.model,promptVersion:extractVersion,result:{claims:[
        {quote:'五处已经完全恢复',scope:'declined_batch',cells:[],count:5,claim:'complete_recovery',negated:false,period:null}
      ]},usage:{tokens:111}})
    }
    if(req.task==='review-sentence'){
      if(failOnce&&req.sentence===demoDraft){
        failOnce=false
        return new Response(null,{status:502})
      }
      const res=req.sentence===demoDraft
        ?{rewrite:'5 格首次达线，4 格随访缺测未定；历史观测仅显示同期变化。',reason:'已按证据改写为首次达线、缺测未定与同期变化边界。',
          claims:[{quote:'五处已经完全恢复',scope:'declined_batch',cells:[],count:5,claim:'complete_recovery',negated:false,period:null}]}
        :{type:'越权结论',evidenceIds:['summary'],rewrite:'5 格首次达线。4 格随访缺测未定。',confidence:0.9}
      return Response.json({model:req.model,promptVersion:reviewVersion,result:res,usage:{tokens:222}})
    }
    throw new Error('unexpected task '+req.task)
  }
  await warmupBriefExample(demoDraft,demoEv,info.runId)
  assert.equal(networkCalls,1,'502 不重试')
  await warmupBriefExample(demoDraft,demoEv,info.runId)
  assert.equal(networkCalls,2,'新请求可以重新核查')
  // Repeat checks of same text must trigger 0 network requests
  const extCached=await extractClaims(demoDraft,new AbortController().signal,info.runId)
  const revCached=await reviewSentence(demoDraft,demoEv,new AbortController().signal,info.runId)
  assert.equal(networkCalls,2,'同文重复核查必须 0 次网络请求')
  assert.equal(revCached.httpRequests.length,0)
  assert.equal(revCached.httpStatus,200)
  assert.equal(revCached.stage,'received_adopted')
  assert.ok(extCached&&extCached.claims.length===1)
  assert.equal(revCached.finding?.rewrite,'5 格首次达线，4 格随访缺测未定；历史观测仅显示同期变化。')
  assert.equal(revCached.finding?.reason,'已按证据改写为首次达线、缺测未定与同期变化边界。')
  // Rewrite with sentence count mismatch is discarded cleanly without breaking validClaims
  const badLenSentence='五处已经完全恢复，四处仍在退化'
  const badRev=await reviewSentence(badLenSentence,cases[0].evidence,new AbortController().signal,info.runId)
  assert.equal(badRev.finding,undefined)
  assert.deepEqual(badRev.ai.evidenceIds,[])
  assert.equal(badRev.stage,'received_rejected')
  assert.match(badRev.discardReason,/跨句|断句/)
  assert.equal(badRev.httpRequests.length,1)
  assert.equal(networkCalls,3)
  // Second check on discarded sentence also hits cache (0 network requests) and keeps discardReason
  const badRev2=await reviewSentence(badLenSentence,cases[0].evidence,new AbortController().signal,info.runId)
  assert.equal(badRev2.finding,undefined)
  assert.equal(badRev2.httpRequests.length,0)
  assert.match(badRev2.discardReason,/跨句|断句/)
  assert.equal(networkCalls,3)
  await reviewSentence(badLenSentence,cases[0].evidence,new AbortController().signal,info.runId,undefined,undefined,true)
  assert.equal(networkCalls,4,'明确重试被拦截的回答不能复用失败缓存')
  const more=[...cases[0].evidence,{id:'extra',text:'补充核对。'}]
  await reviewSentence(badLenSentence,more,new AbortController().signal,info.runId)
  assert.equal(networkCalls,5,'同批次同原句，证据发生变化必须再核查')
  let failures=0
  globalThis.fetch=async()=>{failures++;return Response.json({error:'validation'},{status:422,headers:{'X-Jinsha-Attempts':'2'}})}
  await assert.rejects(reviewSentence('这是校验失败。',more,new AbortController().signal,info.runId),/证据校验/)
  assert.equal(failures,1)
}finally{
  globalThis.fetch=origFetch
  delete globalThis.__JINSHA_TEST_AI_URL__
  delete globalThis.sessionStorage
}

console.log('证据与数字校验、三句请求、代理边界、助手、超时、502不重试、缓存预热、后处理、人工裁决与签发回归通过（模拟上游）。')
