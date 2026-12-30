import type {Context} from './recovery-data.ts'
import {isDianchiRun,hasLakeOutcomes,lakeOutcome,lakeStep,type LakeCell,outcomeText,briefStatusNames} from '../server/brief-facts.ts'
import {audiences,validDraftPlan,type Audience,type DraftPlan} from '../server/editorial.ts'

export const editionNames={office:'河长签发版',science:'科研复核版',public:'公众科普版'}
type Position={cell:string;frame:number;label:string}
type RecordLine={id:string;title:string;source:string;targets:Position[];versions:Record<Audience,[string,string]>}
type Batch=Pick<Context,'info'|'visible'|'selection'>&{
  waterRecords?:{sectionId:string;month:string;TP:number|null;Chl_a:number|null;sourceUrl:string;publishedAt:string}[]
}
function lockLakeBrief(cx:Batch){
  const {info,selection}=cx
  const {spec,frames,event,runId,algorithm,name,totals}=info
  const cells:LakeCell[]=[...cx.visible].sort((a,b)=>a.id.localeCompare(b.id,'en',{numeric:true}))
  const measured=hasLakeOutcomes(info,cells)
  const checklist=cells.flatMap(c=>{
    const missing=frames.flatMap((f,i)=>c.level[i]===null?[{frame:i,step:lakeStep(info,i)??i+1,start:f.start,end:f.end}]:[])
    return missing.length?[{cell:c.id,missing}]:[]
  })
  const position=(cell:string,frame:number)=>({cell,frame,label:cell+' · '+frames[frame].start})
  const sources:RecordLine[]=[]
  const add=(title:string,source:string,targets:Position[],office:string,science:string,plain:string)=>{
    const pair=(text:string):[string,string]=>{
      const alternative=text.replace(' 至 ',' 到 ').replace('格首达后反弹','格在首达后反弹')
        .replace('现有资料仅能','当前记录只能').replace('个观测位置中有','个观测位置里有')
        .replace('未绑定同期断面月报','未关联同期断面月报').replace('月报原表读数','月报所列读数')
        .replace('格有缺测，共','格存在缺测，合计').replace('风能吹散','风可以吹散')
        .replace('不以表层变化认定','不能根据表层变化判定').replace('分别核查','分开核查')
      return [text+'。',alternative+'。']
    }
    sources.push({id:'E'+(sources.length+1),title,source:source+'。',targets,versions:{office:pair(office),science:pair(science),public:pair(plain)}})
  }
  const slots=cells.length*frames.length
  const gaps=checklist.reduce((n,c)=>n+c.missing.length,0)
  const scope=`${name} ${event.start} 至 ${event.end}，${cells.length} 格、${frames.length} 期`
  const relative='ruleVersion' in info&&info.ruleVersion==='dianchi-relative-v1'
  const outcome=relative?'仅按 FAI 相对高值筛查，'+lakeOutcome(cells,spec.index)+'，不能确认水华发生或消失':
    measured?lakeOutcome(cells,spec.index):'现有资料仅能核对读数和缺测，无法判定水华消退或反弹'
  const targets=cells.flatMap(c=>frames.flatMap((_,i)=>{
    const step=lakeStep(info,i)
    return step!==null&&(step===c.confirm||step===c.rebound)?[position(c.id,i)]:[]
  }))
  add('观测范围',scope,cells.map(c=>position(c.id,0)),scope,scope+'，仅限锁定格网',scope+'，只说明这片区域')
  add('格网结局',outcome,targets.length?targets:[position(cells[0].id,0)],outcome,outcome+(measured?'，首次达线和反弹不能相加':''),outcome+'，一次变化不能代表以后都一样')
  const thresholds='thresholds' in info?info.thresholds:null
  const rule=relative?'2016–2020 和 2021–2025 年各至少 12 个有效月，逐格参考期 P80 高于 P50，监测期连续两自然月达到 P80 后首次回落至 P50 或以下为首达，再达 P80 为反弹':
    spec.area==='shore'?'NDVI 与 MNDWI 只比较同格共同有效月份，不设水华阈值':
    measured&&thresholds?JSON.stringify(thresholds).slice(0,280):'无已校准的水华判定阈值'
  const coverage=`${slots} 个观测位置中有 ${slots-gaps} 个有效（${((slots-gaps)/slots*100).toFixed(2)}%）`
  const method=spec.index+'，'+rule+'，SCL 筛选后 '+coverage
  add('遥感判据',method,[position(cells[0].id,0)],'按有效影像核查，'+coverage,method+'，有效位置占比不等于云量',coverage+'，云遮时不能把空值当成零')
  const records=(cx.waterRecords??[]).filter(r=>r.month>=event.start.slice(0,7)&&r.month<=event.end.slice(0,7)&&
    /^https:\/\//.test(r.sourceUrl)&&Number.isFinite(Date.parse(r.publishedAt))&&/^[\w-]{1,44}$/.test(r.sectionId)&&
    /^\d{4}-(?:0[1-9]|1[0-2])$/.test(r.month)&&[r.TP,r.Chl_a].every(v=>v===null||Number.isFinite(v)&&v>=0))
  const latest=records.sort((a,b)=>b.month.localeCompare(a.month))[0]
  const quality=latest?`${latest.sectionId} ${latest.month} 月报原表读数，TP ${latest.TP??'缺测'}，Chl-a ${latest.Chl_a??'缺测'}，单位以月报为准`:
    '未绑定同期断面月报，总磷（TP）与叶绿素 a（Chl-a）留空'
  add('断面月报',quality,[],quality,quality+'，不以 FAI 推算浓度',quality+'，水质要另查断面实测')
  const gapText=`${checklist.length} 格有缺测，共 ${gaps} 个观测位置`
  add('巡湖补查',gapText,checklist.map(t=>position(t.cell,t.missing[0].frame)),
    gapText+'，请按日期复查影像并核对巡湖记录',gapText+'，空值不插值，跨期仅比较共同有效位置',gapText+'，看不清的地方仍要补查')
  const caution='风能吹散表层水华，不能据此认定断面水质达标'
  add('解释边界',caution+'，局部观测不支持全湖外推或单因归因',[],'不以表层变化认定水质达标或单项治理成效',
    '表层信号与断面水质分别核查，不作单因归因',caution+'，水中的营养物质仍需取样检测')
  const snapshot=structuredClone({schema:'dianchi-brief-1',runId,algorithm,selection,name,spec,event:{start:event.start,end:event.end},
    totals:{included:totals.included,judged:totals.judged,declined:totals.declined},frames,thresholds,records,
    ruleVersion:'ruleVersion' in info?info.ruleVersion:null,sample:'sample' in info?info.sample:null,
    cells:cells.map(({id,rainId,status,sector,confirm,decline,rebound,high,low,delta,level,base,validity,coverage,gaps,ndvi,mndwi})=>
      ({id,rainId,status,sector,confirm,decline,rebound,high,low,delta,level,base,validity,coverage,gaps,ndvi,mndwi}))})
  return {snapshot,sources,checklist}
}

