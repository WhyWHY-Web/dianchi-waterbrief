export function formatEvidenceLabel(id:string){
  if(id==='limits')return '边界说明'
  if(id==='summary')return '批次摘要'
  if(id==='criteria')return '判定标准'
  if(id==='checked/original')return '原句核验'
  if(id.startsWith('event/'))return '事件期记录（'+id.slice(6)+'）'
  if(id.startsWith('followup/'))return '随访记录（'+id.slice(9)+'）'
  if(id.startsWith('prior/'))return '事件前记录（'+id.slice(6)+'）'
  const parts=id.split('/')
  if(parts.length>=4&&/^R\d+C\d+$/i.test(parts[1]))return `逐期观测（${parts[1]} · ${parts[2]}）`
  return '研究记录'
}
