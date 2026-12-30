# AGENTS.md

**滇池水华简报核查台（`dianchi-waterbrief`）** 项目指南。**当前唯一在维护的对外主产品位于 `新工作台/`**；历史金沙江流域科研数据与兼容夹具仅作只读归档保留，详见 [docs/legacy-jinsha.md](docs/legacy-jinsha.md)。

## 先看哪里

- 仓库总览：`README.md`
- 产品定位与边界：`PRODUCT.md`
- 工程与回归说明：`新工作台/README.md`
- 历史金沙江归档隔离说明：`docs/legacy-jinsha.md`
- 前端源码：`新工作台/src/`
- 后端源码：`新工作台/server/`（Node + TypeScript，`node --experimental-strip-types`）
- 数据导入、导出脚本：`新工作台/scripts/`、`新工作台/tools/`

## 常用命令（在 `新工作台/` 下执行）

```bash
npm run dev        # 开发服务器 http://127.0.0.1:5173/
npm start          # 本地后端服务（Node，读取 系统/data 与 新工作台/data）
npm run build      # 类型检查 + 打包 + 首屏校验
npm run export:web # 导出静态站点
```

## 不要读取的目录（体积大、与任务无关）

- `新工作台/node_modules/`、`新工作台/dist/`、`新工作台/tmp/`
- `系统/data/` 下的二进制与切片：`*.bin`、`detail/`、`tiles/`、`regional-dem/`、`terrain/`、`rsei/`、`lulc/`、`nightlight/`、`population/`
- `系统/data/**/*.json` 只在需要确认字段时按单个文件读取，不要整目录检索
- `dist/*.zip`、`*.tar.gz`
- `.git/`、`node_modules/`、任意 `__pycache__/`

## 目录约定（含 Legacy 金沙江数据隔离）

- `系统/data/` 是**只读历史数据源与兼容归档**（包含前期金沙江生态样本与滇池源资产），`新工作台/server/index.ts` 通过 `JINSHA_WORKBENCH_SOURCE`（默认 `../系统/`）读取，不要随意移动、删改或用于对外滇池主界面展示。
- 静态资源映射集中在 `新工作台/server/index.ts` 的 `sourceAssets` 表。
- 旧版 Python 系统已清理；前端历史兼容文件（如 `preset-archives.json` 中的 `jinsha-evidence-v1`）仅用于旧底座回归兼容，不做静默删除。

## 注意

- 修改产品后完成构建和回归检查，并将本次产品改动合入 `main`。GitHub Actions 自动发布到公开站点，交付前检查发布成功，且线上 `RELEASE.json` 的 `gitCommit` 与本次发布提交一致。
- 不要把 `*.bin`、`*.sqlite`、`tiles/`、`node_modules/` 提交进仓库。
- 修改评分指标或数据字段前，先读 `新工作台/README.md` 与 `submission/作品说明书.md` 里对应的说明，不要凭猜测改。
