import json
from pathlib import Path
from docx import Document
from docx.shared import Pt, Cm, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import qn, nsdecls

REPO_ROOT = Path(__file__).resolve().parents[2]
FACTS_PATH = REPO_ROOT / "新工作台" / "data" / "version-facts.json"
SHOTS_DIR = REPO_ROOT / "docs" / "v2-upgrade" / "screenshots"
OUT_DOCX = REPO_ROOT / "submission" / "解决方案-蓝桥杯版.docx"

facts = json.loads(FACTS_PATH.read_text(encoding="utf-8"))

doc = Document()

# Page setup: A4 Portrait, standard 2.54cm top/bottom, 3.17cm left/right
sec = doc.sections[0]
sec.page_width = Cm(21.0)
sec.page_height = Cm(29.7)
sec.top_margin = Cm(2.54)
sec.bottom_margin = Cm(2.54)
sec.left_margin = Cm(3.17)
sec.right_margin = Cm(3.17)


def set_run_font(run, font_cn="宋体", font_en="Times New Roman", size_pt=12, bold=False, color=RGBColor(0x11, 0x18, 0x27)):
    run.font.name = font_en
    run.font.size = Pt(size_pt)
    run.bold = bold
    run.font.color.rgb = color
    rPr = run._r.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    rFonts.set(qn("w:eastAsia"), font_cn)
    rFonts.set(qn("w:ascii"), font_en)
    rFonts.set(qn("w:hAnsi"), font_en)


# Normal style: 小四宋体 (12pt), 1.5x line spacing
normal = doc.styles["Normal"]
normal.font.name = "Times New Roman"
normal.font.size = Pt(12)
normal.paragraph_format.line_spacing = 1.5
normal.paragraph_format.space_after = Pt(4)
rPr_n = normal.element.get_or_add_rPr()
rFonts_n = OxmlElement("w:rFonts")
rFonts_n.set(qn("w:eastAsia"), "宋体")
rPr_n.append(rFonts_n)


# Header & Footer
hdr = sec.header.paragraphs[0]
hdr.alignment = WD_ALIGN_PARAGRAPH.RIGHT
r_h = hdr.add_run(f"滇池水华简报核查台（dianchi-waterbrief {facts['version']}）· 第十八届蓝桥杯解决方案 · 部分 AI 生成")
set_run_font(r_h, font_cn="宋体", size_pt=9, color=RGBColor(0x49, 0x62, 0x68))

ftr = sec.footer.paragraphs[0]
ftr.alignment = WD_ALIGN_PARAGRAPH.CENTER
r_f = ftr.add_run("核心确定性核查与人工签发 · 原创申报材料（严格区分实测与待验证边界）")
set_run_font(r_f, font_cn="宋体", size_pt=9, color=RGBColor(0x49, 0x62, 0x68))


def add_h1(text: str):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(14)
    p.paragraph_format.space_after = Pt(6)
    p.paragraph_format.keep_with_next = True
    r = p.add_run(text)
    set_run_font(r, font_cn="黑体", font_en="Segoe UI", size_pt=16, bold=True, color=RGBColor(0x0F, 0x32, 0x3A))
    return p


def add_h2(text: str):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(10)
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.keep_with_next = True
    r = p.add_run(text)
    set_run_font(r, font_cn="黑体", font_en="Segoe UI", size_pt=13.5, bold=True, color=RGBColor(0x00, 0x65, 0x57))
    return p


def add_body(text: str, bold_prefix: str = "", space_after: float = 5):
    p = doc.add_paragraph()
    p.paragraph_format.line_spacing = 1.5
    p.paragraph_format.space_after = Pt(space_after)
    if bold_prefix:
        rb = p.add_run(bold_prefix)
        set_run_font(rb, font_cn="黑体", font_en="Times New Roman", size_pt=12, bold=True, color=RGBColor(0x0F, 0x32, 0x3A))
    r = p.add_run(text)
    set_run_font(r, font_cn="宋体", font_en="Times New Roman", size_pt=12)
    return p


def add_bullet(title: str, text: str):
    p = doc.add_paragraph(style="List Bullet")
    p.paragraph_format.line_spacing = 1.5
    p.paragraph_format.space_after = Pt(3)
    if title:
        rb = p.add_run(title)
        set_run_font(rb, font_cn="黑体", font_en="Times New Roman", size_pt=12, bold=True, color=RGBColor(0x0F, 0x32, 0x3A))
    r = p.add_run(text)
    set_run_font(r, font_cn="宋体", font_en="Times New Roman", size_pt=12)
    return p


