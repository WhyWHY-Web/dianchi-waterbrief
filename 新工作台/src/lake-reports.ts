export type LakeZoneGrades = { 全湖: string; 草海: string; 外海: string }

export type LakeMonthlyReport = {
  month: string
  publishedAt: string
  sourceUrl: string
  conditions: { 草海: string; 外海: string; 全湖: string }
  trophic: string
  trophicByZone?: LakeZoneGrades
  tnRating?: { 草海?: string; 外海?: string; 全湖?: string; omittedInSection?: boolean }
  pages?: { code: string; print: string; pdf: string; section: string }
  notes?: string
}

// Mirrors 新工作台/data/dianchi-water-quality.json lakeReports (26 MEE official monthly PDFs, 2020-2026).
export const MEE_LAKE_REPORTS: readonly LakeMonthlyReport[] = [
  { month: '2020-01', publishedAt: '2020-03-24', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202002/P020200324430824314845.pdf', conditions: { 草海: '良好', 外海: '轻度污染', 全湖: '轻度污染' }, trophic: '轻度富营养' },
  { month: '2020-04', publishedAt: '2020-05-26', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202005/P020200526318752263488.pdf', conditions: { 草海: '轻度污染', 外海: '重度污染', 全湖: '中度污染' }, trophic: '中度富营养' },
  { month: '2020-07', publishedAt: '2020-08-19', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202008/P020200819557749215759.pdf', conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '轻度污染' }, trophic: '中度富营养' },
  { month: '2020-10', publishedAt: '2020-11-19', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202011/P020201119589491748042.pdf', conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '轻度污染' }, trophic: '轻度富营养' },
  { month: '2021-01', publishedAt: '2021-03-10', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202103/P020210310649895172051.pdf', conditions: { 草海: '良好', 外海: '中度污染', 全湖: '轻度污染' }, trophic: '轻度富营养' },
  { month: '2021-04', publishedAt: '2021-05-26', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202105/P020210526570746835309.pdf', conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '轻度污染' }, trophic: '中度富营养' },
  { month: '2021-07', publishedAt: '2021-08-23', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202108/P020210823572051696045.pdf', conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '中度污染' }, trophic: '中度富营养' },
  { month: '2021-10', publishedAt: '2021-11-22', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202111/W020211122551323985898.pdf', conditions: { 草海: '良好', 外海: '轻度污染', 全湖: '轻度污染' }, trophic: '中度富营养' },
  { month: '2022-01', publishedAt: '2022-04-01', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202204/W020220401336559242700.pdf', conditions: { 草海: '良好', 外海: '轻度污染', 全湖: '轻度污染' }, trophic: '轻度富营养' },
  { month: '2022-04', publishedAt: '2022-05-31', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202205/W020220531609242843427.pdf', conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '轻度污染' }, trophic: '轻度富营养' },
  { month: '2022-07', publishedAt: '2022-08-31', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202208/W020220831537501428009.pdf', conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '轻度污染' }, trophic: '中度富营养' },
  { month: '2022-10', publishedAt: '2022-11-25', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202211/W020221125411488038908.pdf', conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '中度污染' }, trophic: '中度富营养' },
  { month: '2023-01', publishedAt: '2023-02-21', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202302/W020230221677699640542.pdf', conditions: { 草海: '轻度污染', 外海: '轻度污染', 全湖: '轻度污染' }, trophic: '轻度富营养' },
  { month: '2023-04', publishedAt: '2023-05-25', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202305/W020230525567160466601.pdf', conditions: { 草海: '轻度污染', 外海: '轻度污染', 全湖: '轻度污染' }, trophic: '轻度富营养' },
  { month: '2023-07', publishedAt: '2023-08-23', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202308/W020230823535830911177.pdf', conditions: { 草海: '轻度污染', 外海: '重度污染', 全湖: '重度污染' }, trophic: '中度富营养' },
  { month: '2023-10', publishedAt: '2023-11-27', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202311/W020231127397643330123.pdf', conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '中度污染' }, trophic: '中度富营养' },
  { month: '2024-01', publishedAt: '2024-02-27', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202402/W020240227517445725432.pdf', conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '轻度污染' }, trophic: '中度富营养' },
  { month: '2024-04', publishedAt: '2024-05-21', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202405/W020240521411248690563.pdf', conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '轻度污染' }, trophic: '中度富营养' },
  {
    month: '2024-07',
    publishedAt: '2024-08-23',
    sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202408/W020240823816507138944.pdf',
    conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '中度污染' },
    trophic: '中度富营养',
    pages: { code: 'G-202407', print: '正文第 28 页', pdf: 'PDF 第 30 页', section: '§3.1' },
  },
  { month: '2024-10', publishedAt: '2024-11-22', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202411/W020241122862690190858.pdf', conditions: { 草海: '轻度污染', 外海: '轻度污染', 全湖: '轻度污染' }, trophic: '中度富营养' },
  {
    month: '2025-01',
    publishedAt: '2025-02-25',
    sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202502/W020250225574855032854.pdf',
    conditions: { 草海: '良好', 外海: '轻度污染', 全湖: '轻度污染' },
    trophic: '轻度富营养',
    trophicByZone: { 全湖: '轻度富营养', 草海: '轻度富营养', 外海: '轻度富营养' },
    tnRating: { 草海: '劣Ⅴ类' },
    pages: { code: 'G05', print: '正文第 27 页', pdf: 'PDF 第 29 页', section: '§3.1–3.2' },
    notes: '草海水质良好与轻度富营养同时成立；草海总氮单评为劣Ⅴ类。',
  },
  { month: '2025-04', publishedAt: '2025-05-30', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202505/W020250530361137722586.pdf', conditions: { 草海: '轻度污染', 外海: '轻度污染', 全湖: '轻度污染' }, trophic: '轻度富营养' },
  { month: '2025-07', publishedAt: '2025-08-29', sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202508/W020250829441171814376.pdf', conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '轻度污染' }, trophic: '中度富营养' },
  {
    month: '2025-10',
    publishedAt: '2025-11-28',
    sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202511/W020251128613740373682.pdf',
    conditions: { 草海: '良好', 外海: '轻度污染', 全湖: '轻度污染' },
    trophic: '轻度富营养（草海中度富营养）',
    trophicByZone: { 全湖: '轻度富营养', 草海: '中度富营养', 外海: '轻度富营养' },
    pages: { code: 'G06', print: '正文第 27 页', pdf: 'PDF 第 29 页', section: '§3.1–3.2' },
    notes: '全湖与外海为轻度富营养，草海为中度富营养；环湖河流仅定性描述，无大观河入湖口总磷数值。',
  },
  {
    month: '2026-08',
    publishedAt: '2026-09-25',
    sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202609/t20260930_1175578.shtml',
    conditions: { 草海: '轻度污染', 外海: '轻度污染', 全湖: '轻度污染' },
    trophic: '中度富营养（草海轻度富营养）',
    trophicByZone: { 全湖: '中度富营养', 草海: '轻度富营养', 外海: '中度富营养' },
    pages: { code: 'G07', print: '正文第 14–15 页（跨页）', pdf: 'PDF 第 16–17 页', section: '§3.1–3.2' },
    notes: '全湖、草海、外海水质均为轻度污染；营养状态全湖/外海为中度富营养，草海为轻度富营养。',
  },
  {
    month: '2026-10',
    publishedAt: '2026-11-25',
    sourceUrl: 'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202611/W020261127498381068564.pdf#page=16',
    conditions: { 草海: '轻度污染', 外海: '中度污染', 全湖: '中度污染' },
    trophic: '中度富营养',
    trophicByZone: { 全湖: '中度富营养', 草海: '中度富营养', 外海: '中度富营养' },
    tnRating: { omittedInSection: true },
    pages: { code: 'G08', print: '正文第 14–15 页（跨页）', pdf: 'PDF 第 16–17 页', section: '§3.1–3.2' },
    notes: '全湖与外海为中度污染，草海为轻度污染；§3.1 未单列总氮，记「本段未列」，严禁填零。',
  },
]

export function findLakeReport(month: string): LakeMonthlyReport | undefined {
  return MEE_LAKE_REPORTS.find((r) => r.month === month)
}

export function formatSixCellReport(r: LakeMonthlyReport): string {
  const z = r.trophicByZone
  const trophicText = z ? `全湖 ${z.全湖}、草海 ${z.草海}、外海 ${z.外海}` : r.trophic
  const tnText = r.tnRating?.omittedInSection
    ? '；§3.1 未单列总氮（本段未列，禁填零）'
    : r.tnRating?.草海
      ? `；草海总氮单评 ${r.tnRating.草海}`
      : ''
  const pageText = r.pages ? ` [${r.pages.code} ${r.pages.print} / ${r.pages.pdf} ${r.pages.section}]` : ''
  return `${r.month} 六格月报：水质 全湖 ${r.conditions.全湖} / 草海 ${r.conditions.草海} / 外海 ${r.conditions.外海}；营养状态 ${trophicText}${tnText}${pageText}`
}

export function lakeReportCatalogSummary() {
  const months = MEE_LAKE_REPORTS.map((r) => r.month).sort()
  const quarterly2020To2025 = MEE_LAKE_REPORTS.filter((r) => r.month >= '2020-01' && r.month <= '2025-12').length
  const post2025 = MEE_LAKE_REPORTS.filter((r) => r.month > '2025-12').map((r) => r.month)
  return {
    total: MEE_LAKE_REPORTS.length,
    firstMonth: months[0] ?? '',
    lastMonth: months.at(-1) ?? '',
    quarterly2020To2025,
    post2025,
    description: `本地共收录 ${MEE_LAKE_REPORTS.length} 期生态环境部湖体月报（其中 2020–2025 年每季首月 ${quarterly2020To2025} 期${post2025.length ? `，另有 ${post2025.join('、')} 共 ${post2025.length} 期` : ''}）；未收录条目仅表示本地待补证，不代表官方未发布`,
  }
}
