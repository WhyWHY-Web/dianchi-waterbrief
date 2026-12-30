import { useState } from 'react'
import { Compass, RefreshCw } from 'lucide-react'
import { useRecovery } from './recovery-data'
import type { ForecastHour, ForecastSnapshot, ForecastStation } from '../server/live-types'

type NormalizedHour = {
  time: string
  windSpeed: number | null
  windDirection: number | null
  temperature: number | null
}

function compassDirection(deg: number | null): { dir: string; shoreHint: string } {
  if (deg === null || !Number.isFinite(deg)) return { dir: '—', shoreHint: '无风向读数' }
  const normalized = ((deg % 360) + 360) % 360
  const labels = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风']
  const idx = Math.round(normalized / 45) % 8
  const dir = labels[idx]
  if (idx >= 3 && idx <= 5) {
    return { dir, shoreHint: '偏南向风，注意草海/海埂北岸聚集风险' }
  }
  if (idx === 6 || idx === 7) {
    return { dir, shoreHint: '偏西向风，注意东岸/呈贡湾' }
  }
  return { dir, shoreHint: '常规岸线巡查' }
}

function prevailingDirection(values: number[]): number | null {
  if (!values.length) return null
  let sinSum = 0
  let cosSum = 0
  for (const deg of values) {
    const rad = (deg * Math.PI) / 180
    sinSum += Math.sin(rad)
    cosSum += Math.cos(rad)
  }
  if (Math.hypot(sinSum, cosSum) < 1e-6) return values[0]
  return ((Math.atan2(sinSum, cosSum) * 180) / Math.PI + 360) % 360
}

function normalizeHours(hours: ForecastHour[]): NormalizedHour[] {
  return hours.map((h) => ({
    time: h.time,
    windSpeed: h.windSpeed ?? h.wind_speed_10m ?? null,
    windDirection: h.windDirection ?? h.wind_direction_10m ?? null,
    temperature: h.temperature ?? h.temperature_2m ?? null,
  }))
}

