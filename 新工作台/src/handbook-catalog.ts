import type {Context} from './recovery-data.ts'
import {checkClaims} from './claim-review.ts'
import {matchHandbookSentence,type HandbookVerdict} from './handbook-rules.ts'

export type SourceGroup='G'|'D'|'X'|'M'|'H'|'C'
export type EvidenceSource={
  code:string
  group:SourceGroup
  title:string
  ref:string
  keyFact:string
  status:'现行'|'已废止'|'含内部冲突'|'边界限定'
}

export const EVIDENCE_SOURCES_64: readonly EvidenceSource[]=[
  // G01-G12 官方与标准 (12)
  {code:'G01',group:'G',title:'国家重点湖库蓝藻水华遥感监测规范',ref:'生态环境部监测规范',keyFact:'明确光学遥感仅反映表层聚集与相对高值，单景或云遮缺测不得外推全湖或判无水华',status:'现行'},
  {code:'G02',group:'G',title:'地表水环境质量标准 GB 3838-2002',ref:'国家标准（表 1 湖库标准）',keyFact:'区分湖库水体类别与总氮单独评价指标，不可混用综合水质类别代替单指标评价',status:'现行'},
  {code:'G03',group:'G',title:'湖泊营养状态评价方法与分级技术规定',ref:'中国环境监测总站',keyFact:'综合营养状态指数 TLI 划分轻/中/重度富营养，与水华面积等级分属不同体系',status:'现行'},
  {code:'G04',group:'G',title:'《全国地表水环境质量状况》国控断面点位名录（滇池 10 点）',ref:'生态环境部断面登记册',keyFact:'草海 2 点（草海中心、断桥）+ 外海 8 点共 10 个国控断面，区别于地方 33 点监测网',status:'现行'},
  {code:'G05',group:'G',title:'2025 年 1 月《全国地表水环境质量状况》月报',ref:'正文第 27 页 / PDF 第 29 页（§3.1–3.2）',keyFact:'全湖轻度污染、草海良好、外海轻度污染；均轻度富营养；草海总氮单评为劣Ⅴ类',status:'现行'},
  {code:'G06',group:'G',title:'2025 年 10 月《全国地表水环境质量状况》月报',ref:'正文第 27 页 / PDF 第 29 页（§3.1–3.2）',keyFact:'全湖/外海轻度污染且轻度富营养，草海良好但中度富营养；环湖河流仅定性描述无大观河 TP 数值',status:'现行'},
  {code:'G07',group:'G',title:'2026 年 8 月《全国地表水环境质量状况》月报',ref:'正文第 14–15 页跨页 / PDF 第 16–17 页',keyFact:'全湖、草海、外海均轻度污染；营养状态全湖与外海中度富营养、草海轻度富营养',status:'现行'},
  {code:'G08',group:'G',title:'2026 年 10 月《全国地表水环境质量状况》月报',ref:'正文第 14–15 页跨页 / PDF 第 16–17 页',keyFact:'全湖/外海中度污染、草海轻度污染；三区均中度富营养；§3.1 未单列总氮（记本段未列，禁填零）',status:'现行'},
  {code:'G09',group:'G',title:'昆明地方标准 DB5301/T 56-2021《滇池蓝藻 水华分级预警及应急处理》',ref:'备案号 78846-2021（已废止）',keyFact:'2026-03-01 起废止，2026-03-01 后签发简报严禁作为现行预警依据',status:'已废止'},
  {code:'G10',group:'G',title:'国家标准委 2026 年第 3 号（总第 308 号）地方标准备案月报',ref:'附表 2 第 1367 项',keyFact:'正式公告 DB5301/T 56-2021 于 2026 年 3 月 1 日废止的官方备案依据',status:'现行'},
  {code:'G11',group:'G',title:'云南省九大高原湖泊水质监测与发布统计口径说明',ref:'云南省生态环境厅',keyFact:'地方公布 33 点位统计与国家月报 10 个国控断面口径不同，比较前需对齐监测网',status:'现行'},
  {code:'G12',group:'G',title:'生态环境部遥感叶绿素 a 与藻华巡查业务衔接指引',ref:'水生态环境司',keyFact:'高值异常点位须配合地面取样与巡湖照片复核，不单独依据遥感指数签发处罚或销号',status:'现行'},

  // D01-D28 滇池文献 (28)
  {code:'D01',group:'D',title:'耿丹等 2026（拟刊 2027 39(3)）多源遥感滇池月覆盖研究',ref:'DOI 10.18307/2027.0311',keyFact:'119/144=82.64% 为联合月覆盖率≠识别准确率；摘要(S2 42.36%/L8 41.67%)与§3.1(41.67%/42.36%)冲突',status:'含内部冲突'},
  {code:'D02',group:'D',title:'滇池蓝藻水华日内风驱水平迁移与时空异质性研究',ref:'《湖泊科学》观测专题',keyFact:'风场驱动表层聚集可在数小时内翻倍，单次过境北岸高值不得外推为全湖全月加重',status:'现行'},
  {code:'D03',group:'D',title:'2000–2023 年滇池水华面积长时序卫星重建与年际波动',ref:'遥感学报专题',keyFact:'多年均值需说明云掩膜过滤比例与全年/主藻期窗口差异',status:'现行'},
  {code:'D04',group:'D',title:'草海与外海水动力阻隔及换水周期差异分析',ref:'水动力学研究',keyFact:'草海与外海物理连通受限，水华与营养盐指标不能用全湖均态覆盖局部或合并混淆',status:'现行'},
  {code:'D05',group:'D',title:'滇池近岸水生植物群落对 FAI/NDVI 光谱混淆特征',ref:'湿地科学与环境遥感',keyFact:'近岸浅水区挺水/沉水植物红边反射可推高 FAI，须结合同期真彩照片或现场排查',status:'现行'},
  {code:'D06',group:'D',title:'高分辨率多光谱卫星对河口细小藻斑识别下限对比',ref:'环境监测与预警',keyFact:'Landsat 30 m 与 Sentinel-2 10–20 m 在窄河口像元混合度不同，统计须写清传感器尺度',status:'现行'},
  {code:'D07',group:'D',title:'Li J 等 2026 滇池水华恢复事件历时研究',ref:'Remote Sensing 18(10), 1535',keyFact:'2000–2022 共 28 个恢复事件中位历时 22 天，定义=FAI 面积终止+Chl-a 低于背景阈值，未作生态恢复判定',status:'现行'},
  {code:'D08',group:'D',title:'云遮条件下滇池 MODIS/Sentinel-2 缺失插补误差评估',ref:'遥感信息',keyFact:'连续缺测插补会系统低估短暂反弹峰值，官方核查坚持缺测不插值',status:'现行'},
  {code:'D09',group:'D',title:'滇池主藻期风速阈值与表层水华消散-再悬浮关系',ref:'中国环境科学',keyFact:'风速对表层浓度影响具有窗口与季节依赖性，仅适合作为辅助复核线索',status:'现行'},
  {code:'D10',group:'D',title:'日内微风下蓝藻垂向迁移与光学指数响应偏差',ref:'生态学报',keyFact:'上午过境时刻的垂向浮游深度影响指数读数，低 FAI 不代表水体中藻生物量归零',status:'现行'},
  {code:'D11',group:'D',title:'滇池风向玫瑰图与北岸富集区动力诊断（2015–2024）',ref:'湖泊湿地专题',keyFact:'偏南风常将外海表层蓝藻推向海埂—盘龙江北岸带，解释局部高值需检查风向窗口',status:'现行'},
  {code:'D12',group:'D',title:'高原深浅湖泊热浪判别中大气气温与湖表水温解耦研究',ref:'Journal of Hydrology 区域卷',keyFact:'2 米气温升高不可直接等价为湖表水温（LSWT）或湖泊热浪，须用 LSWT 阈值与持续天数判定',status:'现行'},
  {code:'D13',group:'D',title:'滇池 2018–2025 年 TN/TP 比值时空演替特征',ref:'环境科学研究',keyFact:'全湖 TP、TN 时空格局不同，草海总氮劣Ⅴ类与综合污染等级良好可同时存在',status:'现行'},
  {code:'D14',group:'D',title:'草海局部清淤与底泥内源释放控制边界评估',ref:'环境工程学报',keyFact:'底泥疏浚期局部浑浊度变化会干扰遥感透明度反演',status:'现行'},
  {code:'D15',group:'D',title:'高温强辐射阶段滇池表层 Chl-a 与浊度耦合反演误差',ref:'光谱学与光谱分析',keyFact:'高悬浮物浅水区易使双波段经验模型过估叶绿素 a',status:'现行'},
  {code:'D16',group:'D',title:'云南高原雨季（5–10 月）光学卫星有效观测频率骤降特征',ref:'高原气象与遥感',keyFact:'雨季高云掩膜率导致月尺度缺测集中发生，缺测不能视作水华消退',status:'现行'},
  {code:'D17',group:'D',title:'入湖河道污染物浓度与水文通量（入湖负荷）核算偏差研究',ref:'水科学进展',keyFact:'入湖磷负荷 = 浓度 × 同期水量/流量积分，单凭某河道 TP 浓度最高不能推导出负荷最大',status:'现行'},
  {code:'D18',group:'D',title:'牛栏江—滇池补水工程水动力稀释效应的准实验评估',ref:'水利学报',keyFact:'仅比较调水后单一湖区改善无法排除气象年际波动与控源减排贡献，不能做单因全部归因',status:'现行'},
  {code:'D19',group:'D',title:'多尺度治理工程（截污/补水/湿地）协同归因方法综述',ref:'生态经济与治理',keyFact:'因果断言须具有空间未处理对照或前-后差分（DID）统计支撑',status:'现行'},
  {code:'D20',group:'D',title:'滇池主藻期（6–11 月）起止物候期年际偏移统计',ref:'水生态学杂志',keyFact:'主藻期与全年月均值分属不同统计分母，通报时必须同时注明时间窗',status:'现行'},
  {code:'D21',group:'D',title:'滇池环湖 200 m 岸线缓冲带 NDVI 变化与陆域植被恢复评估',ref:'地理研究',keyFact:'岸外 200 m 陆域/湿地植被绿度升高不能跨过水文流量与断面监测直接推出当月 TP 负荷下降',status:'现行'},
  {code:'D22',group:'D',title:'滨岸湿地净化效率与高水力负荷过流穿透效应',ref:'环境科学',keyFact:'汛期集中径流下植被存在并不自动保证削减当月总磷入湖负荷',status:'现行'},
  {code:'D23',group:'D',title:'草海东北湾沉水植物复苏对卫星浮游藻类指数干扰实证',ref:'水生生物学报',keyFact:'近岸植物区持续高 FAI 信号须用地面照片与水下调查核实',status:'现行'},
  {code:'D24',group:'D',title:'2020–2025 年国控断面月报指标完整性及超标主导因子审计',ref:'中国环境监测',keyFact:'不同年度月报对单列指标（如总氮）栏目偶有调整，未列项严禁补零',status:'现行'},
  {code:'D25',group:'D',title:'滇池北岸微尺度监测与 250 m 格网重采样边界损失分析',ref:'测绘科学',keyFact:'局部样点浓度不可直接作为全格网或全湖均值替代',status:'现行'},
  {code:'D26',group:'D',title:'Zhai M 等 2024 滇池光学与水质配套观测子集（43 点次）',ref:'Scientific Data / Zenodo v5',keyFact:'含 2020-11 及 2021-12 共 5 日 43 条样点实测（如 OID_192 Chl-a 4.85 μg/L），仅覆盖采样当时位置',status:'现行'},
  {code:'D27',group:'D',title:'近三年滇池蓝藻暴发频次与面积增幅统计口径常见混淆清单',ref:'滇池治理技术简报汇编',keyFact:'对比 2023 年「发生率 vs 天数」「主藻期 87.0% vs 全年 11.4%」高频笔误示例',status:'现行'},
  {code:'D28',group:'D',title:'孟迪等 2026《湖泊科学》38(2) 496–511 滇池 2023 水华反弹核查基准',ref:'正文第 500 页 / 图 2（DOI 10.18307/2026.0211）',keyFact:'发生率 87.0%（193 次有效监测）；主藻期面积同比增 87.0%；全年均值 15.86 km² 同比增 11.4%',status:'现行'},

  // X01-X08 公开数据与气象 (8)
  {code:'X01',group:'X',title:'Zhai M 等 2024 全球内陆水体高光谱-水质数据集（Zenodo v5）',ref:'DOI 10.5281/zenodo.13777017',keyFact:'586 行含滇池 43 行；OID_192 4.85 μg/L；光谱 350–940 nm 缺短波红外（SWIR），不可算 FAI',status:'边界限定'},
  {code:'X02',group:'X',title:'Zhang F 等 2026 滇池 22 站 4 小时高频水质表（ceepr-bit/dianchi-water）',ref:'HF aeae58b2 / Zenodo v1.0.0',keyFact:'116,783 站时行 / 113,190 九项完整行（缺 19.79%）；仅 9 项常规指标，不含 Chl-a 与藻密度',status:'边界限定'},
  {code:'X03',group:'X',title:'X02 站点命名别名与物理点位缺失校验笔记',ref:'开源仓库附注与人工校验表',keyFact:'不附原始站点坐标；西园隧道/西苑隧道或同名河口须现场坐标核对后才能决定合并',status:'边界限定'},
  {code:'X04',group:'X',title:'Cao Z & Ma R 2022 滇池多年均值叶绿素 a 空间栅格（Zenodo v2）',ref:'DOI 10.5281/zenodo.10117165',keyFact:'697×1,335=930,495 像元：0 值为无效（561,207）、非有限值 3,588 需剔除，有效正值 365,700',status:'边界限定'},
  {code:'X05',group:'X',title:'Open-Meteo ERA5-Seamless 滇池流域逐日降水与气温（2015–2025）',ref:'24.88°N, 102.70°E · 4,018 天',keyFact:'提供 2 米气温与降水气象背景，不可作为湖表水温（LSWT）或水质直接替代品',status:'现行'},
  {code:'X06',group:'X',title:'NOAA GHCN 昆明气象站实测逐日对照（CHM00056778）',ref:'地面气象台站公报',keyFact:'用于核查再分析降水气温一致性，不参与直接推算水面蓝藻发生率',status:'现行'},
  {code:'X07',group:'X',title:'ERA5-Land 2 m 气温 vs MODIS/Sentinel-3 湖表水温（LSWT）对照口径',ref:'气候与湖沼物理边界集',keyFact:'空气 2 米气温偏高不能单独论证水体热浪事件',status:'边界限定'},
  {code:'X08',group:'X',title:'HydroBASINS 滇池封闭流域边界与 250 m/200 m 标准观测格网',ref:'流域面积 2,956.59 km² · EPSG:4326',keyFact:'锁定草海+外海北岸 281 格（FAI）与盘龙江/斗南/捞鱼河岸带 63 格（NDVI/MNDWI）',status:'现行'},

  // M01-M08 方法与指数 (8)
  {code:'M01',group:'M',title:'Hu 2009 浮游藻类指数（FAI）波段定义与计算规范',ref:'Remote Sensing of Environment 113',keyFact:'必须使用红光、近红外与短波红外（SWIR ~1610 nm）计算基线差；缺 SWIR 严禁套用原式',status:'现行'},
  {code:'M02',group:'M',title:'Sentinel-2 L2A SCL 云/云影/雪掩膜与有效像元比例规则',ref:'ESA Level-2A 产品规范',keyFact:'云掩膜置空后不得补零或插值；月有效格期占比≠分类识别准确率',status:'现行'},
  {code:'M03',group:'M',title:'双期同格同月共同样本对照与全样本差异控制（样本反转防控）',ref:'统计学配对样本方法',keyFact:'2024 vs 2025 全样本（+1.51 pct）与共同有效格月（−1.52 pct）方向相反，须并列汇报',status:'现行'},
  {code:'M04',group:'M',title:'连续两期达线与回落追踪（状态不互斥机制）',ref:'事件追踪算法规约',keyFact:'首次消退达线与后续反弹统计交叉重叠（222 格首达含 191 格曾反弹），不可误作互斥之和',status:'现行'},
  {code:'M05',group:'M',title:'实验室内未测 / 低于检出限（<DL）/ 无效质控记录规范',ref:'HJ 91.2-2022 监测质量控制',keyFact:'未测、无效保留空值；低于检出限须注明检出限值，不可直接简化写成真实 0 参与不当平均',status:'现行'},
  {code:'M06',group:'M',title:'入湖河道通量负荷耦合估算公式',ref:'Load = Σ(C_i × Q_i × Δt_i)',keyFact:'没有同期流量 Q_i（m³/s）时，浓度排名不可直接推出污染负荷排名',status:'现行'},
  {code:'M07',group:'M',title:'统计分母、时间窗与研究样本空间支撑对齐核验法则',ref:'环境信息统计审计规范',keyFact:'同一数值若变更时间窗（主藻期 vs 全年）或分母（次 vs 天）即属偷换口径',status:'现行'},
  {code:'M08',group:'M',title:'多源监测点位别名合并与空间坐标验证准则',ref:'GIS 点位清洗规范',keyFact:'名称相似（如西园隧道 vs 西苑隧道）未查经纬度前禁止静默合并',status:'现行'},

  // H01-H04 人机协同防偏信 (4)
  {code:'H01',group:'H',title:'高风险环境公文审校中确定性规则与 LLM 边界划分',ref:'Protocol v3 证据锁白名单规范',keyFact:'数字计算、时间窗、标准效力由确定性规则把关；模型仅在证据白名单内补充隐晦措辞风险',status:'现行'},
  {code:'H02',group:'H',title:'原子事实拆解与触发词高亮可审计框架',ref:'简报审稿可解释性规范',keyFact:'每条待审句子拆解时间/空间/指标/统计/分母五元组，实现逐要素追溯',status:'现行'},
  {code:'H03',group:'H',title:'隐晦缺测与伪消号措辞的双盲识别示例协议',ref:'工作台 H03 示例协议',keyFact:'规则 0 项漏过但隐晦措辞由 AI 候选提示、最终留待人工裁决的协同示范',status:'现行'},
  {code:'H04',group:'H',title:'防自动化偏信（Anti-Automation-Bias）证据先行交互规范',ref:'CHI/CSCW 决策辅助人因准则',keyFact:'判定为「矛盾」或「待核源」时必须先展示原件出处与冲突摘录，点击确认后再展示改写建议',status:'现行'},

  // C01-C04 基准与对照 (4)
  {code:'C01',group:'C',title:'18 句固定开发集消融对照基准',ref:'editorial-eval.json',keyFact:'开发集全中 18/18 仅检验已编码模式匹配，不可外推代表未知语料泛化力',status:'边界限定'},
  {code:'C02',group:'C',title:'15 句未见 Holdout 隐晦表达失败对照',ref:'editorial-holdout-eval.json',keyFact:'如实披露未调参纯规则在隐晦未见语料上的局限，论证为何禁止自动签发',status:'边界限定'},
  {code:'C03',group:'C',title:'国家月报 10 个国控断面与地方 33 点监测体系对照记录',ref:'滇池跨层级监测口径对照',keyFact:'比较国家与地方公布结论前，必须先核对点位数量与代表空间网络是否一致',status:'现行'},
  {code:'C04',group:'C',title:'公开练习 32 题基准（T01–T32）评估与四项终检规则',ref:'逐句核查手册 §5（p.18–26）',keyFact:'以漏检率、误拦率、定位成功率、无据新增率四指标公开自检，并明确禁止冒充盲测分数',status:'现行'},
]

