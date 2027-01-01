import { Download, Info, Sparkles } from 'lucide-react'
import { APP_VERSION, DATA_WINDOW, RELEASE_ZIP_URL as VERSION_ZIP_URL } from './version.ts'
import './hero.css'

export const RELEASE_ZIP_URL = VERSION_ZIP_URL

export function Hero({
  onInspectAiDemo,
  onOpenSources,
  onOpenReversal,
}: {
  evidenceCount?: number
  totalEvidenceCount?: number
  onInspectDemo?: () => void
  onPasteDraft?: () => void
  onInspectAiDemo: () => void
  onOpenSources: () => void
  onOpenReversal?: () => void
}) {
  return (
    <section className="dc-hero dc-hero-compact" aria-labelledby="hero-title">
      <div className="dc-hero-intro">
        <div className="dc-hero-copy">
          <h1 id="hero-title" className="dc-hero-title">
            这句话，能写进简报吗？
          </h1>
          <p className="dc-hero-sub">
            给水环境简报撰稿人。核对水质等级、格网数值和结论范围，查看出处与修改建议。
          </p>
        </div>
        <div className="dc-hero-meta-links">
          <button type="button" className="dc-hero-link-btn" onClick={onOpenSources}>
            <Info size={14} aria-hidden="true" />
            方法与来源（{DATA_WINDOW.cells} 格 · 首个有效月 {DATA_WINDOW.firstValidMonth}）
          </button>
          <button type="button" className="dc-hero-ai-link" onClick={onInspectAiDemo}>
            <Sparkles size={14} aria-hidden="true" />
            AI 解析示例
          </button>
          {onOpenReversal&&<button type="button" className="dc-hero-link-btn" onClick={onOpenReversal}>
            同一份数据，为何一升一降？
          </button>}
          <a className="dc-hero-download-link" href={RELEASE_ZIP_URL} target="_blank" rel="noreferrer">
            <Download size={14} aria-hidden="true" />
            离线包 {APP_VERSION}
          </a>
        </div>
      </div>
    </section>
  )
}
