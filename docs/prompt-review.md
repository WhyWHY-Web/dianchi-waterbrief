# 提示词与需求全景审视（docs/prompt-review.md）

> 按总控要求，对本次全部输入要求（改造方案 PDF 第 0–9 节、P0-1..P0-9、P1-1..P1-8、界面 10 维质感升级与 20 条验收、以及用户新增的高清立体 3D 地图要求）逐项写明 **真实目标 / 与现状冲突 / 怎么落地 / 我不同意的一点 / 验收证据**。

---

## 1. 工作法与红线约束（方案第 1 节 + 总控规则）
- **真实目标**：防止执行 AI 凭印象堆功能或篡改数据口径，把"30 秒让评委看懂、信得过、能交付"做成不可回退的工程约束。
- **与现状冲突**：仓库既有 `README.md`、`index.html`、`ComplianceCenter.tsx` 与多处脚本仍残留 `jinsha2026` 品牌；`系统/` 被 `export_web.mjs` 和 CI 依赖，绝对不能动。
- **怎么落地**：先截图和写全套审计/规划文档，再按 P0→UI-v2→P1→多端发布→自检推进；每步做 A/B 比较与评委自评，严格只改 `新工作台/`、`docs/`、`submission/`、`.github/`、根目录 `README.md` 与 `LICENSE`。
- **我不同意的一点**：原方案 P0-7 第 6 条建议新增 `系统/README.md`，但总控红线与 `AGENTS.md` 均严禁改动 `系统/` 目录；改为不碰 `系统/`，将历史金沙江底座说明统一写在 `docs/legacy-jinsha.md` 与根 `README.md` 中，并在 `docs/改进提案.md` 备案。
- **验收证据**：`git status` 显示 `系统/` 零改动；`npm run build`、`npm run test:web`、`npm run test:ai`、`npm run export:web` 全绿；`docs/改动记录.md` 完整记录每次 A/B 取舍与命令输出。

## 2. P0-1 首屏重构：加 Hero，砍掉 5 张 KPI 卡（方案第 2–3 节）
- **真实目标**：让陌生评委打开首页前 3 秒就知道产品解决什么真问题（"一份水华简报，4 处失实。每一句，都能回到某格某月。"），并用右侧示例卡直接给出证据锚点。
- **与现状冲突**：现状 `App.tsx` 首屏顶部是"河湖生态会审"标题行，紧跟 `Meeting.tsx` 的 5 张等权 `.dc-kpi-band` 大卡（`tab0-home-1440x900.png` 与 `tab0-home-390x844.png`），把真正的核查工作区挤到首屏下方，移动端更是整屏 KPI 卡。
- **怎么落地**：新增轻量组件 `Hero.tsx` + `hero.css`（保持 `ClaimReview.tsx` 懒加载，不突破首屏 200 KiB gzip 预算），逐字使用冻结文案，动态读取示例引用条数（401）；`Meeting.tsx` 移除 `.dc-kpi-band`，改为地图标题下单行细条。
- **我不同意的一点**：原方案提出在 Hero 按钮“下载离线包”无新版 Release 时可暂指 README 章节——实际上本轮我们可以直接创建 `WhyWHY-Web/dianchi-waterbrief` 并发布 `v1.0.0-dianchi` Release（含 Web 离线包与 `.sha256`），直接给真实可下载 Release 链接，不必用 README 凑数。
- **验收证据**：`1440×900` 截屏首屏无 5 KPI 卡，H1 ≥ 48px，主副按钮、信任条、右侧 `.hero-proof` 示例卡一屏全见；`390×844` H1 32px 且 `scrollWidth === 390`；`check_first_screen.mjs` 通过。

