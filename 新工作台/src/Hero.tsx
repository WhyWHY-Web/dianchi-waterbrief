import { ArrowRight, ClipboardPaste, Download } from 'lucide-react'
import './hero.css'

export const RELEASE_ZIP_URL =
  'https://github.com/WhyWHY-Web/dianchi-waterbrief/releases/tag/v1.0.0-dianchi'

export function Hero({
  evidenceCount,
  totalEvidenceCount = 20299,
  onInspectDemo,
  onPasteDraft,
  onOpenSources,
}: {
  evidenceCount: number
  totalEvidenceCount?: number
  onInspectDemo: () => void
  onPasteDraft: () => void
  onOpenSources: () => void
}) {
  return (
    <section className="dc-hero" aria-labelledby="hero-title">
      <div className="dc-hero-copy">
        <p className="dc-hero-eyebrow">滇池 · 研究窗 2015—2025（首个有效月 2017-12）· 281 格 × 132 月证据档案</p>
        <h1 id="hero-title" className="dc-hero-title">
          <span className="dc-hero-line">
            <span className="dc-hero-chunk">水华简报发出前，</span>
            <span className="dc-hero-chunk">先查哪句话证据不足</span>
          </span>
        </h1>
        <p className="dc-hero-sub">
          对照草海和外海北岸格网及生态环境部湖体月报，标出缺测、范围和归因风险。AI 只审措辞，规则只认证据，签发必须由人。
        </p>
        <div className="dc-hero-actions">
          <button type="button" className="dc-hero-primary" onClick={onPasteDraft}>
            <ClipboardPaste size={16} aria-hidden="true" />
            粘贴脱敏简报
          </button>
          <button type="button" className="dc-hero-secondary" onClick={onInspectDemo}>
            查看示例
          </button>
          <a className="dc-hero-download-link" href={RELEASE_ZIP_URL} target="_blank" rel="noreferrer">
            <Download size={15} aria-hidden="true" />
            下载离线包
          </a>
        </div>
        <details className="dc-hero-trust-wrap" open>
          <summary className="dc-hero-trust-summary">数据口径与运行边界</summary>
          <ul className="dc-hero-trust" aria-label="核心可验证指标">
            <li>示例 1 处矛盾 + 3 处证据不足/范围不明 · 首句 {evidenceCount} 条 / 四句合计 {totalEvidenceCount.toLocaleString('en-US')} 条</li>
            <li>281 格 × 132 月 = 37,092 格期 · 缺测分四类（无入选影像 14,612 · 云雪掩膜 3,383 · 覆盖不足 926 · 无有效反射率 175）</li>
            <li>默认本地核查；开启云端复核后会向 ai.hicedu.cn 发送原句与必要证据，请先脱敏</li>
            <li>完整离线请先下载网页包并启动本地服务 · 一页核查单 + 10 文件交接包</li>
          </ul>
        </details>
      </div>

      <aside className="hero-proof" aria-label="示例核查对照">
        <div className="hero-proof-head">
          <span className="hero-proof-tag">示例 · 已核查</span>
          <span className="hero-proof-verdict">矛盾</span>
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
            同断面同月实测仍需补证（来源：生态环境部湖体月报）
            <button type="button" className="hero-proof-source-btn" onClick={onOpenSources}>
              查看数据与口径
            </button>
          </small>
        </div>
        <div className="hero-proof-foot">
          <button type="button" className="hero-proof-link" onClick={onInspectDemo}>
            查看第 1 句 {evidenceCount} 条逐期证据 <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
      </aside>
    </section>
  )
}
