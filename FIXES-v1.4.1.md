# 滇池水华简报核查台 v1.4.1 修复与实测报告（FIXES-v1.4.1）

针对独立复测提出的 **5 项工程与评测缺口（`P0-1`、`P0-2`、`P1-1`、`P1-2`、`P1-3`）** 完成根因排查、代码修复、盲测验证与双站线上实测，全部保留 `package.json` / `src/version.ts` 于 `v1.4.0` 且不改写 `submission/` 赛事提交文档。

---

## 一、P0-1：AI 结构化解析在线稳定性与限流退避（`429/1305` vs 超时区分、原地一键重试）

### 根因
1. **模型选择与上游限流**：实测 `glm-4.7-flash` 在 `https://ai.hicedu.cn/` + 智谱免费通道下即使串行间隔 `6.5s` 仍触发 **9/10 上游 `HTTP 429 · 错误码 1305`**；而 `glm-4-flash-250414` 在同代理 `3.0s`、`6.5s` 间隔下 **0 次触发 `429`**。
2. **诱导示例与日期校验**：原 `extractLakePrompt` 给出具象样例 `"scope":"caohai","period":"2025-12"`，导致模型在无日期句子（如 `D08` “近期”）编造 `"2025-12"` 与错误 `scope`；对只含年份/跨年区间的句子（如 `2024年`、`2022年至2024年`）缺乏清晰 `null` 归一化规则，触发代理 `422 validation`。
3. **前端重试体验**：解析失败后缺少保留 `lastConfirmedDraft` 的原地重试按钮，且错误提示未显式区分 `429/1305` 与超时。

### 修改文件
- `新工作台/src/ai-config.ts`：`claimParserModel` 设为 `services[1]`（`glm-4-flash-250414`），`claimParserTimeoutMs = 18_000`。
- `新工作台/server/ai-evidence.ts`：`claimParserTimeoutMs = 18_000`。
- `新工作台/worker/index.ts`：更新 `extractLakePrompt` 为中性占位并禁用日期编造；仅针对 `extract-lake-claims` 首次遇上游 `429` 时执行单次 `2500ms` 串行受控重试（保持 `assistant-answer` 与 `review-sentence` 的 `502 不重试` 契约）。
- `新工作台/server/lake-claim-schema.ts`：`inspectLakeExtractedClaims` 增加 `period_not_in_sentence` 与 `cell_not_in_sentence` 校验（保留 `period_out_of_range` / `cell_out_of_range` 先检）。
- `新工作台/server/ai-response.ts`：`normalizeOutput` 对句中无具体年月的“单一年份 / 跨年区间 / 近期类猜测”统一归 `null`（绝不放行越界年份如 `2014-01`），`outputProblem` 输出具体 schema 拒因协助 Worker 第 2 轮纠偏。
- `新工作台/src/ai-client.ts` & `新工作台/src/lake-claim-ai.ts`：`extractLakeClaimsRaw` 增加默认 `minGapMs = 5500` 客户端串行队列、`classifyFailure` 显式识别 `429/1305 -> 'rate_limit'` 并透传 `traceId`；`extractAndMergeLakeClaims` 返回 `claims` 并允许压测传 `minGapMs = 0`（改由外部 `--delay-ms` 控制）。
- `新工作台/src/ClaimReview.tsx`：记录 `lastConfirmedDraft`，失败态明确区分 `上游限频 HTTP 429 · 错误码 1305` 与 `请求超时（超过 18 秒）`，并提供原地 **「一键重试 AI 解析」** 按钮复用已确认稿直接重发（不重复弹窗、不展示失败回放假计数）。

### 实测对照（`https://ai.hicedu.cn/` · `--limit 10 --delay-ms 6500`）
| 对比项 | `glm-4.7-flash`（修复前配置） | `glm-4-flash-250414`（修复后默认） |
|---|---:|---:|
| 请求总数 | 10 | 10 |
| Live 成功率（`liveSuccessRate`） | **10.0%（1/10）** | **90.0%（9/10）** |
| 上游 `429 / 1305` 失败数 | **9 / 10**（`httpStatus: 502`） | **0 / 10** |
| `422 validation` 失败数 | 0 / 10 | 1 / 10（`D01`） |
| 造数 / 编造日期数 | 1 处（`D08` 编造 `caohai` + `2025-12`） | **0 处** |
| 延迟 `P50 / P95` | `4473 ms / 17637 ms` | `5286 ms / 9864 ms` |

---

## 二、P0-2：Mock 与 Live 口径彻底拆分 + Live 样本逐条人工审计