## 3. P0-2 默认示例态：打开就是“已核查、已复核、可签发”（方案第 3 节）
- **真实目标**：公开评审态免去手动构造/粘贴/逐句点击，打开即见 4 句核查结果、4/4 已复核、示例台账 3 条已复核、且真实可点击“确认签发”并导出 PDF / 10 文件 ZIP / 台账 XLSX。
- **与现状冲突**：现状 `claim-state.ts` 仅预填 `lakeDraft` 文本但 `rows: []`；`ledger-state.ts` 全部 231 格为 `草稿` 导致台账头部显示 `0/231`；且 `review-ledger.ts` 的 `validTask` 校验要求已通过任务 `revision >= 2`、经办人与复核人不同名，`meeting-state.ts` 的 `ready()` 要求全部 231 格通过才能签发。
- **怎么落地**：新增 `demo-seed.ts`，仅在 `jinshaMode === 'public'` 且无已存记录时注入 `PUBLIC_DEMO_DRAFT`（4 句已核查 + 经人工确认/修改确保 `canIssue === true`）与 `demoLedgerState`（前 3 格经 `演示经办` 提交、`演示复核` 通过形成合法 `revision: 2` 历史，第 4 格 `待复核`）；在 `ready()` 与 `ReviewLedger.tsx` 识别示例台账，头部显示 `示例台账 · 3 条已复核` 且允许对示例直接签发导出。本地 `npm start` 维持空白。
- **我不同意的一点**：原方案建议示例台账只设 `owner: '演示复核'` 且同时作 `reviewer: '演示复核'`——这会直接触发 `review-ledger.ts` 的同人复核禁令（`nameKey(t.owner) === nameKey(reviewer)`）导致 `validLedger` 失败；必须拆分为 `演示经办`（经办）与 `演示复核`（独立复核），既守住真实双人复核约束又让校验全绿。
- **验收证据**：`npm run verify:demo` 断言 `canIssue === true` 与 `ready === true`；Playwright 无痕打开公开页直接显示 `4/4` 已核查与 `示例台账 · 3 条已复核`，点击“确认签发”成功并触发 PDF/ZIP/XLSX 下载；本地模式无示例数据。

## 4. P0-3 清空态与“自曝项”（方案第 3 节）
- **真实目标**：清除公开页中像“未完工”的零值与空表提示，同时诚实保留科学边界与 Holdout 失败对照（移入折叠附录而非删掉）。
- **与现状冲突**：`tab3-audit-1440x900.png` 实拍显示 `0/231` 与 `试用记录为空表。`；`ComplianceCenter.tsx` 顶部四卡把 `未见 Holdout · 7/13` 并排放在第一视觉层；`FieldDataPanel.tsx` 空态渲染 `已导入真实资料 · 0 条`；`ForecastPane.tsx` 独立展示 `暂无有效的滇池风温预报。`。
- **怎么落地**：`ComplianceCenter.tsx` 顶部缩为 3 卡、将 Holdout 表格与对照移入 `<details className="audit-appendix">` 并增加“怎么读”说明、公开模式隐藏 `Trials`；`FieldDataPanel` 无数据时不渲染 0 条折叠块；`ForecastPane` 无预报时折叠进“预报说明”；`MeetingDelivery` 删除“试用记录为空表。”。
- **我不同意的一点**：无异议，但需同步在 `verify_public_browser.mjs` / `verify_public_demo.mjs` 增加 DOM 文本扫描，保证 Tab 0/1/2/3 默认可见文本零出现上述禁用串，且展开 `<details>` 后 Holdout `7 / 13` 仍可核验。
- **验收证据**：Playwright 遍历 4 个 Tab 默认 `innerText` 不含 `0/231`、`0/4`、`0 条`、`7 / 13`、`暂无有效的滇池风温预报`、`试用记录为空表`，点击附录 summary 后可见 `7 / 13`。

## 5. P0-4 AI 可见与 H03 隐晦样例（方案第 3 节）
- **真实目标**：证明 AI 不是可有可无的挂件，而是“规则抓明确数值/格号、AI 补隐晦措辞风险、证据校验防编造、最终人裁决”的关键一环，且 502/超时有体面降级。
- **与现状冲突**：① `ClaimReview.tsx` 默认显示 `仅本地规则`、开关文案像隐私免责声明；② `ClaimReview.tsx` 在 422/校验拒绝时界面出现 `输出未通过证据校验` 内部术语；③ H03（`阴雨遮挡没拍清的那几处水域，台账里可以先按无藻正常一并销号。`）在 `server/ai-response.ts` 的 `lakeKeys` 中被逗号拆句漏检，`src/brief-language.ts` 的 `lakeExcerpt` 也过滤了模型返回的风险摘录。
- **怎么落地**：在“逐句核查”旁放置显著切换开关 `AI 语义复核（智谱 GLM）` + 2 行分工说明，主状态改为 `本地规则已完成 · 可开启 AI 语义复核`；新增独立“AI 补充 · 规则未覆盖”候选展示与人工确认/忽略操作（不改规则原判 `verdict`）；502/超时/未通过校验统一前端友好提示 `AI 通道暂不可用，本地规则已完成；可重试`（最多 1 次）；`brief-examples.ts` 增加 H03 隐晦样例，并修复 `server/ai-response.ts` `lakeKeys` 与 `brief-language.ts` 对语义补充的展示放行。
- **我不同意的一点**：不能为了迎合 H03 而把 `lakeClaim` 的确定性规则也改成命中 H03——那会违背 Holdout 盲试集“不针对 Holdout 调参规则”的科学诚实性。正确做法是**保持规则不命中 H03**，让 AI 语义层命中并作为 `AI 补充 · 规则未覆盖` 候选出现，反而更能证明 AI 的不可替代性！
- **验收证据**：`npm run test:ai` 全绿；Playwright 点击 H03 + 开启 AI（模拟与真实代理均测）出现至少 1 条 AI 补充候选且规则原判不变；模拟 502 时显示友好重试提示、零出现“输出未通过证据校验”。