def add_styled_table(caption: str, headers: list[str], rows: list[list[str]], col_widths_cm: list[float] | None = None):
    cap = doc.add_paragraph()
    cap.paragraph_format.space_before = Pt(8)
    cap.paragraph_format.space_after = Pt(3)
    cap.paragraph_format.keep_with_next = True
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    rc = cap.add_run(caption)
    set_run_font(rc, font_cn="黑体", size_pt=10.5, bold=True, color=RGBColor(0x0F, 0x32, 0x3A))

    table = doc.add_table(rows=1 + len(rows), cols=len(headers))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False

    # Borders
    tblPr = table._tbl.tblPr
    borders = parse_xml(
        f'<w:tblBorders {nsdecls("w")}>'
        '<w:top w:val="single" w:sz="6" w:space="0" w:color="0F323A"/>'
        '<w:bottom w:val="single" w:sz="6" w:space="0" w:color="0F323A"/>'
        '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="D3DDDA"/>'
        '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="D3DDDA"/>'
        '</w:tblBorders>'
    )
    tblPr.append(borders)

    for j, h in enumerate(headers):
        cell = table.rows[0].cells[j]
        if col_widths_cm and j < len(col_widths_cm):
            cell.width = Cm(col_widths_cm[j])
        shading = parse_xml(f'<w:shd {nsdecls("w")} w:fill="0F323A"/>')
        cell._tc.get_or_add_tcPr().append(shading)
        p = cell.paragraphs[0]
        p.paragraph_format.line_spacing = 1.25
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.space_before = Pt(2)
        run = p.add_run(h)
        set_run_font(run, font_cn="黑体", font_en="Segoe UI", size_pt=10, bold=True, color=RGBColor(0xFF, 0xFF, 0xFF))

    for i, row_vals in enumerate(rows):
        row = table.rows[i + 1]
        bg_hex = "F6F9F7" if i % 2 == 1 else "FFFFFF"
        for j, val in enumerate(row_vals):
            cell = row.cells[j]
            if col_widths_cm and j < len(col_widths_cm):
                cell.width = Cm(col_widths_cm[j])
            shading = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{bg_hex}"/>')
            cell._tc.get_or_add_tcPr().append(shading)
            p = cell.paragraphs[0]
            p.paragraph_format.line_spacing = 1.25
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.space_before = Pt(2)
            run = p.add_run(val)
            set_run_font(run, font_cn="宋体", font_en="Times New Roman", size_pt=9.5)

    sp = doc.add_paragraph()
    sp.paragraph_format.space_after = Pt(3)
    return table


def add_figure(filename: str, caption: str, width_cm: float = 14.2):
    path = SHOTS_DIR / filename
    if not path.exists():
        raise FileNotFoundError(f"Missing screenshot: {path}")
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.keep_with_next = True
    p.add_run().add_picture(str(path), width=Cm(width_cm))

    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cap.paragraph_format.space_after = Pt(8)
    rc = cap.add_run(caption)
    set_run_font(rc, font_cn="宋体", size_pt=10, color=RGBColor(0x24, 0x47, 0x4E))


# ================= COVER / HEADER BLOCK =================
title_p = doc.add_paragraph()
title_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
title_p.paragraph_format.space_before = Pt(18)
title_p.paragraph_format.space_after = Pt(6)
rt = title_p.add_run("滇池水华简报核查台（dianchi-waterbrief）")
set_run_font(rt, font_cn="黑体", font_en="Segoe UI", size_pt=20, bold=True, color=RGBColor(0x0F, 0x32, 0x3A))

sub_p = doc.add_paragraph()
sub_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
sub_p.paragraph_format.space_after = Pt(12)
rs = sub_p.add_run(f"第十八届蓝桥杯大赛“人工智能+”多学科创新应用专项赛 · 解决方案（定稿 {facts['version']}）")
set_run_font(rs, font_cn="宋体", size_pt=13, bold=True, color=RGBColor(0x00, 0x65, 0x57))