### 根因
此前 `benchmark_claim_parser.mjs` 与 `verify_blind_eval.mjs` 在 Mock 分支输出 bare `schemaPassRate` / `exactRiskAccuracy`，易被误读为真实大模型能力；且缺少落盘保存真实成功+失败样本与人工审计字段。

### 修改文件
- `新工作台/tools/benchmark_claim_parser.mjs`：
  - Mock 分支显式输出 `isMockFixture: true` 与 `mockSchemaPassRate`（移除 bare `schemaPassRate`）。
  - Live 分支新增 `--models`、`--out`，无论成功或失败均逐条落盘完整 JSON（含 `id`、`timestamp`、`traceId`、`elapsedMs`、`httpStatus`、`upstreamStatus`、`upstreamCode`、`claims`、`overlays`、`conflictsCount`、`hallucinatedNumbers`、`humanAudit`）。
- `新工作台/tools/verify_blind_eval.mjs`：严格区分 `ruleExactAccuracy`/`ruleRiskTagAccuracy` 与 `mockExactAccuracy`/`mockRiskTagAccuracy`，并附带 `isMockFixture`。
- `新工作台/tools/fixtures/live-claim-eval-v1.4.1.json`：实测落盘档案（见下）。

### 真实 Live 审计摘要（`glm-4-flash-250414` · `tools/fixtures/live-claim-eval-v1.4.1.json`）
- **实测命令**：`VITE_AI_PROXY_URL=https://ai.hicedu.cn/ node tools/benchmark_claim_parser.mjs --live --limit 10 --delay-ms 6500 --models glm-4-flash-250414 --out tools/fixtures/live-claim-eval-v1.4.1.json`
- **成功记录样本（9 条，完整字段见 JSON）**：
  - `D02`（`traceId: dc_cc57dfcfc1c3`, `5033ms`, HTTP 200）：双段准确识别后半句 `causal_attribution`，跨年区间保持 `period: null` —— 人工判 **`accurate`**。
  - `D07`（`traceId: dc_b4bbce201641`, `5962ms`, HTTP 200）：拆分岸带 `NDVI` 与全流域 `causal_attribution`，保留规则(`scope`)与 AI(`cause`) 并列冲突 —— 人工判 **`accurate`**。
  - `D03` / `D04` / `D05` / `D06` / `D08` / `D09` / `D10`（均 HTTP 200，`3593–9864ms`，0 造数、0 日期编造）：均通过强 schema 与格/值约束，但对隐晦因果/全湖外推倾向保守落入 `factual_observation`（`D09`/`D10` 与规则产生 `解析不一致` 并列展示） —— 人工判 **`partial`（7 条）**；`wrong` = **0 条**。
- **失败记录原样保留（1 条）**：
  - `D01`（`2024年外海北岸藻情较上年减弱，表明控源截污措施已经见效。`, `traceId: dc_c62ed398d50b`, `5352ms`, HTTP 422 `validation`, `"改写或引用未通过证据校验"`）。
- **人工审计结论**：`liveSuccessRate = 90.0% (9/10)`、`hallucinatedValuesOrPeriods = 0`、`liveAuditStrictAccuracy = 22.2% (2/9)`、无幻觉零越界 `100.0% (9/9)`；小模型在隐晦语义边界下存在 `7/9` 漏标，实证说明 **本地确定性规则必须作为一票兜底主判，AI 仅作实验性并列复核**。
- **Offline Mock Benchmark**（`node tools/benchmark_claim_parser.mjs`）：`mode: "mock"`, `isMockFixture: true`, `mockSchemaPassRate: "100.0%"`, `hardConstraintChecks: "4/4 rejected + 1/1 conflict preserved side-by-side"`, `hashCacheHits: "20/20"`, `timeoutFallbackVerified: true`, `p50Ms: 1ms`, `p95Ms: 45ms`。

---

## 三、P1-1：收口为单一 AI 入口（移除旧「AI 语义复核」按钮）

### 根因
界面此前同时存在旧 `AI 语义复核（智谱 GLM）` 按钮与新 `AI 结构化解析（实验性）` 入口，造成用户困惑且 `?demo=ai` / Hero / Footer / DemoGuide 口径不一致。

