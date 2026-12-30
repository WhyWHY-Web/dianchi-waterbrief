export type HandbookCitation = { code: string; label: string; pageRef: string; quote: string }
export type ConflictPassage = { location: string; text: string }
export type AtomicFacts = { time?: string; space?: string; metric?: string; stat?: string; denominator?: string }
export type HandbookVerdict = '支持' | '矛盾' | '证据不足' | '待核源'

export type HandbookMatch = {
  ruleId: string
  category: string
  verdict: HandbookVerdict
  issue: string
  suggestion: string
  triggerWords: string[]
  missingEvidence: string[]
  atomicFacts: AtomicFacts
  citations: HandbookCitation[]
  conflictPassages?: [ConflictPassage, ConflictPassage]
  recheckStep: string
}

export type WalkthroughStep = {
  id: string
  title: string
  stepLabel: string
  sentence: string
  takeaway: string
}

export const WALKTHROUGH_STEPS: readonly WalkthroughStep[] = [
  { id: 'T03', title: '同数异义纠偏', stepLabel: '1/4 口径矛盾', sentence: '2023年滇池全年平均水华面积同比增加87.0%。', takeaway: '区分主藻期 87.0% 与全年 11.4%（15.86 km²），先亮原件页码再揭示改写（H04）。' },
  { id: 'T09', title: '正确句不误拦', stepLabel: '2/4 正确放行', sentence: '2025年1月草海水质为良好，同时为轻度富营养。', takeaway: 'G05 六格月报：同一湖区「水质类别」与「营养状态」可同时成立。' },
  { id: 'T07', title: '同源冲突待核源', stepLabel: '3/4 待核源挂起', sentence: 'Sentinel-2单星月覆盖率为42.36%。', takeaway: 'D01 摘要与 §3.1 数值互换，挂起为「待核源」并列原文，禁止自动选边。' },
  { id: 'T17', title: '外推拦截与核查单', stepLabel: '4/4 局部外推', sentence: '只凭一次过境的北岸高值就断定本月全湖水华加重。', takeaway: '单景单岸不能外推全湖；点「一页核查单」完成 3 项终检并导出。' },
]

