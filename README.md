# 滇池水华简报核查台（dianchi-waterbrief）

把 **Sentinel-2 250 m FAI 格网（281 格 × 132 月）**、**63 格河口岸带 NDVI**、**生态环境部 24 期湖体月报** 与 **人工复核签发台账** 锁进同一条可溯源证据链。规则只认证据，AI 只审隐晦措辞，签发必须由人。

- **国内主访问入口（腾讯云 CloudBase）**：[https://dianchi-prod-d4gr6rxhz6b8abea4-1540439561.tcloudbaseapp.com](https://dianchi-prod-d4gr6rxhz6b8abea4-1540439561.tcloudbaseapp.com)
- **GitHub 主仓库与 Pages 镜像**：[WhyWHY-Web/dianchi-waterbrief](https://github.com/WhyWHY-Web/dianchi-waterbrief) · [GitHub Pages](https://whywhy-web.github.io/dianchi-waterbrief/) · [Gitee 镜像](https://gitee.com/why20060912/dianchi-evidence)
- **离线分发包与复现**：[v1.4.0 最新定稿离线包](https://github.com/WhyWHY-Web/dianchi-waterbrief/releases/tag/v1.4.0)（[v1.3.0 历史版本](https://github.com/WhyWHY-Web/dianchi-waterbrief/releases/tag/v1.3.0)、[v1.2.0 历史版本](https://github.com/WhyWHY-Web/dianchi-waterbrief/releases/tag/v1.2.0)、[v1.1.0 历史版本](https://github.com/WhyWHY-Web/dianchi-waterbrief/releases/tag/v1.1.0)、[v1.0.0-dianchi 历史版本](https://github.com/WhyWHY-Web/dianchi-waterbrief/releases/tag/v1.0.0-dianchi)）· [可复现输出实录](docs/demo-output.txt) · [基层部署说明](docs/部署说明-基层单位.md) · [安全与隐私](docs/安全与隐私.md)

```powershell
cd 新工作台
npm.cmd ci
npm.cmd run build
npm.cmd run verify:demo   # 输出 4 句判定、401 条逐期证据与 H03 回放至 docs/demo-output.txt
npm.cmd run verify:window # 校验 132 期 = 35 个月前导空窗 + 97 个月覆盖跨度（77 有效月 + 20 整月缺测）与四类缺测合计
npm.cmd start             # 启动本机读写服务 http://127.0.0.1:8732/
```

## 核心能力（2015–2025 滇池档案）

1. **简报核查（主工作台）**：草海与外海北岸 281 格 × 132 月（`2015-01—2017-11` 共 35 个月前导空窗，`2017-12—2025-12` 共 97 个月覆盖跨度含 77 个有效观测月与 20 个整月缺测；全期 `17,996` 有效 / `19,096` 缺测，不插值；四句示例共核对 `20,299` 条逐期记录，其中含 `19,096` 条缺测）；自动拦截四类高风险表述，点击证据定位至 `R01C10 | 2021-10 | -0.0176606` 及卫星底图，支持「一数三稿」（河长 / 科研 / 公众）、`?demo=ai` H03 示例回放与统一入口 **`AI 结构化解析（实验性）`**（默认 `glm-4-flash-250414`，两步确认 + 5.5 秒客户端串行队列，区分 `429/1305` 与 18 秒超时并提供原地「一键重试 AI 解析」）。
2. **三维演变（辅助视图）**：3× 浮雕地形与大气斜射光（支持 `海埂岸线 z18` 与 `高清卫星 z19`；无 WebGL 自动降级高清静态卫星图），联动展示 FAI ≥ P80、63 格 200 m 岸带 NDVI（`3,568` 有效 / `4,748` 缺测、`insufficient` 未定态）、ERA5 + NOAA 气候、生态环境部 24 期湖体月报（支持按年/全期筛选及一键复制引文，断面缺测直接提供实测录入跳转）及随包实时可用的 `滇池湖心/草海/海埂北岸` 7 天风向风速气温快照（支持一键联网刷新 Open-Meteo）。
3. **遥感与实测（辅助视图）**：EO Browser 风格地理配准叠置草海 / 海埂北岸 / 捞鱼河口 20 m GeoTIFF（FAI/NDVI/MNDWI）与 z14 真彩底图对照（0–100% 透明度滑块）及环湖五点水质/无人机实测录入（支持总磷 TP、氨氮、叶绿素 a、高锰酸盐指数、透明度、溶解氧与水温/水位/NDVI）。
4. **交接与审计（辅助视图）**：经办/复核分离，一键导出 **一页简报 PDF**、**10 文件 SHA-256 ZIP 交接包** 与 **5 工作表会审台账 XLSX**；离线与在线实测严格分层披露：`dev40` + `holdout1_historical` + 冻结全新未见 **`holdout2`**（40 句全盲集，纯规则检出 `100%` / 误报率 `8.3%`，Mock 与 Live 指标分栏记录；详见 [FIXES-v1.4.1.md](FIXES-v1.4.1.md)）。
5. **双站首屏与压缩发布**：GitHub Pages / Gzip 环境下空缓存首屏 **`555 KiB ≤ 600 KiB`**（本地导出预压 **`546.6 KiB`**）；CloudBase 静态托管虽已通过 [deploy_cloudbase_gzip.mjs](新工作台/scripts/deploy_cloudbase_gzip.mjs) 向 COS 写入 112 个 `Content-Encoding: gzip` 对象，但体验版默认域名 `*.tcloudbaseapp.com` 的 `tcbgw` 网关会流式解压返回明文（线上实测 **`1,029.8 KiB`**，需绑定备案自定义域名 + CDN 智能压缩方可对外保留 gzip/br），详细对比见 [FIXES-v1.4.1.md](FIXES-v1.4.1.md)。

## 目录、许可与文档索引

| 路径 | 用途 |
|---|---|
| `新工作台/` | React + TypeScript 前端、Node 服务与全套自动化回归（[产品说明](新工作台/README.md)） |
| `系统/data/` | 原始只读研究数据源（保持不改） |
| `docs/` | 设计简报、前后台对比截图、20 条自检、模型选型与交付报告 |
| `submission/` | 作品说明书、评审一页纸、500 字方案说明、165 秒演示脚本、答辩 10 问与评委 3 次点击卡 |
| [LICENSE](LICENSE) | MIT 开源协议及 Sentinel-2 / EOxCloudless / Terrarium / Esri / ERA5 / NOAA / 生态环境部公开数据署名 |

- 前期流域工程底座历史归档见：[docs/legacy-jinsha.md](docs/legacy-jinsha.md)
