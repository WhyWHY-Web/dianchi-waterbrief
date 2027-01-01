# 滇池水华简报核查台（v1.4.2）改版验收与前后对比报告

> 基线版本：`6f2b7554e14a654e9ac46ee130172f506ced7fbf`（2026-12-31 CloudBase 公开站与交接包实测基线）
> 保护声明：`submission/` 目录保持只读未改；所有实测数据均来自改版后最后一次源码修改后的实际运行输出。

---

## 一、A01–G02 全项验收矩阵（改前基线 vs 改后实测）

| 编号 | 优先级 | 任务项 | 改前基线 (`6f2b7554`) | 改后实测结果 | 状态 |
|---|---|---|---|---|---|
| **A01** | P0 | 固定基线 | 交接包基线记录与现网对齐 | 保留 `RELEASE.json` 提交号校验、历史兼容资产及冷热缓存对照 | **通过** |
| **A02** | P0 | 复现反例 | 32 条用例有 `6/32` 未满足；22 个 `.claim-part-text` 元素宽度为 0 | `check.mjs` **32/32 (`未满足 0/32`)**；`verify_after.mjs` 回放 32 句 **`zeroWidthCount: 0`** | **通过** |
| **B01** | P0 | 先认指标 | B25/B26 借用 FAI 值背书或反驳 NDVI/MNDWI | `matchEvidence` 强制比对指标/网格/月度/聚合口径；B25/B26 正确判为 `证据不足` | **通过** |
| **B02** | P0 | 语义极性 | B06「并非良好」判矛盾、B07 反方向混淆 | 否定词极性与作用范围显式建模；B06 支持对照、B07 矛盾，变体归因同判 | **通过** |
| **B03** | P0 | 拆句语义 | 日期前缀独立判支持（默认选中），B23 推理当事实 | 合并纯日期上下文前缀；`冲突/证据不足/范围不明` 分类分流，B23 正确拦截 | **通过** |
| **B04** | P0 | 保持修复 | B12/B17 易受审慎尾句干扰 | B12/B14/B17/B32 与 `verify_handbook_32.mjs` **32/32**（漏检 `0%`，误拦 `0%`，定位 `100%`） | **通过** |
| **B05** | P0 | 导出一致 | 2024-07 B29 导出 PDF 串入 `2025-10` 与 `2021-10` | `review-snapshot.ts` 单源快照锁定；`export-b29.pdf` **`check_pdf.py` 6/6 OK**；`export-mixed.pdf` 仅含 `2024-07` 与 `2025-10`，零 `R01C10`/`2021-10` | **通过** |
| **B06** | P0 | 草稿签发分界 | 待补证与签发状态易混 | 存在矛盾/未定/冲突阻断安全定稿复制；人工裁决、复核分离与确认签发冻结完整保留 | **通过** |
| **B07** | P1 | 月报索引 | 目录与官方发布期次/链接待精校 | `lake-reports.ts` 精确匹配发布日期、PDF 页码、第 3.1 节与精确条目 URL | **通过** |
| **C01** | P0 | 初次进入 | 首次打开为 62 字只读示例，移动端主按钮底边 `1135.2px` 超出首屏 | 默认空白可编辑；浅色投屏主主题；`390×844` 输入底 `580px`、主按钮底 `663px`（首屏内），高 `44px` | **通过** |
| **C02** | P0 | 保护草稿 | 重复点演示会覆盖或清空用户草稿 | 示例独立预览不覆盖个人草稿，支持返回恢复与可撤销清空；长文分段切换保留已改内容 | **通过** |
| **C03** | P0 | 正文可读 | 20 次输入出现 0 宽 `.claim-part-text`；草稿计数与导入按钮挤压折行 | `.claim-parts` 纵向网格防零宽（0/32）；修复 `38 / 600` + `清空` + `导入 .txt/.md` 单行齐平 | **通过** |
| **C04** | P1 | 移动和键盘 | 132 按钮时间轴拥挤、部分浅色对比不足 | 7 视口 `320–1920` 及 **200% 缩放（`720×450@2x`）零横向溢出**；Tab、`Escape` 还焦、方向键移标通过；全页 `lowContrastCount: 0` | **通过** |
| **D01** | P0 | 先显示可读图 | 3 轮冷开 ready 中位 **`8,449 ms`** | 5 轮冷开：2D 格网可选 **`48–283 ms`**，基础可见 **`611–1303 ms`**，地形可用 **`781–1459 ms`**；5 轮热返回 **`469–593 ms`** | **通过** |
| **D02** | P0 | 故障隔离 | 拦截 `laoyuhe-elevation.png` 后整张三维图退化为静态图（`ready: 0`） | 仅捞鱼河口提示降级（`"捞鱼河口局部高程未加载，已沿用全湖地形与可读数格网"`），全湖三维与 281 格仍可交互；无 WebGL 切至 281 格可点读 2D SVG 图 | **通过** |
| **D03** | P0 | 移动和镜头 | `west` 切镜最大帧 `58.2 ms`（p95 `33.4 ms`） | DPR=1 平移 p50/p95 **`8.3/8.4 ms`**、切镜 **`8.3/16.5 ms`**；DPR=2 平移 p50/p95 **`8.3/8.6 ms`**、切镜 **`8.3/16.7 ms`**；最大连续 >50ms 帧数为 **`1`** | **通过** |
| **D04** | P1 | 底图范围与视角 | `56°` 开场且南侧覆盖边界混用 | 默认 `34°`、俯视 `0°`；纳入 `water-reference-2021.json` 注明 ESA WorldCover 2021 仅作位置参考；超 z13/z16 明确提示 | **通过** |
| **D05** | P1 | 播放与状态 | 定时推进与标签年月风险 | `playing` 逐帧推进互斥不重入、空月留空标注、切区/滑块版本号防串扰 | **通过** |
| **E01** | P0 | 遥感配准 | 1024px 宽指数层比例变形至 **`2.103`**（1440px 为 `1.77`） | `EPSG:32648` 统一画布锁定：`1440×900`、`1024×768`、`390×844` 比例均为 **`1.00`**；`verify_remote_coords.mjs` **108/108** 全对 | **通过** |
| **E02** | P0 | 原值与掩膜 | `preview.png` 反查无法提供真值 | 前端直接加载 `20 m` `Float32` 二进制（`*.bin`）与 `aoi-mask.bin`；草海 `R46C36` 实读 **`-0.007132955826818943`**；缺测斜纹不补零 | **通过** |
| **E03** | P1 | 同景卷帘 | 仅静态叠图且重复显示 2024 参考影像 | 默认同景 `2025-12-31` `10 m` 真彩 vs `20 m` Float32 卷帘 + 同步三联图；切换 2024 EOX 显示跨年提醒；拖动卷帘/缩放窗宽不改读数 | **通过** |
| **E04** | P1 | 切换性能 | 存在混合切换竞态风险 | 30 次快速连切指标（FAI/MNDWI/NDVI）通过 `reqSeqRef` + `AbortController` 隔离无残留，最终读数严格恒定 | **通过** |
| **F01** | P1 | 统计对照 | 全样本与共同样本方向相反易误解 | 同零线双向发散对照图直标 **`+1.51`、`−1.52`、`+3.40` 个百分点**，支持复制规范简报措辞；修复相邻年份 `markLine` 标签不重叠 | **通过** |
| **F02** | P1 | AI 增量 | 规则、Mock、Live 指标口径混用 | 保留两步发送确认；增量卡清晰区分规则与 AI 补充，429/1305 与 504 超时分支可区分并支持一键重试；`benchmark_claim_parser.mjs` 100% schema 通过、0 幻觉数字 | **通过** |
| **G01** | P0 | 回归与发布核对 | 基线仅局部脚本适配 | `npm test` + `verify:release` + `test:ai` + `test:remote` + `verify:demo` + CI 5 项浏览器脚本（含 `532.4 KiB` 首屏线上预算）全部通过 | **通过** |
| **G02** | P0 | 参赛打包 | 保留 `submission/` 只读底稿 | 严格未改动 `submission/`；输出离线包、校验清单与本文档截图对比资产 | **通过** |

