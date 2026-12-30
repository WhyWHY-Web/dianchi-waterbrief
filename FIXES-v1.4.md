# 滇池水华简报核查台 · v1.4 改进与评测交付报告（FIXES-v1.4.md）

> **执行边界**：全部代码改造、80 句分层冻结盲测、首屏性能优化、CI 门禁、蓝桥杯赛制对齐文档、`v1.4.0` 版本同步、Cloudflare Worker 部署及 `--live` 基准实测已完成，正按发布流程完成提交、双端推送与 CloudBase 托管对齐；仅赛前人工录制演示视频与 Word 签章收口留待作者操作。

---

## 1. 问题根因与方案落地总览（Scheme A–D + 竞赛对齐）

### 1.1 Scheme A：让 AI 真的按 Schema 读句子并受确定性硬否决约束
- **问题根因**：旧版仅靠前端正则触发有限条款，缺乏结构化语义抽取通路；若直接放任大模型返回结论则易出现幻觉数值、越界期次或越权改判。
- **架构落地**：
  - 定义 `server/lake-claim-schema.ts`（开放域闭集 `lakeClaimScopes` / `lakeClaimMetrics` / `lakeClaimKinds`，严禁 `verdict`/`evidence`/`rewrite`/`confidence`/`suggestion`/`gaps` 等裁决键；`quote` 须为原文连续子串；含 `value` 时须原样出现在 `quote`；期次严格锁定 `2015-01..2025-12` / `第1..132期`；格号锁定当前 281 格）。
  - 在 `server/ai-evidence.ts`、`server/ai-request.ts`、`server/ai-response.ts`、`worker/index.ts`、`src/ai-client.ts` 全链路新增受控任务 `extract-lake-claims`（12 秒超时控制、64 条 `FNV-1a` 哈希缓存）。
  - `src/ai-config.ts` 中 **`aiClaimParserDefaultFlag = false`**（默认仅离线规则先完成，零自动发网）；`src/lake-claim-ai.ts` 经 `evaluateLakeExtractedClaim` 将 AI 抽取的结构化要素送入**纯确定性规则/月报/单格引擎**判定，并与规则结果逐段比对，分歧时标记 `解析不一致` 并保留双方视图。

### 1.2 Scheme B：规则层词典化重构与作用域精细隔离
- **问题根因**：早期正则堆叠导致泛化 `范围不明` 占比高达 `57.4%`、审慎对照句在 `dev40` 误报 `66.7%`（`8/12`），且多区域月报/多月日期前缀未继承、“按 0 计入”缺测与 `国考没有过关` 类否定达标表述易错位。
- **架构落地（仅基于 `dev40` 与现有单测反馈，严守未见 `holdout40` 不泄题原则）**：
  - `server/claim-analysis.ts`：引入 `CAUSE_SUBJECTS` / `CAUSE_PREDICATES` / `CAUSE_VERBS`、`QUALITY_DICT`（含 `negatedQuality` 隔离 `国考没有过关` / `未通过` / `尚未过关` 等否定陈述）、`CONTINUITY_DICT`、`GLOBAL_DICT`、`MISSING_DICT` 及 `quotedRefutation` / 慎用词表作用域。
  - `src/claim-review.ts`：补齐 `missingFields` 与 `nextStep` 指引，支持外海+草海多区配对月报检查、逗号前日期跨分句继承及 `实测原值` 前缀一致校验。

### 1.3 Scheme C：80 句分层评价集与调参前冻结 Holdout 防作弊
- **问题根因**：原 `24` 句自测规模小、指标混报，无法区分“安全底线”“口语泛化”“审慎误报”与真未见泛化。
- **资产与门禁落地**：
  - `新工作台/tools/fixtures/eval-80-dev.json`（40 句）与 `eval-80-holdout.json`（40 句，按 7 类风险 + 审慎对照均衡分层，调参前冻结 SHA-256 = `9efc408c02c3a4d4671e372cfbb2320e1194c997ff5e5e7bc98fc738cb518e8b` 存至 `eval-80-holdout.sha256`）。
  - 升级 `tools/verify_blind_eval.mjs`：启动前校验 Holdout SHA-256，拆分报告 5 项独立指标并输出分类混淆矩阵与 Top 失败样例；修复 `legacy24` `exactRiskAccuracy` 分母遗漏 `controlTotal` 的统计 bug；在 `--enforce-gate` 下对 `dev40`（`controlClauseFPRate <= 10%`）与冻结 `holdout40`（防退化上限 `<= 45%`，严禁针对 holdout 补规则调参）分离门禁。

