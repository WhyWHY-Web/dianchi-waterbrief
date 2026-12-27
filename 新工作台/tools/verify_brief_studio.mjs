import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {createRecoveryStore} from '../server/recovery-store.ts'
import {audiences,clarification,localQuestion,validDraftPlan,validLanguageReview} from '../server/editorial.ts'
import {modelData,normalizeOutput,outputProblem} from '../server/ai-response.ts'
import {services} from '../server/ai-evidence.ts'
import {validRequest} from '../server/ai-request.ts'
import {checkClaims} from '../src/claim-review.ts'
import {lockBrief,localPlan,editionOptions,renderEditions,fingerprint,editionText,missingSummary} from '../src/brief-editions.ts'
import {languageEvidence,combineSpans} from '../src/brief-language.ts'
import {stationRequest,stationResult,terrainExample} from '../src/station-command.ts'
import {patrolRun,writeStudyView,meetingView,readStudyView} from '../src/recovery-view.ts'
import {emptyTrials,parseTrials,trialTable,trialSummary} from '../src/trial-comparison.ts'
import {packName,checkMovie,checkMaterial} from '../src/submission-check.ts'
import comparison from '../src/data/editorial-eval.json' with {type:'json'}
import online from '../src/data/llm-eval-report.json' with {type:'json'}

const store=await createRecoveryStore(fileURLToPath(new URL('../data/',import.meta.url)))
function batch(id){
  const {info,cells}=store.run(id)
  return {info,visible:cells.filter(c=>c.decline!==null),rows:cells,catalog:store.catalog,selection:info.runId+'?status=drop'}
}
const cx=batch(patrolRun),lock=lockBrief(cx)
assert.equal(lock.checklist.length,4)
assert.equal(lock.checklist.flatMap(task=>task.missing).length,16)
assert.throws(()=>lockBrief({...cx,visible:cx.visible.slice(1)}))
assert.throws(()=>lockBrief({...cx,visible:cx.visible.map(()=>cx.visible[0])}))
const digest=await fingerprint(lock.snapshot)
assert.equal(digest,createHash('sha256').update(JSON.stringify(lock.snapshot)).digest('hex'))
assert.equal(digest,await fingerprint(lockBrief({...cx,visible:cx.visible.slice().reverse()}).snapshot))
assert.notEqual(digest,await fingerprint({...lock.snapshot,selection:'different'}))
assert.equal(digest,comparison.evidenceSha256)
assert.deepEqual(languageEvidence(lock),comparison.evidence)
assert.match(missingSummary(lock),/9 格 × 8 期.*72.*缺测 36 个.*4 个未定林格的 16 个缺测位置/)
let n=0
for(const {runId} of store.catalog.primary){
  const context=batch(runId)
  if(!context.visible.length)continue
  n++
  const current=lockBrief(context),plan=localPlan(current),evidence=editionOptions(current)
  assert.ok(validDraftPlan(plan,evidence))
  assert.ok(validRequest({task:'compose-briefs',protocol:3,model:services[0],evidence}),runId)
  for(const target of current.sources.flatMap(s=>s.targets)){
    assert.ok(context.visible.some(c=>c.id===target.cell))
    assert.ok(context.info.frames[target.frame])
  }
  for(const audience of audiences){
    const rows=renderEditions(current,plan)[audience]
    assert.deepEqual(rows.map(r=>r.id).sort(),current.sources.map(s=>s.id).sort())
    assert.ok(rows.every(row=>row.text&&!row.text.includes('undefined')))
    const altered=structuredClone(plan)
    altered[audience][0]=altered[audience][1]
    assert.throws(()=>renderEditions(current,altered))
  }
}
const text=editionText(lock,localPlan(lock),digest,'本地编排')
for(const phrase of ['首次达线','共同有效掩膜','-0.05085','补查清单','[E6]',digest])assert.ok(text.includes(phrase),phrase)
const sentence=comparison.cases[0].sentence
const input={task:'language-review',protocol:3,model:services[0],sentence,evidence:languageEvidence(lock)}
assert.ok(validRequest(input))
const {segments}=modelData(input)
assert.equal(segments.S1,'经过各方努力')
const answers={cause:'S1',scope:'S2',continuity:'S3',missing:'S4'}
const advice=normalizeOutput(input,answers)
assert.equal(outputProblem(input,advice),'')
assert.equal(combineSpans(checkClaims(cx,sentence),lock,advice).length,4)
for(const id of ['S9','E1',false,'外来表述','constructor']){
  assert.ok(outputProblem(input,normalizeOutput(input,{...answers,cause:id})))
}
assert.ok(!validLanguageReview({risks:[...advice.risks,...advice.risks]},sentence))
for(const question of ['那它后来呢','哪个更好？恢复快慢排第几？'])assert.equal(clarification(question).suggestions.length,3)
assert.equal(clarification('石鼓 2025 年降水多少？'),undefined)
assert.match(localQuestion('请预测 2030 年滑坡概率').answer,/资料里没有.*不能换算成发生概率/)
assert.equal(localQuestion('石鼓 2025 年的滑坡敏感性是多少？'),undefined)