## 6. P0-5 三维降级 + 高清 z18–z19 测绘浮雕立体升级（方案第 3 节 + 用户新要求）
- **真实目标**：① 无 WebGL 环境不出现“本地影像或高程校验失败”甩锅提示，而是展示静态卫星底图与清晰引导；② 有 WebGL 时呈现极具立体感、可达 z18–z19 高清细节的测绘级滇池三维地形台。
- **与现状冲突**：`tab1-3d-1440x900.png` 实测暴露两处硬伤：一是在 `zoom: 11.35` 下 horizon 越界请求 `basin-dem` 抛出异常并弹出红框 `部分地形未能加载，请核对随包文件。`；二是当前 `maxZoom: 16.2`、`hd-sat` 上限 z16、默认 `2×` 起伏平淡、霓虹 `basin-glow` 像大屏模板、且外域阻断下与公网同用一套默认值。
- **怎么落地**：① 初始化前检测 `hasWebGL()`，不支持或 catch 时切静态图 `/nearby/v1/dianchi-lake-imagery.webp` + `当前设备未启用三维加速，已切换为静态底图。` + `回到河湖会审` 按钮，顶部增加 `静态视图` 切换；② `maxZoom: 19`、`hd-sat` 上限 `19`（已实测 Esri World_Imagery 在滇池返回真实 z18/z19 200 瓦片），新增 `海埂岸线 z18` 一键视角，公网 HTTPS 默认开启 `高清卫星 z19`、离线/外域阻断测试自动静音回退随包底图；③ 默认 `3×` 起伏 + `setLight` 方向光 + 大气 `setSky` + 强化双层 `hillshade` + 去霓虹测绘边线 + `fill-extrusion-vertical-gradient` 柱体，解决 horizon 越界误报。
- **我不同意的一点**：不能为了追求 z19 清晰度而把“底图变清晰”误导为“FAI 观测精度达到亚米级”——必须在遥测栏和图例显式写明 `z19 高清卫星底图不改变 250 m FAI 格网实测尺度`。
- **验收证据**：无 WebGL Chromium 截图显示静态图 + `当前设备未启用三维加速` 且无报错；有 WebGL Chromium 截图展示西山立体浮雕与 z18 岸线细节；`verify_public_browser.mjs` 6 次 2D/3D 切换 0 alert。

## 7. P0-6 字号、对比度、投影可读性与 P0-9 全维度质感升级（方案第 3、8 节）
- **真实目标**：把界面从“深色模板仪表盘”升级为克制、可投影、易读、层级分明的“水文证据审计桌”，10 个维度全部达标，20 条验收逐条有证。
- **与现状冲突**：全仓扫描发现 `styles.css`、`dianchi.css`、`observatory-fx.css` 等多处存在 `9px–11px` 小字；`observatory-fx.ts` 带有卡片鼠标跟随霓虹高光圈；`dianchi.css` 存在大量 `backdrop-filter` 玻璃框和散落硬编码色；`claim-review.css` 与 `dianchi.css` 间距、圆角、状态反馈尚未形成统一 token 体系。
- **怎么落地**：先写 `docs/ui-v2-design-brief.md` 确立方向与三个减法；新建 `新工作台/src/ui-v2.css` 统一设计 tokens（颜色、字阶、4px 间距、圆角、焦点环、语义色），`index.html` 加 `data-ui="v2"`；关闭 `observatory-fx.ts` 鼠标荧光圈；系统排查并提升 `<12px` 字号至 ≥12px（正文 ≥14px、辅助 ≥12.5px、图例 ≥11px、H1 ≥48px）；统一 `LakeCharts.tsx` 图表语言；最后用 Playwright 做 1440/1920/390 三档自动化对比度/字号/CLS/键盘/溢出验证。
- **我不同意的一点**：原方案第 8 节部分举例偏重暗色，而现场答辩投影（50% 亮度白墙）对暗底细灰字很不友好；本案保留深岩海军基调以兼容既有 3D/地图与无闪烁加载，但显著拉高表面阶梯明度与文字对比度（正文字 `#edf4f3`、次文字 `#c4d7d4`、辅助 `#98b6b3` 在 `#0b141a` 上全部 ≥ 4.5:1），并加粗关键判定色块与文字双重标识，投影测试稳过。
- **验收证据**：`docs/ui-v2-before-after.md`（1440/1920/390 前后对比截图）+ `docs/ui-v2-self-check.md`（20 条逐项命令/截图/DOM 实测证明）。

