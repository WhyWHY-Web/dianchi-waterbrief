import { useEffect, type RefObject } from 'react'

const PILL_CONTAINERS = '.desk-nav, .overview-subnav, .mt-stages, .research-mode-switch'

// UI v2: keep navigation pill alignment smooth while removing pointer-tracking
// spotlight glows and animated counter jumps so numbers remain steady and readable.
export function useObservatoryFx(rootRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = rootRef.current
    if (!root) return

    const syncPills = () => {
      const containers = root.querySelectorAll<HTMLElement>(PILL_CONTAINERS)
      for (const container of containers) {
        let pill = Array.from(container.children).find(
          (child): child is HTMLElement => child.classList.contains('obs-pill')
        )
        const activeBtn = container.querySelector<HTMLElement>(
          'button[aria-current="page"], button[aria-pressed="true"]'
        )
        const activeRect = activeBtn?.getBoundingClientRect()
        const containerRect = container.getBoundingClientRect()

        if (!activeBtn || !activeRect || activeRect.width < 4 || activeRect.height < 4) {
          if (pill) pill.style.opacity = '0'
          container.removeAttribute('data-obs-pill-ready')
          continue
        }

        if (!pill) {
          pill = document.createElement('span')
          pill.className = 'obs-pill'
          pill.setAttribute('aria-hidden', 'true')
          container.prepend(pill)
        }

        const left = activeRect.left - containerRect.left + container.scrollLeft
        const top = activeRect.top - containerRect.top + container.scrollTop
        pill.style.width = `${activeRect.width.toFixed(1)}px`
        pill.style.height = `${activeRect.height.toFixed(1)}px`
        pill.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`
        pill.style.opacity = '1'
        container.setAttribute('data-obs-pill-ready', '1')
      }
    }

    let syncFrame = 0
    const scheduleSync = () => {
      if (syncFrame) return
      syncFrame = window.requestAnimationFrame(() => {
        syncFrame = 0
        syncPills()
      })
    }

    scheduleSync()

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.target instanceof Element && mutation.target.classList.contains('obs-pill')) continue
        scheduleSync()
        return
      }
    })
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-current', 'aria-pressed', 'hidden'],
    })

    const resizeObserver = new ResizeObserver(() => scheduleSync())
    resizeObserver.observe(root)
    window.addEventListener('resize', scheduleSync, { passive: true })

    return () => {
      window.removeEventListener('resize', scheduleSync)
      observer.disconnect()
      resizeObserver.disconnect()
      if (syncFrame) window.cancelAnimationFrame(syncFrame)
    }
  }, [rootRef])
}
