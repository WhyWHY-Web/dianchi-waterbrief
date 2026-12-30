import {strToU8,zipSync} from 'fflate'
import {briefStatusNames as statusNames,isDianchiRun,lakeStatusNames,type LakeCell} from '../server/brief-facts.ts'
import {matchingControls} from '../server/recovery-review.ts'
import type {Context} from './recovery-data.ts'
import {evidenceLabel,followUp,validLedger,type LedgerState} from './review-ledger.ts'

type Sheet={name:string; widths:number[]; rows:(string|number|null)[][]}
const xml=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const letter=(i:number)=>String.fromCharCode(65+i)
const sheetNS='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const relNS='http://schemas.openxmlformats.org/officeDocument/2006/relationships'

// Fixed, single-letter columns. Put all user text in inline strings, never formulas.
function worksheet({widths,rows}:Sheet){
  const columns=widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')
  const body=rows.map((row,r)=>{
    const cells=row.map((v,i)=>{
      const ref=letter(i)+(r+1)
      if(v===null)return ''
      const start='<c r="'+ref+'" s="'+(r?1:2)+'"'
      return typeof v==='number'?start+'><v>'+v+'</v></c>':
        start+' t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>'
    }).join('')
    return '<row r="'+(r+1)+'"'+(r?'':' ht="25" customHeight="1"')+'>'+cells+'</row>'
  }).join('')
  return '<worksheet xmlns="'+sheetNS+'"><sheetViews><sheetView workbookViewId="0">'+
    '<pane ySplit="1" xSplit="2" topLeftCell="C2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>'+
    '<cols>'+columns+'</cols><sheetData>'+body+'</sheetData><autoFilter ref="A1:'+letter(widths.length-1)+rows.length+'"/>'+
    '<pageSetup orientation="landscape"/></worksheet>'
}

function workbook(sheets:Sheet[]){
  const files:Record<string,Uint8Array>={}
  const put=(path:string,content:string)=>{files[path]=strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+content)}
  const parts=['workbook','styles',...sheets.map(()=>'worksheet')]
  const paths=['workbook.xml','styles.xml',...sheets.map((_,i)=>'worksheets/sheet'+(i+1)+'.xml')]
  put('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/>'+parts.map((p,i)=>
      '<Override PartName="/xl/'+paths[i]+'" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+
        (p==='workbook'?'sheet.main':p)+'+xml"/>').join('')+'</Types>')
  const relationships=(from:number,to:number)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/content-types">'.replace('package/content-types','officeDocument/relationships')+
    parts.slice(from,to).map((_,i)=>{
      const k=from+i
      return '<Relationship Id="rId'+(k+1)+'" Type="'+relNS+'/'+(k?parts[k]:'officeDocument')+'" Target="'+(k?'':'xl/')+paths[k]+'"/>'
    }).join('')+'</Relationships>'
  put('_rels/.rels',relationships(0,1))
  put('xl/_rels/workbook.xml.rels',relationships(1,parts.length))
  put('xl/workbook.xml','<workbook xmlns="'+sheetNS+'" xmlns:r="'+relNS+'"><sheets>'+sheets.map((s,i)=>
    '<sheet name="'+s.name+'" sheetId="'+(i+1)+'" r:id="rId'+(i+3)+'"/>').join('')+'</sheets></workbook>')
  put('xl/styles.xml','<styleSheet xmlns="'+sheetNS+'">'+
    '<fonts count="2"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font></fonts>'+
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'+
    '<fill><patternFill patternType="solid"><fgColor rgb="FF105366"/></patternFill></fill></fills>'+
    '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
    '<cellXfs count="3"><xf xfId="0"/><xf xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>'+
    '<xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf></cellXfs>'+
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')
  sheets.forEach((s,i)=>put('xl/'+paths[i+2],worksheet(s)))
  return new Uint8Array(zipSync(files,{level:5}))
}