---

## 二、核心自动化验证汇总（最后一次源码修改后）

- **构建与包体预算**（`npm run build` & `measure_first_screen.mjs`）：
  - Entry JS/CSS gzip：`175.7 KiB / 200 KiB`；Review：`199.1 KiB / 200 KiB`；Annual：`192.5 KiB / 200 KiB`；静态首屏资源：`0.0 KiB`。
  - 导出站整页首屏实测传输（`1440×900`）：**`532.4 KiB`**（`< 600 KiB` 预算，共 25 个请求，`heroIndependentOfSnapshot: true`，首页首屏图片请求 `0`）。
- **规则与空间准确性**：
  - `check.mjs`：**32/32**（`未满足 0/32`）
  - `verify_handbook_32.mjs`：**32/32**（漏检 0%，误拦 0%，定位 100%，无据新增 0）
  - `verify_remote_coords.mjs`：**108/108**（9 幅栅格 12 点位投影反算 + Float32 真值核对）
  - `build_spatial_assets.py --bins-only`：3 处样区共 12 个 `.bin`（`aoi-mask.bin` + 3 指标 `f32.bin`）从受管 `.tif` 无外部依赖重算并严格匹配 `manifest.json` SHA-256。
  - `verify_blind_eval.mjs --split all --enforce-gate`：120 句盲测 `off` 规则精准度 `80.0%` / 风险标签 `79.8%`；`mock` `83.3%` / `84.5%`；均实现 **0 安全违规**、**100.0% 风险检出（84/84）**、**0.0% 通用未知**。