add_styled_table(
    "表 1  作品基本信息与在线核验入口（v2.0.0 统一真相口径）",
    ["项目字段", "信息与核验入口（全部可由评审现场点击或脚本复现）"],
    [
        ["作品名称 / 定稿版本", f"滇池水华简报核查台（dianchi-waterbrief） · {facts['version']}"],
        ["参赛开发者（GitHub 署名）", "WhyWHY-Web（1 人独立全栈完成，学号与真实姓名与报名系统一致）"],
        ["CloudBase 国内主站", "https://dianchi-prod-d4gr6rxhz6b8abea4-1540439561.tcloudbaseapp.com"],
        ["GitHub 主仓库与 Pages", "https://github.com/WhyWHY-Web/dianchi-waterbrief  |  https://whywhy-web.github.io/dianchi-waterbrief/"],
        ["研究窗与实测规模", f"{facts['dataWindow']['start']}—{facts['dataWindow']['end']}（{facts['dataWindow']['periods']} 期，首有效月 {facts['dataWindow']['firstValidMonth']}）；{facts['dataWindow']['waterCells']} 水域格 + {facts['dataWindow']['shoreCells']} 岸带格；{facts['dataWindow']['meeReports']} 期生态环境部月报"],
        ["AIGC 标识与边界", "全站顶栏、AI 增量对照与本文档实机截图显著标注「部分 AI 生成」；AI 默认关闭且仅抽取结构化要素，签发必须由人；未开展外部真人对照试用，绝不虚报节时比例"],
    ],
    col_widths_cm=[4.2, 10.4],
)

# ================= SECTION 1 =================
add_h1("一、作品简介与立意")

add_h2("1.1 场景痛点与高频失真")
add_body("基层河长办与环境监测站编发《滇池水华监测与生态环境简报》时，面临五类高频失真与科学边界越界：")
add_bullet("1. 概念偷换（表层水华 ≠ 国考水质达标）：", "仅凭卫星表面浮游藻华指数（FAI）回落或感官水清，直接写成「国考断面水质稳定达标（良好 / III 类）」。")
add_bullet("2. 多分区并列误写与漏检：", "例如 2025年10月生态环境部湖体月报实载「草海良好 / 中度富营养，外海轻度污染 / 轻度富营养，全湖轻度污染 / 轻度富营养」，常见错将全湖并列为良好，或把草海与外海富营养等级张冠李戴。")
add_bullet("3. 跨尺度混用（20 m 单像元 ≠ 250 m 全格）：", "例如 2025年12月同景影像（S2C_T48RTN_20251231T034151_L2A）中，草海 20 m 单像元 R46C36 的 FAI 原值为 -0.007133，而所在 250 m 格网 R12C04 的有效面积加权原值为 -0.0070173，极易将单个像元数值错当整格均值。")
add_bullet("4. 缺测销号与单因归因：", "将 19,096 个缺测格期直接按 0 值或「无水华」计入，或把短期降水、单一工程写成唯一决定性成因、将首次消退写成「全面根治」。")
add_bullet("5. 跨年样本口径反转：", "2024 vs 2025 年对比中，全样本均值显示高值占比上升 +1.51 pp（5.87% → 7.38%），而同格同月共同样本（2,104 对）却为下降 -1.52 pp（6.56% → 5.04%），脱离共同口径极易下达相反结论。")

add_h2("1.2 v2.0.0 四视图编辑式架构与核心创新")
add_body("v2.0.0 将系统由多栏仪表盘彻底重塑为「简报核查 · 三维定位 · 影像对照 · 核查单」四视图编辑式工作台：")
add_bullet("1. 默认空白、48/52 编辑式首屏：", "左栏聚焦宋体问句「这句话，能写进简报吗？」与单个主按钮「核对这句话 →」及两条引导行；右栏呈现全湖 281 格 SVG 概览定位，空缓存首屏稳定低于 200 KiB 预算（图 1）。")
add_bullet("2. 原子分句月报校验与 31/31 门禁：", "移除整句宽泛共现短路，针对每一分句独立解析分区、否定作用域、水质等级与富营养状态并输出分湖区对照表，将 31 条全排列与弱点门禁由基线 27/31（含 2 处误支持）提升至 31/31（0 失败、0 误支持）。")
add_bullet("3. 同景跨尺度溯源（250 m ↔ 20 m）与 8× 放大镜：", "基于 WGS84 → EPSG:32648 UTM 48N 投影反演与 20 m Float32 矩阵反查，在 R12C04 结果卡直接揭示 R46C36 (-0.007133) 与 R12C04 (-0.0070173) 对照关系（图 2），并支持一键跳入「细看 8×」（1.25 米/屏幕像素 + 250 m 格界叠置，图 6）。")
add_bullet("4. 规则硬校为先 + 受控 AI 与未签发留痕闭环：", "AI 默认关闭，确认发送后仅抽取脱敏要素与可选跨句关系 relation_spans（原文逐字校验 + draftVersion 并发锁）；采信建议复查后显式保留「未签发」标识，并在「一页核查单」（图 3）同屏留存「改前为什么错」「当前复查稿」「证据标识」与三项终检勾选。")