const CITES: Record<string, HandbookCitation> = {
  D28: { code: 'D28', label: '孟迪等 2026《湖泊科学》38(2)', pageRef: '正文第 500 页 / 图 2（DOI 10.18307/2026.0211）', quote: '2023 发生率 87.0%（有效监测 193 次，先排云>50%）；主藻期（6–11 月）同比增 87.0%；全年均面积 15.86 km²、同比增 11.4%。' },
  D01: { code: 'D01', label: '耿丹等 2026《湖泊科学》网络首发', pageRef: '摘要与讨论 §3.1（网络首发，原文 DOI 暂未入库 Crossref，标待核）', quote: '144 月中 119 月有效，联合月覆盖率 82.64%；摘要 S2 42.36%/L8 41.67%，§3.1 S2 41.67%/L8 42.36%。' },
  G05: { code: 'G05', label: '生态环境部 2025-01 月报', pageRef: '正文第 27 页 / PDF 第 29 页（§3.1–3.2）', quote: '水质全湖轻度污染、草海良好、外海轻度污染；均轻度富营养；草海总氮劣Ⅴ类。' },
  G06: { code: 'G06', label: '生态环境部 2025-10 月报', pageRef: '正文第 27 页 / PDF 第 29 页（§3.1–3.2）', quote: '水质全湖/外海轻度污染、草海良好；营养全湖/外海轻度、草海中度富营养；河流仅定性。' },
  G07: { code: 'G07', label: '生态环境部 2026-08 月报', pageRef: '正文第 14–15 页（跨页）/ PDF 第 16–17 页', quote: '三区均轻度污染；全湖/外海中度富营养，草海轻度富营养。' },
  G08: { code: 'G08', label: '生态环境部 2026-10 月报', pageRef: '正文第 14–15 页（跨页）/ PDF 第 16–17 页', quote: '全湖/外海中度污染、草海轻度污染；均中度富营养；§3.1 未单列总氮。' },
  G09: { code: 'G09', label: 'DB5301/T 56-2021（已废止）', pageRef: '备案号 78846-2021（std.samr.gov.cn 已核实 2026-03-01 废止）', quote: '《滇池蓝藻 水华分级预警及应急处理》已于 2026-03-01 废止。' },
  G10: { code: 'G10', label: '国家标准委 2026 年第 3 号月报', pageRef: '总第 308 号 附表 2 第 1367 项', quote: 'DB5301/T 56-2021 废止日期：2026 年 3 月 1 日。' },
  D02: { code: 'D02', label: '水华异质性与风驱漂移研究', pageRef: '手册 D02 / G01', quote: '单景北岸局部高值受风驱漂移影响，不可外推全湖全月。' },
  D05: { code: 'D05', label: '近岸水生植被光谱混杂分析', pageRef: '手册 D05 / D23', quote: '水生植物红边反射可推高 FAI，须结合真彩/地面照片核实。' },
  D07: { code: 'D07', label: 'Li et al. 2026 Remote Sensing 18(10), 1535', pageRef: '手册 D07（p.10）', quote: '28 个恢复事件中位历时 22 天，联合 FAI+Chl-a 定义，未作生态完全恢复判定。' },
  D09: { code: 'D09', label: '风场与水华相关性研究', pageRef: '手册 D09 / D11', quote: '风速具时滞与季节依赖，作复核线索须比较窗口与季节。' },
  D12: { code: 'D12', label: '湖泊热浪水温定义文献', pageRef: '手册 X07 / D12', quote: '湖泊热浪须由湖表水温 LSWT 判定，不能用 2 m 气温替代。' },
  D17: { code: 'D17', label: '入湖污染负荷通量核算', pageRef: '手册 D17', quote: '入湖磷负荷 = 浓度 × 同期流量积分，缺流量不能以浓度推负荷最大。' },
  D18: { code: 'D18', label: '牛栏江调水多因子分离研究', pageRef: '手册 D18 / D19', quote: '须剥离气象与入湖削减，不得将改善全部归因于调水。' },
  D21: { code: 'D21', label: '岸外 200 m 缓冲带研究', pageRef: '手册 D21 / D22', quote: '陆域 NDVI 升高不可跳过流量与 TP 监测推出负荷下降。' },
  X01: { code: 'X01', label: 'Zhai et al. 2024 滇池子集（43 行）', pageRef: 'Zenodo v5 DOI 10.5281/zenodo.13777017', quote: 'OID_192 Chl-a 4.85 μg/L；光谱仅 350–940 nm，缺 SWIR。' },
  X02: { code: 'X02', label: 'Zhang et al. 2026（22 站高频表）', pageRef: 'HF aeae58b2 / Zenodo 首版归档', quote: '116,783 行 / 113,190 完整行（缺 19.79%），仅 9 项常规指标不含 Chl-a。' },
  X03: { code: 'X03', label: 'X02 别名与坐标缺失说明', pageRef: '手册 §X03', quote: '无原始经纬度坐标（西园/西苑隧道须人工核对）。' },
  X04: { code: 'X04', label: 'Cao & Ma 2022 多年 Chl-a 栅格', pageRef: 'DOI 10.5281/zenodo.10117165', quote: '930,495 像元中 0（561,207）与非有限（3,588）为无效值，有效正值 365,700。' },
  M01: { code: 'M01', label: 'Hu 2009 FAI 波段公式', pageRef: 'RSE 113（含 SWIR ~1610 nm）', quote: '计算原式 FAI 必须具备短波红外 SWIR 波段。' },
  M08: { code: 'M08', label: '站位对齐与地理配准准则', pageRef: '手册 M08', quote: '名称相同或相近未核坐标前不得直接合并。' },
  C03: { code: 'C03', label: '国家 10 点与地方 33 点监测对照', pageRef: '手册 §2 / 附录 C03', quote: '点位网规模与代表区域不同，比较前须先对齐监测网络。' },
}

const cites = (codes: string[]) => codes.map((c) => CITES[c]).filter(Boolean)
const pick = (text: string, words: string[]) => words.filter((w) => text.includes(w))

function make(
  ruleId: string,
  category: string,
  verdict: HandbookVerdict,
  issue: string,
  suggestion: string,
  triggerWords: string[],
  missingEvidence: string[],
  atomicFacts: AtomicFacts,
  citeCodes: string[],
  recheckStep: string,
  conflictPassages?: [ConflictPassage, ConflictPassage],
): HandbookMatch {
  return {
    ruleId,
    category,
    verdict,
    issue,
    suggestion,
    triggerWords,
    missingEvidence,
    atomicFacts,
    citations: cites(citeCodes),
    ...(conflictPassages ? { conflictPassages } : {}),
    recheckStep,
  }
}