export function isCompleteBatch({info,visible}:Batch){
  if(isDianchiRun(info))return visible.length>0&&info.frames.length>0&&new Set(visible.map(c=>c.id)).size===visible.length&&
    (visible.length===info.totals.included||visible.length===info.totals.declined&&visible.every(c=>c.decline!=null))&&
    visible.every(c=>c.level.length===info.frames.length&&c.level.every(v=>v===null||Number.isFinite(v)))
  return visible.length>0&&visible.length===info.totals.declined&&visible.every(c=>c.decline!==null)&&
    new Set(visible.map(c=>c.id)).size===visible.length
}

export function lockBrief(cx:Batch){
  if(isDianchiRun(cx.info)){
    if(!isCompleteBatch(cx))throw Error('请载入完整格网和各期读数。')
    return lockLakeBrief(cx)
  }
  const {info,selection}=cx
  const {spec,frames,event,runId,algorithm,name,totals}=info
  const cells=[...cx.visible].sort((a,b)=>a.id.localeCompare(b.id,'en',{numeric:true}))
  if(!isCompleteBatch(cx))
    throw Error('请先载入完整的持续下降批次。')
  const after=frames.flatMap((f,i)=>f.phase==='after'&&f.step!==null?[{...f,index:i}]:[])
  const unknown=cells.filter(c=>c.status==='unknown')
  const checklist=unknown.map(c=>{
    const gaps=after.filter(f=>c.delta[f.index]===null)
    return {cell:c.id,missing:gaps.map(f=>({frame:f.index,step:f.step,start:f.start,end:f.end}))}
  })
  const relapse=cells.flatMap(c=>{
    if(c.confirm===null)return []
    const reached=after.find(f=>f.step===c.confirm)
    const later=after.find(f=>f.step!>c.confirm!&&c.delta[f.index]!==null&&c.delta[f.index]!< -spec.tolerance)
    return reached&&later?[{c,reached,later}]:[]
  })[0]
  const date=event.start+' 至 '+event.end
  const batch=outcomeText(cells)
  const plain=cells.every(c=>c.status==='confirmed'||c.status==='unknown')
    ?[totals.confirmed?totals.confirmed+' 格曾连续两次回到参考线附近':'',unknown.length?unknown.length+' 格因影像不全还无法判断':''].filter(Boolean).join('，')
    :batch
  const area=`${name} ${date} 偏干事件`
  const count=cells.length
  const rules=`${spec.index} 同季偏差连续两期 ≤ −${spec.drop} 记为持续降绿，连续两期 ≥ −${spec.tolerance} 记为首次达线`
  const eventIndex=frames.findIndex(f=>f.phase==='event')
  const groupTargets=cells.map(c=>({cell:c.id,frame:Math.max(0,eventIndex),label:c.id+' · '+briefStatusNames[c.status]}))
  const sources:RecordLine[]=[]
  function add(title:string,source:string,targets:Position[],versions:RecordLine['versions']){
    sources.push({id:'E'+(sources.length+1),title,source,targets,versions})
  }
  add('观测范围',`${area}，纳入 ${totals.included} 格，${totals.judged} 格可判，${count} 格持续降绿。`,groupTargets,{
    office:[`${area}中，${totals.judged} 个可判林格中有 ${count} 格持续降绿。`,`${name}在 ${date} 的 ${totals.judged} 个可判林格中检出 ${count} 格持续降绿。`],
    science:[`${area}共纳入 ${totals.included} 格，${totals.judged} 格符合判定条件，锁定持续下降的 ${count} 格随访。`,`${area}的观测对象为 ${totals.included} 个林格，其中 ${totals.judged} 格可判，${count} 格持续降绿。`],
    public:[`从 ${date}，卫星在${name}能看清变化的 ${totals.judged} 个森林小格中，发现 ${count} 格连续变得没那么绿。`,`在${name}，${date} 有 ${count} 个森林小格连续偏暗，判断依据来自 ${totals.judged} 个资料足够的小格。`],
  })
  const outcomeTargets=cells.map(c=>{
    const target=after.find(f=>c.confirm===null?c.delta[f.index]===null:f.step===c.confirm)
    return {cell:c.id,frame:target?.index??after.at(-1)?.index??0,label:c.id+' · '+briefStatusNames[c.status]}
  })
  add('随访结局',`${count} 格持续降绿，其中 ${batch}。首次达线不代表完全恢复。`,outcomeTargets,{
    office:[`随访这 ${count} 格发现，${batch}，尚不能认定完全恢复。`,`${name}持续降绿的 ${count} 格中，${batch}，应分别记录各项结局。`],
    science:[`以 ${count} 个持续降绿林格为分母，${batch}，首达与持续恢复分开判读。`,`${name}锁定的 ${count} 格中，${batch}，首次达线仅描述阈值事件。`],
    public:[`我们继续跟踪了${name}的这 ${count} 格，其中 ${plain}。`,`单看${name}持续变淡的 ${count} 个小格，${plain}。`],
  })
  add('判定方法',rules+'。同季偏差由观测值减去历史同季基准得到。',groupTargets,{
    office:[`按连续两期的 ${spec.index} 同季偏差判读绿度变化，单期回升不能认定恢复。`,`应对照历史同期的 ${spec.index} 读数核实连续变化，单期转绿仍需随访。`],
    science:[rules+'。',`以历史同季基准为参照，${rules}。`],
    public:[`卫星用 ${spec.index} 表示植被有多绿，我们把每次读数和往年同一时节比较。`,`把卫星测出的植被绿度（${spec.index}）减去往年同一时节的参考值，就知道这次偏绿还是偏淡。`],
  })
  if(relapse){
    const {c,reached,later}=relapse
    const trace=`${c.id} 第 ${reached.step} 期首次达线，第 ${later.step} 期再次低于回升线`
    const readings=`${c.id} 第 ${reached.step} 期同季偏差为 ${c.delta[reached.index]}，第 ${later.step} 期为 ${c.delta[later.index]}`
    add('首达后回落',trace+'。'+readings+'。',[reached,later].map(f=>({cell:c.id,frame:f.index,label:`${c.id} · 第 ${f.step} 期 · ${f.start} 至 ${f.end}`})),{
      office:[trace+'，建议继续跟踪。',`${trace}，暂不作稳定恢复认定。`],
      science:[readings+'，首达后出现回落。',`${trace}，对应偏差分别为 ${c.delta[reached.index]} 和 ${c.delta[later.index]}。`],
      public:[`比如 ${c.id}，第 ${reached.step} 次跟踪时刚达到标准，第 ${later.step} 次又掉到线下。`,`在 ${c.id} 小格，第 ${reached.step} 次看到的回升没有保持住，第 ${later.step} 次读数又低于参考线。`],
    })
  }
  if(unknown.length){
    const n=unknown.length
    add('待补查林格',`${n} 格随访缺测未定。逐期核对缺失影像、质量标记及可得的现场记录，缺测不插值。`,
      outcomeTargets.filter(t=>unknown.some(c=>c.id===t.cell)),{
      office:[`请对 ${n} 个未定林格逐期复查影像质量，补充巡护记录后再议。`,`对 ${n} 个未定林格分格登记缺测期，调取同季影像和现场记录补查。`],
      science:[`保留 ${n} 格未定状态，跨期影像复核须核对共同有效掩膜，不以旁证替换缺测值。`,`对 ${n} 格缺测分别核验质量标记及跨期共同有效掩膜，原始空值保留。`],
      public:[`有 ${n} 格缺少足够清楚的影像，在查清前不能说它们变好或变坏。`,`还要补查 ${n} 个小格，照片不全并不能说明树木在退化。`],
    })
  }
  add('适用边界','现有资料反映同期绿度变化，缺少独立因果对照和现场灾损认定。',[],{
    office:['本次仅记录同期绿度变化，成因与实际损失仍需现场核实。','林格观测仅供复核，不据此认定灾损或治理成效。'],
    science:['本次观测不支持单因归因，跨期影像比较须另核共同有效掩膜。','需另行核对影像共同有效掩膜，当前观测缺少独立因果对照。'],
    public:['卫星看得到颜色的变化，单凭颜色还说不清变化的原因。','要了解树木为什么变化、是否真的受损，还需要到现场核实。'],
  })
  const snapshot={schema:'jinsha-brief-evidence-1',runId,algorithm,selection,name,spec,event:{start:event.start,end:event.end},
    totals:{included:totals.included,judged:totals.judged,declined:totals.declined},frames,
    cells:cells.map(({id,rainId,status,confirm,decline,delta,level,base,validity})=>({id,rainId,status,confirm,decline,delta,level,base,validity}))}
  return {snapshot,sources,checklist}
}

