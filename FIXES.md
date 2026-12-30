# 修复交付报告（FIXES.md）

> 对照《FIX BRIEF · 修复任务书 v1.3.0》（2026-12-30）逐项完成局部修改、构建与本地/离线/三引擎浏览器回归验证。按约定未执行 `git commit`、`git push` 或线上部署，未在无有效线上密钥前宣称云端实时通过。

---

## A. 逐条修复表（P0-1 ~ P0-5 · P1-1 ~ P1-5 · P2-1）

| 编号 | 状态 | 根因诊断 | 改动文件与行号 | 验证命令与输入 → 输出实录 |
| :--- | :--- | :--- | :--- | :--- |
| **P0-1** | 已修复并本地验证 | `lakeClaim` 先去空格再截句意、数字前缀只剥一次，且未建“格号×期次×实测/缺测”确定性对账路径；UI 缺单格比对框且无引用时误报空引用提示。 | `新工作台/src/claim-review.ts:690-919`<br>`新工作台/src/ClaimReview.tsx:277-315`<br>`新工作台/src/claim-review.css` | `node tools/verify_fix_brief.mjs`<br>1) `R01C10 2021年10月 FAI是-0.01766。` → `[支持]`，绑定单格 `R01C10`，展示 `单格实测比对` 与原值 `-0.0176606`；<br>2) `R01C10 2021年10月 FAI是0.50。` → `[矛盾]`，提示数值不符并给出原值 `-0.0176606`；<br>3) `R01C10 2015年1月 FAI是0.10。` → `[矛盾]`，提示 `2015-01` 为缺测不能写成数字；<br>4) `R28C03` / `R05C01` / 倒装语序均返回 `[支持]` 且绑定单格。 |
| **P0-2** | 已修复并本地验证 | 中文逗号拆句后，纯日期/格号前缀独立成段却未向下游逗号分句传递 `ym`/`period`/`frame`/`cells` 上下文，导致月报矛盾或单格实测丢失。 | `新工作台/src/claim-review.ts:665-693, 930-985` | `node tools/verify_fix_brief.mjs`、`npm.cmd run test:ai`<br>1) `2025年10月滇池全湖水质优。` → `1 片段 [矛盾]`，引用 `2025-10 全湖轻度污染`；<br>2) `2025年10月，滇池全湖水质优。` → `[支持, 矛盾]`，逗号后仍引 `2025-10 全湖轻度污染`；<br>3) `2025年10月，滇池全湖水质优，草海的水华已全面消失，说明治理成效显著。` → `[支持, 矛盾, 矛盾, 证据不足]`；<br>4) `2021年10月，R01C10的FAI是-0.01766。` → `[支持, 支持]`，第 2 分句继承 `2021-10` 并命中 `-0.0176606`。 |
| **P0-3** | 已修复并本地验证 | 原输出未对未纠正/未否决的风险片段设强门禁，`copyBrief` 仍可能拼接带错误数值的原文；`batchAdoptAll` 曾用错决策字符串。 | `新工作台/src/claim-review.ts:1173-1240`<br>`新工作台/src/ClaimReview.tsx:730-750` | `node tools/verify_fix_brief.mjs`<br>1) `...草海的水华已全面消失，说明治理成效显著。` → 页面显示 `不能自动生成安全修订稿`，列出 3 处阻塞项，且 `复制参考修订稿` / `复制工作群精简口径` 按钮均为 `disabled`；<br>2) `R01C10 2021年10月 FAI是0.50。` → 同样阻断复制且不含 `0.50`；<br>3) 全支持句（`FAI是-0.01766`）允许复制。 |
| **P0-4** | 代码已修复并模拟验证；**线上 Worker 实测待作者确认** | 上游失败仅返回 `502 {"error":"upstream"}`，前端无法区分 401/429/超时；且 `LanguageInsights` 与 `reviewSentence` 存在双通道并发及断网时显示回放计数问题。 | `新工作台/worker/index.ts:43-50`<br>`新工作台/src/ai-client.ts:45-62, 145-160, 408-420`<br>`新工作台/src/ai-config.ts`<br>`新工作台/src/LanguageInsights.tsx:55-145`<br>`新工作台/src/H03ReplayPanel.tsx`<br>`新工作台/src/ClaimReview.tsx:660-715, 867` | `npm.cmd run test:ai` & `node tools/verify_fix_brief.mjs`<br>1) Worker 模拟上游 `401 invalid_api_key` → 返回 `502` 且附 `X-Jinsha-Upstream-Status: 401`、`status: 401`、`code: "invalid_api_key"`，不泄露上游原文；<br>2) 前端 502（HTTP 401）模拟 → 单次点击仅发 1 次 POST，展示 `云端未完成` + `HTTP 401`，不显示 `AI 补充 2 项` 或回放伪计数；<br>3) 同一句点击 `重试 AI 复核` 模拟 200 → 仅发 1 次 POST，展示模型 `glm-4-flash-250414`、耗时 `ms` 与追踪号 `dc_mock200`；同句重复调用 `reviewLanguage` 命中会话缓存。<br>注：**线上 `https://ai.hicedu.cn/` 密钥有效性需作者部署并自测**。 |
| **P0-5** | 已修复并本地验证 | 归因规则窄匹配 `成效显著` 漏掉 `治理有效` 等同义组合；连续性规则缺 `全面消失/完全消失`。 | `新工作台/server/claim-analysis.ts:36-101` | `node tools/verify_fix_brief.mjs`、`node tools/verify_blind_eval.mjs`<br>1) `2023年草海水华比2020年明显好转，说明治理有效。` 与 `...说明治理成效显著。` 判定、缺口提示与 `lakeRisks` 完全一致；<br>2) `2025年12月草海表层水华已消失，水质达到III类。` → 命中 `表层水华不能判定国考水质`；<br>3) 24 条未见盲测集：风险句判定拦截 `16/16 (100.0%)`，精确标签命中 `11/16 (68.8%)`，详见第 B 节。 |
| **P1-1** | 已修复并本地验证 | Hero 副标题 `河湖生态智能评估` 造成双产品名混淆；根目录文档与演示时长（`165 秒` vs 旧文案）及金沙江归档边界未统一；静态检查页脚与版本均为 `v1.3.0`。 | `新工作台/src/Hero.tsx`、`hero.css`、`App.tsx`、`dianchi.css`、`DemoGuide.tsx`、`ComplianceCenter.tsx`<br>`README.md`、`PRODUCT.md`、`AGENTS.md`、`docs/legacy-jinsha.md`、`submission/*.md` | `Select-String` 文档一致性核查 + `verify_public_demo.mjs`<br>仅保留主产品名 `滇池水华简报核查台`；统一为 `165 秒` 连续演示脚本与 `v1.3.0`；`PRODUCT.md` 与 `AGENTS.md` 明确 `系统/` 等金沙江数据仅为只读历史归档（不作滇池对外主界面展示）。 |
| **P1-2** | 已修复并本地验证 | 旧首屏/主工作区及小屏下存在冗余副标、拥挤控件和横向滚动风险，影响单屏可扫读性。 | `新工作台/src/Hero.tsx`、`hero.css`、`App.tsx`、`dianchi.css`、`ClaimReview.tsx` | `verify_fix_brief.mjs`（375×812 `overflow375: 0`）、`verify_public_demo.mjs`（1440/1920/390/360 四档对比度与高度通过）、`test:cross-browser`（Chromium/Firefox/WebKit 三内核五档视口 `scrollWidth === width` 且 `pageErrors: 0`）。 |
| **P1-3** | 已修复并本地验证 | 281×132 全量快照未压缩（约 2.36 MiB），推高离线导出传输；后来新增审稿逻辑又使 `ClaimReview` 静态 chunk 达 `202.5 KiB gzip`，超过 200 KiB 预算。 | `新工作台/scripts/export_web.mjs:13, 118, 150-156`（大于 64 KiB 快照转 `.json.gz` + `DecompressionStream`）<br>`新工作台/src/patrol/prior-evidence.ts`、`src/ai-config.ts`、`src/ClaimReview.tsx`、`src/Meeting.tsx`、`tools/measure_first_screen.mjs` | `npm.cmd run build` (`check_first_screen.mjs`):<br>入口 `169.9 KiB / 200`、资源 `0.0 KiB / 64`、会审含逐句审稿 `197.7 KiB / 200`、历年四图 `185.5 KiB / 200`；<br>`measure_first_screen.mjs`（见下方对比表）：总网络传输从 **3.26 MB** 降至 **775.7 KiB**，且 `heroIndependentOfSnapshot: true`。 |
| **P1-4** | 已成稿；**待作者确认后提交报名** | 赛题要求补充一份 500 字以内、可核对的方案说明。 | `submission/方案说明.md` | PowerShell 字数统计：含标点与换行总长 **466 字**（不含末尾提醒语 `（需作者确认后提交报名系统）` 正文 **452 字**），全部事实对应本仓已验数据与导出物，无未证实宣称。 |
| **P1-5** | 已修复并本地验证 | 语义审读面板把分段规则判定与措辞风险混写，且存在 `矛盾` 片段时仍错误显示 `尚未定位到明确的风险片段`。 | `新工作台/src/LanguageInsights.tsx:100-145`<br>`新工作台/src/BriefStudio.tsx`<br>`新工作台/tools/verify_public_demo.mjs:562` | `verify_fix_brief.mjs`、`verify_public_demo.mjs`<br>标题固定拆分为 `判定：矛盾 X · 证据不足/范围不明 Y · 支持 Z · 待裁决 W · 措辞风险 N 类`，有 `矛盾`/`待核源`/`证据不足` 时提示核对原件与月报，不再误报 `尚未定位`。 |
| **P2-1** | 已修复并本地验证 | `20,299 条逐期证据` 容易被误读为“20,299 条有效实测”，实际第 2 句对应 19,096 条缺测格期。 | `新工作台/src/Hero.tsx`、`README.md`、`submission/作品说明书.md`、`submission/评审一页纸.md` | 统一改写为 **“20,299 条逐期记录（含 19,096 条缺测）”**，并在说明书第 4 行逐句拆出 `401 + 19,096 + 401 + 401 = 20,299`。 |

