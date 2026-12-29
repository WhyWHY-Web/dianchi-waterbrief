import {useEffect,useState} from 'react'
import {Columns3,Compass,Download,RefreshCw,Square} from 'lucide-react'
import type {RemoteStatus} from '../server/remote-types'
import {remoteArtifact} from './remote-results'
import {FieldDataPanel} from './FieldDataPanel'
import {useRecovery} from './recovery-data'
import {nearbyAsset,nearbyPackages} from './nearby-assets'

export type MonitoringScope={bbox:string;region:string;stationIds:string}
const layers=['FAI','MNDWI','NDVI'] as const
const layerMeta:Record<typeof layers[number],{title:string;note:string;ramp:string}>={
  FAI:{title:'表层漂浮藻类指数 (FAI)',note:'相对光学高值筛查，不替代断面水质评价',ramp:'linear-gradient(90deg,#123540 0%,#22857c 45%,#38d9b8 72%,#f0a34b 100%)'},
  MNDWI:{title:'改进归一化水体指数 (MNDWI)',note:'水陆边界与浅滩淹没特征识别',ramp:'linear-gradient(90deg,#2c2a29 0%,#306275 45%,#3ca7d6 80%,#8be9ff 100%)'},
  NDVI:{title:'岸带归一化植被指数 (NDVI)',note:'消落带与湿地挺水植被覆盖状态',ramp:'linear-gradient(90deg,#302a24 0%,#3f704d 45%,#41b87a 78%,#a3f078 100%)'},
}

const packageByArea:Record<string,string>={
  '草海':'caohai',
  '海埂北岸':'haigeng',
  '捞鱼河口':'laoyuhe',
}

function geoLayout(aoiBbox:number[],baseBounds:number[]){
  const [aw,as_,ae,an]=aoiBbox
  const [pw,ps,pe,pn]=baseBounds
  const padLon=(ae-aw)*0.45
  const padLat=(an-as_)*0.45
  const vw=Math.max(pw,aw-padLon)
  const ve=Math.min(pe,ae+padLon)
  const vs=Math.max(ps,as_-padLat)
  const vn=Math.min(pn,an+padLat)
  const vSpanLon=Math.max(1e-6,ve-vw)
  const vSpanLat=Math.max(1e-6,vn-vs)
  return {
    viewBounds:[vw,vs,ve,vn],
    basemapStyle:{
      left:`${((pw-vw)/vSpanLon)*100}%`,
      top:`${((vn-pn)/vSpanLat)*100}%`,
      width:`${((pe-pw)/vSpanLon)*100}%`,
      height:`${((pn-ps)/vSpanLat)*100}%`,
    },
    aoiStyle:{
      left:`${((aw-vw)/vSpanLon)*100}%`,
      top:`${((vn-an)/vSpanLat)*100}%`,
      width:`${((ae-aw)/vSpanLon)*100}%`,
      height:`${((an-as_)/vSpanLat)*100}%`,
    },
  }
}