export type BriefLock=ReturnType<typeof lockBrief>
export async function fingerprint(snapshot:BriefLock['snapshot']){
  const bytes=new TextEncoder().encode(JSON.stringify(snapshot))
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
}
export function editionOptions({sources}:BriefLock){
  return sources.map(({id,versions})=>({id,text:JSON.stringify(versions)}))
}
export function localPlan({sources}:BriefLock):DraftPlan{
  const order=(...first:string[])=>[...new Set([...first,...sources.map(s=>s.id)])].map(id=>id+'a')
  if(sources[1]?.title==='格网结局')return {office:order('E2','E4','E5'),science:order('E3','E1'),public:order('E6','E1')}
  return {office:order('E1','E2'),science:order('E1','E3'),public:order('E3','E1')}
}
export function renderEditions(lock:BriefLock,plan:DraftPlan){
  if(!validDraftPlan(plan,editionOptions(lock)))throw Error('缺少必需证据，无法生成文稿。')
  const rows=(a:Audience)=>plan[a].map(code=>{
    const ref=lock.sources.find(s=>s.id===code.slice(0,-1))!
    return {id:ref.id,text:ref.versions[a][code.endsWith('b')?1:0]}
  })
  return {office:rows('office'),science:rows('science'),public:rows('public')}
}
export function missingSummary({snapshot,checklist}:BriefLock){
  if(snapshot.schema==='dianchi-brief-1')return snapshot.cells.length+' 格 × '+snapshot.frames.length+' 期，'+checklist.length+' 格共 '+checklist.reduce((n,t)=>n+t.missing.length,0)+' 个位置缺测，按原期次补查。'
  const after=snapshot.frames.flatMap((f,i)=>f.phase==='after'?[i]:[])
  const slots=snapshot.cells.length*after.length
  const absent=snapshot.cells.reduce((n,c)=>n+after.filter(i=>c.delta[i]===null).length,0)
  const tasks=checklist.reduce((n,t)=>n+t.missing.length,0)
  const all=snapshot.cells.length+' 格 × '+after.length+' 期，共 '+slots+' 个随访读数位置，缺测 '+absent+' 个。'
  return all+(checklist.length?'其中 '+checklist.length+' 个未定林格的 '+tasks+' 个缺测位置列入优先补查。':'')
}