export function ForecastPane() {
  const { value, retry, error } = useRecovery<{ snapshot: ForecastSnapshot | null; usable: boolean }>('/api/live/forecast')
  const [selectedId, setSelectedId] = useState('')
  const [liveOverride, setLiveOverride] = useState<{ stationId: string; retrievedAt: string; hours: NormalizedHour[] } | null>(null)
  const [liveLoading, setLiveLoading] = useState(false)
  const [liveNotice, setLiveNotice] = useState('')

  const batch = value?.snapshot
  const points = (batch?.stations ?? []).filter((s) => s.lon >= 102.4 && s.lon <= 103.1 && s.lat >= 24.4 && s.lat <= 25.5)
  const point: ForecastStation | undefined = points.find((s) => s.id === selectedId) ?? points[0]
  const activeHours: NormalizedHour[] =
    liveOverride && point && liveOverride.stationId === point.id
      ? liveOverride.hours
      : normalizeHours(point?.hours ?? [])
  const retrievedAt = liveOverride && point && liveOverride.stationId === point.id ? liveOverride.retrievedAt : batch?.retrievedAt ?? ''
  const isFreshSnapshot =
    Boolean(liveOverride && point && liveOverride.stationId === point.id) ||
    Boolean(batch && value?.usable && Date.parse(batch.validTo) > Date.now() && Date.now() - Date.parse(batch.retrievedAt) < 43200000)

  const days = [...new Set(activeHours.map((h) => h.time.slice(0, 10)))].slice(0, 7)

  async function refreshLiveFromOpenMeteo() {
    if (!point || liveLoading) return
    setLiveLoading(true)
    setLiveNotice('')
    try {
      const url = new URL('https://api.open-meteo.com/v1/forecast')
      url.searchParams.set('latitude', String(point.lat))
      url.searchParams.set('longitude', String(point.lon))
      url.searchParams.set('hourly', 'temperature_2m,wind_speed_10m,wind_direction_10m')
      url.searchParams.set('forecast_days', '7')
      url.searchParams.set('timezone', 'Asia/Shanghai')
      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const times: string[] = data?.hourly?.time ?? []
      const temps: (number | null)[] = data?.hourly?.temperature_2m ?? []
      const winds: (number | null)[] = data?.hourly?.wind_speed_10m ?? []
      const dirs: (number | null)[] = data?.hourly?.wind_direction_10m ?? []
      if (!times.length) throw new Error('无逐小时返回')
      const parsed: NormalizedHour[] = times.map((t, i) => ({
        time: t,
        temperature: typeof temps[i] === 'number' ? temps[i] : null,
        windSpeed: typeof winds[i] === 'number' ? winds[i] : null,
        windDirection: typeof dirs[i] === 'number' ? dirs[i] : null,
      }))
      setLiveOverride({ stationId: point.id, retrievedAt: new Date().toISOString(), hours: parsed })
      setLiveNotice(`已从 Open-Meteo 更新「${point.name}」今日起 7 天风温（仅供参考，不推算暴发概率）。`)
    } catch {
      setLiveNotice('当前处于离线或外网受限环境，已保留随包真实归档风温快照。')
    } finally {
      setLiveLoading(false)
    }
  }

  if (!point || !days.length) {
    return (
      <details className="dc-paper">
        <summary>七天风温参考</summary>
        <p>{error ? '风温快照读取失败，可点击重试。' : '未读取到滇池风温站点快照。'}</p>
        <button type="button" onClick={retry}>重新读取</button>
      </details>
    )
  }

  return (
    <article className="dc-paper" aria-label="七天风温与风向巡查参考">
      <div className="dc-row">
        <div>
          <h3 style={{ margin: 0 }}>
            <Compass size={16} aria-hidden="true" style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
            七天风温与风向参考
          </h3>
          <small style={{ color: 'var(--ui-muted)' }}>
            {isFreshSnapshot ? '实时 7 天预报' : `随包归档风温快照（采集于 ${retrievedAt.slice(0, 16).replace('T', ' ')} UTC）`} · {point.name}（{days.length} 天）
          </small>
        </div>
        <div className="dc-row">
          <select aria-label="风温参考点位" value={point.id} onChange={(e) => setSelectedId(e.target.value)}>
            {points.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => void refreshLiveFromOpenMeteo()} disabled={liveLoading}>
            <RefreshCw size={14} aria-hidden="true" />
            {liveLoading ? '正在联网更新…' : '联网刷新今日 7 天风温'}
          </button>
        </div>
      </div>
      {liveNotice && (
        <p role="status" style={{ fontSize: '13px', color: 'var(--ui-accent)', margin: '6px 0' }}>
          {liveNotice}
        </p>
      )}
      <div className="research-table" style={{ marginTop: 8 }}>
        <table>
          <thead>
            <tr>
              <th>日期</th>
              <th>主导风向</th>
              <th>风速 m/s</th>
              <th>气温 °C</th>
              <th>岸线巡查参考</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => {
              const rows = activeHours.filter((h) => h.time.startsWith(d))
              const windNums = rows.map((r) => r.windSpeed).filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
              const tempNums = rows.map((r) => r.temperature).filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
              const dirNums = rows.map((r) => r.windDirection).filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
              const dirInfo = compassDirection(prevailingDirection(dirNums))
              const maxWind = windNums.length ? Math.max(...windNums) : null
              const maxTemp = tempNums.length ? Math.max(...tempNums) : null
              const windStr = windNums.length ? `${Math.min(...windNums).toFixed(1)} – ${maxWind!.toFixed(1)}` : '缺测'
              const tempStr = tempNums.length ? `${Math.min(...tempNums).toFixed(1)} – ${maxTemp!.toFixed(1)}` : '缺测'
              const calmWarm = maxWind !== null && maxWind < 3.5 && maxTemp !== null && maxTemp >= 18
              const note = calmWarm ? `弱风偏暖，${dirInfo.shoreHint}` : dirInfo.shoreHint
              return (
                <tr key={d}>
                  <td>{d}</td>
                  <td>{dirInfo.dir}</td>
                  <td>{windStr}</td>
                  <td>{tempStr}</td>
                  <td>{note}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <small>来源：{batch?.source ?? 'Open-Meteo'}。仅供研判表层聚集与岸线巡查方位参考，断网保持随包归档数值，不能据此推算暴发概率。</small>
    </article>
  )
}
