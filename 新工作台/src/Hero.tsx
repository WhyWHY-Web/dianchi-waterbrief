import { ArrowRight, ClipboardPaste, Download, Sparkles } from 'lucide-react'
import { APP_VERSION, DATA_WINDOW, RELEASE_ZIP_URL as VERSION_ZIP_URL } from './version.ts'
import './hero.css'

export const RELEASE_ZIP_URL = VERSION_ZIP_URL

export function Hero({
  evidenceCount,
  totalEvidenceCount = 20299,
  onInspectDemo,
  onPasteDraft,
  onInspectAiDemo,
  onOpenSources,
}: {
  evidenceCount: number
  totalEvidenceCount?: number
  onInspectDemo: () => void
  onPasteDraft: () => void
  onInspectAiDemo: () => void
  onOpenSources: () => void
}) {
  return (
    <section className="dc-hero" aria-labelledby="hero-title">
      <div className="dc-hero-copy">
        <p className="dc-hero-eyebrow">给滇池水华简报撰稿人与复核人 · 发稿前实测核查</p>
        <h1 id="hero-title" className="dc-hero-title">
          <span className="dc-hero-line">
            <span className="dc-hero-chunk">简报发出前，</span>
          </span>
          <span className="dc-hero-line">
            <span className="dc-hero-chunk">先查哪句话</span>
            <span className="dc-hero-chunk">缺少实测依据。</span>
          </span>
        </h1>
        <p className="dc-hero-sub">
          粘贴脱敏初稿，系统自动对照卫星格网与生态环境部湖体月报，标出「把表层水华消退写成水质达标、把缺测当无藻、以局部代全湖、单一归因」等超出证据的说法（即「越界」）。规则只认证据；可选「AI 结构化解析（实验性）」仅抽取断言要素并交由本地规则核对，签发必须由人。
        </p>
        <div className="dc-hero-actions">
          <button type="button" className="dc-hero-primary" onClick={onPasteDraft}>
            <ClipboardPaste size={16} aria-hidden="true" />
            粘贴简报开始核查
          </button>
          <div className="dc-hero-secondary-links">
            <button type="button" className="dc-hero-secondary" onClick={onInspectDemo}>
              查看 4 句示例核查
            </button>
            <button type="button" className="dc-hero-ai-link" onClick={onInspectAiDemo}>
              <Sparkles size={14} aria-hidden="true" />
              看 AI 补充示例 →
            </button>
            <a className="dc-hero-download-link" href={RELEASE_ZIP_URL} target="_blank" rel="noreferrer">
              <Download size={15} aria-hidden="true" />
              下载 {APP_VERSION} 离线包
            </a>
          </div>
        </div>
        <details className="dc-hero-trust-wrap">
          <summary className="dc-hero-trust-summary">
            数据与口径 · {DATA_WINDOW.cells} 格 × {DATA_WINDOW.periods} 月（首个有效月 {DATA_WINDOW.firstValidMonth}，缺测不插值）
          </summary>
          <ul className="dc-hero-trust" aria-label="核心可验证指标">
            <li>
              {DATA_WINDOW.cells} 格 × {DATA_WINDOW.periods} 月 = {DATA_WINDOW.slots.toLocaleString('en-US')} 格期 · 有效{' '}
              {DATA_WINDOW.validSlots.toLocaleString('en-US')} / 缺测 {DATA_WINDOW.missingSlots.toLocaleString('en-US')}（首个有效月 {DATA_WINDOW.firstValidMonth}）
            </li>
            <li>
              缺测分四类：无入选影像 {DATA_WINDOW.gapCounts.noScene.toLocaleString('en-US')} · 云雪掩膜{' '}
              {DATA_WINDOW.gapCounts.cloudShadowSnow.toLocaleString('en-US')} · 覆盖不足 {DATA_WINDOW.gapCounts.lowCoverage} · 无有效反射率{' '}
              {DATA_WINDOW.gapCounts.noValidReflectance}
            </li>
            <li>默认本地核查；开启「AI 结构化解析（实验性）」需先在发送清单确认后向 ai.hicedu.cn 发送脱敏原句</li>
            <li>完整离线请下载 {APP_VERSION} 网页包并启动本地服务 · 一页核查单 + 10 文件交接包</li>
          </ul>
          <details className="dc-hero-window-note">
            <summary>为什么是 {DATA_WINDOW.periods} 期？（35 个月前导空窗 + 97 个月覆盖跨度 / 77 个有效观测月）</summary>
            <p>
              2015-01—2017-11 共 35 个月 281 格均无入选 Sentinel-2 L2A 影像；2017-12—2025-12 共 97 个月覆盖跨度，其中 77 个月有有效读数、20 个月因无入选影像或云雪遮挡整月缺测（累计 55 个空月、19,096 缺测格期）。保留 2015 起点是为了不挑起点，空窗不插值。
            </p>
          </details>
        </details>
      </div>

      <aside className="hero-proof" aria-label="示例核查对照">
        <div className="hero-proof-head">
          <span className="hero-proof-tag">示例 · 已核查</span>
          <span className="hero-proof-verdict">1 处矛盾 + 3 处缺证</span>
        </div>
        <div className="hero-proof-diff claim-diff">
          <p>
            原句：<del>草海水华暂时消退说明滇池水质已稳定达标。</del>
          </p>
          <p>
            建议：<ins>表层水华消退不等于水质达标。</ins>
          </p>
        </div>
        <div className="hero-proof-report">
          <strong>官方月报 2025-10：全湖 轻度污染 / 草海 良好</strong>
          <small>
            四句共核对 {totalEvidenceCount.toLocaleString('en-US')} 条逐期记录（含 19,096 条缺测）
            <button type="button" className="hero-proof-source-btn" onClick={onOpenSources}>
              查看数据与口径
            </button>
          </small>
        </div>
        <div className="hero-proof-foot">
          <button type="button" className="hero-proof-link" onClick={onInspectDemo}>
            查看第 1 句 {evidenceCount} 条逐期记录 <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
      </aside>
    </section>
  )
}