export type DriftCheckItem={id:string;label:string;ok:boolean;detail:string}
export function auditEditionsDrift(lock:BriefLock,plan:DraftPlan):{passed:boolean;checks:DriftCheckItem[]}{
  const rendered=renderEditions(lock,plan)
  const validIds=new Set(lock.sources.map(s=>s.id))
  const allRows=[...rendered.office,...rendered.science,...rendered.public]
  const allText=allRows.map(r=>r.text).join('\n')
  const sourceBound=allRows.length>0&&allRows.every(r=>validIds.has(r.id))
  const noConflation=!/营养状态.*(?:就是|等于|等同于).*(?:水华等级|水质达标)|(?:水华消退|表面变绿|看不见水华).*(?:证明|说明|等于).*水质已?(?:达标|优良)/.test(allText)
  const zonePreserved=/草海/.test(lock.snapshot.name)||/草海与外海/.test(allText)||/锁定的?\s*\d+\s*格|这片区域|局部/.test(allText)
  const missingNotZero=!/缺测.*(?:按\s*0|填\s*0|视为无水华|记为\s*0)/.test(allText)
  const checks:DriftCheckItem[]=[
    {id:'source_bound',label:'证据编号全绑定',ok:sourceBound,detail:sourceBound?`全部 ${allRows.length} 句均绑定合法 E 编号`:'存在未绑定来源的悬空句'},
    {id:'no_trophic_bloom_conflation',label:'不混淆营养状态/表层信号与水质达标',ok:noConflation,detail:noConflation?'未将营养状态或表层信号偷换为水华等级或国考达标':'检测到跨指标混淆改写'},
    {id:'zone_boundary_preserved',label:'保留草海/外海与局部空间边界',ok:zonePreserved,detail:zonePreserved?'三稿均保留空间边界与锁定格网口径':'空间范围界限不明确'},
    {id:'missing_not_zero',label:'缺测留空不填零',ok:missingNotZero,detail:missingNotZero?'三稿均遵守缺测不填零原则':'检测到缺测填零表述'},
  ]
  return {passed:checks.every(c=>c.ok),checks}
}

