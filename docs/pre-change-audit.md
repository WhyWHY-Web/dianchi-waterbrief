# 改前基线审计报告（docs/pre-change-audit.md）

## 1. 现状诊断（基于 `main @ 70c7d785` 与实拍 `before/` 截图）

- **首屏（`App.tsx:96-114`、`Meeting.tsx:167-173`、`docs/screenshots/before/tab0-home-1440x900.png`、`tab0-home-390x844.png`）**：
  - 顶栏标题为“滇池 · 河湖生态智能评估工作台”，内容区最大标题是 `河湖生态会审`，紧接 5 张等权 `.dc-kpi-band` 大卡（`281 格` / `132 期` / `231 格` / `120 格` / `281 / 0`）。首屏没有任何一句话告诉评委“解决什么问题”，390px 移动端首屏完全被 5 张 KPI 卡占满。
- **默认示例态（`claim-state.ts:5-18`、`meeting-storage.ts:13-15`、`ledger-state.ts:27-46`、`tab0-home-1440x900.png`、`tab3-audit-1440x900.png`）**：
  - 公开态初次进入仅预填 `lakeDraft` 原文但未执行核查（`rows: []`），右侧只显示空白说明 `核查范围`；`ReviewLedger.tsx` 头部显示 `复核通过 0/231 格`；`MeetingDelivery.tsx` 按钮“确认签发”被禁用。
- **空态与自曝项（`ComplianceCenter.tsx:96-123`、`FieldDataPanel.tsx:114`、`ForecastPane.tsx:21`、`MeetingDelivery.tsx:125`）**：
  - `ComplianceCenter.tsx` 顶部 4 张卡片把 `未见 Holdout · 7/13` 直接暴露在第一眼位置，且公开模式可见 `同行盲测配对记录表`；`FieldDataPanel.tsx` 无数据时渲染 `<summary>已导入真实资料 · 0 条</summary>`；`ForecastPane.tsx` 单独渲染 `暂无有效的滇池风温预报。`；`MeetingDelivery.tsx:125` 末尾写着 `试用记录为空表。`（已在 `tab3-audit-1440x900.png` 实拍证实）。
- **AI 能力可见性（`ClaimReview.tsx:354-366,447-452`、`server/ai-response.ts:62-71`、`src/brief-language.ts:91-101`）**：
  - 默认状态文案为 `仅本地规则`，`智能核查` 藏在小 checkbox 内；校验失败返回文案包含 `输出未通过证据校验` 内部术语；H03（`阴雨遮挡没拍清的那几处水域，台账里可以先按无藻正常一并销号。`）在逗号拆句后因 `lakeKeys` 与 `lakeExcerpt` 过严而被过滤。
- **三维观测台（`TerrainMap.tsx:730-980`、`tab1-3d-1440x900.png`）**：
  - 未做 WebGL 检测前置降级；实拍 `tab1-3d-1440x900.png` 左下角出现红框 `部分地形未能加载，请核对随包文件。`（地平线视角请求的 `basin-dem` 瓦片越出 `basinDem.bounds` 触发 `nearbyProtocol` 抛错），且 `basin-img` 2.2 MB 在初始 1 秒时仍在解码，只显示出局部分块；`maxZoom` 仅到 `16.2`、`hd-sat` 仅到 `16`、默认 `2×` 起伏平淡、带霓虹 `basin-glow` 发光边线。
- **字号、对比度与模板感（`dianchi.css`、`styles.css`、`observatory-fx.ts`）**：
  - `styles.css`、`dianchi.css` 等 CSS 文件存在多处 `9px–11px` 小字；`--ui-muted`（`#7f9e9b`）在部分深底表面上与辅字接近对比度边界；`observatory-fx.ts` 对 `.dc-paper`、`.dc-kpi`、`.sheet-card` 注入了鼠标跟随荧光光斑（`[data-obs-hover="1"]::after`）与数字跳变，带有较强“科技模板”痕迹。

---

## 2. 根因分析
1. **组件层级**：`App.tsx` 在 `page === 0` 直接进入工程态工作流，缺乏面向外部读者的产品主张层（Hero）与真实世界对照锚点。
2. **状态来源**：`Meeting.tsx` 的 `useMeeting` 无区分公开浏览与本地实务，统一调用空 `startMeeting(batch)`，导致公开访客看到“未核查、0/231、不可签发”的空白工作台。
3. **校验耦合**：`review-ledger.ts` 的双人复核（`owner !== reviewer`）与 `meeting-state.ts` 的全批 `ledgerReady` 对真实工作流非常正确，但缺少对公开演示态的合法种子生成与识别。
4. **品牌遗留**：历史仓库名为 `jinsha2026`、工作流叫 `Publish Jinsha workbench`、`package.json` 为 `jinsha-watershed-workbench`、缺少 `LICENSE` 与 `docs/legacy-jinsha.md`。