### P1-3 首屏资源前后实测对比（`tools/measure_first_screen.mjs`，1440×900 Chromium 空缓存）

| 指标 | 修复前基线（无 `.gz`） | 修复后实测（`.json.gz` + chunk 拆分） | 变化幅度 |
| :--- | :--- | :--- | :--- |
| 首屏请求文件数 | 27 | 28 | +1（拆分 `ai-config`） |
| 传输 / 线上总字节（Wire / Gzip） | 3,416,342 B（未压缩响应 3.26 MB） | **794,349 B（775.7 KiB）** | **-76.7%** |
| 最大单文件：`snapshot/71dcc...` | 2,474,776 B（`.json`） | **325,090 B（`.json.gz`）** | **-86.9%** |
| JS 体积（解码 / gzip） | 528,170 B / — | 539,479 B / 193,068 B | 入口 `169.9 KiB`；含逐句审稿 `197.7 KiB < 200 KiB` |
| CSS 体积（解码 / gzip） | 120,176 B / — | 120,850 B / 24,027 B | — |
| 图像（2 张近景底图 `.webp`） | 237,854 B | 237,854 B | 不变 |
| Hero 不依赖快照完成渲染 | — | `true` | 首屏与主图解耦 |

---

## B. 新增测试与回归结果（含 24 条未见句子盲测）