## 8. P0-7 品牌与仓库统一 & P0-8 国内镜像与离线兜底（方案第 3 节 + 用户确认）
- **真实目标**：评委点开 GitHub、国内主站、Release、页面 footer、License 时看到完全一致的“滇池水华简报核查台”，国内 3 秒内打开，GitHub Pages 与 Gitee 同步可访。
- **与现状冲突**：主仓仍叫 `jinsha2026`，根 `README.md` 与 `ComplianceCenter.tsx`、CI workflow、package.json 仍带金沙江主叙事；缺少根 `LICENSE` 与 `docs/legacy-jinsha.md`；国内 CloudBase 环境已建好但尚未部署本次改造版。
- **怎么落地**：按用户确认方案新建 `WhyWHY-Web/dianchi-waterbrief` 并开启 Pages、配置 `VITE_AI_PROXY_URL`、发 `v1.0.0-dianchi` Release；更新 `README.md`、`新工作台/README.md`、`package.json`、`ComplianceCenter.tsx`、`publish-workbench.yml`；新增 `LICENSE`（含 EOxCloudless/Terrarium/Esri/ERA5/GHCN/MEE 许可表）与 `docs/legacy-jinsha.md`；部署新版至腾讯云 CloudBase（主链）与 Gitee，并更新旧仓 `jinsha2026` README 首行指向新仓（不归档）。
- **我不同意的一点**：如前所述，不改动 `系统/`（不建 `系统/README.md`）；另外 `package.json` 的 `name` 改为 `dianchi-waterbrief` 时需同步校验 `npm ci` 与 `package-lock.json` 顶部 `name`，确保 CI `npm ci` 零报错。
- **验收证据**：CloudBase 连续 10 次 HTTP 200 且线上 `RELEASE.json` `gitCommit` 等于 `HEAD`；GitHub Pages `WhyWHY-Web/dianchi-waterbrief` workflow 绿灯且 `RELEASE.json` 一致；`v1.0.0-dianchi` Release 含 Web ZIP 与 `.sha256`；`ComplianceCenter` 与 README 主链接指向国内镜像。

## 9. P1-1..P1-8 加分项与 submission 材料包（方案第 4 节）
- **真实目标**：用“可复现演示脚本 + 本地优先离线合规故事 + 真实官方月报对照 + 175 秒聚焦脚本 + 完备提交材料包 + 实测模型选型表 + 现场 3 次点击卡”，在不编造用户证据的前提下拿下“实际效用”和“技术选型”高分。
- **与现状冲突**：缺少 `verify:demo` 脚本与 `docs/demo-output.txt`、`docs/部署说明-基层单位.md`、`docs/model-selection.md` 及 `submission/` 7 份交付文档；`DemoGuide.tsx` 第 4 步仍把“消融盲测 18/18 + Holdout 7/13”放在视频主叙事。
- **怎么落地**：逐项编写脚本与文档；更新 `DemoGuide.tsx` 为 175 秒 6 步新脚本；基于已有实测 JSON + 线上 `ai.hicedu.cn` 允许范围内的实测整理 `docs/model-selection.md`（未开放模型如实写未完成）；`submission/团队分工.md` 按单人全栈 + 4 跨学科角色写清并留实名占位符。
- **我不同意的一点**：原方案 P1-7 建议跑 2–3 个不同规模模型（含 `glm-4-plus` 或开源模型），但线上代理 `worker/index.ts` 与 `ai-evidence.ts` 白名单可能仅放行 `glm-4-flash-250414` 与 `glm-4.7-flash`；因此坚持“先用真实接口探针实测支持模型，不开放绝不硬改白名单造数、如实记录实测边界”。
- **验收证据**：`npm run verify:demo` 通过且输出保存至 `docs/demo-output.txt`；`submission/` 7 份文件齐备；`docs/部署说明-基层单位.md` 与 `docs/model-selection.md` 经数字一致性校验无编造。