---

## 3. 约束清单
- **绝不改动**：`系统/` 目录下任何文件（含 `系统/data/**`）；核心科学口径 `281 / 132 / 17,996 / 19,096 / 63 / 3,568 / 4,748`；现有 `npm run build` 首屏 200 KiB gzip 预算及 4 个懒加载边界（`TerrainMap.tsx`、`MonitoringOverview.tsx`、`ComplianceCenter.tsx`、`ClaimReview.tsx`）。
- **必须保持兼容的现有测试**：`npm run build`、`npm run test:ai`、`npm run test:web`、`npm run test:recovery`、`npm run export:web`、`npm run test:browser-public`。
- **禁用依赖与禁忌**：禁止新增重型前端依赖；禁止玻璃拟态泛滥、紫色霓虹、发光字、粒子、滚动劫持、3D 自动旋转。

---

## 4. 风险矩阵
- **改动 `Meeting.tsx` / `meeting-state.ts` / `ClaimReview.tsx`**：可能影响 `canIssue`、`validClaims`、`verify_meeting.mjs`、`verify_review_ledger.mjs`、`verify_public_browser.mjs`。规避：使用 `demo-seed.ts` 独立生成符合既有校验规则的 `revision: 2` 双人示例，且在 `ready()` 仅对精确匹配的 `isDemoLedger` 放行签发。
- **改动 `App.tsx` / `Hero.tsx`**：可能把 `claim-review.ts` 或 `echarts` 带入首屏导致 `check_first_screen.mjs` 超 200 KiB 或破坏懒加载检查。规避：`Hero.tsx` 不静态导入 `ClaimReview.tsx`，仅引用极轻量的 `demo-summary` 或纯常量/轻量计算。
- **改动 `TerrainMap.tsx`**：可能影响 `verify_public_browser.mjs` 中的 `切换 [23]D`、0 `alert` 与 0 `console.error` 断言。规避：外域阻断下静音回退离线底图，过滤 horizon 越界 tile 错误，保留 `切换 2D/3D` 按钮可点击性与 `aria-label`。

---

## 5. 最像廉价模板的 10 个地方（按修复收益排序）
1. **首屏 5 张等权 KPI 卡片**（`Meeting.tsx:167-173`）：像通用 BI 后台，遮蔽了核心证据核查主张。（收益最高）
2. **空白“待审原文”+ 空白右侧“核查范围”**（`ClaimReview.tsx:480-485`）：打开像未登录表单，不知道怎么用。
3. **鼠标悬停卡片发光边框追光**（`observatory-fx.ts:212-222`、`dianchi.css:490-500`）：典型 AI 炫技模板效果。
4. **3D 地图外围强霓虹 `basin-glow` 与初始报错红框**（`TerrainMap.tsx:969,1055`）：既廉价又显得坏掉。
5. **顶部并列 4 张消融条卡把 `7/13` 放第一屏**（`ComplianceCenter.tsx:90-108`）：主次颠倒、自我拆台。
6. **数字与标签混排 `9px–11px` 小字与偏暗 `--ui-muted`**（`styles.css`、`dianchi.css`、`LakeCharts.tsx`）：投影亮度 50% 下发灰发糊。
7. **到处 `backdrop-filter: blur(...)` 与过强外投影盒子叠盒子**（`dianchi.css`）：容器层级超 2 层。
8. **AI 能力藏在小勾选框 + 文案写“仅本地规则”**（`ClaimReview.tsx:450`）：看不见产品智慧所在。
9. **空态文案直接裸露“0/231”“0 条”“暂无有效的滇池风温预报”“试用记录为空表”**：像半成品。
10. **顶部与按钮缺乏统一克制的焦点环、语义标签与移动端 44px 触控一致性**。

---

## 6. 评委最可能问倒我的 5 个问题（改前自问，改后逐一回看）
1. “首屏只看见 5 个数字和一个文本框，你们到底在评估湖泊水质还是审稿？水华消退就能代表水质好吗？”
2. “打开演示台账全是 0/231、试用记录为空表、AI 默认不开、3D 报错‘部分地形未能加载’，这系统真的能用吗？”
3. “18 句开发集纯规则就 18/18 了，调智谱 API 不是多余的吗？模型如果胡说八道怎么办？”
4. “既没有真实环保局采用记录，也没有真人盲测结果，你们的‘实际效用’靠什么支撑？”
5. “仓库叫 `jinsha2026`，Release 也写金沙江，是不是拿旧比赛项目改了个名字？”