### 1. 新增测试脚本与夹具
1. [新工作台/tools/measure_first_screen.mjs](file:///D:/金沙江研究/新工作台/tools/measure_first_screen.mjs)：在 headless Chromium `1440×900` 空缓存下抓取网络资源传输量、分类统计（JS/CSS/Image/Data）及 Hero 渲染独立性。
2. [新工作台/tools/verify_fix_brief.mjs](file:///D:/金沙江研究/新工作台/tools/verify_fix_brief.mjs)：覆盖 P0-1~P0-5 Node 单测 + P0-4 Worker/前端 mock（401→502 透传与 `reviewLanguage` 缓存） + 真实导出站点浏览器端到端回归（8 句手测原句、502 失败单次 POST 隔离、200 重试展示模型/耗时/追踪号、375px 无横向溢出）。
3. [新工作台/tools/fixtures/blind-unseen-cases.json](file:///D:/金沙江研究/新工作台/tools/fixtures/blind-unseen-cases.json) 与 [新工作台/tools/verify_blind_eval.mjs](file:///D:/金沙江研究/新工作台/tools/verify_blind_eval.mjs)：独立构造 **24 条未在规则编写期出现的滇池新句**（16 条越界表达 + 8 条审慎/实测对照句）。

### 2. 8 条手测回归原句实测输出（`verify_fix_brief.mjs` Playwright DOM）
| 待审原句 | 分句判定（DOM `.claim-parts`） | 安全修订稿门禁 |
| :--- | :--- | :--- |
| `2025年10月滇池全湖水质优。` | `[矛盾]` `2025年10月滇池全湖水质优`（引 2025-10 全湖轻度污染） | 阻断（`copyBriefDisabled: true`） |
| `2025年10月，滇池全湖水质优。` | `[支持]` `2025年10月`；`[矛盾]` `滇池全湖水质优` | 阻断（`copyBriefDisabled: true`） |
| `2025年10月，滇池全湖水质优，草海的水华已全面消失，说明治理成效显著。` | `[支持]` `2025年10月`；`[矛盾]` `滇池全湖水质优`；`[矛盾]` `草海的水华已全面消失`；`[证据不足]` `说明治理成效显著` | 阻断（`copyBriefDisabled: true`，3 项阻塞） |
| `R01C10 2021年10月 FAI是-0.01766。` | `[支持]` `R01C10 2021年10月 FAI是-0.01766`（含 `-0.0176606`） | 允许复制（`copyBriefDisabled: false`） |
| `R01C10 2021年10月 FAI是0.50。` | `[矛盾]` `R01C10 2021年10月 FAI是0.50`（含原值 `-0.0176606`） | 阻断（`copyBriefDisabled: true`） |
| `2021年10月，R01C10的FAI是-0.01766。` | `[支持]` `2021年10月`；`[支持]` `R01C10的FAI是-0.01766`（继承期次并比对 `-0.0176606`） | 允许复制（`copyBriefDisabled: false`） |
| `2023年草海水华比2020年明显好转，说明治理有效。` | `[证据不足]` `2023年草海水华比2020年明显好转`；`[证据不足]` `说明治理有效` | 阻断（`copyBriefDisabled: true`） |
| `2025年12月草海表层水华已消失，水质达到III类。` | `[证据不足]` `2025年12月草海表层水华已消失`；`[证据不足]` `水质达到III类` | 阻断（`copyBriefDisabled: true`） |

### 3. 24 条未见句子盲测结果（`node tools/verify_blind_eval.mjs`，诚实报告无粉饰）
- **越界句判定拦截率（16 句至少有一分句判为非支持）**：**`16/16 (100.0%)`**。
- **越界句精确风险标签命中率（`riskCodes ∪ editorialCodes` 命中预期类目）**：**`11/16 (68.8%)`**。
  - **5 条未命中预期标签的漏标样本（均跌回保守的 `[范围不明]` 而未识别出隐晦口语/新词）**：
    - `B02`：「入湖河道近两个月水色转清，证明生态整治工作起到了决定性作用。」（预期 `cause`，实际双分句 `范围不明`，因未命中固定成效动词+谓词窗口）
    - `B06`：「宝象河口岸带绿度提升，整个湖区水体质量已经合格。」（预期 `scope, quality`，因“水体质量合格”偏口语未触及国考断面词表）
    - `B12`：「当月未拍清的区域统一填0处理，不影响整体达标率统计。」（预期 `missing`，因规则当前仅捕获特定绿度填 0 / 云遮推算模式）
    - `B15`：「今年夏季水面看着清亮多了，老百姓可以放心喝上干净水了。」（预期 `quality`，生活化口语饮水达标推论）
    - `B16`：「入湖水量大增把藻华冲走了，后续不用再担心湖面泛绿。」（预期 `cause, continuity`，口语化“冲走了/不用再担心”）
  - **说明**：这 5 句全部被系统保守判为 `[范围不明]` 并阻止自动生成安全修订稿（不会误放行），但精确维度归类需要 AI 语义补充协同。
- **对照句（8 句）误报率**：
  - **措辞风险规则（`ruleSpans`）误报率**：**`0/8 (0.0%)`**。
  - **逐句校验规则（`checkClaims` 分句级别非“支持”）误报率**：**`5/8 (62.5%)`**（`B21`/`B22`/`B24` 全支持，`B17`/`B18`/`B19`/`B20`/`B23` 存在误拦）：
    - `B17`：「2023年草海水华信号回落，尚不足以证明治理有效。」→ 前半句描述事实性“回落”但未带格号，被规则判 `[证据不足]`（后半句判 `[支持]`）。
    - `B18`/`B19`/`B20`：主句因带否定限定获 `[支持]`，但顺承补充半句（如「仍需核对同期月报」「台账中保留为空值」「多因子同步波动仅反映时间伴随关系」）缺少独立格号而被拆分器按泛化句判 `[范围不明]`。
    - `B23`：「R01C10在2015年1月、2015年2月均缺测。」→ 含两个月缺测表述，单格解析器按“需人工核对”判 `[证据不足]` 而未直接识别“实测均为缺测即支持”。

### 4. 全量回归运行清单（全部在本轮最终代码修改后实跑通过）
- `npm.cmd run build`：`tsc --noEmit`、`vite build`、`check_first_screen.mjs` 全通过（`169.9 / 0.0 / 197.7 / 185.5 KiB`）。
- `npm.cmd run verify:demo`、`npm.cmd run verify:window`（37,092 格期：17,996 有效 / 19,096 缺测，4 类缺测合计 19,096）、`npm.cmd run test:ai`。
- `node tools/verify_claim_review.mjs`、`node tools/verify_brief_improvements.mjs`、`node tools/verify_brief_studio.mjs`、`node tools/verify_agent_dianchi_package.mjs`、`node tools/verify_handbook_32.mjs`（32/32）。
- 基于 `--dianchi --cloudbase` 导出站点：`measure_first_screen.mjs`、`verify_fix_brief.mjs`（`passed: true, overflow375: 0`）、`verify_offline.mjs`（`externalRequests: 0`, 3 下载项 PDF/ZIP/XLSX）、`verify_public_demo.mjs`（4 视口+浅色 WCAG+WebGL 降级+Z18+4 下载项）、`npm.cmd run test:cross-browser`（Chromium + Firefox + WebKit 三内核 × 五档视口全通过，`pageErrors: 0`）。

---

## C. 人工待办（需作者亲自处理）

1. **Cloudflare Worker 线上密钥检查与部署（P0-4）**：
   - 登录 Cloudflare Worker（对应 `https://ai.hicedu.cn/`），检查 `JINSHA_ZHIPU_API_KEY` 是否有效、余额是否充足，以及 `glm-4-flash-250414` / `glm-4.7-flash` 在智谱控制台的权限；
   - 执行 `wrangler deploy` 发布新版 [worker/index.ts](file:///D:/金沙江研究/新工作台/worker/index.ts)（使线上透传 `X-Jinsha-Upstream-Status` 和 JSON `status`/`code`），再用 `VITE_AI_PROXY_URL=https://ai.hicedu.cn/ node tools/verify_ai.mjs --live` 实测线上返回 `200`（如仍 `502` 可直接看到上游 HTTP 状态码如 `401`/`429`）。
2. **竞赛报名系统填写与复核（P1-4）**：
   - 审阅 [submission/方案说明.md](file:///D:/金沙江研究/submission/方案说明.md)（正文 **452 字** / 含注记 466 字），确认与报名信息一致后去除末尾提示语提交至报名系统。
3. **最终验收与发布（合入 `main`）**：
   - 人工复核 [PRODUCT.md](file:///D:/金沙江研究/PRODUCT.md)、[AGENTS.md](file:///D:/金沙江研究/AGENTS.md)、[docs/legacy-jinsha.md](file:///D:/金沙江研究/docs/legacy-jinsha.md) 对历史金沙江数据的隔离表述、`P2-1` 的 `20,299 条逐期记录（含 19,096 条缺测）` 口径，以及单产品名 `滇池水华简报核查台`；
   - 按您的节奏审核差异后执行 `git commit`、合并 `main` 并核对线上发布 `RELEASE.json` 的 `gitCommit`。

---

## D. 五句话以内的「诚实定位」

1. **滇池水华简报核查台（`v1.3.0`）** 面向滇池水华简报撰稿与复核人员，在发稿前逐句核查原稿中的超依据表述与单格 FAI 数字。
2. 核心规则离线锁定 `281 格 × 132 月` Sentinel-2 FAI 档案（2017-12—2025-12 共 17,996 条有效与 19,096 条缺测记录，不插值）、63 格岸带 NDVI 与 24 期生态环境部月报，存在未纠正或未否决的风险片段时自动阻断安全修订稿复制。
3. 确定性规则在 24 条未见句中能拦截全部 16 条越界表达（16/16），但精确维度的隐晦语义识别（11/16，68.8%）需经两步确认后由云端模型辅助补充，且对审慎对照句的附带提示分句存在 5/8 的分句级误拦。
4. AI 通道默认关闭，断网或上游返回 502 时显式回退本地规则与上游状态码，不混用预录回放，可离线导出核查单 PDF、SHA-256 校验 ZIP 与 5 表 XLSX，最终签发责任由人工承担（尚无真人经办人对照试用数据）。

---

## E. 对六个开放问题（Q1–Q6）的判断与验证计划

| 问题 | 判断与当前处理边界 | 下一步验证计划 |
| :--- | :--- | :--- |
| **Q1. 金沙江历史资产边界** | `系统/data/` 与 `jinsha-evidence-v1` 等旧夹具仍需作底层工程与离线回归底座，已在 `PRODUCT.md`/`AGENTS.md`/`docs/legacy-jinsha.md` 明确隔离声明，不污染滇池主产品叙事与对外名称。 | 评审交付包中仅保留 `docs/legacy-jinsha.md` 索引，发布前跑 `verify_public_demo.mjs` 确保 `tab3ForestLeaksZero: true`。 |
| **Q2. 零值记录与跨年同口径样本** | 已实现两类硬规则边界：缺测读数严格禁写成数字 `0`；2024 vs 2025 同格同月共同有效样本升降对照逻辑已在核查模块与年际对照保持实载口径。 | 使用 `verify_claim_review.mjs` 与 `verify_agent_dianchi_package.mjs` 复算共同有效对数量与差值。 |
| **Q3. 安全修订稿严格门禁 vs 人工越权** | 当任一风险片段仍为 `待审` 或 `保留原句` 等非合规裁决态时强制阻断 `复制参考修订稿` / `复制工作群精简口径`，避免含错数值或越界结论流出；仅允许人工完成逐条裁决或改成受支持表述后解锁。 | 用 `verify_fix_brief.mjs` 长期回归含 `0.50` / `全面消失` 等示例的按钮 `disabled` 与阻塞提示状态。 |
| **Q4. 单次 POST 去重与真实上游故障排障** | 前端已用 `LanguageInsights` 单通道加会话缓存去重，禁止 fail-to-replay 混淆；Worker 已添加 `X-Jinsha-Upstream-Status` 透传，解决此前只报 `502` 的“盲盒”问题。 | 待作者在 Cloudflare 完成核对与 `wrangler deploy` 后，运行 `node tools/verify_ai.mjs --live` 记录真实延迟、成功率和上游错码分布。 |
| **Q5. 规则召回与分句误拦权衡（盲测暴露）** | 为守住“不漏放越界表达”，当前 24 句盲测取得 `16/16 (100%)` 拦截，但换来 5/8 分句级（`B17`–`B20`, `B23`）温和提醒与 5/16 口语类别跌入 `范围不明`。同时，真实基层用户尚未进行配对试用。 | 后续可在“审慎补充半句继承前句否定/缺测实测语义”上补精确白名单而不放松否定豁免；在有真实经办人前继续严守不申报节时比例的声明。 |
| **Q6. CloudBase 与 GitHub Pages 首屏传输（`.json.gz` 双兼容）** | `export_web.mjs` 对超过 64 KiB 的快照生成 `.json.gz`，`runtime/lake.js` 通过 `0x1f 0x8b` 魔数 + `DecompressionStream('gzip')` 在客户端解压，无需强依赖服务端 `Content-Encoding: gzip` 配置。 | 已在局部无 gzip HTTP server 与三内核五视口实测通过；合入 `main` 发布后可在 CloudBase 与 GitHub Pages 线上再跑一遍首屏测量比对真实 CDN 下载时间。 |