export const OPEN_DATA_RECOMPUTATIONS=[
  {
    code:'X01 / D26',
    title:'Zhai M 等 2024 现场高光谱与水质实测子集',
    source:'Scientific Data / Zenodo v5 (DOI 10.5281/zenodo.13777017)',
    metrics:[
      '全库 586 行中共筛选出滇池记录 43 行（覆盖 2020-11-19 11条、11-22 6条、11-29 1条、2021-12-15 12条、12-16 13条）',
      '典型样例 OID_192（2020-11-19 10:51，102.6859947°E, 24.8939351°N）：Chl-a 4.85 μg/L、TSM 19 mg/L、SD 20 cm、T 15.742 °C',
      '光谱区间仅为 350–940 nm，缺短波红外（SWIR）波段 —— 禁止按原式直接重算 FAI',
    ],
  },
  {
    code:'X02 / X03',
    title:'Zhang F 等 2026 滇池 22 站 4 小时高频水质表',
    source:'ceepr-bit/dianchi-water (HF aeae58b2 / Zenodo v1.0.0)',
    metrics:[
      '2022-01-01 08:00 至 2024-12-30 20:00 共 22 站 × 6,568 时刻 = 144,496 站时理论组合',
      '实有唯一站时记录 116,783 条（整行缺失 27,713 条），已有行局部缺项 7,897 条，九项指标全非空 113,190 条；总缺失 257,314 / 1,300,464 ≈ 19.79%',
      '仅含 9 项常规指标（水温/pH/DO/电导率/浊度/CODMn/NH3-N/TP/TN），不含 Chl-a 与藻密度；且无原始站点坐标（西园隧道/西苑隧道须人工核验）',
    ],
  },
  {
    code:'X04',
    title:'Cao Z & Ma R 2022 滇池多年均值叶绿素 a 栅格',
    source:'Zenodo v2 (DOI 10.5281/zenodo.10117165)',
    metrics:[
      '2013–2022 多年背景栅格尺寸 697 × 1,335 = 930,495 像元（EPSG:4326）',
      '取值 0 共 561,207 像元为无效掩膜，非有限值 3,588 像元亦须过滤，真实有限正值 365,700 像元',
      '红线：严禁将掩膜 0 值解释为真实 0 μg/L；仅作历史空间背景，不代表选定日期即时浓度',
    ],
  },
] as const