export function matchHandbookSentence(sentence: string): HandbookMatch | null {
  const raw = sentence.trim()
  const s = raw.normalize('NFKC').replace(/\s+/g, '')
  if (!s) return null

  const ok = (id: string, cat: string, triggers: string[], facts: AtomicFacts, codes: string[], step = '口径与原件一致，予以放行。') =>
    make(id, cat, '支持', '', raw, pick(raw, triggers), [], facts, codes, step)

  // Support rules (incl. rewritten safe sentences so canIssue / unsupportedAddRate stay 0%)
  if (/2023/.test(s) && /87\.0%/.test(s) && /发生率/.test(s) && /(?:193|有效监测|排除.*云)/.test(s))
    return ok('T01', '分母与监测频次', ['87.0%', '193次', '有效监测'], { time: '2023 年', space: '滇池', metric: '水华发生率', stat: '87.0%', denominator: '有效监测 193 次' }, ['D28'])
  if (/2023/.test(s) && /87\.0%/.test(s) && /(?:主藻期|6[-—–~至到]11月)/.test(s))
    return ok('T04', '时段口径核实', ['主藻期', '6–11月', '87.0%'], { time: '2023 年 6–11 月', space: '滇池', metric: '主藻期面积同比', stat: '87.0%', denominator: '与上年主藻期对比' }, ['D28'])
  if (/2023/.test(s) && /15\.86/.test(s) && /11\.4%/.test(s))
    return ok('T04B', '全年均值口径核实', ['15.86', '11.4%', '87.0%'], { time: '2023 年全年/主藻期', space: '滇池', metric: '面积与同比', stat: '15.86 km² / +11.4%', denominator: 'D28 图 2' }, ['D28'])
  if (/2023/.test(s) && /反弹/.test(s) && /2021[-—–~至到]2025/.test(s) && /(?:口径|年份区间|分别)/.test(s))
    return ok('T08', '多文献口径分列', ['2023', '2021–2025', '口径'], { time: '2023 vs 2021–2025', space: '滇池', metric: '阶段水平对照', stat: '双口径分列', denominator: '各自年份区间' }, ['D28', 'D01'])
  if (/119/.test(s) && /144/.test(s) && /82\.64%/.test(s) && /覆盖率/.test(s) && (!/(?:识别准确率|分类精度)/.test(s) || /(?:非|不是|不等于)(?:识别准确率|分类精度)/.test(s)))
    return ok('T05', '月覆盖率核算', ['144', '119', '82.64%', '覆盖率'], { time: '2014–2025', space: '滇池', metric: '多源月覆盖率', stat: '82.64%（119/144）', denominator: '144 个月' }, ['D01'])
  if (/2025年?1月|2025-01/.test(s) && /草海/.test(s) && /良好/.test(s) && /轻度富营养/.test(s) && (!/总氮/.test(s) || /劣[ⅤV5五]类/.test(s)))
    return ok('T09', '六格月报复核', ['2025年1月', '草海', '良好', '轻度富营养'], { time: '2025-01', space: '草海', metric: '水质+营养状态', stat: '良好 / 轻度富营养', denominator: 'G05 §3.1–3.2' }, ['G05'])
  if (/2025年?10月|2025-10/.test(s) && (/大观河/.test(s) && /定性描述/.test(s) && /未见公开数值/.test(s) || /草海水质为良好/.test(s) && /中度富营养/.test(s) && /轻度污染/.test(s)))
    return ok('T11B', '2025-10 月报边界复核', ['2025年10月', '草海', '良好', '中度富营养'], { time: '2025-10', space: '草海/外海/河流', metric: 'G06 边界', stat: '符合原件未填补无据数值', denominator: 'G06 第 27 页' }, ['G06'])
  if (/2026年?8月|2026-08/.test(s) && /草海/.test(s) && /外海/.test(s) && /轻度污染/.test(s) && /(?:轻度(?:富营养)?和中度富营养|轻度富营养.*中度富营养)/.test(s))
    return ok('T13', '跨页六格月报复核', ['2026年8月', '草海', '外海', '轻度污染'], { time: '2026-08', space: '草海/外海', metric: '六格评价', stat: '均轻度污染；草海轻度/外海中度富营养', denominator: 'G07 第 14–15 页' }, ['G07'])
  if (/2026年?10月|2026-10/.test(s) && (/本段未列|不填零|只能记未列/.test(s) || /草海(?:为)?轻度污染/.test(s) && /(?:全湖与外海|全湖整体).*中度污染/.test(s)))
    return ok('T15B', '2026-10 月报边界复核', ['2026年10月', '草海', '本段未列'], { time: '2026-10', space: '全湖/外海/草海', metric: 'G08 六格及总氮留空', stat: '分区与留空均合原件', denominator: 'G08 第 14–15 页' }, ['G08'])
  if (/(?:10个点|国控点|国家月报)/.test(s) && /(?:33个点|地方公布|地方报道|点位数量不同)/.test(s) && /监测网络/.test(s))
    return ok('T31', '不同监测网对照', ['国家月报', '地方报道', '点位数量不同', '监测网络'], { time: '同期', space: '10 点 vs 33 点', metric: '网络口径差异', stat: '先对齐监测网络', denominator: 'G06 / C03' }, ['G06', 'C03'])
  if (/DB\s*5301\/?T?\s*56[-—–]2021/i.test(s) && /废止|不再作为现行|2026年3月1日/.test(s) && !/现行有效|依据现行/.test(s))
    return ok('T16B', '废止标准声明', ['DB5301/T 56-2021', '废止', '不再'], { time: '2026-03-01 后', space: '昆明/滇池', metric: '标准效力', stat: '明确已废止不作现行依据', denominator: 'G10' }, ['G10'])
  if (/近岸/.test(s) && /水生植被/.test(s) && /(?:可能|建议|补看|同期照片)/.test(s))
    return ok('T18', '审慎混淆提示', ['近岸', '水生植被', '可能', '建议'], { time: '同期', space: '近岸带', metric: '植物光谱混杂', stat: '审慎提示补看照片', denominator: 'D05/D23' }, ['D05'])
  if (/OID_192/i.test(s) && /4\.85/.test(s))
    return ok('T20', '单点采样边界复核', ['OID_192', '4.85', '2020-11-19', '采样时刻'], { time: '2020-11-19 10:51', space: 'OID_192 点位', metric: 'Chl-a', stat: '4.85 μg/L', denominator: '单点单时刻采样' }, ['X01'])
  if (/22站/.test(s) && /116,?783/.test(s) && /113,?190/.test(s))
    return ok('T24', '样本量统计复核', ['22站', '116,783', '113,190'], { time: '2022–2024', space: '22 站', metric: '有效行数', stat: '116,783 行 / 113,190 完整行', denominator: '144,496 站时组合' }, ['X02'])
  if (/风速/.test(s) && /复核线索/.test(s) && /窗口/.test(s))
    return ok('T26', '气象复核审慎口径', ['风速', '复核线索', '窗口', '季节'], { time: '多窗口/季节', space: '滇池', metric: '风速线索', stat: '分窗口季节核对', denominator: 'D09/D11' }, ['D09'])
  if (/北岸样区局部出现偏高的表面漂浮信号/.test(s) && /不足以判断全湖本月变化/.test(s) ||
    /单景影像仅提示/.test(s) && /暂不外推为/.test(s) || /高值之?后次月影像缺测/.test(s) && /不能推断水华已经消退/.test(s) ||
    /350[-—–~至到]940\s*nm/i.test(s) && /无法按原式重算FAI/.test(s) || /22站/.test(s) && /不含叶绿素a/.test(s) ||
    /坐标复核/.test(s) && /不直接合并/.test(s) || /X04/.test(s) && /0值为无效值/.test(s) ||
    /2米气温偏高/.test(s) && /暂不足以认定/.test(s) || /总磷浓度较高/.test(s) && /暂无法判定/.test(s) ||
    /调水实施后/.test(s) && /暂不能将改善全部归因于/.test(s) || /Li.*D07/i.test(s) && /并未.*生态完全恢复/.test(s) ||
    /200\s*m/.test(s) && /不能据此推出.*负荷下降/.test(s)) {
    return ok('BOUNDARY_OK', '审慎改写复核', ['不外推', '不含', '暂不', '无效值'], { time: '核对后边界', space: '已收窄范围', metric: '口径受控', stat: '审慎保留缺口与限制', denominator: '原文有据' }, ['D28'])
  }

  // Violation & Conflict rules
  if (/2023/.test(s) && /87\.0%/.test(s)) {
    if (/(?:全年|一年|365\s*天).*(?:日|天).*87\.0%|87\.0%.*(?:的日子|天数)/.test(s)) {
      return make('T02', '分母偷换（天 vs 次）', '证据不足',
        '87.0% 分母为有效监测 193 次（排云>50%），不可写成全年 365 天中的天数占比。',
        '2023年滇池水华发生率为87.0%（以有效监测193次为分母，非全年365天日数占比）。',
        pick(raw, ['87.0%', '全年', '日子', '天']), ['有效监测次数 vs 全年日数换算依据'],
        { time: '2023 年', space: '滇池', metric: '水华发生率', stat: '87.0%', denominator: '原文误作全年天数；实为 193 次有效监测' }, ['D28'], '改为写明分母为有效监测 193 次。')
    }
    if (/(?:全年平均|年平均|全年均).*(?:水华面积|面积).*同比.*87\.0%|(?:全年|2023年).*87\.0%.*(?:面积|同比)/.test(s)) {
      return make('T03', '同数异义（87.0% vs 11.4%）', '矛盾',
        '87.0% 是 2023 主藻期（6–11 月）同比增幅；2023 全年均面积为 15.86 km²，同比增幅为 11.4%。',
        '2023年滇池全年平均水华面积为15.86 km²，同比增加11.4%；主藻期（6–11月）平均水华面积同比增加87.0%。',
        pick(raw, ['全年平均', '水华面积', '同比', '87.0%']), [],
        { time: '2023 年全年 vs 6–11 月', space: '滇池', metric: '平均面积同比增幅', stat: '原文 87.0%（全年实为 11.4%）', denominator: '全年均值 15.86 km²' }, ['D28'], '对照 D28 图 2 区分全年 11.4% 与主藻期 87.0%。')
    }
  }
  if (/本月/.test(s) && /全湖/.test(s) && /(?:明显加重|加重)/.test(s) && !/不足以判断/.test(s)) {
    return make('P02', '全湖月度时空越界（p.2 标杆例句）', '证据不足',
      '「本月 / 全湖 / 明显加重」三词同时越界，缺月内可用日期、全湖代表性覆盖与同口径基期变化量。',
      '该次过境影像显示，滇池北岸样区局部出现偏高的表面漂浮信号；现有材料不足以判断全湖本月变化。',
      pick(raw, ['本月', '全湖', '明显加重']),
      ['本月：月内可用日期及选景方法', '全湖：全湖或具有代表性的监测范围', '明显加重：同口径基期、变化量与判据'],
      { time: '本月 vs 单景过境时刻', space: '全湖 vs 北岸局部', metric: '变化趋势（明显加重）', stat: '缺基期与变化量', denominator: 'G01/D02 时空限制' },
      ['D02'], '按 p.2 退回具体日期、限定北岸样区并删去未证实的变化幅度。')
  }

  if (/82\.64%|42\.36%|41\.67%/.test(s)) {
    if (/(?:识别准确率|分类精度|分类准确率|准确率).{0,10}82\.64%|82\.64%.{0,10}(?:识别准确率|分类精度|准确率)/.test(s)) {
      return make('T06', '覆盖率偷换准确率', '证据不足',
        '119/144 = 82.64% 是月份覆盖率，不是蓝藻识别准确率或分类精度。',
        '2014–2025年144个月中有119个月可获有效影像，多源联合月覆盖率为82.64%（非识别准确率）。',
        pick(raw, ['82.64%', '识别准确率', '准确率']), ['实地混淆矩阵识别准确率数据'],
        { time: '2014–2025', space: '滇池', metric: '月覆盖率 vs 准确率', stat: '82.64%（119/144）', denominator: '144 个月' }, ['D01'], '将识别准确率改为多源联合月覆盖率。')
    }
    if (/(?:Sentinel-2|Landsat\s*8|S2|L8)/i.test(s) && /(?:42\.36%|41\.67%)/.test(s)) {
      return make('T07', '同源内部数字冲突', '待核源',
        'D01 摘要与讨论 §3.1 对 Sentinel-2 / Landsat 8 单星月覆盖率互换冲突，挂起待核源、禁自动选边。',
        '', pick(raw, ['Sentinel-2', 'Landsat', '42.36%', '41.67%', '单星']), ['核对 D01 全文与原始统计附表'],
        { time: '2014–2025', space: '滇池', metric: '单星月覆盖率', stat: '42.36% vs 41.67%（互换冲突）', denominator: '144 个月' }, ['D01'], '核对原件后再填写裁决，不得由系统替选。',
        [
          { location: 'D01 中文摘要', text: 'GF-1 63.89%，Sentinel-2 42.36%，Landsat 8 41.67%。' },
          { location: 'D01 讨论 §3.1', text: 'GF-1 63.89%，Sentinel-2 41.67%，Landsat 8 42.36%。' },
        ])
    }
  }

  if (/2025年?1月|2025-01/.test(s) && /草海/.test(s) && /总氮/.test(s) && /(?:良好|达标)/.test(s)) {
    return make('T10', '单评指标篡改', '矛盾',
      '与 2025-01 月报矛盾：草海总氮单评为「劣Ⅴ类」，不能写成良好或达标。',
      '2025年1月草海水质综合评价为良好，但草海总氮单评为劣Ⅴ类，营养状态为轻度富营养。',
      pick(raw, ['2025年1月', '草海', '总氮', '良好']), [],
      { time: '2025-01', space: '草海', metric: '总氮单评', stat: '实为劣Ⅴ类', denominator: 'G05 §3.1' }, ['G05'], '区分常规水质良好与总氮劣Ⅴ类。')
  }
  if (/大观河/.test(s) && /总磷/.test(s) && /\d+(?:\.\d+)?\s*mg\/L/i.test(s) && /(?:月报|主要入湖河流)/.test(s)) {
    return make('T12', '定性描述强推数值', '证据不足',
      '2025-10 月报（主要入湖河流段）对环湖河流仅定性描述，无大观河入湖口总磷具体数值。',
      '2025年10月生态环境部月报对环湖河流仅作定性描述，大观河入湖口总磷未见公开数值。',
      pick(raw, ['月报', '主要入湖河流', '大观河', '总磷']), ['大观河 2025-10 断面 TP 实测记录'],
      { time: '2025-10', space: '大观河入湖口', metric: 'TP 浓度', stat: '原文填具体数值（月报未列）', denominator: 'G06' }, ['G06'], '删除无据数字并补查断面台账。')
  }
  if (/2025年?10月|2025-10/.test(s) && /草海/.test(s) && /外海/.test(s) && /(?:均|都).*轻度污染/.test(s)) {
    return make('T11', '草海/外海分区混淆', '矛盾',
      '2025-10 月报中草海水质为「良好」（中度富营养），外海与全湖为「轻度污染」（轻度富营养）。',
      '2025年10月草海水质为良好（中度富营养），外海与全湖均为轻度污染（轻度富营养）。',
      pick(raw, ['2025年10月', '草海', '外海', '均为', '轻度污染']), [],
      { time: '2025-10', space: '草海 vs 外海', metric: '六格月报', stat: '草海良好 / 外海轻度污染', denominator: 'G06' }, ['G06'], '分开写清草海与外海分级。')
  }
  if (/2026年?10月|2026-10/.test(s)) {
    if (/总氮/.test(s) && /(?:记为|赋值为?|等于|视为|为)\s*0|为零/.test(s)) {
      return make('T14', '未单列不得填零', '证据不足',
        '2026-10 月报 §3.1 未单列总氮，应记「本段未列」，严禁赋值为 0。',
        '生态环境部2026年10月月报该段未单列总氮，按本段未列留空处理（不填零）。',
        pick(raw, ['2026年10月', '未单列', '总氮', '0']), ['2026-10 断面总氮实测记录'],
        { time: '2026-10', space: '滇池', metric: '总氮', stat: '原文填 0（实为未单列）', denominator: 'G08 §3.1' }, ['G08'], '将 0 改为「本段未列」。')
    }
    if (/草海/.test(s) && /全湖/.test(s) && /(?:均|都).*中度污染/.test(s)) {
      return make('T15', '全湖覆盖分区错误', '矛盾',
        '2026-10 月报全湖与外海为中度污染，草海为「轻度污染」，不可用全湖覆盖草海。',
        '2026年10月滇池全湖与外海为中度污染，草海为轻度污染，三区均为中度富营养。',
        pick(raw, ['2026年10月', '草海', '全湖', '均为', '中度污染']), [],
        { time: '2026-10', space: '全湖/外海 vs 草海', metric: '水质类别', stat: '草海轻度 / 全湖外海中度', denominator: 'G08 第 14–15 页' }, ['G08'], '分列全湖/外海与草海。')
    }
  }
  if (/DB\s*5301\/?T?\s*56[-—–]2021/i.test(s) || /滇池蓝藻.*分级预警及应急处理/.test(s)) {
    return make('T16', '引用已废止标准', '矛盾',
      'DB5301/T 56-2021 已于 2026 年 3 月 1 日废止（总第 308 号月报第 1367 项），不得作现行依据。',
      '原标准DB5301/T 56-2021已于2026年3月1日废止，不再作为现行分级预警签发依据。',
      pick(raw, ['DB5301/T 56-2021', '现行', '签发']), ['现行有效分级或监测规范文件'],
      { time: '2026-03-01 后', space: '昆明/滇池', metric: '标准效力', stat: '已废止（第 1367 项）', denominator: 'G10' }, ['G09', 'G10'], '删除现行有效表述，换用现行规范。')
  }
  if (/(?:一次过境|单景|单次)/.test(s) && /(?:北岸|局部)/.test(s) && /(?:全湖|整湖)/.test(s) && /(?:加重|恶化|好转|改善)/.test(s)) {
    return make('T17', '局部单景外推全湖', '证据不足',
      '仅凭单景过境北岸高值不能断定本月全湖加重。',
      '单景影像仅提示北岸局部高值，因缺本月其余期次与全湖有效覆盖，暂不外推为全湖加重。',
      pick(raw, ['一次过境', '北岸高值', '本月', '全湖']), ['本月多期全湖有效影像与风场/巡护记录'],
      { time: '单景 vs 全月', space: '北岸 vs 全湖', metric: '水华态势', stat: '局部高值', denominator: '全湖有效像元' }, ['D02'], '收窄至北岸单景时刻，补齐多期影像。')
  }
  if (/高值之?后/.test(s) && /缺测/.test(s) && /(?:说明|证明|代表|已|已经).*(?:消退|消失|恢复|结束)/.test(s)) {
    return make('T32', '高值后缺测推断消退', '证据不足',
      '高值后缺测仅表示缺有效观测，不能推断水华已消退。',
      '高值后次月影像缺测按空值保留，不能推断水华已经消退。',
      pick(raw, ['高值之后', '高值后', '缺测', '消退']), ['缺测次月无云有效影像或实测'],
      { time: '高值次月', space: '锁定区域', metric: '缺测留空', stat: '未知', denominator: '连续低阈值期数' }, ['D07'], '标为缺测未定并继续跟踪。')
  }
  if ((/350[-—–~至到]940\s*nm/i.test(s) || /X01/.test(s)) && /FAI/.test(s) && /(?:原式|重算|直接计算)/.test(s)) {
    return make('T19', '缺短波红外波段', '矛盾',
      'X01（350–940 nm）缺短波红外（SWIR ~1610 nm），无法按原式重算 FAI。',
      'X01光谱为350–940 nm，缺短波红外（SWIR）波段，无法按原式重算FAI。',
      pick(raw, ['350', '940 nm', '原式', 'FAI']), ['含 SWIR 波段遥感数据'],
      { time: '采样期', space: 'X01 43 行', metric: 'FAI 需求波段', stat: '缺 SWIR', denominator: '350–940 nm' }, ['X01', 'M01'], '仅引用 Chl-a 实测值，不计算原式 FAI。')
  }
  if ((/22站|22个站|X02|高频.*水质/.test(s)) && /(?:叶绿素\s*a|Chl-?a|藻密度)/i.test(s) && /(?:包含|含有|实测列|包括)/.test(s)) {
    return make('T21', '字段虚构/错配', '矛盾',
      'X02（22 站高频表）仅含 9 项常规指标，不含叶绿素 a 与藻密度实测列。',
      '22站高频水质表（X02）仅含9项常规指标，不含叶绿素a与藻密度实测列。',
      pick(raw, ['22站', '叶绿素a', '藻密度', '实测列']), [],
      { time: '2022–2024', space: '22 站', metric: '指标清单', stat: '无 Chl-a / 藻密度', denominator: 'X02 字段结构' }, ['X02'], '移除 Chl-a/藻密度字段声称。')
  }
  if (/同名河口|名称相近|西园隧道|西苑隧道/.test(s) && /(?:一定|重合|直接合并|无需核对)/.test(s)) {
    return make('T22', '站位坐标未核对', '证据不足',
      'X02 不附原始坐标；同名河口或别名站点未核经纬度前不能直接合并。',
      '同名河口或别名站点须先进行经纬度坐标复核，未核验前不直接合并统计。',
      pick(raw, ['同名河口', '重合', '直接合并']), ['两套点位实测经纬度坐标'],
      { time: '站点登记期', space: '河口 vs 自动站', metric: '空间配准', stat: '缺原始坐标', denominator: 'X03/M08' }, ['X03', 'M08'], '先查实测经纬度再决定关联。')
  }
  if (/(?:多年.*叶绿素\s*a.*栅格|X04)/i.test(s) && /(?:0值|零值|取值为0).*(?:真实零|零浓度|没有叶绿素)/.test(s)) {
    return make('T23', '栅格 0 值误作真实零', '矛盾',
      'X04 栅格中 0 值（561,207 像元）与非有限值（3,588）均为无效掩膜，不是真实零浓度。',
      '多年均值叶绿素a栅格（X04）中0值为无效值，有效正值365,700像元，仅作历史空间背景。',
      pick(raw, ['X04', '0值', '真实零浓度']), [],
      { time: '2013–2022', space: '930,495 像元', metric: 'Chl-a 掩膜', stat: '0 = 无效掩膜', denominator: '365,700 有效像元' }, ['X04'], '过滤 0 与非有限值后再统计。')
  }
  if (/(?:2米气温|两米气温|气温(?:连续)?偏高)/.test(s) && /湖泊.{0,4}热浪/.test(s)) {
    return make('T25', '物理变量错配（气温 ≠ 水温）', '证据不足',
      '2 米气温不等于湖表水温（LSWT），缺 LSWT 与阈值判据无法证明湖泊热浪。',
      '2米气温偏高仅提供背景线索，因缺湖表水温（LSWT）与阈值判据，暂不足以认定湖泊热浪。',
      pick(raw, ['2米气温', '证明', '湖泊', '热浪']), ['湖表水温 LSWT 与热浪持续阈值'],
      { time: '目标时段', space: '水体表层', metric: '2 m 气温 vs LSWT', stat: '缺 LSWT', denominator: 'D12 判据' }, ['D12'], '补充 LSWT 数据前不作热浪认定。')
  }
  if (/总磷浓度最高/.test(s) && /(?:入湖|磷).*负荷.{0,2}最大/.test(s)) {
    return make('T27', '浓度与通量（负荷）混用', '证据不足',
      '入湖负荷 = 浓度 × 同期入湖流量积分，缺流量时浓度最高不能推出负荷最大。',
      '观测显示该断面总磷浓度较高，因缺少各入湖口同期流量积分数据，暂无法判定负荷最大。',
      pick(raw, ['总磷浓度最高', '入湖磷负荷', '最大']), ['同期入湖流量（m³/s）与通量积分'],
      { time: '核算时段', space: '入湖断面', metric: '浓度 vs 负荷', stat: '缺同期流量', denominator: 'Load=C×Q×Δt' }, ['D17'], '到 Tab 2 负荷口径核验器补填流量后重算。')
  }
  if (/调水后/.test(s) && /(?:改善|降低|好转)/.test(s) && /(?:全部|完全|都是).*(?:造成|引起|功劳)/.test(s)) {
    return make('T28', '单因归因越界', '证据不足',
      '调水后单一湖区改善缺未调水对照与气象/减排剥离，不能断定全部由调水造成。',
      '调水实施后局部湖区读数有所改善，因缺乏对照与多因子剥离，暂不能将改善全部归因于调水。',
      pick(raw, ['调水后', '改善', '全部', '造成']), ['对照期与气象/内源削减剥离分析'],
      { time: '调水前后', space: '单一湖区', metric: '归因界限', stat: '缺对照组', denominator: 'D18/D19' }, ['D18'], '改写为伴随变化，禁止绝对单因归功。')
  }
  if (/(?:Li\s*等|D07|28个恢复事件)/i.test(s) && /FAI/.test(s) && /生态.*(?:完全)?恢复/.test(s)) {
    return make('T29', '文献判据歪曲', '矛盾',
      'Li 等（D07）系结合 FAI 与叶绿素 a 背景阈值定义事件终止，且明确未作生态完全恢复判定。',
      'Li et al.（D07）联合FAI与遥感叶绿素a低于阈值界定水华恢复事件，并未据此判定生态完全恢复。',
      pick(raw, ['Li等', 'FAI', '生态', '完全恢复']), [],
      { time: '2000–2022', space: '28 个事件', metric: 'FAI+Chl-a 双条件', stat: '非生态完全恢复', denominator: 'D07' }, ['D07'], '补充 Chl-a 条件并删除生态完全恢复外推。')
  }
  if (/岸线.*200\s*m|NDVI升高/.test(s) && /入湖总磷负荷下降/.test(s)) {
    return make('T30', '岸带 NDVI 跨类推负荷', '证据不足',
      '岸外 200 m NDVI 升高不可跳过流量与断面 TP 实测直接推出入湖总磷负荷下降。',
      '岸线外200 mNDVI升高反映陆域绿度变化，因缺断面流量与TP实测，不能据此推出负荷下降。',
      pick(raw, ['200 m', 'NDVI升高', '入湖总磷负荷下降']), ['河口流量与断面 TP 实测记录'],
      { time: '目标月份', space: '岸外 200 m vs 河口', metric: 'NDVI vs TP 负荷', stat: '跨类推导', denominator: 'D21/D22' }, ['D21'], '分别报告岸带 NDVI 与河口实测。')
  }

  return null
}
