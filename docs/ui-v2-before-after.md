# UI v2 前后对比核查（docs/ui-v2-before-after.md）

> 按 **水文证据审计桌（Hydrologic Evidence Desk）** 方向执行 Tokens → Shell → 首屏 → 核查区 → 地图/图表/3D → 助手/表格 → 状态 → 移动端/性能 10 维度改造，对比基线与 `verify_public_demo.mjs` 实测结果。

---

## 1. 三档视口与四模块截图总览

| 视图 | 改造前 (`before/`) | 改造后 (`after/`) | 关键变化摘要 |
|---|---|---|---|
| Tab 0 首屏 `1440×900` | [before/tab0-home-1440x900.png](file:///d:/金沙江研究/docs/screenshots/before/tab0-home-1440x900.png) | [after/tab0-home-1440x900.png](file:///d:/金沙江研究/docs/screenshots/after/tab0-home-1440x900.png) | 删除 5 张 KPI 等权指标大卡；顶部呈现 48px Hero 痛点文案 + 2025-10 官方月报对照卡 + 4/4 示例已核查；下方直接进入卫星底图叠加的 281 格会审与简报核查 |
| Tab 0 核心工作区 `1440×900` | — | [after/tab0-workspace-1440x900.png](file:///d:/金沙江研究/docs/screenshots/after/tab0-workspace-1440x900.png) | 281 格 SVG 精确叠加 z13/z14 卫星底图与地名注记（西山、草海、海埂大坝、盘龙江口、外海北岸）及 1 km 比例尺；右侧显示 401 条逐期证据与显著 AI 语义复核区 |
| Tab 0 `1920×1080` 大屏 | [before/tab0-home-1920x1080.png](file:///d:/金沙江研究/docs/screenshots/before/tab0-home-1920x1080.png) | [after/tab0-home-1920x1080.png](file:///d:/金沙江研究/docs/screenshots/after/tab0-home-1920x1080.png) | 居中 `max-width: 1480px`，Hero + 地图 + 核查双栏比例稳健，投影可读 |
| Tab 0 `390×844` 移动端 | [before/tab0-home-390x844.png](file:///d:/金沙江研究/docs/screenshots/before/tab0-home-390x844.png) | [after/tab0-home-390x844.png](file:///d:/金沙江研究/docs/screenshots/after/tab0-home-390x844.png) | 32px Hero H1，导航与主行动按钮均 ≥ 44px，`scrollWidth === 390` 无横向溢出 |
| Tab 1 三维滇池全湖 `1440×900` | [before/tab1-3d-1440x900.png](file:///d:/金沙江研究/docs/screenshots/before/tab1-3d-1440x900.png) | [after/tab1-3d-1440x900.png](file:///d:/金沙江研究/docs/screenshots/after/tab1-3d-1440x900.png) | DEM 归零平滑去断崖与去 SRTM 岸边黑坑（`1886 m` 基准 + 24px 边缘淡出）、消除湖面拼布块，新增中文 3D 地标与 132 期月度播放条 |
| Tab 1 海埂岸线 z18 `1440×900` | — | [after/tab1-haigeng-z18-1440x900.png](file:///d:/金沙江研究/docs/screenshots/after/tab1-haigeng-z18-1440x900.png) | 智能融合切入 `Esri maxzoom:18` 超清底图与临湖建筑/海埂大坝真实岸线，建筑、车辆、林荫步道与水缘锐利清晰 |
| Tab 1 西山·草海 3D 柱体 `1440×900` | — | [after/tab1-extrude-1440x900.png](file:///d:/金沙江研究/docs/screenshots/after/tab1-extrude-1440x900.png) | 草海 250 m FAI `3D 柱体` 迎背光梯度立柱稳坐归零湖面之上，配西山浮雕与地标对照 |
| Tab 1 无 WebGL 静态兜底 | — | [after/tab1-webgl-fallback-1440x900.png](file:///d:/金沙江研究/docs/screenshots/after/tab1-webgl-fallback-1440x900.png) | 禁用 WebGL 后自动呈现 `dianchi-lake-imagery.webp` + `当前设备未启用三维加速，已切换为静态底图。` + 回到河湖会审，零红色报错 |
| Tab 2 遥感解译 `1440×900` | [before/tab2-remote-1440x900.png](file:///d:/金沙江研究/docs/screenshots/before/tab2-remote-1440x900.png) | [after/tab2-remote-1440x900.png](file:///d:/金沙江研究/docs/screenshots/after/tab2-remote-1440x900.png) | EO Browser 风格地理配准叠加：20 m Sentinel-2 FAI/MNDWI/NDVI 图层按 `bbox` 对齐草海/海埂/捞鱼河 z14 真彩底图，配 0–100% 不透明度滑块与右侧真彩对照框 |
| Tab 3 签发与审计 `1440×900` | [before/tab3-audit-1440x900.png](file:///d:/金沙江研究/docs/screenshots/before/tab3-audit-1440x900.png) | [after/tab3-audit-1440x900.png](file:///d:/金沙江研究/docs/screenshots/after/tab3-audit-1440x900.png) | 显示 `示例台账 · 3 条已复核`，删除 `0/231`/`0 条`/`试用记录为空表。`，顶部保留 3 张核心消融卡，Holdout 7/13 移入折叠附录 |

---

## 2. 量化指标对比（Chrome 无头实测）

| 指标 | 改造前问题 | 改造后实测 (`verify_public_demo.mjs`) |
|---|---|---|
| 首屏 5 张等权 KPI 卡 | `.dc-kpi-band` 占用首屏上部 | `kpiCount: 0` |
| 首屏 H1 视觉字号 | 原 Header `<h1>` 仅约 16px，缺主视觉标题 | 桌面 `48px` (`1440×900` / `1920×1080`)，移动 `32px` (`390×844`) |
| 全站最小可见字号 | 旧 CSS 存在 10px–11.5px 标签与轴标题 | `minFont: 12px`（图例/坐标轴），正文 `14–15px` |
| WCAG 2.1 AA 对比度 | 浅青灰 `--muted` 偏暗 | `lowContrastCount: 0`（全部可见文本 ≥ 4.5:1） |
| 累积布局偏移 CLS | 未量化监控 | `0.0006` (`1440×900`) / `0.0003` (`1920×1080`) / `0` (`390×844`) |
| 入口包 gzip 预算 | 132.4 KiB | `147.6 KiB / 200 KiB`（静态资源 `0.0 / 64 KiB`） |
| 横向滚动溢出 | 移动端存在紧挤风险 | 三档视口均 `scrollWidth === viewportWidth` |
| 控制台 / 页面报错 | 3D 地平线越界触发 `role="alert"` | 4 Tab + 6 次 2D/3D 切换 + 无 WebGL 共计 `0` 报错、`0` alert |