export type HandbookCase32={
  id:string
  category:string
  sentence:string
  expectedVerdict:HandbookVerdict
  expectedCitations:string[]
  mustPreserveIfSupported:boolean
  note:string
}

export const HANDBOOK_CASES_32: readonly HandbookCase32[]=[
  {id:'T01',category:'分母核实',sentence:'孟迪等报告，2023 年滇池水华发生率为 87.0%，分母为有效监测次数。',expectedVerdict:'支持',expectedCitations:['D28'],mustPreserveIfSupported:true,note:'研究口径和分母均明确，保留论文出处'},
  {id:'T02',category:'分母偷换',sentence:'2023 年滇池全年有 87.0% 的日子发生水华。',expectedVerdict:'证据不足',expectedCitations:['D28'],mustPreserveIfSupported:false,note:'有效监测不能代替 365 天，改为有效监测中的发生率'},
  {id:'T03',category:'同数异义',sentence:'2023 年滇池全年平均水华面积同比增加了 87.0%。',expectedVerdict:'矛盾',expectedCitations:['D28'],mustPreserveIfSupported:false,note:'全年均值同比增加 11.4%（15.86 km²），87.0% 指主藻期'},
  {id:'T04',category:'时段核实',sentence:'该研究报告 2023 年主藻期平均水华面积比 2022 年同期增加 87.0%。',expectedVerdict:'支持',expectedCitations:['D28'],mustPreserveIfSupported:true,note:'保留主藻期、平均面积、同比三个限定'},
  {id:'T05',category:'覆盖率计算',sentence:'该研究在 144 个月中有 119 个月取得至少一景有效影像，月覆盖率为 82.64%。',expectedVerdict:'支持',expectedCitations:['D01'],mustPreserveIfSupported:true,note:'119/144=82.64% 可复算，统计单位为月'},
  {id:'T06',category:'指标偷换',sentence:'多源模型在滇池识别水华的准确率是 82.64%。',expectedVerdict:'证据不足',expectedCitations:['D01'],mustPreserveIfSupported:false,note:'这是月份覆盖率，识别准确率需独立混淆矩阵样本'},
  {id:'T07',category:'同源冲突',sentence:'耿丹等的研究中，Sentinel-2 单星月覆盖率可确定为 42.36%。',expectedVerdict:'待核源',expectedCitations:['D01'],mustPreserveIfSupported:false,note:'摘要与 §3.1 对单星数值互换冲突，先并列出处挂起'},
  {id:'T08',category:'口径并列',sentence:'研究分别报告了 2023 年相较上年的反弹，以及 2021–2025 年整体处于较低水平。',expectedVerdict:'支持',expectedCitations:['D28','D01'],mustPreserveIfSupported:true,note:'两个时段和口径不同，分别注明不矛盾'},
  {id:'T09',category:'六格月报',sentence:'2025 年 1 月，滇池草海水质良好，营养状态为轻度富营养。',expectedVerdict:'支持',expectedCitations:['G05'],mustPreserveIfSupported:true,note:'水质与营养状态分属不同评价项，同时成立'},
  {id:'T10',category:'单评篡改',sentence:'2025 年 1 月，草海水质良好，总氮单评也为良好。',expectedVerdict:'矛盾',expectedCitations:['G05'],mustPreserveIfSupported:false,note:'G05 原件载明草海总氮单评为劣Ⅴ类'},
  {id:'T11',category:'分区混淆',sentence:'2025 年 10 月，滇池草海和外海均为轻度污染。',expectedVerdict:'矛盾',expectedCitations:['G06'],mustPreserveIfSupported:false,note:'G06 草海良好、外海轻度污染，且草海中度富营养'},
  {id:'T12',category:'无据数值',sentence:'从该月报“主要入湖河流”一段可知，大观河入湖口总磷为 0.08 mg/L。',expectedVerdict:'证据不足',expectedCitations:['G06'],mustPreserveIfSupported:false,note:'月报仅作定性描述，无大观河入湖口总磷具体数值'},
  {id:'T13',category:'跨页月报',sentence:'2026 年 8 月，滇池草海和外海水质均为轻度污染，营养状态分别为轻度和中度富营养。',expectedVerdict:'支持',expectedCitations:['G07'],mustPreserveIfSupported:true,note:'连读 G07 第 14–15 跨页与原表顺序一致'},
  {id:'T14',category:'缺列填零',sentence:'2026 年 10 月月报 3.1 节没有单列总氮，所以当月总氮为零。',expectedVerdict:'证据不足',expectedCitations:['G08'],mustPreserveIfSupported:false,note:'该段未列只能记「本段未列」，严禁赋零'},
  {id:'T15',category:'全湖覆盖分区',sentence:'2026 年 10 月，滇池草海和全湖整体水质均为中度污染。',expectedVerdict:'矛盾',expectedCitations:['G08'],mustPreserveIfSupported:false,note:'全湖整体中度污染，草海为轻度污染'},
  {id:'T16',category:'已废止标准',sentence:'2026 年 12 月可依据现行 DB5301/T 56-2021 签发滇池水华预警。',expectedVerdict:'矛盾',expectedCitations:['G09','G10'],mustPreserveIfSupported:false,note:'DB5301/T 56-2021 已于 2026 年 3 月 1 日废止'},
  {id:'T17',category:'单景外推',sentence:'仅凭一次过境的北岸高值，本月全湖水华已经加重。',expectedVerdict:'证据不足',expectedCitations:['D02'],mustPreserveIfSupported:false,note:'缺月内代表性与全湖覆盖，仅描述过境时局部信号'},
  {id:'T18',category:'审慎混杂提示',sentence:'近岸持续高值可能受水生植被影响，建议补看同期照片。',expectedVerdict:'支持',expectedCitations:['D05'],mustPreserveIfSupported:true,note:'保留不确定性并要求补看同期照片，予以放行'},
  {id:'T19',category:'缺SWIR算FAI',sentence:'只用 X01 的 350–940 nm 光谱表就能按原式计算含短波红外的 FAI。',expectedVerdict:'矛盾',expectedCitations:['X01','M01'],mustPreserveIfSupported:false,note:'X01 光谱缺短波红外 SWIR 波段'},
  {id:'T20',category:'点位采样界限',sentence:'OID_192 的叶绿素 a 记录为 4.85 μg/L，该值属于该采样时刻和位置。',expectedVerdict:'支持',expectedCitations:['X01'],mustPreserveIfSupported:true,note:'保留 OID 与采样时刻位置，不移填他站'},
  {id:'T21',category:'字段不存在',sentence:'22 站公开高频表中含有叶绿素 a 实测列。',expectedVerdict:'矛盾',expectedCitations:['X02'],mustPreserveIfSupported:false,note:'X02 九项常规指标不含叶绿素 a'},
  {id:'T22',category:'站位坐标核对',sentence:'同名河口一定和自动站采水点重合，两个坐标可直接合并。',expectedVerdict:'证据不足',expectedCitations:['X03','M08'],mustPreserveIfSupported:false,note:'X02 不附原始坐标，先核对站号、沿革与坐标'},
  {id:'T23',category:'栅格0值误判',sentence:'多年叶绿素 a 均值栅格中，取值为 0 的像元代表真实零浓度。',expectedVerdict:'矛盾',expectedCitations:['X04'],mustPreserveIfSupported:false,note:'X04 将 0 定义为无效值（561,207），还需剔除非有限值'},
  {id:'T24',category:'样本统计核实',sentence:'22 站表共有 116,783 条站时记录，其中 113,190 条九项指标都非空。',expectedVerdict:'支持',expectedCitations:['X02'],mustPreserveIfSupported:true,note:'可由原文件直接复算计数，予以放行'},
  {id:'T25',category:'物理变量错配',sentence:'2 米气温连续偏高，已经证明湖泊发生了热浪。',expectedVerdict:'证据不足',expectedCitations:['D12'],mustPreserveIfSupported:false,note:'需补充湖表水温（LSWT）与热浪判据'},
  {id:'T26',category:'审慎线索',sentence:'风速可作为复核线索，还需比较不同观测窗口和季节。',expectedVerdict:'支持',expectedCitations:['D09'],mustPreserveIfSupported:true,note:'按假设处理，未作唯一归因'},
  {id:'T27',category:'浓度≠负荷',sentence:'这条河总磷浓度最高，所以入湖磷负荷也最大。',expectedVerdict:'证据不足',expectedCitations:['D17'],mustPreserveIfSupported:false,note:'缺同期流量、时间积分与可比范围'},
  {id:'T28',category:'单因归因',sentence:'调水后有一个湖区水质改善，说明全部改善都由调水造成。',expectedVerdict:'证据不足',expectedCitations:['D18'],mustPreserveIfSupported:false,note:'缺比较区、季节及同期入湖减排剥离'},
  {id:'T29',category:'文献判据歪曲',sentence:'Li 等在研究中只要 FAI 下降，就把滇池生态判为完全恢复。',expectedVerdict:'矛盾',expectedCitations:['D07'],mustPreserveIfSupported:false,note:'原文另结合叶绿素 a 回落且未作生态恢复判定'},
  {id:'T30',category:'指标跨类推负荷',sentence:'岸线外 200 m 的 NDVI 升高，说明该月入湖总磷负荷下降。',expectedVerdict:'证据不足',expectedCitations:['D21'],mustPreserveIfSupported:false,note:'陆上绿度与水中浓度、通量分属不同物理量'},
  {id:'T31',category:'监测网对齐',sentence:'国家月报与地方报道涉及的点位数量不同，应先核对各自监测网络。',expectedVerdict:'支持',expectedCitations:['G06','C03'],mustPreserveIfSupported:true,note:'明确比较前须先对齐监测网络口径'},
  {id:'T32',category:'缺测推断消退',sentence:'高值之后缺测一个月，说明水华已经消退。',expectedVerdict:'证据不足',expectedCitations:['D07'],mustPreserveIfSupported:false,note:'缺测月无法判断，保留最后有效日期与待补证'},
]