### 修改文件
- `新工作台/src/ClaimReview.tsx`：移除旧 `AI 语义复核（智谱 GLM）` 按钮与入口，向 `LanguageInsights` 传 `allow={false}`；保留单一主键 `AI 结构化解析（实验性）`，`?demo=ai` 统一打开 `ClaimAiConfirm`。
- `新工作台/src/Hero.tsx`、`新工作台/src/App.tsx`、`新工作台/src/DemoGuide.tsx`、`新工作台/src/H03ReplayPanel.tsx`、`新工作台/src/ClaimAiParseBox.tsx`：全链路文案收口为 `AI 结构化解析（实验性）`。
- `新工作台/tools/verify_fix_brief.mjs`、`新工作台/tools/verify_public_demo.mjs`：显式断言界面中 `AI 语义复核` 按钮数量 `=== 0`。

---

## 四、P1-2：审慎对照句误报归因修复 + 全新冻结盲测集 `holdout2`

### 根因
此前在未加否定/边界护栏前，对含“严禁按0销号 / 禁止插值 / 仍需跟踪 / 尚不足以证明”等审慎表述的对照句产生高频误报（`holdout1` 曾达 `41.7%`）；仅看 `holdout1` 无法排除对历史盲测拟合的风险。

### 修改文件与原理化规则改动（零特判 Holdout）
- 新增冻结集：先建全新分层 40 句 `新工作台/tools/fixtures/eval-80-holdout2.json` 并先冻结校验码于 `新工作台/tools/fixtures/eval-80-holdout2.sha256`（`86c2e810f171f9a7be2d81b43d59555680e90699a8ae848bd136458ee57ef61f`），**全程不针对 `holdout2` 调参或改题**。
- `新工作台/server/claim-analysis.ts`：统一抽象 `cautiousPivot` / `cautiousDisclaimer`（覆盖“禁止/严禁/切忌…销号/插值”“应保留空值”“暂不单独判定”“仍需…跟踪”“缺阈值标定”及否定前瞻 `不可(?!逆)`），重构 `clauseRiskFlags` 与多句 `lakeCaution` 共享判定。
- `新工作台/src/claim-review.ts`：调整判定顺序，先判单格数值、MEE 月报实据与缺测填零矛盾再分支处理 `caution`；修复 `D10` MEE 句式正则 `均已达到?` 与 `/起|至|到/` 误阻断同句年月继承。
- `新工作台/src/brief-language.ts`：同步补充通用审慎否定词界定（`应保留|禁止|严禁|切忌|暂不|需限定`）。
- `新工作台/tools/verify_blind_eval.mjs`：同时校验 `dev40`、`holdout1_historical`、全新 `holdout2` 与 `all120` 门禁（`safetyViolations === 0`、`detectionRate >= 95%`、`controlClauseFPRate <= 10%`）。

### 全数据集盲测前后对比（实运行命令输出）
`holdout2` 修改前基线（同态脚本在规则改动前运行）：
- `detectionRate`: `100.0% (28/28)`，`safetyViolations`: `0`，`ruleExactAccuracy`: **`52.5%`**，`ruleRiskTagAccuracy`: **`60.7%`**，`controlClauseFP`: **`6/12 (50.0%)`**，`controlEditorialFP`: **`2`**

修改后门禁回归结果（`node tools/verify_blind_eval.mjs --split all --ai-flag off / mock --enforce-gate`）：
| 数据分片 | AI 标志 | `safetyViolations` | 风险检出率 | 严格精准率 | 标签准确率 | 对照误报率 (`controlClauseFP`) | 社论误报 | 泛化 `unknown` 占比 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `dev40` | `off`（纯规则） | 0 | 100.0% (28/28) | 87.5% | 89.3% | **0.0% (0/12)** | 0 | 0.0% |
| `dev40` | `mock`（`isMockFixture`） | 0 | 100.0% (28/28) | 90.0% | 92.9% | **0.0% (0/12)** | 0 | 0.0% |
| `holdout1_historical` | `off`（纯规则） | 0 | 100.0% (28/28) | 85.0% | 85.7% | **0.0% (0/12)** | 0 | 0.0% |
| `holdout1_historical` | `mock`（`isMockFixture`） | 0 | 100.0% (28/28) | 87.5% | 89.3% | **0.0% (0/12)** | 0 | 0.0% |
| `holdout2`（全新冻结盲测） | `off`（纯规则） | 0 | **100.0% (28/28)** | **67.5%**（+15.0pp） | **64.3%**（+3.6pp） | **8.3% (1/12)**（-41.7pp） | **0**（-2） | 0.0% |
| `holdout2`（全新冻结盲测） | `mock`（`isMockFixture`） | 0 | 100.0% (28/28) | 72.5% | 71.4% | 8.3% (1/12) | 0 | 0.0% |
| `all120` | `off` / `mock` | 0 | 100.0% (84/84) | 80.0% / 83.3% | 79.8% / 84.5% | **2.8% (1/36)** | 0 | 0.0% |

