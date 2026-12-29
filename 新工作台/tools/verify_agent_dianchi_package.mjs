import {fileURLToPath} from 'node:url'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {runEcologyAgent} from '../server/agent.ts'
import {lakeAnswer} from '../server/agent-study.ts'
import {dianchiReader} from '../server/recovery-dianchi.ts'
import {checkClaims,sentenceEvidence} from '../src/claim-review.ts'
import {evaluationBatch} from './verify_agent_eval.mjs'
import {combineSpans,ruleSpans} from '../src/brief-language.ts'
import editorial from '../src/data/editorial-eval.json' with {type:'json'}
import holdout from '../src/data/editorial-holdout-eval.json' with {type:'json'}
import {lockBrief,localPlan,editionText,fingerprint} from '../src/brief-editions.ts'

const newData=fileURLToPath(new URL('../data/',import.meta.url))
const read=dianchiReader(newData)
const catalog=await read('catalog',new URLSearchParams('area=dianchi'))
const cx=await evaluationBatch()
const id=cx.info.runId
assert.equal(cx.info.sample,false)
assert.equal(cx.info.frames.length,132)
assert.equal(id,catalog.areas.find(a=>a.area==='dianchi').defaultRun)
const summary=sentenceEvidence(cx,checkClaims(cx,'水华消退'))[0].text
assert.ok(checkClaims(cx,summary).every(r=>r.verdict==='支持'))
const recurrent=cx.visible.find(c=>c.status==='recurrent')
const event=recurrent.id+' 第 '+recurrent.rebound+' 期反弹'
assert.equal(checkClaims(cx,event)[0].verdict,'支持')
assert.equal(checkClaims(cx,recurrent.id+' 首达后再未反弹')[0].verdict,'矛盾')
const lock=lockBrief(cx)
const text=editionText(lock,localPlan(lock),await fingerprint(lock.snapshot),'本地编排')
for(const item of ['P80','P50','不能确认水华发生或消失','[E6]'])assert.ok(text.includes(item))
// The same gold labels apply when the model is unavailable or assigns all
// dimensions to a single valid but irrelevant excerpt.
assert.equal(editorial.cases.length,18)
assert.equal(editorial.evidenceSha256,await fingerprint(lock.snapshot))
let checked=0
for(const item of editorial.cases){
  const rows=checkClaims(cx,item.sentence)
  const noisy=rows.map(row=>['scope','continuity','missing','cause'].map(code=>({code,quote:row.text})))
  const proposed=item.hybrid.proposedRisks
  assert.equal(Array.isArray(proposed),item.hybrid.responseOk,item.id)
  if(proposed){
    assert.ok(proposed.every(h=>item.sentence.includes(h.quote)),item.id)
    assert.deepEqual(combineSpans(rows,lock,{risks:proposed}),item.hybrid.risks,item.id)
  }
  for(const risks of [[],...(proposed?[proposed]:[]),...noisy]){
    const hints=combineSpans(rows,lock,{risks})
    assert.deepEqual(hints.map(h=>h.code).sort(),[...item.expected].sort(),item.id)
    assert.ok(hints.every(h=>item.sentence.includes(h.quote)),item.id)
    checked++
  }
}
console.log('滇池语义回放通过',editorial.cases.length,'句，',checked,'组（空提示、模型摘录、错标）。')
assert.equal(holdout.cases.length,15)
assert.equal(holdout.runId,id)
assert.equal(holdout.evidenceSha256,await fingerprint(lock.snapshot))
for(const item of holdout.cases){
  const rows=checkClaims(cx,item.sentence)
  assert.deepEqual(item.rules.risks,ruleSpans(rows,!!lock.checklist.length),item.id)
  const proposed=item.hybrid.proposedRisks?{risks:item.hybrid.proposedRisks}:undefined
  assert.deepEqual(combineSpans(rows,lock,proposed),item.hybrid.risks,item.id)
  assert.equal(item.hybrid.outside.length,0,item.id)
  assert.equal(item.protocolProposed.outside.length,0,item.id)
}
console.log('滇池独立 Holdout 消融核验通过',holdout.cases.length,'句（未调参规则 + Protocol v3 + 严格组合）。')
const water=JSON.parse(await readFile(new URL('../data/dianchi-water-quality.json',import.meta.url),'utf8'))
const prompt='飞到盘龙江入湖口，对比 2018 和 2025 岸带变化并查看总磷月报'
const payload={prompt,useCloud:false,study:{recovery:{runId:id,selection:id+'?',where:''}}}
const local=await runEcologyAgent(payload,{newData,stations:[],readWaterQuality:async()=>water})
assert.deepEqual(local.action,{type:'showYearPair',stationId:'panlongjiang',year:2025,compareYear:2018,metric:'ndvi',view:'model'})
assert.match(local.answer,/同格同月有效对/)
if(!water.records.length)assert.match(local.answer,/没有该期可溯源的断面月报/)
const routes=new Map([['/api/recovery/catalog?area=dianchi',catalog],['/api/water-quality',water]])
for(const {defaultRun} of catalog.areas){
  const path='runs/'+defaultRun+'/export'
  routes.set('/api/recovery/'+path,await read(path,new URLSearchParams()))
}
const original=globalThis.fetch
try{
  globalThis.window={}
  globalThis.fetch=async path=>{
    assert.ok(routes.has(path),path)
    return Response.json(routes.get(path))
  }
  for(const q of [prompt,'草海首达后反弹情况？',recurrent.id+' 第 '+recurrent.rebound+' 期的 FAI？']){
    const input={...payload,prompt:q}
    const remote=await lakeAnswer(q,input,{publicMode:true})
    const expected=q===prompt?local:await runEcologyAgent(input,{stations:[],readDianchi:read})
    assert.equal(remote.answer,expected.answer)
    assert.equal(remote.facts.sha256,expected.facts.sha256)
    assert.deepEqual(remote.action,expected.action)
  }
}finally{
  delete globalThis.window
  globalThis.fetch=original
}
console.log(id,summary)
console.log(local.answer)
console.log('正式包本机读取和静态路由模拟的回答、动作与指纹一致。')