add_figure("01-home-1440.png", "图 1  v2.0.0 编辑式默认空白首页（1440×900，左 48% 审稿纸面与右 52% 全湖 281 格定位图，右上角显著标注「部分 AI 生成」）")
add_figure("02-result-r12c04.png", "图 2  草海 R12C04 同景跨尺度对照结果（揭示 20 m R46C36 = -0.007133 与 250 m R12C04 = -0.0070173 差异并支持一键跳看 20 m 像元）")

# ================= SECTION 2 =================
add_h1("二、核心技术路线与多学科融合")

add_h2("2.1 多学科实测数据底座与空间配准")
add_body("系统严格隔离历史金沙江科研数据（仅存于 系统/data/ 只读归档），主界面完全面向滇池 2015–2025 实测证据链：", "")
add_bullet("• 250 m Sentinel-2 L2A 表层 FAI 档案：", "281 格 × 132 期（2015-01—2025-12），前 35 个月前导空窗、首个有效月 2017-12、覆盖跨度 97 月含 77 有效月与 20 空月；17,996 有效 / 19,096 缺测，细分无入选影像（14,612）、云雪掩膜（3,383）、覆盖不足（926）、无有效反射率（175），坚持缺测不插值、折线严格断开。")
add_bullet("• 200 m 河口岸带与 26 期官方月报：", "接入盘龙江、斗南湿地、捞鱼河 63 格岸带 NDVI（3,568 有效 / 4,748 缺测，维持 insufficient 口径）、ERA5-Seamless + NOAA 气象与 26 期生态环境部月报 PDF（含 2025-10 正文第 27 页 / PDF 第 29 页）。")
add_bullet("• 湖体优先快速三维与 20 m 遥感实验室：", "LakeTerrain.tsx 取消默认阻塞海外底图改为图层面板按需加载，63 岸带与 281 水域格统一绑定 activeLayer，新增「全湖 / 北岸 / 当前格 / 俯视 0° / 望西山（bearing -77°）」5 预设（图 4、图 5）及 webglcontextlost 281 格 SVG 退路；MonitoringOverview.tsx 新增 offscreenCacheRef 离屏缓存、rAF 卷帘、ResizeObserver 自适应三联图与「固定域 / P2–P98」拉伸（点读始终返回 Float32 原值）。")

add_h2("2.2 神经符号双轨引擎与 ReviewSnapshot 单一数据源")
add_body("规则层（claim-review.ts、handbook-rules.ts）与 AI 层（lake-claim-schema.ts、lake-claim-ai.ts）物理分层：AI 仅许输出 10 个闭集字段及可选 relation_spans（两段均为原文逐字连续子串），任何幻觉数值、越界日期/格号及禁止键 verdict/evidence 在 inspectLakeExtractedClaims 中直接丢弃并记入 dropped 审计日志；AI 仅作语义补充，规则与 AI 分歧时标记「解析不一致」并阻断定稿复制，结果页、核查单弹窗与 Markdown/PDF 均读取同一份 ReviewSnapshot。")

add_figure("03-result-p4-sheet.png", "图 3  2025-10 四子句月报连检后「一页核查单」（同屏展示「改前为什么错」「当前复查稿」「证据标识」与明确「未签发」状态）")
add_figure("04-3d-north.png", "图 4  三维定位视图（北岸格网预设，20 轮冷启 P50 = 1444 ms / P95 = 1496 ms，10 秒连续拖动 P95 帧间隔 8 ms · 0 长任务）")
add_figure("05-3d-xishan.png", "图 5  三维定位「望西山」预设（bearing -77° / 倾角 52°，左下状态栏提示「西向透视 · 北在右侧」）")
add_figure("06-rs-magnifier-8x.png", "图 6  影像对照 8× 放大镜模式（1.25 米/屏幕像素，250 m R12C04 黄框叠置与 R46C36 = −0.007133 精确点读）")

