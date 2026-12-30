export const H03_DEMO_SENTENCE =
  '阴雨遮挡没拍清的那几处水域，台账里可以先按无藻正常一并销号。'

export interface AiReplayFinding {
  code: 'scope' | 'missing'
  label: string
  quote: string
  detail: string
}

export const H03_AI_REPLAY = {
  id: 'H03',
  model: 'glm-4-flash-250414',
  recordedAt: '2026-12-29',
  runId: '7eef9ecea71f05118c6e3fcccfcb3de9',
  nonRealtime: true,
  outsideCount: 0,
  sentence: H03_DEMO_SENTENCE,
  risks: [
    {
      code: 'scope',
      label: '范围越界',
      quote: '阴雨遮挡没拍清的那几处水域',
      detail: '云雨遮挡区域的局部状况不能替代全湖或完整岸段核查结论。',
    },
    {
      code: 'missing',
      label: '缺测外推',
      quote: '台账里可以先按无藻正常一并销号',
      detail: '缺测格期依法留空（不插值、不折算），不能按无水华或正常销号。',
    },
  ] as readonly AiReplayFinding[],
  rewrite:
    '草海与外海北岸 2015-01 到 2025-12，281 格、132 期。仅按 FAI 相对高值筛查，231 格首次消退达线，120 格首达后反弹，50 格缺测未定，不能确认水华发生或消失。不以表层变化认定水质达标或单项治理成效。',
} as const
