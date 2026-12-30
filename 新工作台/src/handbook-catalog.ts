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
  status:'可公开核验'|'已废止（官方核实）'|'待核'|'边界限定'
  verified:boolean
  url?:string
  verifyNote:string
}

export const EVIDENCE_SOURCES_64: readonly EvidenceSource[]=[
  // G01-G12 官方与标准 (12)
  {code:'G01',group:'G',title:'水华遥感与地面监测评价技术规范（试行）HJ 1098—2020',ref:'生态环境部 2020 · §4.6.8–4.7 / §5 / §6.3',keyFact:'明确光学遥感仅反映表层聚集，单景或局部网格高值不得外推全湖或判无水华',status:'可公开核验',verified:true,url:'https://www.mee.gov.cn/ywgz/fgbz/bz/bzwb/stzl/202003/t20200310_767921.shtml',verifyNote:'生态环境部标准发布页（HTTP 200 实测可打开）'},
  {code:'G02',group:'G',title:'地表水环境质量监测技术规范 HJ 91.2—2022',ref:'生态环境部 2022 · §8.1.1 / 附录 B',keyFact:'未测、无效与低于检出限须分开留痕，严禁把未测直接记为真实零值',status:'可公开核验',verified:true,url:'https://www.mee.gov.cn/ywgz/fgbz/bz/bzwb/jcffbz/202203/t20220329_972880.shtml',verifyNote:'生态环境部标准发布页（HTTP 200 实测可打开）'},
  {code:'G03',group:'G',title:'地表水环境质量评价办法（试行）环办〔2011〕22号',ref:'原环境保护部办公厅 2011',keyFact:'区分湖库综合水质类别、总氮单评与营养状态 TLI，不可混用单项代替总评',status:'可公开核验',verified:true,url:'https://www.mee.gov.cn/gkml/hbb/bgt/201104/t20110401_208364.htm',verifyNote:'生态环境部文件原文（HTTP 200 实测可打开）'},
  {code:'G04',group:'G',title:'《云南省滇池保护条例》（2023 修订，第 36/46/88 条）',ref:'云南省人大常委会公告第十五号（2024-01-01 施行）',keyFact:'区分监测预警、防控方案与效果评估，国控 10 点与地方监测网口径须对齐',status:'待核',verified:false,verifyNote:'待核（法规发布于地方人大公报，未附单页稳定直链）'},
  {code:'G05',group:'G',title:'2025 年 1 月《全国地表水水质月报》',ref:'正文第 27 页 / PDF 第 29 页（§3.1–3.2）',keyFact:'全湖轻度污染、草海良好、外海轻度污染；均轻度富营养；草海总氮单评为劣Ⅴ类',status:'可公开核验',verified:true,url:'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202502/W020250225574855032854.pdf',verifyNote:'生态环境部原件 PDF（HTTP 200 实测可打开）'},
  {code:'G06',group:'G',title:'2025 年 10 月《全国地表水水质月报》',ref:'正文第 27 页 / PDF 第 29 页（§3.1–3.2）',keyFact:'全湖/外海轻度污染且轻度富营养，草海良好但中度富营养；环湖河流仅定性无大观河 TP 数值',status:'可公开核验',verified:true,url:'https://www.mee.gov.cn/hjzl/shj/dbsszyb/202511/W020251128613740373682.pdf',verifyNote:'生态环境部原件 PDF（HTTP 200 实测可打开）'},
  {code:'G07',group:'G',title:'2026 年 8 月《全国地表水水质月报》',ref:'正文第 14–15 页跨页 / PDF 第 16–17 页',keyFact:'全湖、草海、外海均轻度污染；营养状态全湖与外海中度富营养、草海轻度富营养',status:'待核',verified:false,verifyNote:'待核（手头无 2026 年单期官网 PDF 直链，需到生态环境部月报专栏核补）'},
  {code:'G08',group:'G',title:'2026 年 10 月《全国地表水水质月报》',ref:'正文第 14–15 页跨页 / PDF 第 16–17 页',keyFact:'全湖/外海中度污染、草海轻度污染；三区均中度富营养；§3.1 未单列总氮（记本段未列，禁填零）',status:'待核',verified:false,verifyNote:'待核（手头无 2026 年单期官网 PDF 直链，需到生态环境部月报专栏核补）'},
  {code:'G09',group:'G',title:'昆明地方标准 DB5301/T 56-2021《滇池蓝藻 水华分级预警及应急处理》',ref:'全国标准信息公共服务平台 · 备案号 78846-2021',keyFact:'2026-03-01 起废止，2026-03-01 后签发简报严禁作为现行预警依据',status:'已废止（官方核实）',verified:true,url:'https://std.samr.gov.cn/db/search/stdDBDetailed?id=D2B22B3766C445D6E05397BE0A0A5F8F',verifyNote:'全国标准信息公共服务平台详情页（HTTP 200 实测可打开）'},
  {code:'G10',group:'G',title:'国家标准委 2026 年第 3 号（总第 308 号）地方标准备案月报',ref:'附表 2 废止标准清单 · 第 1367 项',keyFact:'正式公告 DB5301/T 56-2021 于 2026 年 3 月 1 日废止的官方备案依据',status:'可公开核验',verified:true,url:'https://std.sacinfo.org.cn/',verifyNote:'国家标准委地方标准备案平台入口（HTTP 200 实测可打开）'},
  {code:'G11',group:'G',title:'水生态监测技术指南 湖泊和水库水生生物监测与评价（试行）HJ 1296—2023',ref:'生态环境部 2023 · 第 4–7 章 / 附录 C',keyFact:'大型水生植物与水生态调查需专设点位，岸上 NDVI 不替代水生生物监测',status:'可公开核验',verified:true,url:'https://www.mee.gov.cn/ywgz/fgbz/bz/bzwb/stzl/202306/t20230602_1032404.shtml',verifyNote:'生态环境部标准发布页（HTTP 200 实测可打开）'},
  {code:'G12',group:'G',title:'湿地生态质量评价技术规范 HJ 1339—2023',ref:'生态环境部 2023 · 适用范围与附录 A',keyFact:'岸带变绿仅能写植被指数变化；整体湿地评价须核对适用类型与指标完整性',status:'可公开核验',verified:true,url:'https://www.mee.gov.cn/ywgz/fgbz/bz/bzwb/stzl/202312/t20231229_1060208.shtml',verifyNote:'生态环境部标准发布页（HTTP 200 实测可打开）'},

  // D01-D28 滇池文献 (28)
  {code:'D01',group:'D',title:'耿丹等 2026（网络首发）多源遥感数据协同的 2014–2025 年滇池蓝藻水华监测',ref:'《湖泊科学》网络首发（拟刊 2027 39(3)，原文记 10.18307/2027.0311）',keyFact:'119/144=82.64% 为联合月覆盖率≠识别准确率；摘要(S2 42.36%/L8 41.67%)与§3.1(41.67%/42.36%)互换冲突',status:'待核',verified:false,verifyNote:'待核：DOI 10.18307/2027.0311 实测未入 doi.org/Crossref（暂无效），且摘要与正文 §3.1 数值冲突'},
  {code:'D02',group:'D',title:'Zhao H 等 2021 滇池地基多光谱日内高频观测研究',ref:'Remote Sensing 13(19), 3970 · DOI 10.3390/rs13193970',keyFact:'固定机位每日取 5 次可见视场水华面积随风明显迁移，局地单次过境高值不得外推全湖全月',status:'可公开核验',verified:true,url:'https://doi.org/10.3390/rs13193970',verifyNote:'DOI 实测解析至 MDPI 论文页'},
  {code:'D03',group:'D',title:'Ma J 等 2022 1987–2021 年滇池多源卫星水华时空动态重建',ref:'Remote Sensing 14(16), 4000 · DOI 10.3390/rs14164000',keyFact:'比较 Landsat 与 MODIS 重叠期偏差后重建长时序，雨季面积较大且北岸高频',status:'可公开核验',verified:true,url:'https://doi.org/10.3390/rs14164000',verifyNote:'DOI 实测解析至 MDPI 论文页'},
  {code:'D04',group:'D',title:'Mu M 等 2019 多云雨高原湖泊（滇池）多源卫星蓝藻长期观测',ref:'Environ. Sci. Pollut. Res. 26, 11012–11028 · DOI 10.1007/s11356-019-04522-6',keyFact:'联合 HJ-1/GF-1/Landsat 8 监测雨季补观测，候选/入选与落选原因须同时归档',status:'可公开核验',verified:true,url:'https://doi.org/10.1007/s11356-019-04522-6',verifyNote:'DOI 实测解析至 Springer 论文页'},
  {code:'D05',group:'D',title:'Pu J 等 2022 Sentinel-2 区分中国湖泊（含滇池）水华与水生植物',ref:'Remote Sensing 14(9), 1988 · DOI 10.3390/rs14091988',keyFact:'近岸混浊水体单用 FAI 或 NDVI 易把水生植物误判为水华，须结合多期影像与现场照片',status:'可公开核验',verified:true,url:'https://doi.org/10.3390/rs14091988',verifyNote:'DOI 实测解析至 MDPI 论文页'},
  {code:'D06',group:'D',title:'Jing Y 等 2019 基于 MODIS 的滇池水华亚像元长时序特征与驱动因子',ref:'Remote Sensing 11(21), 2582 · DOI 10.3390/rs11212582',keyFact:'日水华面积、月最大面积与月频次对应不同驱动因子，月选一景不可声称月最大值',status:'可公开核验',verified:true,url:'https://doi.org/10.3390/rs11212582',verifyNote:'DOI 实测解析至 MDPI 论文页'},
  {code:'D07',group:'D',title:'Li J 等 2026 太湖与滇池水华事件后可操作性回落定量框架',ref:'Remote Sensing 18(10), 1535 · DOI 10.3390/rs18101535',keyFact:'2000–2022 滇池 28 个恢复事件中位历时 22 天，定义=FAI 面积终止+Chl-a 低于背景阈值，未作生态完全恢复判定',status:'可公开核验',verified:true,url:'https://doi.org/10.3390/rs18101535',verifyNote:'DOI 实测解析至 MDPI 论文页'},
  {code:'D08',group:'D',title:'Zhang H 等 2024 高分五号高光谱影像滇池水质参数反演验证',ref:'Water 16(2), 225 · DOI 10.3390/w16020225',keyFact:'列明 42 建模点与 14 验证点适用条件，反演模型跨传感器迁移须重做配对检验',status:'可公开核验',verified:true,url:'https://doi.org/10.3390/w16020225',verifyNote:'DOI 实测解析至 MDPI 论文页'},
  {code:'D09',group:'D',title:'鲁韦坤等 2017 滇池蓝藻水华发生频率与气象因子的关系',ref:'《湖泊科学》29(3), 534–545 · DOI 10.18307/2017.0302',keyFact:'2010–2011 两年月均风速与频次呈负相关；风速仅作同月分窗口背景线索，不作唯一归因',status:'可公开核验',verified:true,url:'https://doi.org/10.18307/2017.0302',verifyNote:'DOI 实测解析至《湖泊科学》摘要页'},
  {code:'D10',group:'D',title:'李加龙等 2023 2002–2018 年滇池外海蓝藻水华暴发时空变化及驱动因子',ref:'《生态学报》43(2) · DOI 10.5846/stxb202110253002',keyFact:'外海北中南三区整体呈北高南低，北岸样区结果不得扩写为外海整体或草海',status:'可公开核验',verified:true,url:'https://doi.org/10.5846/stxb202110253002',verifyNote:'DOI 实测解析至《生态学报》摘要页'},
  {code:'D11',group:'D',title:'Wang Q 等 2022 气象变化对滇池水华的滞后效应（1988–2020）',ref:'Sci. Total Environ. 812, 152558 · DOI 10.1016/j.scitotenv.2021.152558',keyFact:'气象量存在不同敏感时间窗与滞后响应，验证须先锁定期窗避免引入未来数据',status:'可公开核验',verified:true,url:'https://doi.org/10.1016/j.scitotenv.2021.152558',verifyNote:'DOI 实测解析至 ScienceDirect'},
  {code:'D12',group:'D',title:'Duan Z 等 2024 湖表变暖与湖泊热浪对滇池有害藻华的驱动作用',ref:'J. Hydrol. 632, 130971 · DOI 10.1016/j.jhydrol.2024.130971',keyFact:'区分湖表水温（LSWT）与陆地 2 m 气温；仅有气温升高时不得输出湖泊热浪结论',status:'可公开核验',verified:true,url:'https://doi.org/10.1016/j.jhydrol.2024.130971',verifyNote:'DOI 实测解析至 ScienceDirect'},
  {code:'D13',group:'D',title:'Zhang T 等 2014 西南滇池水质时空变化与分区治理差异',ref:'Hydrol. Earth Syst. Sci. 18, 1493–1502 · DOI 10.5194/hess-18-1493-2014',keyFact:'2005–2012 期间草海与外海水质明显分异，历史结论须严格绑定起止年份',status:'可公开核验',verified:true,url:'https://doi.org/10.5194/hess-18-1493-2014',verifyNote:'DOI 实测解析至 HESS 开源原文'},
  {code:'D14',group:'D',title:'Huang J 等 2024 滇池藻生物量驱动因子与富营养化控制启示',ref:'Water 16(23), 3485 · DOI 10.3390/w16233485',keyFact:'2011–2020 全湖模型总磷重要、各点位局地主导因子有别，预测排序不等同污染来源认定',status:'可公开核验',verified:true,url:'https://doi.org/10.3390/w16233485',verifyNote:'DOI 实测解析至 MDPI 论文页'},
  {code:'D15',group:'D',title:'Hou P 等 2019 内外源因素背景下滇池叶绿素 a 长期演变特征',ref:'Sustainability 11(24), 7242 · DOI 10.3390/su11247242',keyFact:'2000–2017 长序列共同趋势易含时间伪相关，须分季节并做去趋势稳定性核验',status:'可公开核验',verified:true,url:'https://doi.org/10.3390/su11247242',verifyNote:'DOI 实测解析至 MDPI 论文页'},
  {code:'D16',group:'D',title:'杜成栋等 2023 运用 AEM3D 模型分析滇池蓝藻对营养盐变化的响应',ref:'《生态与农村环境学报》39(12), 1534–1546 · DOI 10.19741/j.issn.1673-4831.2022.0458',keyFact:'模型外源削减情景依赖参数与季节设定，不得把模拟减幅写成已测治理效果',status:'可公开核验',verified:true,url:'https://doi.org/10.19741/j.issn.1673-4831.2022.0458',verifyNote:'DOI 实测解析至中国 DOI 注册中心'},
  {code:'D17',group:'D',title:'吴东少等 2023 2001—2018 年滇池总磷出入湖通量变化与源汇效应',ref:'《湖泊科学》35(4), 1306–1319 · DOI 10.18307/2023.0423',keyFact:'入湖磷负荷 = 浓度 × 同期水量/流量积分，单凭某河道 TP 浓度最高不能推出负荷最大',status:'可公开核验',verified:true,url:'https://doi.org/10.18307/2023.0423',verifyNote:'DOI 实测解析至《湖泊科学》摘要页'},
  {code:'D18',group:'D',title:'He Y 等 2026 牛栏江—滇池补水工程后河湖水质异步响应长期评估',ref:'Ecol. Indic. 189, 115109 · DOI 10.1016/j.ecolind.2026.115109',keyFact:'受水与非受水区响应异步且同期存在多项治理，不能只据一区改善作单一补水全部归因',status:'可公开核验',verified:true,url:'https://doi.org/10.1016/j.ecolind.2026.115109',verifyNote:'DOI 实测解析至 ScienceDirect'},
  {code:'D19',group:'D',title:'Zhou X-Q 等 2025 滇池生态补水改善水质的数值情景模拟',ref:'Environ. Model. Softw. 187, 106375 · DOI 10.1016/j.envsoft.2025.106375',keyFact:'外海不同调水量与进出水分配结论依赖模型边界，须将情景推演与实测分轨展示',status:'可公开核验',verified:true,url:'https://doi.org/10.1016/j.envsoft.2025.106375',verifyNote:'DOI 实测解析至 ScienceDirect'},
  {code:'D20',group:'D',title:'Yang J 等 2026 确定性与贝叶斯神经网络预测滇池叶绿素 a 时序对比',ref:'Environ. Res. 306, 125082 · DOI 10.1016/j.envres.2026.125082',keyFact:'叶绿素 a 多步浓度预测不同于表面斑块发生概率，预测任务须先声明提前量与覆盖率',status:'可公开核验',verified:true,url:'https://doi.org/10.1016/j.envres.2026.125082',verifyNote:'DOI 实测解析至 ScienceDirect'},
  {code:'D21',group:'D',title:'周玲等 2020 滇池湖滨带植被时空变化及其对滇池总磷浓度的影响',ref:'《地球信息科学学报》22(10), 1946–1958 · DOI 10.12082/dqxxkx.2020.200205',keyFact:'岸上 200 m 植被 NDVI 升高不等同入湖总磷负荷当月下降，须按水期并配合水文监测',status:'可公开核验',verified:true,url:'https://doi.org/10.12082/dqxxkx.2020.200205',verifyNote:'DOI 实测解析至期刊摘要页'},
  {code:'D22',group:'D',title:'Pu X 等 2026 滇池多尺度湖滨缓冲带与入湖河道生态红线因果识别',ref:'Water Research 306, 126444 · DOI 10.1016/j.watres.2026.126444',keyFact:'有效分析尺度随湖区/河岸/变量而变，同岸段同水期须对比多缓冲宽度再定结论',status:'可公开核验',verified:true,url:'https://doi.org/10.1016/j.watres.2026.126444',verifyNote:'DOI 实测解析至 ScienceDirect'},
  {code:'D23',group:'D',title:'王琦等 2018 滇池沉水植物的分布格局及其水环境影响因子识别',ref:'《湖泊科学》30(1), 157–170 · DOI 10.18307/2018.0116',keyFact:'2016 年 24 点中 16 区检出沉水植物；历史分布仅作水草干扰排查线索，不作永久掩膜',status:'可公开核验',verified:true,url:'https://doi.org/10.18307/2018.0116',verifyNote:'DOI 实测解析至《湖泊科学》摘要页'},
  {code:'D24',group:'D',title:'蒋尖尖等 2023 近 60 年滇池水生态系统演替及驱动因子',ref:'《环境工程技术学报》13(2), 541–551 · DOI 10.12153/j.issn.1674-991X.20220121',keyFact:'区分「表层信号回落」与「生态系统恢复」，生态恢复须有生物群落与长周期基准支撑',status:'可公开核验',verified:true,url:'https://doi.org/10.12153/j.issn.1674-991X.20220121',verifyNote:'DOI 实测解析至期刊摘要页'},
  {code:'D25',group:'D',title:'Zhang Z 等 2023 1990–2020 年滇池流域土地利用与景观格局对水质影响',ref:'Sustainability 15(4), 3145 · DOI 10.3390/su15043145',keyFact:'多年土地覆盖仅交代流域长期背景与滞后特征，不可用于定位某单日污染来源',status:'可公开核验',verified:true,url:'https://doi.org/10.3390/su15043145',verifyNote:'DOI 实测解析至 MDPI 论文页'},
  {code:'D26',group:'D',title:'Zhai M 等 2024 中国典型湖泊水体光学参数与表温星地同步数据集',ref:'Scientific Data 11, 883 · DOI 10.1038/s41597-024-03704-3',keyFact:'数据论文 586 行含滇池 43 条样点实测，引用点位须绑定 OID、时刻、坐标与质控标志',status:'可公开核验',verified:true,url:'https://doi.org/10.1038/s41597-024-03704-3',verifyNote:'DOI 实测解析至 Nature Scientific Data'},
  {code:'D27',group:'D',title:'谢国清等 2010 滇池蓝藻水华光谱特征、遥感识别及暴发气象条件',ref:'《湖泊科学》22(3), 327–336（纸本著录，未入 doi.org）',keyFact:'早期可见光/NDVI 判别阈值绑定原传感器与校正级别，不可直接套作现行 FAI 阈值',status:'待核',verified:false,verifyNote:'待核：原文 DOI 10.18307/2010.0304 实测未入 doi.org，按期刊卷期页码线下查重'},
  {code:'D28',group:'D',title:'孟迪等 2026 2018–2023 年滇池蓝藻水华暴发特征及藻情反弹成因',ref:'《湖泊科学》38(2), 496–511（正文第 500 页 / 图 2）· DOI 10.18307/2026.0211',keyFact:'2023 发生率 87.0%（分母=193 次有效监测）；主藻期面积同比增 87.0%；全年均面积 15.86 km² 同比增 11.4%',status:'可公开核验',verified:true,url:'https://doi.org/10.18307/2026.0211',verifyNote:'DOI 实测解析至《湖泊科学》摘要页'},

  // X01-X08 公开数据与气象 (8)
  {code:'X01',group:'X',title:'Zhai M 等 2024 全球内陆水体高光谱-水质数据集（Zenodo v5）',ref:'Zenodo v5 · DOI 10.5281/zenodo.13777017',keyFact:'586 行含滇池 43 行；OID_192 4.85 μg/L；光谱 350–940 nm 缺短波红外（SWIR），不可算 FAI',status:'可公开核验',verified:true,url:'https://doi.org/10.5281/zenodo.13777017',verifyNote:'DOI 实测解析至 Zenodo 数据页'},
  {code:'X02',group:'X',title:'Zhang F 等 2026 滇池 22 站 4 小时高频水质表（ceepr-bit/dianchi-water）',ref:'Hugging Face aeae58b2 · CC BY 4.0',keyFact:'116,783 站时行 / 113,190 九项完整行（缺 19.79%）；仅 9 项常规指标，不含 Chl-a 与藻密度',status:'可公开核验',verified:true,url:'https://huggingface.co/datasets/ceepr-bit/dianchi-water',verifyNote:'Hugging Face 数据卡（HTTP 200 实测可打开）'},
  {code:'X03',group:'X',title:'Zhang F 等 2026 结构化缺失插补基准代码与站点别名清洗规则',ref:'Zenodo 首版归档 · DOI 10.5281/zenodo.23232257',keyFact:'不附原始站点坐标；西园隧道/西苑隧道或同名河口须核对官方站点沿革与坐标后再定合并',status:'边界限定',verified:true,url:'https://doi.org/10.5281/zenodo.23232257',verifyNote:'DOI 实测解析至 Zenodo 数据代码归档页'},
  {code:'X04',group:'X',title:'Cao Z & Ma R 2022 云贵高原湖泊（滇池）多年均值叶绿素 a 空间栅格',ref:'Zenodo v2 · DOI 10.5281/zenodo.10117165',keyFact:'697×1,335=930,495 像元：0 值为无效（561,207）、非有限值 3,588 需剔除，有效正值 365,700',status:'边界限定',verified:true,url:'https://doi.org/10.5281/zenodo.10117165',verifyNote:'DOI 实测解析至 Zenodo 数据页'},
  {code:'X05',group:'X',title:'Copernicus Sentinel-2 L2A 波段分辨率与场景分类掩膜（SCL）规范',ref:'Copernicus Data Space Ecosystem 官方文档',keyFact:'10 m / 20 m 波段与 SCL 云/阴影分类说明；产品自动分类在近岸仍需结合同期人工抽检',status:'可公开核验',verified:true,url:'https://documentation.dataspace.copernicus.eu/Data/SentinelMissions/Sentinel2.html',verifyNote:'Copernicus 官方文档（HTTP 200 实测可打开）'},
  {code:'X06',group:'X',title:'NASA Harmonized Landsat Sentinel-2（HLS v2）跨星一致化算法文档',ref:'NASA HLS 团队技术文档',keyFact:'说明统一至 30 m 网格、波段响应调整与云阴影质控，小斑块与近岸偏差仍需配对检验',status:'可公开核验',verified:true,url:'https://hls.gsfc.nasa.gov/algorithms/',verifyNote:'NASA HLS 官方文档（HTTP 200 实测可打开）'},
  {code:'X07',group:'X',title:'Copernicus ERA5 单层逐小时大气再分析数据集',ref:'Climate Data Store · DOI 10.24381/cds.adbb2d47',keyFact:'0.25° 大气背景，提供 2 m 气温与风场参考，不可等价替代湖表水温（LSWT）或单个 250 m 格网实测',status:'可公开核验',verified:true,url:'https://doi.org/10.24381/cds.adbb2d47',verifyNote:'DOI 实测解析至 Copernicus CDS'},
  {code:'X08',group:'X',title:'NOAA NCEI GHCN-Daily 地面气象站逐日数据与质量标志说明',ref:'NOAA NCEI GHCN-Daily README v3.35',keyFact:'记录台站日汇总与缺失/痕量/质控标志，仅作背景参考，不证明卫星过境瞬时风场',status:'可公开核验',verified:true,url:'https://www.ncei.noaa.gov/pub/data/ghcn/daily/readme.txt',verifyNote:'NOAA NCEI 官方格式文档（HTTP 200 实测可打开）'},

  // M01-M08 方法与指数 (8)
  {code:'M01',group:'M',title:'Hu C 2009 浮游藻类指数（FAI）波段定义与基线差公式',ref:'Remote Sens. Environ. 113, 2118–2129 · DOI 10.1016/j.rse.2009.05.012',keyFact:'必须使用红光、近红外与短波红外（SWIR ~1610 nm）计算；缺 SWIR 严禁套用原式，内陆水体须本地验证',status:'可公开核验',verified:true,url:'https://doi.org/10.1016/j.rse.2009.05.012',verifyNote:'DOI 实测解析至 ScienceDirect'},
  {code:'M02',group:'M',title:'Pahlevan N 等 2021 ACIX-Aqua 湖泊河口卫星大气校正全球评估',ref:'Remote Sens. Environ. 258, 112366 · DOI 10.1016/j.rse.2021.112366',keyFact:'近岸邻近效应与太阳耀斑影响显著，更换大气校正或跨传感器后须分近岸/开阔水面重算对照',status:'可公开核验',verified:true,url:'https://doi.org/10.1016/j.rse.2021.112366',verifyNote:'DOI 实测解析至 ScienceDirect'},
  {code:'M03',group:'M',title:'Copernicus SentiWiki Sentinel-2 L2A Processing Baseline 04.00 偏移说明',ref:'Copernicus SentiWiki 官方说明',keyFact:'L2A 原生产品含辐射偏移与量化系数，重算反射率前必须核对接口是否已扣偏移',status:'可公开核验',verified:true,url:'https://sentiwiki.copernicus.eu/web/s2-products',verifyNote:'Copernicus SentiWiki（HTTP 200 实测可打开）'},
  {code:'M04',group:'M',title:'NOAA GHCN-Daily 要素单位及 MFLAG / QFLAG / SFLAG 质控规范',ref:'NOAA NCEI 官方 README · v3.35',keyFact:'严格区分未测编码、痕量标志、质控异常与真实零值，同时保留原值与标准化值',status:'可公开核验',verified:true,url:'https://www.ncei.noaa.gov/pub/data/ghcn/daily/readme.txt',verifyNote:'NOAA NCEI 官方格式文档（HTTP 200 实测可打开）'},
  {code:'M05',group:'M',title:'Roberts DR 等 2017 时空结构化数据的分块交叉验证设计',ref:'Ecography 40, 913–929 · DOI 10.1111/ecog.02881',keyFact:'同日影像、样点与改写句须按时空与来源分块留出，随机切分易高估跨期跨区迁移能力',status:'可公开核验',verified:true,url:'https://doi.org/10.1111/ecog.02881',verifyNote:'DOI 实测解析至 Wiley 原文页'},
  {code:'M06',group:'M',title:'Olofsson P 等 2014 面积估计与精度评估协调抽样准则',ref:'Remote Sens. Environ. 148, 42–57 · DOI 10.1016/j.rse.2014.02.015',keyFact:'只挑高值或典型错例回看不能给出整湖漏检率，典型案例检验须与代表性抽样分开汇报',status:'可公开核验',verified:true,url:'https://doi.org/10.1016/j.rse.2014.02.015',verifyNote:'DOI 实测解析至 ScienceDirect'},
  {code:'M07',group:'M',title:'地表水环境质量标准 GB 3838—2002',ref:'原国家环境保护总局等 2002',keyFact:'区分湖库与河流保护项目限值，原月报仅定性描述时禁止反推断面具体浓度值',status:'可公开核验',verified:true,url:'https://www.mee.gov.cn/ywgz/fgbz/bz/bzwb/shjbh/shjzlbz/200206/t20020601_66497.shtml',verifyNote:'生态环境部国家标准页（HTTP 200 实测可打开）'},
  {code:'M08',group:'M',title:'地表水水质自动监测站选址与基础设施建设技术要求 HJ 915.1—2024',ref:'生态环境部 2024 · §4.1',keyFact:'河道断面、采水点与示意河口在地图相邻或同名时仅触发候选对齐，核坐标前禁止静默合并',status:'可公开核验',verified:true,url:'https://www.mee.gov.cn/ywgz/fgbz/bz/bzwb/jcffbz/202405/t20240529_1074434.shtml',verifyNote:'生态环境部标准发布页（HTTP 200 实测可打开）'},

  // H01-H04 人机协同防偏信 (4)
  {code:'H01',group:'H',title:'Min S 等 2023 FActScore 细粒度原子事实拆分核验框架',ref:'EMNLP 2023, 12076–12100 · DOI 10.18653/v1/2023.emnlp-main.741',keyFact:'将包含地点、程度与成因的长句拆分为五元组原子事实逐项核对，删去无据归因保留有据观测',status:'可公开核验',verified:true,url:'https://doi.org/10.18653/v1/2023.emnlp-main.741',verifyNote:'DOI 实测解析至 ACL Anthology'},
  {code:'H02',group:'H',title:'Wadden D 等 2020 SciFact 科学论断检索与支持/反驳判定基准',ref:'EMNLP 2020, 7534–7550 · DOI 10.18653/v1/2020.emnlp-main.609',keyFact:'严格区分「证据矛盾」与「证据不足」，并分别评估证据检索命中与判定准确率',status:'可公开核验',verified:true,url:'https://doi.org/10.18653/v1/2020.emnlp-main.609',verifyNote:'DOI 实测解析至 ACL Anthology'},
  {code:'H03',group:'H',title:'Gao T 等 2023 ALCE 大模型带引文生成与引证相关性评估',ref:'EMNLP 2023, 6465–6488 · DOI 10.18653/v1/2023.emnlp-main.398',keyFact:'附带引用不自动证明论断成立，须检查应引事实支持度与引证双页码复核',status:'可公开核验',verified:true,url:'https://doi.org/10.18653/v1/2023.emnlp-main.398',verifyNote:'DOI 实测解析至 ACL Anthology'},
  {code:'H04',group:'H',title:'Buçinca Z 等 2021 认知强制机制缓解 AI 辅助决策中的自动化偏信',ref:'Proc. ACM Hum.-Comput. Interact. 5, CSCW1 · DOI 10.1145/3449287',keyFact:'在「矛盾 / 待核源」冲突场景默认先展示原件出处与冲突摘录，人工核对后再显示最小改写建议',status:'可公开核验',verified:true,url:'https://doi.org/10.1145/3449287',verifyNote:'DOI 实测解析至 ACM DL'},

  // C01-C04 基准与场景背景 (4)
  {code:'C01',group:'C',title:'滇池蓝藻监控预警系统及平台建设项目验收报道（背景报道）',ref:'中国科学院南京地理与湖泊研究所 · 2022-11',keyFact:'反映已有卫星/无人机/浮标组合业务能力，仅作场景背景说明，不作核查依据接口来源',status:'待核',verified:false,verifyNote:'待核（机构报道背景资料，不作为硬性证据接口）'},
  {code:'C02',group:'C',title:'滇池保护治理蓝藻气象遥感监测及综合平台报道（背景报道）',ref:'昆明信息港 · 2022-11-25',keyFact:'公开新闻报道不代表气象业务接口可直接访问，本系统仅注明 ERA5 与 GHCN 公开来源',status:'待核',verified:false,verifyNote:'待核（地方报道背景资料，不代表已获业务数据授权）'},
  {code:'C03',group:'C',title:'滇池流域生态环境监测加快数智化转型报道（监测网口径差异示例）',ref:'昆明信息港 · 2025-11-28',keyFact:'地方报道涉及多类湖体与河沟点位，与国家月报 10 个国控断面口径不同，比较前须先对齐监测网络',status:'待核',verified:false,verifyNote:'待核（地方报道背景资料，仅用于提醒监测网点位差异）'},
  {code:'C04',group:'C',title:'水生所云南滇池站入选第三批国家生态质量综合监测站报道（潜在调研对象）',ref:'中国科学院武汉分院 · 2026-02',keyFact:'明确列为潜在合作调研对象背景，不代表已有机构协作或现场数据授权',status:'待核',verified:false,verifyNote:'待核（机构报道背景资料，未形成合作授权）'},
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
    source:'ceepr-bit/dianchi-water (HF aeae58b2 / Zenodo 首版归档)',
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