export function MonitoringOverview(){
  const {value,retry,error}=useRecovery<RemoteStatus>('/api/remote-sensing')
  const [id,choose]=useState(''),[layer,select]=useState<typeof layers[number]>('FAI')
  const [compareAll,setCompareAll]=useState(false)
  const [overlayOpacity,setOverlayOpacity]=useState(78)
  const [notice,note]=useState(''),[failed,fail]=useState<Record<string,boolean>>({})
  const areas=value?.areas?.filter(a=>a.bbox[0]>=102.3&&a.bbox[2]<=103.2&&a.bbox[1]>=24.3&&a.bbox[3]<=25.6)??[]
  const area=areas.find(a=>a.id===id)??areas[0], result=area?.result
  const files=Object.keys(result?.files??{})
  const raster=files.find(n=>n.toLowerCase()===layer.toLowerCase()+'.tif')
  const layerStats=result?.layers?.[layer]?.statistics ?? (result?.index===layer?result?.statistics:undefined)
  const artifact=(name:string)=>result&&document.documentElement.dataset.jinshaMode==='public'
    ?new URL('remote-sensing/'+result.artifactId+'/'+name,document.baseURI).href
    :remoteArtifact(result!,name)
  const imageFor=(idx:string)=>{
    const matched=files.find(n=>n.toLowerCase().includes(idx.toLowerCase())&&n.endsWith('.png'))??
      (files.find(n=>n.toLowerCase()===idx.toLowerCase()+'.tif')&&files.includes('preview.png')?'preview.png':undefined)
    return matched&&result?artifact(matched):''
  }
  const src=imageFor(layer)
  const pkg=area?nearbyPackages.find(p=>p.id===packageByArea[area.name]||p.name===area.name):undefined
  const satUrl=pkg?nearbyAsset(pkg.imagery.file):''
  const layout=result&&pkg?geoLayout(result.bbox,pkg.imagery.bounds):null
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
    <section className="dc-paper" aria-label="多源遥感解译实验室">
      <div className="dc-row">
        <div>
          <h3 style={{margin:0}}>Sentinel-2 L2A 多光谱解译实验台</h3>
          <small style={{color:'var(--ui-muted)'}}>{result?`${area.name} · ${result.observedAt.slice(0,10)} · ${result.itemId}`:'正在读取遥感成果目录…'}</small>
        </div>
        <div className="dc-row">
          {areas.length>0&&<select aria-label="遥感范围" value={area.id} onChange={e=>{
            choose(e.target.value);fail({})
            const next=areas.find(a=>a.id===e.target.value)
            const primary=(next?.result?.index ?? Object.keys(next?.result?.files??{}).find(file=>file.endsWith('.tif'))?.slice(0,-4).toUpperCase()) as typeof layers[number]|undefined
            if(primary&&layers.includes(primary))select(primary)
          }}>{areas.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>}
          <div role="group" aria-label="遥感指数切换" style={{display:'flex',gap:4}}>
            {layers.map(l=><button key={l} aria-pressed={layer===l} onClick={()=>select(l)}>{l}</button>)}
          </div>
          <button type="button" aria-pressed={compareAll} onClick={()=>setCompareAll(v=>!v)}>
            {compareAll?<><Square size={14}/>单图地理叠置</>:<><Columns3 size={14}/>三联对照</>}
          </button>
        </div>
      </div>

      {compareAll ? (
        <div className="dc-lab-grid">
          {layers.map(l=>{
            const shot=imageFor(l)
            const st=result?.layers?.[l]?.statistics ?? (result?.index===l?result?.statistics:undefined)
            return <article className="dc-lab-shot" key={l}>
              <div className="dc-row"><strong>{l}</strong><small style={{color:'var(--ui-accent)'}}>{st?.mean!=null?`均值 ${st.mean.toFixed(4)}`:''}</small></div>
              <div className="dc-rs-viewport" style={{maxHeight:260}}>
                {satUrl&&layout&&<img className="dc-rs-basemap" src={satUrl} alt={`${area?.name ?? '样区'} 真彩卫星底图`} style={layout.basemapStyle}/>}
                {shot&&!failed[shot]?<div className="dc-rs-aoi-box" style={layout?.aoiStyle??{inset:0}}>
                  <img className="dc-rs-overlay" src={shot} alt={l+' 遥感预览'} style={{opacity:overlayOpacity/100}} onError={()=>fail(f=>({...f,[shot]:true}))}/>
                </div>:<p role="status" style={{padding:16}}>{error?'读取失败':!value?'正在读取影像':'暂无 '+l+' 预览'}</p>}
              </div>
              <div style={{height:6,borderRadius:999,background:layerMeta[l].ramp}}/>
              <small style={{color:'var(--ui-muted)'}}>{layerMeta[l].note}</small>
            </article>
          })}
        </div>
      ) : (
        <div className="dc-rs-layout">
          <div className="dc-rs-stage">
            <div className="dc-rs-viewport">
              {satUrl&&layout&&<img className="dc-rs-basemap" src={satUrl} alt={`${area?.name ?? '样区'} z14 卫星真彩底图`} style={layout.basemapStyle}/>}
              {src&&!failed[src]?<div className="dc-rs-aoi-box" style={layout?.aoiStyle??{inset:0}}>
                <img className="dc-rs-overlay" src={src} alt={layer+' 遥感预览'} style={{opacity:overlayOpacity/100}} onError={()=>fail(f=>({...f,[src]:true}))}/>
              </div>:<p role="status" style={{padding:24}}>{error?'读取失败':!value?'正在读取影像':failed[src]&&src?'影像无法显示':'当前范围暂无 '+layer+' 预览，不能推断地表状态。'}</p>}
              <div className="dc-rs-hud">
                <div className="dc-rs-hud-row">
                  <span className="dc-rs-chip">{area?.name ?? '—'} · 20 m {layer} 配准叠置</span>
                  <span className="dc-rs-chip"><Compass size={13} style={{verticalAlign:'-2px',marginRight:4}}/>N 北</span>
                </div>
                <div className="dc-rs-hud-row">
                  <span className="dc-rs-chip">{result?`${result.bbox[0].toFixed(3)}°E–${result.bbox[2].toFixed(3)}°E · ${result.bbox[1].toFixed(3)}°N–${result.bbox[3].toFixed(3)}°N`:'坐标核对中'}</span>
                  <span className="dc-rs-chip">比例尺 ≈ 500 m</span>
                </div>
              </div>
            </div>

            <div className="dc-rs-controls">
              <label>
                <span>解译透明度 {overlayOpacity}%</span>
                <input type="range" min={0} max={100} value={overlayOpacity} aria-label="遥感解译叠置透明度" onChange={e=>setOverlayOpacity(Number(e.target.value))}/>
              </label>
              <div className="dc-rs-presets" role="group" aria-label="透明度快捷模式">
                <button type="button" aria-pressed={overlayOpacity===0} onClick={()=>setOverlayOpacity(0)}>真彩底图 0%</button>
                <button type="button" aria-pressed={overlayOpacity===78} onClick={()=>setOverlayOpacity(78)}>融合解译 78%</button>
                <button type="button" aria-pressed={overlayOpacity===100} onClick={()=>setOverlayOpacity(100)}>纯指数 100%</button>
              </div>
            </div>

            <div style={{display:'grid',gap:6}}>
              <div style={{height:7,borderRadius:999,background:layerMeta[layer].ramp}}/>
              <div className="dc-row" style={{fontSize:12.5,color:'var(--ui-muted)'}}>
                <span>低值 {layerStats?.minimum!=null?layerStats.minimum.toFixed(3):'—'}</span>
                <span>{layerMeta[layer].note} · 透明像元 = SCL 云/陆地掩膜（不补零）</span>
                <span>高值 {layerStats?.maximum!=null?layerStats.maximum.toFixed(3):'—'}</span>
              </div>
            </div>
          </div>

          <aside className="dc-rs-side">
            {satUrl&&layout&&<div className="dc-rs-refcard">
              <div className="dc-row"><strong>真彩卫星参考与采样框</strong><small>EOxCloudless z14</small></div>
              <div className="dc-rs-refbox">
                <img src={satUrl} alt={`${area?.name ?? '样区'} 真彩参照`} style={{position:'absolute',...layout.basemapStyle,maxWidth:'none'}}/>
                <div className="dc-rs-ref-aoi" style={layout.aoiStyle} aria-label="AOI 采样框位置"/>
              </div>
              <small>黄框为当前 20 m Sentinel-2 解译边界，可与左侧指数图逐一对照岸线与水体。</small>
            </div>}

            {result&&<div className="dc-rs-stats-grid">
              <div className="dc-rs-stat"><span>当前指标均值</span><strong style={{color:'var(--ui-accent)'}}>{layer} {layerStats?.mean!=null?layerStats.mean.toFixed(4):'—'}</strong><small>{layerMeta[layer].title}</small></div>
              <div className="dc-rs-stat"><span>有效像元覆盖率</span><strong>{layerStats?`${(layerStats.coverage*100).toFixed(1)}%`:'—'}</strong><small>SCL 4/6 植被与水体掩膜</small></div>
              <div className="dc-rs-stat"><span>有效解译面积</span><strong>{layerStats?`${layerStats.validAreaKm2.toFixed(2)} km²`:'—'}</strong><small>{result.resolutionM} m 空间分辨率 GeoTIFF</small></div>
              <div className="dc-rs-stat"><span>实测值域区间</span><strong>{layerStats?.minimum!=null&&layerStats?.maximum!=null?`${layerStats.minimum.toFixed(3)} ~ ${layerStats.maximum.toFixed(3)}`:'—'}</strong><small>不替代国控断面水质评价</small></div>
            </div>}
          </aside>
        </div>
      )}

      <div className="dc-row" style={{marginTop:14}}>
        <div className="dc-row">
          {raster&&result&&<a href={artifact(raster)} download><Download size={14} style={{verticalAlign:'-2px',marginRight:4}}/>下载 {layer} GeoTIFF (20 m)</a>}
          <button onClick={()=>{fail({});retry()}}><RefreshCw size={14}/>刷新目录</button>
        </div>
        {document.documentElement.dataset.jinshaMode==='public'?<small style={{color:'var(--ui-muted)'}}>发布快照 · 3 处样区 × 3 指标共 9 组离线栅格 · 实时检索请连接本机服务</small>:<button disabled={!area||busy} onClick={refresh}>{busy?'正在检索':'检索最新影像'}</button>}
      </div>
      {notice&&<p role="status">{notice}</p>}
    </section>
    <FieldDataPanel/>
  </>
}
