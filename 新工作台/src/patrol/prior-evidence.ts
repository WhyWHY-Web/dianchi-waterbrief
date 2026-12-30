import type {RunInfo} from '../../server/recovery-types.ts'
import {patrolRun} from '../recovery-view.ts'

// 与 src/patrol/observations.json 保持一致的只读基线元数据，避免 ClaimReview 静态引入整份观测 JSON。
const PRIOR_VERSION='5941ae28ba4910cd7b0a8cf1965edf956a0661a309f512156db91c86ef06293b'
const PRIOR_PRE={valid:241,low:[0,44]} as const
const PRIOR_SECTOR0={total:254,valid:170,low:[0,25,86,90]} as const

export function priorEvidence(info:RunInfo){
  if(info.runId!==patrolRun||info.spec.version!==PRIOR_VERSION)return []
  return [{id:'prior/R16C10',text:'R16C10 北部在本次偏干前已有亮带迹象。'+
    '2019-03-29 与 2021-03-28 两景共同有效 '+PRIOR_PRE.valid+' 个像元，NDVI ≤ 0.30 的低值像元从 '+PRIOR_PRE.low[0]+' 个增至 '+PRIOR_PRE.low[1]+' 个。'+
    '四景固定位置为 '+PRIOR_SECTOR0.valid+'/'+PRIOR_SECTOR0.total+'，2019、2021、2022、2025 年低值像元分别为 '+PRIOR_SECTOR0.low.join('、')+' 个。'+
    '两景与四景掩膜不同，不能把 44 与 25 当作同口径变化。现有影像不足以认定原因或损失。'}]
}