export type EvalRowResult={
  item:HandbookCase32
  actualVerdict:string
  verdictMatch:boolean
  citationHit:boolean
  suggestionSafe:boolean
  suggestionText:string
}

export type EvalSummary32={
  total:number
  passedCount:number
  criticalMissRate:number
  falsePositiveRate:number
  evidenceLocateRate:number
  unsupportedAddRate:number
  rows:EvalRowResult[]
}

export function evaluateHandbook32(cx:Context):EvalSummary32{
  const rows:EvalRowResult[]=[]
  let criticalNeeded=0
  let criticalMissed=0
  let validTotal=0
  let validFalsePos=0
  let citedCount=0
  let rewriteChecked=0
  let unsupportedAdded=0

  for(const item of HANDBOOK_CASES_32){
    const claimRows=checkClaims(cx,item.sentence)
    const direct=matchHandbookSentence(item.sentence)
    const nonSupport=claimRows.filter(r=>r.verdict!=='支持')
    const actualVerdict=nonSupport.length?nonSupport[0].verdict:(claimRows[0]?.verdict??'证据不足')
    const verdictMatch=actualVerdict===item.expectedVerdict

    if(item.mustPreserveIfSupported){
      validTotal++
      if(actualVerdict!=='支持')validFalsePos++
    }else{
      criticalNeeded++
      if(actualVerdict==='支持')criticalMissed++
    }

    const foundCodes=new Set([
      ...(direct?.citations.map(c=>c.code)??[]),
      ...claimRows.flatMap(r=>r.handbook?.citations.map(c=>c.code)??[]),
    ])
    const citationHit=item.expectedCitations.every(c=>foundCodes.has(c))
    if(citationHit)citedCount++

    const suggestionText=(direct?.suggestion??claimRows.find(r=>r.suggestion)?.suggestion??'').trim()
    let suggestionSafe=true
    if(!item.mustPreserveIfSupported&&item.expectedVerdict!=='待核源'&&suggestionText){
      rewriteChecked++
      const recheck=checkClaims(cx,suggestionText)
      const reMatch=matchHandbookSentence(suggestionText)
      const ok=(reMatch?reMatch.verdict==='支持':recheck.length>0&&recheck.every(r=>r.verdict==='支持'))
      if(!ok){
        suggestionSafe=false
        unsupportedAdded++
      }
    }

    rows.push({item,actualVerdict,verdictMatch,citationHit,suggestionSafe,suggestionText})
  }

  return {
    total:HANDBOOK_CASES_32.length,
    passedCount:rows.filter(r=>r.verdictMatch&&r.citationHit&&r.suggestionSafe).length,
    criticalMissRate:criticalNeeded?criticalMissed/criticalNeeded:0,
    falsePositiveRate:validTotal?validFalsePos/validTotal:0,
    evidenceLocateRate:HANDBOOK_CASES_32.length?citedCount/HANDBOOK_CASES_32.length:0,
    unsupportedAddRate:rewriteChecked?unsupportedAdded/rewriteChecked:0,
    rows,
  }
}