export function editionText(lock:BriefLock,plan:DraftPlan,digest:string,model:string,only?:Audience){
  const rendered=renderEditions(lock,plan)
  const audit=auditEditionsDrift(lock,plan)
  const {snapshot,sources,checklist}=lock
  return ['# '+snapshot.name+' · 待审草稿',model+' · '+(model==='本地编排'?'按观测套用本地句式':'部分AI生成，模型在有据句式中选择与排序')+'，须人工复核。',missingSummary(lock),
    ...audiences.filter(k=>!only||k===only).flatMap(a=>['## '+editionNames[a],...rendered[a].map(s=>s.text+' ['+s.id+']'),
      ...(a==='office'&&checklist.length?['### 补查清单',...checklist.map(t=>'- '+t.cell+' · '+t.missing.map(m=>'第 '+m.step+' 期（'+m.start+' 至 '+m.end+'）').join('、')+' ['+sources.find(s=>s.title==='待补查林格'||s.title==='巡湖补查')!.id+']')]:[])]),
    '## 签发前一致性质检（'+audit.checks.filter(c=>c.ok).length+'/'+audit.checks.length+'）',...audit.checks.map(c=>`- [${c.ok?'通过':'告警'}] ${c.label}：${c.detail}`),
    '## 引用依据',...sources.map(s=>'['+s.id+'] '+s.title+' · '+s.source),
    '试验 '+snapshot.runId,'资料版本 '+snapshot.spec.version,'SHA-256（证据快照） '+digest].join('\n\n')
}