- **全量回归与浏览器验收**：
  - `npm test`（含 `verify:window`、`test:recovery`、`test:validation`、`test:web` 等全部模块）、`test:ai`、`test:remote`、`verify:demo`、`verify_pdf_audit_fixes.mjs`、`verify:release -- --local-only` 全部通过（退出码 0）。
  - CI 浏览器矩阵：`test:browser`（390/1366/1920）、`test:browser-public`（390/1366/1920，`0` 控制台/页面报错）、`verify_offline.mjs`（断网 SVG 2D 退路 + PDF/ZIP/XLSX 导出）、`verify_fix_brief.mjs`（8 句手工回归 + 429/504/Conflict 卡片 + 375px `0` 溢出）、`verify_public_demo.mjs`（4 视口 zero low-contrast、CLS `0.0005` @ `1440×900`）。

---

## 三、修改前后界面对比截图索引

> 改前现网基线截图位于 [`docs/screenshots/before/`](screenshots/before/)，改后实测截图位于 [`docs/screenshots/after/`](screenshots/after/)。

| 场景 | 改前基线 (`before/`) | 改后实测 (`after/`) | 主要变化摘要 |
|---|---|---|---|
| 桌面首页（1440×900） | [tab0-home-1440x900.png](screenshots/before/tab0-home-1440x900.png) | [home-light-1440x900.png](screenshots/after/home-light-1440x900.png) / [home-dark-1440x900.png](screenshots/after/home-dark-1440x900.png) | 默认浅色投影主题；直接可输入；去掉指标墙与冗余徽标；CLS `0.0005` |
| 移动端首屏（390×844） | [tab0-home-390x844.png](screenshots/before/tab0-home-390x844.png) | [home-light-390x844.png](screenshots/after/home-light-390x844.png) | 输入框与「核对这句话」主按钮（44px）直接落于首屏内，零横向溢出 |
| 核查证据单行对照（B17） | — | [case-B17.png](screenshots/after/case-B17.png) | 单格原值比对、最小修订对比、「38 / 600 · 清空 · 导入 .txt/.md」单行齐平 |
| 三维定位全湖视角 | [tab1-3d-1440x900.png](screenshots/before/tab1-3d-1440x900.png) | [map3d-1440x900.png](screenshots/after/map3d-1440x900.png) | 渐进加载（5 轮冷开可见 `611–1303ms`）；单图例与 132 期走势侧栏 |
| 局部高程故障隔离 |（原阻断全图退化为静态图）| [map3d-laoyuhe-fault.png](screenshots/after/map3d-laoyuhe-fault.png) | 捞鱼河口缺失高程时仅局部降级并保活全湖与 281 格；下拉框高对比可读 |
| 无 WebGL 2D 退路 |（仅静态图）| [map3d-no-webgl-fallback.png](screenshots/after/map3d-no-webgl-fallback.png) | 全量 281 格 2D SVG 图可点击/键盘切换读数；浅色暖底深琥珀状态条 |
| 遥感同景卷帘（1:1） | [tab2-remote-1440x900.png](screenshots/before/tab2-remote-1440x900.png) | [rs-swipe-1440x900.png](screenshots/after/rs-swipe-1440x900.png) | `10 m` 真彩 + `20 m` Float32 同 UTM 32648 坐标系严格 1:1；R46C36 恒定 `-0.007133` |
| 遥感同步三联图 | — | [rs-three-up-1440x900.png](screenshots/after/rs-three-up-1440x900.png) | FAI / MNDWI / NDVI 同步像元光标准星与斜纹缺测标识 |
| 2024 vs 2025 反转对照 | — | [reversal-chart-1440x900.png](screenshots/after/reversal-chart-1440x900.png) | 同零线发散条直标 `+1.51 / -1.52 / +3.40` pp 与简报规范措辞复制 |
| 并列分区月报对照（N03） | 并列句跨区跳match、0/108 覆盖 | [01-parallel-zones-conflict.png](screenshots/after/01-parallel-zones-conflict.png) | `草海 相符 / 外海 矛盾` 分区表格、`108/108` 双对象月报引证 |
| AI 分歧拦截与可点击 PDF | 解析冲突未拦定稿、写「0 处未纠正」 | [02-ai-conflict-blocked.png](screenshots/after/02-ai-conflict-blocked.png) | 顶栏切至 `解析不一致 · 待人工复核`、阻断区明示分歧、PDF 含 `[E1]` 与可点击 URI |
| 遥感色标与 104×104 点读 | 直进 `?scene=overview` 色带 0px；移动端 54 处点偏 | [03-rs-legend-pixel-readout.png](screenshots/after/03-rs-legend-pixel-readout.png) | 内容区命中（1440×900 & 390×844 均为 `0` 错点）、5 档 `colorForIndexValue` 同源色带与缺测占比卡 |
| 三维高清近景与视野状态 | Z15+ 未按需补齐 HD；切站残留旧标签 | [04-3d-hd-closeup.png](screenshots/after/04-3d-hd-closeup.png) | `zoom >= 14.2` 叠加 `haigeng-hd`/`caohai-hd`/`xishan-hd`、`z-index` 修复、`当前视野` / `已选格网` 分离 |