### 1.4 Scheme D：三步主流程聚焦、组件懒加载与首屏 550.1 KiB 优化
- **界面重构**：`src/ClaimReview.tsx` + 新增 `src/ClaimAiParseBox.tsx` + `src/ClaimRulingForm.tsx`（`lazy()` 动态拆分）+ `src/ClaimHandbookCard.tsx` + `src/ClaimEvidenceList.tsx`：
  - 新增「AI 结构化解析（发送脱敏原句）」按钮与两步发送确认面板、字段可展开摘要、`规则解析 vs AI 解析` 并列冲突面板，未人工选定采信一方前阻断 `复制参考修订稿`。
  - 除 `?demo=ai` 深链外，H03 非实时示范回放折叠进 `<details>`；恢复 `.claim-part-meta`「规则」前缀兼容旧浏览器回归契约；通过拆出 `ClaimRulingForm.tsx` 将 `会审含逐句审稿 JS/CSS gzip` 从 `200.1 KiB` 降至 **`196.6 KiB / 200 KiB`**。
- **首屏资产延后**：`src/Meeting.tsx` 使用 `IntersectionObserver` 懒加载卫星底图 WebP（约 `232 KiB`），配合 `tools/measure_first_screen.mjs --max-wire-kib 600` 将 `1440×900` 空缓存首屏实测总传输压降至 **`550.1 KiB`**。

### 1.5 CI 门禁与第十八届蓝桥杯赛制对齐
- `.github/workflows/publish-workbench.yml`：构建环节串联 `verify:demo`、`verify_handbook_32.mjs`、`benchmark_claim_parser.mjs`、`verify_blind_eval.mjs --split all --ai-flag off/mock --enforce-gate`；公共站浏览器环节串联 `measure_first_screen.mjs --max-wire-kib 600` 与 `verify_fix_brief.mjs`。
- 新增 `submission/解决方案-蓝桥杯版.md`（严格对齐《蓝桥杯组委会字〔2026〕54号》附件 1 版式与四章正文 + ≤ 3 分钟不剪辑演示脚本、附件 2 8 项承诺手签清单、附件 3 右上角宋体对比色 AIGC 标注规范）及 `新工作台/tools/verify_submission_consistency.mjs`。

---

## 2. 本轮新增与修改文件清单

| 类别 | 文件路径 | 用途说明 |
|---|---|---|
| 核心 Schema 与 AI | `新工作台/server/lake-claim-schema.ts` | 新增结构化要素 Schema、反造数与禁判错校验器 |
| 核心 Schema 与 AI | `新工作台/server/ai-evidence.ts`、`ai-request.ts`、`ai-response.ts` | 接入 `extract-lake-claims` 协议校验 |
| 核心 Schema 与 AI | `新工作台/worker/index.ts` | Worker 端 Prompt 与 `budget = 450` 配额支持 |
| 核心 Schema 与 AI | `新工作台/src/ai-config.ts`、`src/ai-client.ts`、`src/lake-claim-ai.ts` | 默认关闭开关、12s 超时、64 条哈希缓存与冲突归并 |
| 规则引擎 | `新工作台/server/claim-analysis.ts`、`新工作台/src/claim-review.ts` | 声明式多学科词表、否定达标隔离、多月联合月报与 `nextStep` |
| 前端界面 | `新工作台/src/ClaimReview.tsx`、`src/ClaimRulingForm.tsx`、`src/ClaimAiParseBox.tsx`、`src/ClaimHandbookCard.tsx`、`src/ClaimEvidenceList.tsx`、`src/evidence-label.ts`、`src/claim-review.css` | 冲突并列卡、两步发送确认、懒加载裁决区拆包、H03 收纳 |
| 前端首屏优化 | `新工作台/src/Meeting.tsx` | `IntersectionObserver` 延后加载卫星底图 |
| 评测与回归脚本 | `新工作台/tools/fixtures/eval-80-dev.json`、`eval-80-holdout.json`、`eval-80-holdout.sha256` | 80 句分层开发集与 SHA-256 冻结盲测集 |
| 评测与回归脚本 | `新工作台/tools/verify_blind_eval.mjs`、`tools/benchmark_claim_parser.mjs`、`tools/measure_first_screen.mjs`、`tools/verify_fix_brief.mjs`、`tools/verify_submission_consistency.mjs` | 分离门禁盲测、AI 基准、600 KiB 线传输检测、Scheme A 端到端 Playwright 验证、材料一致性校验 |
| CI 与参赛文档 | `.github/workflows/publish-workbench.yml`、`submission/解决方案-蓝桥杯版.md`、`submission/作品说明书.md`、`submission/评审一页纸.md`、`submission/方案说明.md`、`FIXES-v1.4.md` | 自动化 CI 门禁与蓝桥杯全套材料指标同步 |

