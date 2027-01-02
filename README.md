# 滇池水华简报核查台（dianchi-waterbrief `v2.0.0`）

把 **Sentinel-2 250 m FAI 格网（281 格 × 132 月）**、**20 m 同景 Float32 像元（EPSG:32648）**、**63 格河口岸带 NDVI**、**生态环境部 26 期湖体月报** 与 **可追责一页核查单** 锁进同一条可溯源证据链。规则只认证据，AI 只抽脱敏要素，签发必须由人。

- **国内主访问入口（腾讯云 CloudBase）**：[https://dianchi-prod-d4gr6rxhz6b8abea4-1540439561.tcloudbaseapp.com](https://dianchi-prod-d4gr6rxhz6b8abea4-1540439561.tcloudbaseapp.com)
- **GitHub 主仓库与 Pages 镜像**：[WhyWHY-Web/dianchi-waterbrief](https://github.com/WhyWHY-Web/dianchi-waterbrief) · [GitHub Pages](https://whywhy-web.github.io/dianchi-waterbrief/) · [Gitee 镜像](https://gitee.com/why20060912/dianchi-evidence)
- **离线发布包与文档**：[`v2.0.0` 最新定稿离线包](https://github.com/WhyWHY-Web/dianchi-waterbrief/releases/tag/v2.0.0) · [版本事实真相表](新工作台/data/version-facts.json) · [可复现输出实录](docs/demo-output.txt) · [安全与隐私](docs/安全与隐私.md)

```powershell
cd 新工作台
npm.cmd ci
npm.cmd run build
node tools/gate.mjs                      # 31 条多分区与复合句门禁（31/31 通过，0 误支持）
node tools/verify_remote_coords.mjs      # 108 样点 20 m Float32 坐标反演全对（草海 R46C36 = -0.007133）
node tools/verify_blind_eval.mjs --split all --ai-flag off --enforce-gate
node tools/verify_submission_consistency.mjs
npm.cmd run verify:demo
npm.cmd run verify:window                # 校验 132 期 = 35 个月前导空窗 + 97 个月覆盖跨度（首个有效月 2017-12）
npm.cmd start                            # 启动本机读写服务 http://127.0.0.1:8732/
```

## `v2.0.0` 四视图编辑式架构（2015–2025 滇池档案）

1. **简报核查（48/52 编辑式主入口）**：左栏宋体「这句话，能写进简报吗？」+ 单个主 CTA「核对这句话 →」+ 两条引导 path，右栏全湖 281 格 SVG 概览；内置原子分句月报校验（`2025-10` 逐区水质与富营养状态对照，`31/31` 全过）、**同景取数对照**（揭示草海 20 m `R46C36 = -0.007133` 与 250 m `R12C04 = -0.0070173` 尺度差异）、`采用建议并复查` 后显式维持 `未签发` 与可控 `AI 结构化解析（实验性）`（默认关闭、两步确认、可选跨句 `relation_spans`、并发 `draftVersion` 防篡改、冲突并列阻断定稿复制）。
2. **三维定位（湖体优先快启 + `activeLayer` 同步）**：取消默认阻塞海外底图改为图层菜单按需加载（离线包已移除 Esri 切片，仅含 EOxCloudless/Terrarium/WorldCover/OSM）；Playwright `20` 轮冷启实测 `selectionReady` P50 `711 ms` / P95 `961 ms`，`terrainReady` **P50 `1444 ms` / P95 `1496 ms`**，10 秒连续拖动 `1199` 帧间隔 **P50/P95 `8 ms`、`0` 长任务**；支持「全湖 / 北岸格网 / 当前格 / 切到俯视 0° / 望西山」5 预设、281 水域与 63 岸带 NDVI 同步下拉、缺测断开折线与无 WebGL 281 格 SVG 退路，并支持 `2025-12` 一键跳往「核对同景像元 →」。
3. **影像对照（20 m `8×` 放大镜 + 原值不截断）**：支持 **`细看 8×`（`1.25 米 / 屏幕像素`）**、`250 m` 格界框叠置、离屏渲染缓存、响应式三联图与「固定域 / 本景 P2–P98 拉伸」（仅改伪彩色域，点读永远返回 Float32 原值）；`10` 轮点读冷启 **P50 `505 ms` / P95 `529 ms`**。
4. **核查单（统一 `ReviewSnapshot` 与全套评测）**：弹出与导出一致展示「改前原句 · 改前为什么错 · 当前复查稿 · 证据标识 · AI 校验记录 · 签发状态」与 PDF/ZIP/XLSX 交接；首页剥离 `maplibre-gl` 传递依赖后，静态包首屏整页传输降至 **`567.9 KiB`（`<= 600 KiB`）**；全套 120 句分层冻结评测 **安全违规 0**、`dev40 / holdout40` 审慎误报 `0.0%`，`16` 题线上实测（`https://ai.hicedu.cn/` · `glm-4-flash-250414`）`0` 失败、`L = 0`、`5` 组跨句 `relation_spans`，8 档视口 `0` 横向溢出 `0` 按钮遮挡（未开展外部真人对照试用，不虚报节时比例）。

## 目录与文档索引

| 路径 | 用途 |
|---|---|
| `新工作台/` | React + TypeScript 前端、Node 服务、[version-facts.json](新工作台/data/version-facts.json) 与自动化验收（[产品说明](新工作台/README.md)） |
| `系统/data/` | 原始只读历史研究数据源（严格隔离保持不改） |
| `docs/` | 设计简报、前后台对比截图、`v2-upgrade/` 验收证据与 `demo-output.txt` |
| `submission/` | [方案说明](submission/方案说明.md)、[解决方案-蓝桥杯版](submission/解决方案-蓝桥杯版.md)（含 `.docx`）、[作品说明书](submission/作品说明书.md)、[评审一页纸](submission/评审一页纸.md)、[165 秒演示脚本](submission/演示视频脚本.md)、[答辩 10 问](submission/答辩10问.md)、[评委 3 次点击卡](submission/评委现场3次点击卡.md) |
| [LICENSE](LICENSE) | MIT 开源协议及 Sentinel-2 / EOxCloudless (CC BY-NC-SA 4.0) / Terrarium / WorldCover (CC BY 4.0) / ERA5 / NOAA / 生态环境部公开数据署名 |