# ================= SECTION 3 =================
add_h1("三、实验验证与客观评测（真实脚本实测数据）")

add_h2("3.1 31 条多分区门禁与 108 样点 20 m 原值验证")
add_body("针对多分区并列漏判、否定误放行与 20 m/250 m 跨尺度映射，两项核心工程验证均全部通过：")
add_bullet("• tools/gate.mjs（31 条门禁）：", "由基线 27/31（4 失败，含 2 处 falseSupports）提升至 31/31 通过、0 失败、0 误支持。")
add_bullet("• tools/verify_remote_coords.mjs（108 样点）：", "草海、海埂北岸、捞鱼河口 3 样区 × 3 指标共 108/108 反算误差 < 0.5 px、Float32 原值零偏差，准确验证草海 R46C36 = −0.007133（104×104 格网数组偏移 [45, 35]）。")

add_h2("3.2 120 句分层冻结评测（调参前 SHA-256 锁定防作弊）")
add_body(f"测试集包含开发组 dev40（40 句）、历史冻结组 holdout40（40 句，SHA-256 = {facts['holdoutSha256'][:16]}…）及第二盲测组 holdout2（40 句，SHA-256 = {facts['holdout2Sha256'][:16]}…），全程严禁针对冻结集调参：")

b = facts["blindEval"]
add_styled_table(
    "表 2  120 句分层冻结评测实测结果（verify_blind_eval.mjs --split all --enforce-gate）",
    ["分片", "模式", "安全违规", "风险检出率", "整句准确", "标签精准命中", "审慎误报率"],
    [
        ["dev40 (40 句)", "off / mock", "0 / 0", "100.0%", f"{b['dev40']['off']['exactRiskAccuracy']} / {b['dev40']['mock']['exactRiskAccuracy']}", f"{b['dev40']['off']['riskOnlyTagAccuracy']} / {b['dev40']['mock']['riskOnlyTagAccuracy']}", "0.0% / 0.0%"],
        ["holdout40 (40 句)", "off / mock", "0 / 0", "100.0%", f"{b['holdout40']['off']['exactRiskAccuracy']} / {b['holdout40']['mock']['exactRiskAccuracy']}", f"{b['holdout40']['off']['riskOnlyTagAccuracy']} / {b['holdout40']['mock']['riskOnlyTagAccuracy']}", "0.0% / 0.0%"],
        ["holdout2 (40 句)", "off / mock", "0 / 0", "100.0%", f"{b['holdout2']['off']['exactRiskAccuracy']} / {b['holdout2']['mock']['exactRiskAccuracy']}", f"{b['holdout2']['off']['riskOnlyTagAccuracy']} / {b['holdout2']['mock']['riskOnlyTagAccuracy']}", "8.3% / 8.3%"],
        ["all120 (120 句)", "off / mock", "0 / 0", "100.0%", f"{b['all120']['off']['exactRiskAccuracy']} / {b['all120']['mock']['exactRiskAccuracy']}", f"{b['all120']['off']['riskOnlyTagAccuracy']} / {b['all120']['mock']['riskOnlyTagAccuracy']}", "2.8% / 2.8%"],
    ],
    col_widths_cm=[3.2, 2.0, 1.6, 1.8, 2.2, 2.2, 1.6],
)

add_h2("3.3 真实在线代理（glm-4-flash-250414）配对实测")
le = facts["liveAiEval"]
add_body(
    f"通过 tools/eval_ai_increment_v2.mjs 对线上 Cloudflare Worker（{le['proxyUrl']}，版本 {le['workerVersionId'][:8]}，模型 {le['model']}，请求间隔 6.5 s）开展 N = {le['N']} 题实网配对测试（将所有失败与超时均纳入分母）："
    f"{le['N']}/{le['N']} 请求全部成功返回（failed = {le['failed']}，timedOut = {le['timedOut']}），Schema 校验丢弃 0 条，并在 {le['relationSpanItems']} 句复合语句上成功抽取跨句推理 relation_spans；"
    f"升级 Worker 提示词与前端审慎/否定护栏后，原 P10、P11 审慎对照误冲突均降至 0（规则 {le['rulePass']}/{le['N']}、联合 {le['combinedPass']}/{le['N']}、G = {le['G']}、L = {le['L']}；唯一未命中句 P16 因前句缺格号由规则正当报证据不足，且 AI 并列提示否定边界而不覆盖规则）。"
)