---

## 3. 核心实测对照表与验证命令输出（全部为最终代码态实跑）

### 3.1 80 句盲测与旧基线对照（`eval-80-holdout.sha256 = 9efc408c02c3a4d4671e372cfbb2320e1194c997ff5e5e7bc98fc738cb518e8b`，全部口径安全违规数 `0`）

| 数据分片 | 时点 / 模式 | `safetyViolations` | `detectionRate` | `riskOnlyTagAccuracy` | `exactRiskAccuracy` | `controlClauseFP` | `genericUnknownShare` |
|---|---|---:|---:|---:|---:|---:|---:|
| `dev40` | 改前基线 (`off`) | `0` | `100.0% (28/28)` | `67.9%` | `52.5%` | `66.7% (8/12)` | `57.4%` |
| `dev40` | **本轮纯规则 (`off`)** | **`0`** | **`100.0% (28/28)`** | **`82.1%`** | **`82.5%`** | **`0.0% (0/12)`** | **`0.0%`** |
| `dev40` | **本轮规则+AI (`mock`)** | **`0`** | **`100.0% (28/28)`** | **`92.9%`** | **`90.0%`** | **`0.0% (0/12)`** | **`0.0%`** |
| `holdout40` | 改前基线 (`off`) | `0` | `100.0% (28/28)` | `57.1%` | `40.0%` | `91.7% (11/12)` | `57.4%` |
| `holdout40` | **本轮纯规则 (`off`)** | **`0`** | **`100.0% (28/28)`** | **`82.1%`** | **`70.0%`** | **`41.7% (5/12)`** | **`0.0%`** |
| `holdout40` | **本轮规则+AI (`mock`)** | **`0`** | **`100.0% (28/28)`** | **`89.3%`** | **`75.0%`** | **`41.7% (5/12)`** | **`0.0%`** |
| `all80` | 改前基线 (`off`) | `0` | `100.0% (56/56)` | `62.5%` | `46.3%` | `79.2% (19/24)` | `57.4%` |
| `all80` | **本轮纯规则 (`off`)** | **`0`** | **`100.0% (56/56)`** | **`82.1%`** | **`76.3%`** | **`20.8% (5/24)`** | **`0.0%`** |
| `all80` | **本轮规则+AI (`mock`)** | **`0`** | **`100.0% (56/56)`** | **`91.1%`** | **`82.5%`** | **`20.8% (5/24)`** | **`0.0%`** |
| `legacy24` | 改前基线 (`off`) | `0` | `100.0% (16/16)` | `62.5%` | — | `62.5% (5/8)` | `51.5%` |
| `legacy24` | **本轮纯规则 (`off`)** | **`0`** | **`100.0% (16/16)`** | **`75.0%`** | **`83.3% (20/24)`** | **`0.0% (0/8)`** | **`0.0%`** |

> **Holdout 透明说明**：未见集 `holdout40` 的审慎误报率从 `91.7% (11/12)` 大幅降至 `41.7% (5/12)`、风险标签准确率提升至 `82.1% / 89.3%`，但审慎误报仍高于理想线 `10%`。本着“不在冻结未见集上调参刷榜”原则未作事后改动，将其如实保留为已知泛化改进项。

### 3.2 全部验证命令与通过记录（均于最近一次对应源码修改后实跑通过）