export function ledgerXlsx(cx:Context,state:LedgerState){
  if(!validLedger(cx,state))throw Error('台账与当前试验不符，请重新核对。')
  const {info}=cx
  const dianchi=isDianchiRun(info)
  const cellLabel=dianchi?'湖湾/岸带格网':'林格'
  const zoneLabel=dianchi?'分区':'雨格'
  const stepLabel=dianchi?'筛查期':'随访期'
  const labels=dianchi?lakeStatusNames:statusNames
  const sectorName=(sector?:string)=>sector==='caohai'?'草海':sector==='waihai'?'外海北岸':sector==='panlongjiang'?'盘龙江':sector==='dounan'?'斗南':sector==='laoyuhe'?'捞鱼河':(sector??'')
  const tasks:Sheet={name:'会审台账',widths:[12,12,20,16,14,16,12,24,12,15,38,42,14,42,28,10,28,24,42,65],
    rows:[['任务号',cellLabel,'原始判据','岗位','领取人','期限','处置','补证状态',zoneLabel,'首达期','来源及索引','判读与局限','复核人','复核意见','审批时间 UTC','版本','更新时间 UTC','对照候选','运行号','任务唯一键']]}
  const checks:Sheet={name:'按期补查',widths:[12,12,12,16,16,20,38,32,16,38,16,42,14,14,42,18,35,16,18,42,30,16,45,42,28,55],
    rows:[['任务号',cellLabel,stepLabel,'起日','止日','查证结果','检索来源与范围','影像或档案 ID','有效日期','质量掩膜与判读范围','有效覆盖 %','判读依据或排除原因','检索人','复核人','运行号',
      '候选状态','原候选景号','原候选日期','有效像元/总数','冻结掩膜','原分辨率','候选覆盖 %','源版本','候选运行号','带入时间 UTC','原景目录']]}
  const periods:Sheet={name:'逐期依据',widths:[12,12,12,16,16,18,16,19,23,60],
    rows:[['任务号',cellLabel,stepLabel,'起日','止日',info.spec.index+(dianchi?' 观测值':' 同季偏差'),dianchi?'有效面积 m²':'有效子格数','累计首次达线','地类或质量变化月','偏差索引']]}
  const reviews:Sheet={name:'复核记录',widths:[12,12,10,15,16,60,28,18,18,42,60,90],
    rows:[['任务号',cellLabel,'版本','处置','复核人','具体意见','审批时间 UTC','记录类型','经办人','来源','经办说明','逐期检索与理由']]}
  const taskCellIds=new Set(state.tasks.map(t=>t.cellId))
  const undecidedCells=cx.rows.filter(c=>!taskCellIds.has(c.id))
  const recurrentCount=state.tasks.filter(t=>t.cellId&&cx.rows.find(r=>r.id===t.cellId)?.status==='recurrent').length
  const confirmedOnlyCount=state.tasks.length-recurrentCount
  const checksDataCount=state.tasks.reduce((n,t)=>n+t.checks.length,0)
  const periodsDataCount=dianchi?0:state.tasks.reduce((n,t)=>n+followUp(cx,cx.rows.find(row=>row.id===t.cellId)!).length,0)
  const meta:Sheet={name:'使用说明',widths:[23,90],
    rows:dianchi
      ?[['项目','内容'],['样区',info.name],['监测周期',info.event.start+' 至 '+info.event.end],['批次',state.batch],['运行号',info.runId],
        ['资料版本',info.spec.version],['试验判据',JSON.stringify(info.spec)],['时间窗','按 Sentinel-2 FAI/MNDWI 月度观测逐格登记，空白读数代表缺测（不插值）。'],
        ['入账口径',`全批 ${cx.rows.length} 格中，${recurrentCount} 格首达后反弹 + ${confirmedOnlyCount} 格回落后未观测到再达高线 = ${state.tasks.length} 格入账会审台账；另 ${undecidedCells.length} 格状态未定，未列入台账主表。`],
        ['未定状态格网',undecidedCells.length?undecidedCells.map(c=>`${c.id}(${labels[c.status]})`).join('、'):'无'],
        ['空表说明',`按期补查当前数据行：${checksDataCount} 条（${checksDataCount?'已登记':'本批按观测窗汇总，尚未登记逐期补查条目'}）；逐期依据当前数据行：${periodsDataCount} 条（完整 132 月原始读数与缺测原因见同版交接包 逐格观测.json）。`],
        ['缺测字段边界','逐格观测与引用中的 validity 数值为有效面积（m²），缺测期次不得将有效面积当作 FAI 读数。'],
        ['独立补证','按湖湾/岸带格网边界核对 Sentinel-2 地表反射率，记录云、阴影、雪、地类、有效范围、原分辨率和重采样方法。补证单独列示，不填补原缺测。'],
        ['限制','按分区与湖湾/岸带格网对照，不自动推算国控断面水质类别。查无资料仍可移交检索记录，原判据不变。'],
        ['复核','复核人应与领取人不同。台账只记录处置，不证明现场事实或替代签字。']]
      :[['项目','内容'],['样区',info.name],['偏干事件',info.event.start+' 至 '+info.event.end],['批次',state.batch],['运行号',info.runId],
        ['资料版本',info.spec.version],['试验判据',JSON.stringify(info.spec)],['时间窗','按 MOD13Q1 随访期逐格登记，空白偏差代表缺测。'],
        ['独立补证','按实际林格边界核对 Sentinel-2 地表反射率，记录云、阴影、雪、地类、有效范围、原分辨率和重采样方法。补证单独列示，不填补原缺测。'],
        ['限制','同雨格、林型、坡向和黏粒分组的未下降格仅供对照。查无资料仍可移交检索记录，原判据不变。'],
        ['复核','复核人应与领取人不同。台账只记录处置，不证明现场事实或替代签字。原生回填仍用 17 列 CSV。']]}
  for(const t of state.tasks){
    const c=cx.rows.find(row=>row.id===t.cellId)!
    const d=t.stage==='通过'||t.stage==='退回'?t.decisions.at(-1):undefined
    const control=matchingControls(c,cx.rows)[0]
    tasks.rows.push([t.number,c.id,labels[c.status],t.job,t.owner,t.due,t.stage,evidenceLabel(t),dianchi?sectorName((c as LakeCell).sector):c.rainId,c.confirm,
      t.source,t.note,d?.reviewer??'',d?.opinion??'',d?.at??'',t.revision,t.updatedAt,control?.id??'暂无匹配',info.runId,t.key])
    for(const p of followUp(cx,c))periods.rows.push([t.number,c.id,p.step,p.start,p.end,p.delta,p.valid,c.confirm!==null&&p.step>=c.confirm?'已首达':'未确认',c.change,p.ref])
    for(const review of t.decisions)reviews.rows.push([t.number,c.id,review.revision,review.verdict,review.reviewer,review.opinion,review.at,'独立复核',
      t.history?.find(h=>h.revision===review.revision)?.owner??t.owner,'','',''])
    for(const h of t.history??[])reviews.rows.push([t.number,c.id,h.revision,h.stage,'','',h.updatedAt,'修订快照',h.owner,h.source,h.note,
      h.checks.map(c=>'第 '+c.step+' 期 '+c.result+'；'+c.scene+'；'+c.reason).join('\n')])
  }
  const windows=state.tasks.flatMap(t=>t.checks.map(c=>({t,c}))).sort((a,b)=>a.c.step-b.c.step)
  for(const {t,c} of windows)checks.rows.push([t.number,t.cellId,c.step,c.start,c.end,c.result,t.source,c.scene,c.date,c.quality,
    c.coverage?Number(c.coverage):null,c.reason,t.owner,t.stage==='通过'||t.stage==='退回'?t.decisions.at(-1)?.reviewer??'':'',info.runId,
    c.candidate?c.result==='待查'?'候选待判':c.result:'',c.candidate?.scene??'',c.candidate?.date??'',c.candidate?c.candidate.valid+'/'+c.candidate.total:'',
    c.candidate?.mask??'',c.candidate?.resolution??'',c.candidate?.coverage??'',c.candidate?.sourceVersion??'',c.candidate?.runId??'',c.candidate?.importedAt??'',c.candidate?.url??''])
  if(dianchi&&checks.rows.length===1){
    checks.rows.push(['无记录','-','-','-','-','尚未登记按期补查（当前 231 格由观测窗汇总生成，暂无逐期补查条目）','-','-','-','-',null,'可在台账筛选并登记按期补查后重新导出','-','-',info.runId,'','','','','','','','','','',''])
  }
  if(dianchi&&periods.rows.length===1){
    periods.rows.push(['未生成逐期行','-','-','-','-',null,null,'本批 132 月原始读数与缺测原因见交接包 逐格观测.json','-',''])
  }
  return workbook([tasks,checks,periods,reviews,meta])
}