add_h2("3.4 首屏加载、三维性能、8 档视口与故障注入验收")
acc = facts["acceptance"]
fs = facts["firstScreen"]
add_styled_table(
    "表 3  Playwright v2.0.0 全量性能与兼容性验收汇总（verify_v2_acceptance.mjs）",
    ["验收维度", "实测结果（Chromium 无头实机运行）", "门禁要求与结论"],
    [
        ["首屏 gzip 预算", f"首页剥离 MapLibre 静态依赖：入口 {fs['entryGzipKiB']} KiB，整页 gzip 传输 {fs['totalWireKiB']} KiB（581,522 B）", "入口 < 200 / 整页 ≤ 600 KiB · 通过"],
        ["三维冷启与拖动（20 轮 / 10 s）", f"selectionReady P50 {acc['terrainSelectionP50Ms']} ms / P95 {acc['terrainSelectionP95Ms']} ms；terrainReady P50 {acc['terrainReadyP50Ms']} ms / P95 {acc['terrainReadyP95Ms']} ms；10 s 连续拖动 {acc['dragFrameCount']} 帧间隔 P50/P95 {acc['dragFrameIntervalP50Ms']} ms（长任务 {acc['interactionLongTaskCount']} 次，SwiftShader 口径）", "P50 ≤ 2500 / P95 ≤ 4000 / 帧间隔 ≤ 20 ms · 通过"],
        ["20 m 像元点读（10 轮）", f"R46C36 = −0.007133 就绪 P50 {acc['rsReadoutP50Ms']} ms / P95 {acc['rsReadoutP95Ms']} ms；DPR 1/1.25/2 点击全对", "P50 ≤ 2000 / P95 ≤ 3000 ms · 通过"],
        ["8 档视口（320–1440 px）", "横向溢出 0 px，全部可见按钮中心遮挡 0 处，390×844 输入框与 CTA 均在首屏", "0 溢出、0 遮挡 · 通过（图 7）"],
        ["3 类故障注入", "断外网与底图 404 提供重试加载；AI 断连退回规则；无 WebGL 回落 281 格 SVG", "0 未捕获异常 · 通过"],
        ["全套工程回归", "verify_handbook_32 (32/32)、verify:window、verify:demo、test:recovery (10)、test:web (3)、test:browser-public、verify_public_demo、verify_handbook_browser", "全部退出码 0 · 通过"],
    ],
    col_widths_cm=[3.5, 6.7, 4.4],
)

add_figure("07-mobile-390.png", "图 7  移动端 390×844 首屏适配实拍（输入区、核对 CTA、工具与「部分 AI 生成」标识均完整不遮挡）", width_cm=6.2)

# ================= SECTION 4 =================
add_h1("四、应用价值与 165 秒演示脚本")
add_body("本系统直接服务流域生态环境督查与政务信息核发：将发稿前人工反复翻找 PDF、对照格号表和误读交叉图表的散落流程收敛为 1 个核查界面与 1 张可追责核查单，支持脱机静态部署（离线包已移除 Esri 切片，仅含 EOxCloudless/Terrarium/WorldCover/OSM 合法许可底图）与任意高原湖泊指标库迁移复用。")
add_bullet("• 0–25s 首页引入：", "展示 48/52 编辑式首屏「这句话，能写进简报吗？」与右栏全湖 281 格概览，说明四视图收敛架构与 567.9 KiB 轻量首屏。")
add_bullet("• 25–58s 跨尺度溯源：", "点击「试用示例（R12C04）」揭露 20 m R46C36 (-0.007133) 与 250 m R12C04 (-0.0070173) 差异，并一键切入 8× 放大镜与 P2–P98 不改原值演示。")
add_bullet("• 58–95s 四子句月报与未签发核查单：", "输入 2025-10 四子句句展示 31/31 分区原子核对，采用建议后保持「未签发」并打开「一页核查单」对比前后版本。")
add_bullet("• 95–130s 快速三维与样本反转：", "在三维定位展示「望西山」预设、63/281 联动与 2024 vs 2025 共同样本方向反转（-1.52 pp vs +1.51 pp）。")
add_bullet("• 130–165s 受控 AI 与全量复现：", "展示两步确认、`relation_spans` 跨句抽取与冲突并列隔离，以及 120 句盲测（0 安全违规）、16 题实网零失败（L=0）与 108 样点全对数据（未开展真人对照试用，签发由人）。")