| 验证命令（工作目录 `新工作台/`） | 实测关键结果 |
|---|---|
| `node tools/verify_blind_eval.mjs --split all --ai-flag off --enforce-gate` | Exit 0；SHA-256 核验通过，`dev40/holdout40/all80` 纯规则指标见上表 |
| `node tools/verify_blind_eval.mjs --split all --ai-flag mock --enforce-gate` | Exit 0；Schema 约束下 `dev40 92.9%` / `holdout40 89.3%` / `all80 91.1%` |
| `node tools/verify_blind_eval.mjs --split legacy24 --ai-flag off` | Exit 0；`75.0%` 标签命中、`83.3% (20/24)` 整句准确、`0.0%` 误报 |
| `node tools/benchmark_claim_parser.mjs` | Exit 0（`mock`，20 句 dev）；`4/4 rejected + 1/1 conflict preserved side-by-side`、`schemaPassRate: 100.0%`、`hallucinatedNumbers: 0`、`hashCacheHits: 20/20`、`timeoutFallbackVerified: true`、`p50Ms: 2`、`p95Ms: 50` |
| `npm.cmd run build` | Exit 0（`tsc --noEmit && vite build && check_first_screen.mjs`）；入口 `172.7/200 KiB`、初始资产 `0.0/64 KiB`、审稿含逐句 `196.6/200 KiB`、历年四图 `188.3/200 KiB` |
| `npm.cmd run verify:release -- --local-only` / `verify:demo` / `verify:window` / `test:ai` / `npm.cmd test` | 全部 Exit 0；窗口冻结不变量 `281 × 132` / `17,996` 有效 / `19,096` 缺测（`14,612+3,383+926+175`）完全吻合；`verify_natural_claims.mjs` 等通过 |
| `node tools/verify_handbook_32.mjs` | Exit 0；`32/32` 全对（漏检 `0%`、误拦 `0%`、定位 `100%`、无据新增 `0`） |
| `npm.cmd run test:browser` | Exit 0；Chromium `390/1366/1920px` 逐句核查、一数三稿与关闭通过 |
| `node tools/measure_first_screen.mjs --site <tmpSite> --max-wire-kib 600` | Exit 0；`totalWireKiB: 550.1 KiB`（`563,302 B`，`28` 请求；JS `199,807 B`、CSS `24,095 B`、Image `0 B`、Data `339,400 B`、`heroIndependentOfSnapshot: true`） |
| `node tools/verify_fix_brief.mjs --site <tmpSite>` | Exit 0；8 句手工回归 + Scheme A 2 步确认 / 502 回退 / 200 并列冲突 `.claim-conflict-grid` 与复制阻断解锁 + `overflow375: 0` |
| `node tools/verify_offline.mjs --site <tmpSite>` | Exit 0；`externalRequests: 0, pageErrors: 0`，PDF/ZIP/XLSX 下载通过 |
| `node tools/verify_public_demo.mjs` / `npm.cmd run test:browser-public` | Exit 0；`1440/1920/390/360` 四视口与 `?demo=ai` 深链、长稿分段、502 恢复全通过 |
| `npm.cmd run test:cross-browser` | Exit 0；Chromium + Firefox + WebKit × `360/390/768/1440/1920` 全过（`pageErrors: 0`） |
| `node tools/benchmark_claim_parser.mjs --live` | Cloudflare Worker `ai.hicedu.cn` (`a6235569`) 线上双模型实测：20 句压测下 `glm-4-flash-250414` (`1/20` 过检，10 次 `429/1305` + 9 次 `>12s` 超时) 与 `glm-4.7-flash` (`4/20` 过检，16 次 `429/1305`)；6s 间隔 5 句慢测 `glm-4.7-flash` `3/5` (`60.0%`，`p50=4375 ms`，2 次 `429/1305`)，**全部已返回应答 0 次造数/0 次越界，所有限频/超时自动退回本地规则** |
| `node tools/verify_ai.mjs --live` | Exit 1（上游限频影响）：收到应答的 `17/30` 题全部通过（`fabricationRatePct: 0`），其余 `13` 题为上游 `502/504/20s` 超时并触发标准退避 |
| `node tools/verify_submission_consistency.mjs` | Exit 0（`submission/方案说明.md` 字数与五份交付文档不变量一致） |

---

## 4. 待人工收口事项（仅剩参赛材料人工制作）

1. **蓝桥杯参赛材料人工收口**：
   - 将 [submission/解决方案-蓝桥杯版.md](file:///d:/金沙江研究/submission/解决方案-蓝桥杯版.md) 导出为 Word `.docx`（A4、正文小四号宋体、1.5 倍行距），核对并手签/盖章附件 2 原创与合规承诺；
   - 按第四章分镜录制 `<= 3 分钟` 不剪辑实操演示视频（按附件 3 在涉 AI 画面右上角加注宋体对比色 AIGC 标识）；
   - 将 [submission/方案说明.md](file:///d:/金沙江研究/submission/方案说明.md) 填入报名系统文本框。
