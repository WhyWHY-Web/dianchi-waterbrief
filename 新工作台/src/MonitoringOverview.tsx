import {useEffect,useState} from 'react'
import type {RemoteStatus} from '../server/remote-types'
import {remoteArtifact} from './remote-results'
import {FieldDataPanel} from './FieldDataPanel'
import {useRecovery} from './recovery-data'

export type MonitoringScope={bbox:string;region:string;stationIds:string}
export function MonitoringOverview(){
  const {value,retry,error}=useRecovery<RemoteStatus>('/api/remote-sensing')
  const [id,choose]=useState(''),[layer,select]=useState('FAI'),[notice,note]=useState(''),[failed,fail]=useState('')
  const areas=value?.areas?.filter(a=>a.bbox[0]>=102.3&&a.bbox[2]<=103.2&&a.bbox[1]>=24.3&&a.bbox[3]<=25.6)??[]
  const area=areas.find(a=>a.id===id)??areas[0], result=area?.result
  const files=Object.keys(result?.files??{})
  const raster=files.find(n=>n.toLowerCase()===layer.toLowerCase()+'.tif')
  const layerStats=result?.layers?.[layer as 'FAI'|'NDVI'|'MNDWI']?.statistics ?? (result?.index===layer?result?.statistics:undefined)
  const artifact=(name:string)=>result&&document.documentElement.dataset.jinshaMode==='public'
    ?new URL('remote-sensing/'+result.artifactId+'/'+name,document.baseURI).href
    :remoteArtifact(result!,name)
  const image=files.find(n=>n.toLowerCase().includes(layer.toLowerCase())&&n.endsWith('.png'))??
    (raster&&files.includes('preview.png')?'preview.png':undefined)
  const src=image&&result?artifact(image):''
  const busy=value?.jobs?.some(j=>['running','queued'].includes(j.status))
  useEffect(()=>{if(!busy)return;const t=setTimeout(retry,3500);return ()=>clearTimeout(t)},[busy,value])
  async function refresh(){
    if(!area)return
    try{
      const response=await fetch('/api/remote-sensing/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({bbox:area.bbox,automatic:false})})
      if(!response.ok)throw Error()
      note('检索已提交，保留上一期有效影像。');retry()
    }catch{note('本机影像处理服务暂不可用，请检查连接和范围。')}
  }
  return <>
    <section className="dc-paper"><div className="dc-row"><h3>Sentinel-2 观测</h3>
      {areas.length>0&&<select aria-label="遥感范围" value={area.id} onChange={e=>{
        choose(e.target.value)
        const next=areas.find(a=>a.id===e.target.value)
        const primary=next?.result?.index ?? Object.keys(next?.result?.files??{}).find(file=>file.endsWith('.tif'))?.slice(0,-4).toUpperCase()
        if(primary)select(primary)
      }}>{areas.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>}
      <div>{['FAI','MNDWI','NDVI'].map(l=><button key={l} aria-pressed={layer===l} onClick={()=>select(l)}>{l}</button>)}</div>
    </div>
    {result&&<p>{area.name} · {result.observedAt.slice(0,10)} · {result.resolutionM} m · {result.itemId}{layerStats?` · ${layer} 均值 ${layerStats.mean?.toFixed(4)??'—'}（有效覆盖 ${(layerStats.coverage*100).toFixed(1)}%，${layerStats.validAreaKm2.toFixed(2)} km²）`:''}</p>}
    {src&&failed!==src?<img style={{width:'min(100%,520px)'}} src={src} alt={layer+' 遥感预览'} onError={()=>fail(src)}/>:<p role="status">{error?'读取失败':!value?'正在读取影像':failed===src&&src?'影像无法显示':'当前范围暂无 '+layer+' 预览，不能推断地表状态。'}</p>}
    {raster&&result&&<a href={artifact(raster)} download>下载 {layer} GeoTIFF</a>}
    <div className="dc-row"><button onClick={()=>{fail('');retry()}}>刷新目录</button>
      {document.documentElement.dataset.jinshaMode==='public'?<small>发布快照 · 新影像请在本机服务检索</small>:<button disabled={!area||busy} onClick={refresh}>{busy?'正在检索':'检索最新影像'}</button>}</div>
    <p>{notice}</p></section>
    <FieldDataPanel/>
  </>
}