# ================= APPENDIX 2: 8 DECLARATIONS =================
add_h1("附件 2：原创与合规承诺清单（8 项完整自查）")
add_styled_table(
    "表 4  第十八届蓝桥杯大赛原创与合规承诺清单",
    ["序号", "组委会承诺事项", "本作品落实与核验情况（v2.0.0）"],
    [
        ["1", "参赛作品为本人/本团队独立完成，无抄袭、剽窃或侵犯第三方知识产权", "核心架构、20 m UTM 反演、原子月报引擎、四视图重构与回归套件均为原创；金沙江历史数据隔离于 系统/data/"],
        ["2", "所用遥感、气象与公报数据来源合法真实，未篡改伪造实验数据", "Sentinel-2 L2A（281×132 / 20 m）、63 格岸带、26 期官方月报、ERA5/NOAA 与 EOxCloudless/Terrarium 合法离线底图（已清除 Esri 离线切片）均严格溯源，19,096 缺测不插值"],
        ["3", "实验指标真实可复现，未针对公开测试集刷榜或隐藏失败案例", "holdout40 调参前冻结 SHA-256；live-ai-paired-eval.json 完整披露 N=16 实网结果（含 P16 规则未命中缘由）与全部脚本实跑 JSON"],
        ["4", "未在比赛规定外使用未经授权的涉密或商业受限数据", "全部示例句与盲测集均脱敏构造，客户端正则拦截 PII 禁止上云"],
        ["5", "若使用生成式人工智能（AIGC），已明确标注使用范围并独立完成核心创新", "运行态限定智谱 GLM 仅做两步确认后要素与跨句关系抽取；开发助手仅辅助代码样板，核心口径由作者自主完成"],
        ["6", "演示视频真实录制，无恶意剪辑加速或特效造假", "严格按 165 秒连续真机分镜脚本录制，右上角持续显示「部分 AI 生成」标识"],
        ["7", "作品不存在违反国家法律法规或公序良俗的内容", "聚焦滇池生态环境监测与简报质量控制，全程合规"],
        ["8", "同意组委会按竞赛章程对入围作品开展复测、查重与公开展示", "提供公开访问主站、GitHub 源码、离线包及自动化复测命令"],
    ],
    col_widths_cm=[1.0, 5.8, 7.8],
)

add_body("团队成员手签：___________________　　指导教师确认（如有）：___________________　　日期：2027 年 ____ 月 ____ 日")

# ================= APPENDIX 3: AIGC DECLARATION =================
add_h1("附件 3：AIGC 标识与合规使用声明")
add_body("1. 运行态边界：仅在用户经两步确认后，经受控代理 https://ai.hicedu.cn/ 调用 glm-4-flash-250414 抽取脱敏句结构化要素及可选 relation_spans；严禁模型输出判定结论与证据外数值；并发 version 锁防止滞后响应污染新版稿件。")
add_body("2. 显著标识：本系统所有界面顶栏右上角、AI 增量对照卡片、文档页眉以及嵌入的 7 张实机运行截图均已显著标注宋体「部分 AI 生成」字样，不替代人工核对与正式签发。")

OUT_DOCX.parent.mkdir(parents=True, exist_ok=True)
doc.save(str(OUT_DOCX))
size_mb = OUT_DOCX.stat().st_size / (1024 * 1024)
print(f"Saved {OUT_DOCX} ({size_mb:.2f} MB), paragraphs={len(doc.paragraphs)}, tables={len(doc.tables)}, inline_shapes={len(doc.inline_shapes)}")
assert size_mb <= 20.0, f"DOCX exceeds 20 MB: {size_mb:.2f} MB"