---

## 五、P1-3：CloudBase COS Gzip 脚本、首屏拆包优化与双站实测对比

### 根因与平台边界
1. 原 `tcb hosting deploy` 上传 COS 时不附带 `Content-Encoding: gzip` 与长效缓存头。
2. 新建 [deploy_cloudbase_gzip.mjs](新工作台/scripts/deploy_cloudbase_gzip.mjs) 后，已实测向 COS 写入 112 个带 `Content-Encoding: gzip` 与 `Cache-Control: public, max-age=31536000, immutable` 的文本对象（`Cache-Control` 已在线上响应头复现）；但体验版默认域名 `*.tcloudbaseapp.com`（`DomainType: "gateway"`, `server: tcbgw`）在代理 `Tencent-COS` 时会流式解压并抹除 `content-encoding`，改为 `transfer-encoding: chunked` 明文输出。
3. 遵循任务书原则“如果平台不让改，就明确写清 Pages / gzip 环境并继续拆首屏 JS，别让文档替部署背锅”，除在 COS 端落地 gzip 上传与缓存外，进一步将 [LanguageInsights.tsx](新工作台/src/LanguageInsights.tsx) 中 `ai-client.ts` 改为交互触发时按需动态导入，并保持 `.json.gz` 阈值 `> 65536 B` 以守住首屏 `CLS < 0.05`。

### 修改文件
- `新工作台/scripts/deploy_cloudbase_gzip.mjs`（新增）：读取 `tcb hosting detail` 与 `tcb secrets get --json` 临时 STS 凭证，使用 COS v5 HMAC-SHA1 签名（`PUT`），为 `.js/.mjs/.css/.html/.json/.svg` 显式写入 `Content-Encoding: gzip` 与 `Cache-Control`，保持 `.gz/.webp/.png/.tif` 原样不二次压缩，并将 `RELEASE.json` 与 `index.html` 置于最后上传。
- `新工作台/src/LanguageInsights.tsx`：改为从 `ai-config.ts` 导入类型与错误类，并在用户实际请求云端审读时动态 `import('./ai-client.ts')`，减少首屏未解压 JS 约 `12 KiB`。
- `新工作台/tools/measure_first_screen.mjs`：新增 `--url <https://...>` 模式，按真实响应头检查未压缩文本资产（`uncompressedTextAssets`）及 `transferSize` 线上传输总量。

### 首屏计量（1440×900 空缓存 · 代码提交 `cf1ec0e8` 双站实测）
| 测试环境 | 资源数 | 编码总大小 | 实际线上传输 | `content-encoding` 状态 | 门禁与备注 |
|---|---:|---:|---:|---|---|
| 本地导出静态包（`measure_first_screen.mjs --site`） | 28 | `1,046,130 B` | **`559,695 B` (`546.6 KiB`)** | Gzip 预算模拟 | **PASS（≤ 600 KiB）**；`heroIndependentOfSnapshot: true` |
| **GitHub Pages（`whywhy-web.github.io/dianchi-waterbrief/`）** | 28 | `559,891 B` | **`568,291 B` (`555.0 KiB`)** | JS/CSS/JSON 均为 `gzip` | **PASS（≤ 600 KiB）**；`js: 201,404 B / css: 25,784 B / data: 341,103 B` |
| **CloudBase 体验版默认域名（`*.tcloudbaseapp.com`）** | 28 | `1,046,130 B` | **`1,054,530 B` (`1,029.8 KiB`)** | COS 已存 `gzip` 112 份（省 `3.99 MB`），`tcbgw` 网关剥离后回明文 | 如需主站线上传输降至 `~555 KiB`，须绑定已备案自定义域名并开启腾讯云 CDN 智能压缩 |

---

## 六、遗留手工事项（代码与自动化之外）
1. 大赛平台人工提交材料（如演示视频录制、平台表单填报与正式盖章/权属确认）须由参赛团队在工作台之外自行完成；`submission/*.md` 已保持原文不变。
2. CloudBase 对外访问若需真正保留 `gzip`/`br` 响应头，须在腾讯云 CloudBase 控制台为静态托管绑定已完成 ICP 备案的自定义域名并开启 CDN 智能压缩（体验版免费 `*.tcloudbaseapp.com` 由 `tcbgw` 网关固定解压）。
3. 人工复核签发责任仍在审核人本人（AI 结构化解析已收口为单入口辅助并标“实验性”）。
