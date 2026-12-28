import {useRecovery} from './recovery-data'
import type {ForecastSnapshot,ForecastHour} from '../server/live-types'

export function ForecastPane(){
  const {value,retry,error}=useRecovery<{snapshot:ForecastSnapshot|null;usable:boolean}>('/api/live/forecast')
  const batch=value?.snapshot
  const fresh=batch&&value?.usable&&Date.parse(batch.validTo)>Date.now()&&Date.now()-Date.parse(batch.retrievedAt)<43200000
  const point=batch?.stations.find(s=>s.lon>=102.4&&s.lon<=103.1&&s.lat>=24.4&&s.lat<=25.5)
  const hours=(point?.hours??[]) as (ForecastHour&{wind_speed_10m?:number|null})[]
  const days=[...new Set(hours.map(h=>h.time.slice(0,10)))].slice(0,7)
  return <article className="dc-paper">
    <div className="dc-row"><h3>七天风温参考</h3><button onClick={retry}>更新</button></div>
    {fresh&&point&&days.length?<><p>{point.name} · {batch.retrievedAt}</p>
      <table><thead><tr><th>日期</th><th>风速 m/s</th><th>气温 °C</th></tr></thead><tbody>{days.map(d=>{
        const rows=hours.filter(h=>h.time.startsWith(d))
        function range(key:'wind_speed_10m'|'temperature'){
          const nums=rows.map(r=>r[key]).filter((n):n is number=>typeof n==='number'&&Number.isFinite(n))
          return nums.length?Math.min(...nums).toFixed(1)+' – '+Math.max(...nums).toFixed(1)+'（'+nums.length+' 时次）':'缺测'
        }
        return <tr key={d}><td>{d}</td><td>{range('wind_speed_10m')}</td><td>{range('temperature')}</td></tr>
      })}</tbody></table></>:<p>{error?'预报读取失败':value?'暂无有效的滇池风温预报。':'正在核对有效期…'}</p>}
    <small>仅供研判表层聚集条件，不能据此推算暴发概率。</small>
  </article>
}
