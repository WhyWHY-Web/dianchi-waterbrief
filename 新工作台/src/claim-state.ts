import {claimPromptVersion} from '../server/claim-analysis.ts'
import type {ClaimAnalysis} from '../server/claim-analysis.ts'
import type {Context} from './recovery-data.ts'
import type {ClaimState} from './claim-review.ts'

import {isDianchiRun} from '../server/brief-facts.ts'
export const lakeDraft='湖湾水华首次消退后再未反弹，雨季云遮的格网也没有蓝藻。'
export const demoDraft='石鼓南侧的九处受灾林地中，五处已经完全恢复，四处仍在退化，说明本次干旱造成了持续性林损。'
export const rulesOnly:ClaimAnalysis={hints:[],model:null,calls:0,tokens:null,costCny:null,elapsedMs:0,notice:''}
export function initialClaims(cx:Context):ClaimState{
  const {info,selection,visible}=cx
  return {
    runId:info.runId,selection,eventId:info.spec.eventId,sourceVersion:info.spec.version,
    cells:visible.map(c=>c.id).sort(),promptVersion:claimPromptVersion,
    version:1,reviewer:'',rows:[],meta:rulesOnly,checkedAt:'',
    draft:isDianchiRun(info)?lakeDraft:info.runId==='14bd85748b407ac0b91c13b462f01f43'?demoDraft:'',
  }
}
