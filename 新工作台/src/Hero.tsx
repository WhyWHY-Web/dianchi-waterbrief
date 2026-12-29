import { ArrowRight, Download } from 'lucide-react'
import './hero.css'

export const RELEASE_ZIP_URL =
  'https://github.com/WhyWHY-Web/dianchi-waterbrief/releases/tag/v1.0.0-dianchi'

export function Hero({
  evidenceCount,
  totalEvidenceCount = 20299,
  onInspectDemo,
  onOpenSources,
}: {
  evidenceCount: number
  totalEvidenceCount?: number
  onInspectDemo: () => void
  onOpenSources: () => void
}) {
  return (
    <section className="dc-hero" aria-labelledby="hero-title">
      <div className="dc-hero-copy">
        <p className="dc-hero-eyebrow">滇池 · 2015—2025 · 281 格 × 132 月证据档案</p>
        <h1 id="hero-title" className="dc-hero-title">
          <span className="dc-hero-line">
            <span className="dc-hero-chunk">一份水华简报，</span>
            <span className="dc-hero-chunk">4 处越界。</span>
          </span>
          <span className="dc-hero-line">每一句，都能回到某格某月。</span>
        </h1>
        <p className="dc-hero-sub">
          把 Sentinel-2 格网、国考断面月报和人工裁决锁进同一条证据链。AI 只审措辞，规则只认证据，签发必须由人。
        </p>
        <div className="dc-hero-actions">
          <button type="button" className="dc-hero-primary" onClick={onInspectDemo}>
            查看示例核查
          </button>
          <a className="dc-hero-secondary" href={RELEASE_ZIP_URL} target="_blank" rel="noreferrer">
            <Download size={16} aria-hidden="true" />
            下载离线包
          </a>
        </div>
        <ul className="dc-hero-trust" aria-label="核心可验证指标">
          <li>1 处矛盾 + 3 处证据不足/范围不明 · 首句 {evidenceCount} 条 / 四句合计 {totalEvidenceCount.toLocaleString('en-US')} 条</li>
          <li>281 格 × 132 月 = 37,092 个格期</li>
          <li>本地优先 · 离线可用 · 数据不出内网</li>
          <li>一页会审单 + 10 文件交接包</li>
        </ul>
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
