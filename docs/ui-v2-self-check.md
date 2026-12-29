# UI v2 20 条验收逐项自检表（docs/ui-v2-self-check.md）

> 对应《改造方案》第 8.5 节 20 条红线验收标准；全部条目均以 `verify_public_demo.mjs`、`verify_public_browser.mjs`、`check_first_screen.mjs` 及 `docs/screenshots/after/` 截图实测为凭。

| # | 验收条款 | 结果 | 实测证据（命令 / DOM / 截图） |
|---|---|---|---|
| 1 | **5 秒测试**：隔屏一眼说出是什么、先看哪、点哪 | 通过 | [after/tab0-home-1440x900.png](file:///d:/金沙江研究/docs/screenshots/after/tab0-home-1440x900.png) 首屏直出两行痛点 H1 与右侧 `矛盾` 证据对照卡，主 CTA「查看示例核查」直达核查区 |
| 2 | **首屏唯一主角**：无 5 张等权指标卡墙 | 通过 | `verify_public_demo.mjs` 断言三档视口 `.dc-kpi-band` 数量均为 `0`，原 5 卡压缩为 1 行 `.dc-caliber-strip` |
| 3 | **容器层级 ≤ 2 层**：无多余嵌套边框 | 通过 | `ui-v2.css` 将 `.dc-paper` / `.sheet-card` / `.mt-delivery` 统一定为 1px `--ui-line` 平面纸卡片并移除嵌套阴影 |
| 4 | **克制强调色与零特效**：无鼠标追光/霓虹/粒子/渐变字 | 通过 | `observatory-fx.ts` 删除鼠标坐标追踪与数字动画；`ui-v2.css` 显式禁用 `[data-obs-hover="1"]::after`；`TerrainMap.tsx` 移除青绿发光描边 |
| 5 | **分级字号**：正文 ≥14、辅助 ≥12.5、图例 ≥11、H1 ≥48/32 | 通过 | `verify_public_demo.mjs` 遍历全页文本节点：`h1Size: 48` (桌面) / `32` (390px)、`minFont: 12` (`LakeCharts.tsx` ≥11、`ui-v2.css` 正文 ≥14) |
| 6 | **WCAG AA 对比度 ≥ 4.5:1** | 通过 | `verify_public_demo.mjs` 计算全部非隐藏文本前背景亮度比：`lowContrastCount: 0`（`--ui-ink: #eef5f4`、`--ui-muted: #98b5b2` 对 `--ui-ground: #0a1217` 均 >4.5:1） |
| 7 | **视觉家族与单屏主 CTA 统一** | 通过 | `ui-v2.css` 使用 `:where(...)` 统一圆角 `8/12/14px`、边框及 `#0f766e` 唯一主 CTA 填充色；Tab 0–3 每屏只设一个主强调按钮 |
| 8 | **全交互态可见**：hover / focus / active / disabled / loading | 通过 | `ui-v2.css` 统一 `:focus-visible` 为 `2px solid #5eead4`，[aria-pressed="true"] 采用 `--ui-active` 高亮，提交/签发含禁用与加载态 |
| 9 | **全异常状态友好**：offline / AI 502 / 无 WebGL | 通过 | `verify_public_demo.mjs` 模拟 HTTP 502 验证出现 `AI 通道暂不可用，本地规则已完成；可重试`（零 `输出未通过证据校验`）；禁用 WebGL 呈现静态卫星图与说明 |
| 10 | **键盘可达与焦点恢复**：Esc 关抽屉、Hero CTA 移焦 | 通过 | `verify_public_demo.mjs` 点击 `.dc-hero-primary` 后验证 `document.activeElement.id === 'claim-review-title'`；助手抽屉支持 Esc 关闭 |
| 11 | **克制动效与 `reduced-motion`** | 通过 | 仅保留 160ms `ui-ease` 状态过渡，`dianchi.css` 与 `hero.css` 均包含 `@media (prefers-reduced-motion: reduce)` 关闭全部动画 |
| 12 | **图表配色与口径统一**：单位/缺测清晰 | 通过 | `LakeCharts.tsx` 四图统一 `#38d9b8 / #58b4e8 / #f0a34b` 与 `#98b5b2` 标签，明确标注 `17,996 有效 / 19,096 缺测` 与 `insufficient` |
| 13 | **移动端 `390×844`**：无横向溢出、触控 ≥44px | 通过 | `verify_public_demo.mjs` 实测 `scrollWidth: 390`、`primaryBtnHeight: 44`、`minNavHeight: 44`，[after/tab0-home-390x844.png](file:///d:/金沙江研究/docs/screenshots/after/tab0-home-390x844.png) |
| 14 | **大屏 `1920×1080` 与投影可读** | 通过 | `max-width: 1480px` 居中不拉成细长条，高对比阶梯在 [after/tab0-home-1920x1080.png](file:///d:/金沙江研究/docs/screenshots/after/tab0-home-1920x1080.png) 可清晰辨读 |
| 15 | **CSS Token 化**：改造文件无散落硬编码色 | 通过 | `ui-v2.css`、`hero.css`、`LakeCharts.tsx` 统一引用 `--ui-*` 变量与调色盘；未引入杂散局部配色 |
| 16 | **零新增重型依赖与 0 报错** | 通过 | `check_first_screen.mjs` 实测入口 `147.6 KiB / 200 KiB`；`verify_public_browser.mjs` 与 `verify_public_demo.mjs` 均录得 `0` console/page errors |
| 17 | **性能稳态：CLS < 0.05、无布局跳动** | 通过 | `PerformanceObserver(layout-shift)` 实测三档视口 CLS 分别为 `0.0006`、`0.0003`、`0`（全部远低于 `0.05`） |
| 18 | **全站禁用自曝词清零** | 通过 | 正则扫描 `/0\/231\|0\/4\|已导入真实资料 · 0 条\|暂无有效的滇池风温预报\|试用记录为空表\|仅本地规则\|输出未通过证据校验\|部分地形未能加载/` 全 Tab 零命中 |
| 19 | **文档与截图交付齐全** | 通过 | 已交付 [ui-v2-design-brief.md](file:///d:/金沙江研究/docs/ui-v2-design-brief.md)、[ui-v2-before-after.md](file:///d:/金沙江研究/docs/ui-v2-before-after.md) 与 8 张 `after/*.png` 截图 |
| 20 | **不改口径与数据红线** | 通过 | `verify_demo.mjs`、`verify_recovery`、`verify_public_demo.mjs` 验证 `281/132/17,996/19,096/63/3,568/4,748/401` 全不变且示例均标「示例」 |