const gaps=checkClaims(cx,'R16C10第4期和第6期均缺测')[0]
assert.equal(gaps.verdict,'支持')
assert.deepEqual(gaps.refs.map(r=>cx.info.frames[r.frame].step),[4,6])
for(const s of ['R16C10第4期和第5期均缺测','R16C10第4期和第9期均缺测','R16C10第4期和第4期均缺测',
  '全事件174个林格中有165个可判','全事件173个林格中有160个可判','持续下降的8格里共有5格达到过回升线',
  '共有4个林格曾到达回升线','R16C11 首次达线后再未回落。']){
  assert.ok(checkClaims(cx,s).some(r=>r.verdict!=='支持'),s)
}

const command=stationRequest(terrainExample)
assert.deepEqual(command,{base:2020,year:2025,metric:'ndvi',ascending:false,terrain:true})
for(const question of [terrainExample.replace('2025','2030'),'不要'+terrainExample,terrainExample.replace('绿度','绿度和气温'),terrainExample.replace('2020','2025')]){
  assert.ok(stationRequest(question).answer)
}
const history={stations:['甲','乙','丙'].map(id=>({name:id,id})),frames:[[2020,.5,.6,null],[2025,.4,.5,.1]].map(([year,...values])=>({year,before:2020,
  points:values.map((ndvi,i)=>({id:'甲乙丙'[i],values:{ndvi}}))}))}
const pair=stationResult(command,history,terrainExample)
assert.equal(pair.action.stationId,'甲')
assert.match(pair.answer,/2\/3.*并列/)
assert.equal(stationResult({...command,ascending:true},history,terrainExample).action,undefined)
assert.equal(stationResult({...command,base:2021},history,terrainExample).action,undefined)
const q=new URLSearchParams()
writeStudyView(q,{...meetingView(patrolRun),page:'years',trendMode:'pair',trendTerrain:'station',trendStation:'leibo'})
assert.equal(readStudyView(q).trendTerrain,'station')
assert.equal(trialTable(cx.info,cx.rows).trim().split(/\r?\n/).length,77)
assert.throws(()=>trialTable(cx.info,cx.visible.slice(1)))
const pairs=emptyTrials()
assert.equal(trialSummary(pairs).paired,0)
pairs[0]={seconds:'93',start:null,checks:['准确','错漏','准确','准确']}
assert.equal(trialSummary(pairs).paired,0)
pairs[1]={seconds:'55',start:null,checks:Array(4).fill('准确')}
assert.deepEqual(trialSummary(parseTrials(JSON.stringify(pairs))).results.map(r=>[r.meanSeconds,r.errors,r.assessed]),[[93,1,4],[55,0,4]])
pairs[1].start=Date.now()
assert.equal(trialSummary(pairs).paired,0)
assert.throws(()=>parseTrials('[{}]'))
const zipName=packName('方向',' 作品 ','队名')
assert.equal(zipName,'方向-作品-队名.zip')
assert.equal(packName('方向','错误/文件名','队名'),'')
assert.equal(checkMaterial('zip',{name:zipName,size:400_000_000},zipName),'')
assert.ok(checkMaterial('zip',{name:zipName,size:1024},'其他.zip'))
assert.ok(checkMaterial('video',{name:'a.mp4',size:301*1024*1024},''))
assert.ok(checkMaterial('document',{name:'a.docx.exe',size:1},''))
assert.equal(checkMovie({duration:180,width:1280,height:720}),'')
assert.ok(checkMovie({duration:180.01,width:1280,height:720}))
assert.ok(checkMovie({duration:60,width:1080,height:640}))
assert.equal(online.cases.length,30)
assert.equal(online.counts.passedCount,online.cases.filter(c=>c.passed).length)
assert.ok(online.cases.every(c=>!c.modelVerdict.includes('undefined')))
for(const group of comparison.groups){
  const sum=key=>comparison.cases.reduce((n,row)=>n+key(row[group.arm]),0)
  assert.equal(group.hits,sum(r=>r.hits))
  assert.equal(group.falsePositives,sum(r=>r.extra.length))
  assert.equal(group.missed,sum(r=>r.missing.length))
}
console.log('Verified '+n+' nonempty primary batches, three editions, evidence integrity, source excerpts, paired trials and station commands.')