---

## 四、Round-02（RETEST 02）复测套件专项验收（针对 `Antigravity_复测用例与验收脚本.zip`）

- **`check.mjs`（32 句基础）**：**32/32**（`未满足 0/32`）。
- **`challenge.mjs`（40 句挑战）**：基线 `35/40` → 改后 **`40/40`**（攻克 `N03`/`N04` 并列分区、`N23` 多格共有值、`N24`/`N25` 同句唯一主语省年月份继承，严守 `N38`/`N39` 不跨句借用）。
- **`matrix.mjs`（108 句并列分区矩阵）**：基线 `错句获全支持 30`、`覆盖双对象 0/108` → 改后 **`错句获全支持 0`、`真句全支持 18/18`、`覆盖双对象 108/108`、`满足双对象+裁决 108/108`**。
- **`repeat.mjs`（年际样本反转复算）**：26 期月报目录、2024 vs 2025 `paired=2104` / `-1.5209 pp` 与 `YearExplorer`「带出处去核查」往返重算及同年份 `持平` 防零值方向条验证全过。
- **`pixels.mjs`（108 点遥感像元与色带）**：桌面 `1440×900` **`108/108`（`incorrect: 0`，色带 `685.3 px`）**；手机 `390×844` 由基线 `54` 处偏移降至 **`0`（`108/108`，色带 `243.6 px`）**；`--outline-control` **`108/108`**；色带起止及四分位/中点色标经实时 CSS 计算与 `colorForIndexValue()` 完全对齐。
- **`submission/*.md` 口径同步**：按现行界面按钮名（「检查这句的含义（AI）」「确认执行 AI 结构化解析」「AI 解析示例」「带出处去核查」）、**26 期**湖体月报及 **120 句**分层评测（`dev40` / `holdout40` / `holdout2_40`）完成同步并通过 `verify_release --local-only` 与 `verify_submission_consistency.mjs`。
