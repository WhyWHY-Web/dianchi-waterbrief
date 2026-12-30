import {observeFrame} from './resize-frame.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { isPublishedSnapshot } from './live-state'
import { Camera, Check, ChevronDown, Compass, Copy, Flame, Layers, LocateFixed, Maximize, Minus, Mountain, Pause, Play, Plus, Ruler, X } from 'lucide-react'
import { Map as MapLibreMap, Marker, setWorkerUrl, type ExpressionSpecification, type GeoJSONSource, type ImageSource, type StyleSpecification, type PaddingOptions } from 'maplibre-gl'
import type { FeatureCollection, Point as GeoPoint } from 'geojson'
import 'maplibre-gl/dist/maplibre-gl.css'
import terrainWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { MapConfig, MapLocation, RseiLayer, Scene, Station, StationMark } from './data'
import { compactLabel } from './map-labels'
import type { CameraView } from './view-query'
import {backdropUrl} from './terrain-backdrop'
import { basinProtocol } from './basin-protocol'
import { MODEL_DETAIL_ZOOM,terrainZoomLevel } from './basin-model'
import { dianchiBasinScene,nearbyAt,nearbyAsset,nearbyPackages,nearbyProtocol,prefetchBasinScene,prefetchNearby } from './nearby'
import './basin-model.css'

setWorkerUrl(terrainWorker)

const camera = { center: [101.35, 27.93] as [number, number], zoom: 6.74, pitch: 63, bearing: 30, padding:{top:0,bottom:74,left:0,right:0} }
const cascadeCamera = { ...camera, center:[103.48,27.62] as [number,number], zoom:7.48, pitch:57, bearing:22 }
const floodCamera = { ...camera, center:[102.15,27.4] as [number,number], zoom:7.03, pitch:57, bearing:23 }
const riverColors: Partial<Record<Scene, [string, string]>> = {
  ecology:['#b2eeff','#29a9df'],
  vegetation:['#9fffd8','#19cda0'],
  water:['#b9eeff','#159bff'],
  engineering:['#b2e6ff','#4696ff'],
  dispatch:['#8ffce9','#17ceca'],
  flood:['#afdafd','#5199e8'],
  quality:['#9ee6fc','#30b8ee'],
  emergency:['#a6ccf2','#4b80cc'],
  warning:['#ffd4a9','#ed8a5c']
}

const vegetationColors = ['#bc846b','#c8ad67','#90be78','#45ad8e','#43caba']

// At camera z13 a 256px z14 imagery tile has roughly one source pixel per CSS pixel.
const nearbyZoom = 13
const nearbyPitch = 36
const stationPadding = {top:84, bottom:0, left:0, right:0}
const mapPixelRatio = () => Math.min(1.5, Math.max(1, window.devicePixelRatio || 1))

function refreshSource(instance:MapLibreMap,id:string) {
  const source=instance.getSource(id)
  if(source?.type==='image'){const image=source as ImageSource;image.updateImage({url:image.url})}
  // Subset refresh marks never-loaded tiles renderable in MapLibre 6.19; source reload keeps them loading and reuses successful tiles.
  else if(source)instance.refreshTiles(id)
}

function ImageryCredit() {
  return <span><a href="https://cloudless.eox.at" target="_blank" rel="noreferrer">EOxCloudless</a> by <a href="https://eox.at" target="_blank" rel="noreferrer">EOX IT Services GmbH</a> · Contains modified Copernicus Sentinel data 2024 · <a href="https://cloudless.eox.at/license-non-commercial" target="_blank" rel="noreferrer">CC BY-NC-SA 4.0</a></span>
}

function fitBasinModel(instance:MapLibreMap, boundary:Awaited<ReturnType<typeof basinProtocol>>) {
  instance.setMinZoom(3)
  instance.fitBounds(boundary.bounds,{padding:24,pitch:48,bearing:38,duration:0})
  const canvas=instance.getCanvas()
  // Recheck the actual silhouette after recentering because perspective changes its screen extent.
  for(let pass=0;pass<3;pass++) {
    const extent=[Infinity,Infinity,-Infinity,-Infinity]
    for(const [lon,lat] of boundary.fitPoints) {
      const point=instance.project([lon,lat])
      extent[0]=Math.min(extent[0],point.x);extent[1]=Math.min(extent[1],point.y)
      extent[2]=Math.max(extent[2],point.x);extent[3]=Math.max(extent[3],point.y)
    }
    const scale=Math.min(canvas.clientWidth*.90/(extent[2]-extent[0]),canvas.clientHeight*.80/(extent[3]-extent[1]))
    const zoom=Math.min(12,instance.getZoom()+Math.log2(Math.max(.1,scale)))
    const center=instance.unproject([(extent[0]+extent[2])/2,(extent[1]+extent[3])/2])
    instance.jumpTo({center,zoom,padding:{top:0,bottom:0,left:0,right:0}})
  }
  instance.setMinZoom(instance.getZoom())
}

export function TerrainMap({ config:mapConfig, stations, selected, scene, relief, rivers, border, expanded, onSelect, vegetation, entire, marks, metricMarks, stationIds, location,
  basinId, onBasin, rsei, sampledBasinIds, focusTick, compare, initialView, onViewChange,
  online:imageryRequested,flat:flatRequested,onFlatChange,drawing,bbox,onBounds,raster,focusBounds,resetTick,initialModel=true,onModelChange }: {
  config: MapConfig, stations: Station[], selected: Station | null, scene: Scene, relief: boolean,
  rivers: boolean, border: boolean, expanded: boolean, onSelect: (station: Station) => void, vegetation?: Record<string,number>, entire: boolean,
  marks?: Record<string,StationMark>, metricMarks?: Record<string,StationMark>, stationIds?: readonly string[], location?: MapLocation | null,
  basinId?: string, onBasin?: (id:string)=>void, rsei?: RseiLayer, sampledBasinIds?:string[], focusTick?:number,
  compare?: {a:Record<string,number>;b:Record<string,number>;blend:number} | null,
  initialView?:CameraView | null, onViewChange?:(view:CameraView)=>void
  online:boolean;flat:boolean;onFlatChange:(value:boolean)=>void;drawing:boolean;bbox?:string;onBounds:(value:string)=>void
  raster?:{url:string;bounds:number[];opacity?:number;visible?:boolean}
  focusBounds?:{bounds:number[];tick:number}
  resetTick?:number
  initialModel?:boolean;onModelChange?:(value:boolean)=>void
}) {
  const [rasterStatus,setRasterStatus]=useState<'loading'|'ready'|'failed'>('loading')
  const rasterFailed=useRef(false)
  const configKey=JSON.stringify(mapConfig)
  const config=useMemo(()=>mapConfig,[configKey])
  const ref = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibreMap | null>(null)
  const readyMap = useRef<MapLibreMap | null>(null)
  const choices = useRef(onSelect)
  choices.current = onSelect
  const basinChoice = useRef(onBasin)
  basinChoice.current = onBasin
  const viewChange = useRef(onViewChange)
  viewChange.current = onViewChange
  const initialCamera = useRef(initialView)
  const skipInitialReframe = useRef(Boolean(initialView))
  const pins = useRef<Array<{ id: string; location: [number,number]; marker: Marker; element: HTMLButtonElement; reading: HTMLElement; metric:HTMLElement }>>([])
  const labelUpdate = useRef<()=>void>(()=>{})
  const priorities = useRef(metricMarks)
  priorities.current = metricMarks
  const selectedId = useRef(selected?.id)
  selectedId.current = selected?.id
  const stationView = useRef<{id:string;zoom:number} | null>(null)
  const pulseTimer = useRef<number | undefined>(undefined)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const compass=useRef<SVGSVGElement>(null)
  const flatChange=useRef(onFlatChange);flatChange.current=onFlatChange
  const drawingNow=useRef(drawing);drawingNow.current=drawing
  const boundsChoice=useRef(onBounds);boundsChoice.current=onBounds
  const [zoomLevel,setZoomLevel]=useState(()=>terrainZoomLevel(initialView?.zoom ?? camera.zoom))
  const [onlineFailed,setOnlineFailed]=useState(false)
  const [layerError,setLayerError]=useState('')
  const [retry,setRetry]=useState(0)
  const [fullscreen,setFullscreen] = useState(false)
  const [mapHint,setMapHint] = useState("")
  // The Windows service can serve its own DEM without the Internet. On the
  // public site only the 2D background and vector layers are pre-cached.
  const [offline,setOffline]=useState(()=>isPublishedSnapshot(null)&&!navigator.onLine)
  useEffect(()=>{
    if(!isPublishedSnapshot(null))return
    const update=()=>setOffline(!navigator.onLine)
    update()
    window.addEventListener('online',update)
    window.addEventListener('offline',update)
    return ()=>{
      window.removeEventListener('online',update)
      window.removeEventListener('offline',update)
    }
  },[])
  const [requestedModel,setModel]=useState(initialModel)
  const model=requestedModel&&!offline,flat=flatRequested||offline,online=imageryRequested&&!offline
  const modelNow=useRef(model);modelNow.current=model
  const onlineNow=useRef(online);onlineNow.current=online
  const [modelReady,setModelReady]=useState(false)
  const [modelError,setModelError]=useState('')
  const [modelDemReady,setModelDemReady]=useState(false)
  const [imageReady,setImageReady]=useState(false)
  const [tilesLoading,setTilesLoading]=useState(true)
  const tilesLoadingRef=useRef(true)
  const imageReadyRef=useRef(false)
  const modelDemReadyRef=useRef(false)
  const [nearbyId,setNearbyId]=useState<string>()
  const [nearbyReady,setNearbyReady]=useState<string[]>([])
  const [nearbyDemReady,setNearbyDemReady]=useState<string[]>([])
  const failedTiles=useRef(new Map<string,Map<string,number>>())
  const prefetchTask=useRef<AbortController|null>(null)
  const modelDetail=online && zoomLevel>=MODEL_DETAIL_ZOOM
  const closeView=zoomLevel>=MODEL_DETAIL_ZOOM
  const nearbyElevation=nearbyId && zoomLevel>=12 && nearbyDemReady.includes(nearbyId)?'nearby-dem-'+nearbyId:undefined
  const modelElevationSource=nearbyElevation ?? (modelDetail && modelDemReady && config.modelTerrain?'model-dem':closeView?'dem':config.regionalTerrain?'model-local':null)
  // Let a short 2D/3D switch or an overview flight settle before asking for EOX.
  const wantedImagery=online&&relief&&config.onlineImagery&&zoomLevel>=(model?MODEL_DETAIL_ZOOM:7)
    ?model?'model':'map':null
  const [settledImagery,setSettledImagery]=useState<typeof wantedImagery>(null)
  useEffect(()=>{
    setSettledImagery(null)
    if(!wantedImagery)return
    const timer=window.setTimeout(()=>setSettledImagery(wantedImagery),550)
    return ()=>window.clearTimeout(timer)
  },[wantedImagery])
  const modelImagery=wantedImagery==='model'&&settledImagery==='model'
  const localImagery=Boolean(closeView && relief && nearbyId && nearbyReady.includes(nearbyId))
  const mapImagery=wantedImagery==='map'&&settledImagery==='map'
  const [exaggeration,setExaggeration]=useState(1)
  const [modelTopDown,setModelTopDown]=useState(false)
  const [atMaxZoom,setAtMaxZoom]=useState(false)
  const onlineImagery=model?modelImagery:mapImagery
  const imageLabel=offline?'离线 · 二维底图':localImagery?'随包真实近景 · EOX 2024'
    :onlineImagery && tilesLoading?'在线影像加载中'
    :onlineImagery && imageReady && !(modelError || layerError || onlineFailed)?'EOX 2024 · 约 10 m'
    :onlineImagery && imageReady?'EOX 2024 · 部分可用'
    :closeView && relief?'内置区域预览 · 无精细影像'
    :!model && relief?'内置区域底图':'内置高程 · DEM 晕渲'
  const restoreModelView=useRef(Boolean(initialModel && initialView))
  const modelData=useRef<Awaited<ReturnType<typeof basinProtocol>>|null>(null)
  const previousEntire=useRef(entire)
  const previousMapView=useRef<{center:[number,number];zoom:number;pitch:number;bearing:number;padding:PaddingOptions}|null>(null)
  const monitorMap=scene==='overview'
  const minMapZoom=monitorMap?3:4
  const sceneCamera = scene === 'engineering' || scene === 'dispatch' ? cascadeCamera : scene === 'flood' ? floodCamera : camera

  useEffect(() => {
    if (!ref.current) return
    setStatus('loading');tilesLoadingRef.current=true;setTilesLoading(true);setOnlineFailed(false);setLayerError('');setModelReady(false);modelDemReadyRef.current=false;setModelDemReady(false);imageReadyRef.current=false;setImageReady(false);setNearbyReady([]);setNearbyDemReady([])
    const setLoadingState=(next:boolean)=>{
      if(tilesLoadingRef.current===next)return
      tilesLoadingRef.current=next
      setTilesLoading(next)
    }
    failedTiles.current.clear()
    nearbyProtocol()
    const [west,south,east,north] = config.bounds
    const contextImage = config.context && {
      type:'image' as const, url:backdropUrl(config.context.url),
      coordinates: [
        [config.context.bounds[0],config.context.bounds[3]],
        [config.context.bounds[2],config.context.bounds[3]],
        [config.context.bounds[2],config.context.bounds[1]],
        [config.context.bounds[0],config.context.bounds[1]]
      ] as [[number,number],[number,number],[number,number],[number,number]]
    }
    const mapLayerVisibility:'none'|'visible'=modelNow.current?'none':'visible'
    const style: StyleSpecification = {
      version: 8,
      sources: {
        dem: { type:'raster-dem', tiles:[config.terrainUrl], tileSize:256, minzoom:5, maxzoom:config.terrainMaxZoom ?? 9, encoding:'terrarium', bounds:config.bounds },
        'dem-shade': { type:'raster-dem', tiles:[config.terrainUrl], tileSize:256, minzoom:5, maxzoom:config.terrainMaxZoom ?? 9, encoding:'terrarium', bounds:config.bounds },
        ...(config.regionalTerrain ? { regional: { type:'raster-dem' as const, tiles:[config.regionalTerrain.url], tileSize:256,
          minzoom:5, maxzoom:7, encoding:'terrarium' as const, bounds:config.regionalTerrain.bounds } } : {}),
        satellite: { type:'image', url:backdropUrl(config.fallbackImageUrl), coordinates:[[west,north],[east,north],[east,south],[west,south]] },
        ...(config.onlineImagery ? {'detail-imagery':{type:'raster' as const,tiles:[config.onlineImagery.url],tileSize:256,minzoom:7,maxzoom:config.onlineImagery.maxZoom}} : {}),
        ...(contextImage ? { context:contextImage } : {}),
        rivers: { type:'geojson', data:config.riverUrl,maxzoom:13 },
        basin: { type:'geojson', data:config.basinUrl,maxzoom:13 }
      },
      layers: [
        ...(contextImage ? [{ id:'context-relief', type:'raster' as const, source:'context',layout:{visibility:mapLayerVisibility},paint:{'raster-opacity':.56} }] : []),
        { id:'relief', type:'hillshade', source:'dem-shade',layout:{visibility:offline?'none':mapLayerVisibility},paint:{
          'hillshade-shadow-color':'#16242b','hillshade-highlight-color':'#c8cfd0',
          'hillshade-accent-color':'#45545a','hillshade-exaggeration':.22,'hillshade-illumination-direction':321
        }},
        { id:'satellite', type:'raster', source:'satellite',layout:{visibility:mapLayerVisibility},paint:{
          'raster-opacity':1,'raster-brightness-min':0,'raster-brightness-max':1,
          'raster-saturation':0,'raster-contrast':0,'raster-fade-duration':170
        }},
        ...(config.onlineImagery ? [{id:'detail-imagery',type:'raster' as const,source:'detail-imagery',layout:{visibility:'none' as const},paint:{'raster-opacity':1,'raster-fade-duration':0}}] : []),
        { id:'model-base',type:'fill',source:'basin',layout:{visibility:'none'},paint:{'fill-color':'#64735a','fill-antialias':false} },
        { id:'basin-tint', type:'fill', source:'basin', paint:{'fill-opacity':0} },
        { id:'boundaries', type:'line', source:'basin', paint:{'line-color':'#67a6c7','line-width':.8,'line-opacity':.31,'line-dasharray':[3,2]} },
        { id:'basin-selected', type:'line', source:'basin', layout:{visibility:'none'}, paint:{
          'line-color':'#a4efdf','line-width':2.6,'line-opacity':.92,'line-blur':.35
        }},
        { id:'river-background', type:'line', source:'rivers', layout:{'line-cap':'round','line-join':'round'},
          paint:{'line-color':'#41bfff','line-width':['case',['==',['get','role'],'main'],6,1],'line-blur':2,'line-opacity':.12} },
        { id:'river-glow', type:'line', source:'rivers', filter:['==',['get','role'],'main'],
          layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#1ba5ff','line-width':3,'line-blur':1,'line-opacity':.24} },
        { id:'river-flow', type:'line', source:'rivers', filter:['==',['get','role'],'main'],
          paint:{'line-color':'#b5f1ff','line-width':1.2,'line-blur':0,'line-opacity':.35,'line-dasharray':[1,5]} },
        { id:'river-core', type:'line', source:'rivers', layout:{'line-cap':'round','line-join':'round'},paint:{
          'line-color':['case',['==',['get','role'],'main'],'#96e5ff','#4aa9cc'],
          'line-opacity':['case',['==',['get','role'],'main'],.95,.68],
          'line-width':['case',['==',['get','role'],'main'],2.6,.85]
        }}
      ]
    }
    let instance: MapLibreMap
    try {
      instance = new MapLibreMap({
        container:ref.current, style, ...camera,pitch:flat?0:camera.pitch,bearing:flat?0:camera.bearing,
        ...(initialCamera.current ? {center:[initialCamera.current.lon,initialCamera.current.lat] as [number,number],zoom:initialCamera.current.zoom} : {}),
        canvasContextAttributes:{preserveDrawingBuffer:true}, pixelRatio:mapPixelRatio(),trackResize:false, maxPitch:65, minZoom:minMapZoom, maxZoom:nearbyZoom+1,
        // Tile skirts become visible beneath clipped terrain on a transparent map.
        terrainSkirtLength:'none', renderWorldCopies:false, attributionControl:false, dragRotate:true, fadeDuration:0
      })
    } catch {
      setStatus('error')
      return
    }
    map.current = instance
    readyMap.current = null
    instance.on('sourcedata',event=>{
      if(event.sourceDataType!=='content')return
      if((event.sourceId==='model-dem'||event.sourceId==='model-dem-relief') && !modelDemReadyRef.current){modelDemReadyRef.current=true;setModelDemReady(true)}
      if((event.sourceId==='model-imagery' || event.sourceId==='detail-imagery') && !imageReadyRef.current){imageReadyRef.current=true;instance.once('render',()=>setImageReady(true))}
      if(event.sourceId?.startsWith('nearby-image-'))instance.once('render',()=>setNearbyReady(current=>current.includes(event.sourceId!.slice(13))?current:[...current,event.sourceId!.slice(13)]))
      if(event.sourceId?.startsWith('nearby-dem-'))setNearbyDemReady(current=>current.includes(event.sourceId!.slice(11))?current:[...current,event.sourceId!.slice(11)])
      if(event.sourceId && instance.getSource(event.sourceId)?.type==='image')failedTiles.current.delete(event.sourceId)
      if(event.sourceId && event.coord) {
        const c=event.coord.canonical,tiles=failedTiles.current.get(event.sourceId)
        tiles?.delete(`${c.z}/${c.x}/${c.y}`)
        if(tiles && !tiles.size)failedTiles.current.delete(event.sourceId)
        if(!failedTiles.current.size){setModelError('');setLayerError('');setOnlineFailed(false)}
      }
    })
    let retryTimer:number|undefined
    const refreshFailed=()=>{
      retryTimer=undefined
      for(const [id,tiles] of failedTiles.current)if(instance.getSource(id) && [...tiles.values()].some(attempts=>attempts<3)) {
        if(!onlineNow.current && ['model-dem','model-dem-relief','model-imagery','detail-imagery'].includes(id))continue
        for(const [key,attempts] of tiles)tiles.set(key,attempts+1)
        refreshSource(instance,id)
      }
    }
    instance.on('error',event=>{
      const sourceId=(event as typeof event & {sourceId?:string}).sourceId
      if(sourceId==='remote-result')return
      const message=String(event.error?.message ?? '')
      const coord=(event as typeof event & {tile?:{tileID?:{canonical:{z:number;x:number;y:number}}}}).tile?.tileID?.canonical
      if(sourceId && (coord || instance.getSource(sourceId)?.type==='image')) {
        const tiles=failedTiles.current.get(sourceId) ?? new Map()
        const key=coord?`${coord.z}/${coord.x}/${coord.y}`:'image',attempts=tiles.get(key) ?? 0
        tiles.set(key,attempts)
        failedTiles.current.set(sourceId,tiles)
        if(retryTimer===undefined && attempts<3)retryTimer=window.setTimeout(refreshFailed,1000*2**attempts)
      }
      if(sourceId?.startsWith('model-')) {
        setModelError(sourceId==='model-imagery'?'部分在线影像待重试，已加载影像和近景首层继续显示。':
          sourceId.startsWith('model-dem')?'部分在线高程待重试，保留已有真实地形。':'部分内置模型资料未能读取。')
        return
      }
      if(sourceId==='detail-imagery' || message.includes('tiles.maps.eox.at')) {
        setOnlineFailed(true);setLayerError('部分影像待重试，已加载地块继续显示。')
      } else if(sourceId==='dem' || sourceId==='regional' || /\/(?:terrain|regional-dem)\//.test(message)) {
        setLayerError('部分地形缺失，已回退二维地图。');if(!modelNow.current){flatChange.current(true);instance.setTerrain(null)}
      } else {setLayerError('部分地图资料未能加载，请检查网络或重试图层。')}
    })
    instance.on('load', () => {
      readyMap.current = instance
      instance.setSourceTileLodParams(2,3,'dem')
      if(config.onlineImagery)instance.setSourceTileLodParams(2,3,'detail-imagery')
      for(const item of nearbyPackages) {
        instance.addSource('nearby-dem-'+item.id,{type:'raster-dem',tiles:[`jinsha-nearby://${item.id}/{z}/{x}/{y}`],tileSize:256,minzoom:12,maxzoom:12,encoding:'terrarium',bounds:item.elevation.bounds as [number,number,number,number]})
        instance.addLayer({id:'nearby-shade-'+item.id,type:'hillshade',source:'nearby-dem-'+item.id,minzoom:12,layout:{visibility:offline?'none':'visible'},paint:{'hillshade-exaggeration':.15}},'basin-tint')
      }
      setStatus('ready')
      const center = instance.getCenter()
      viewChange.current?.({lon:center.lng,lat:center.lat,zoom:instance.getZoom()})

    })
    instance.on('click','basin-tint',event=>{
      const id = event.features?.[0]?.properties?.HYBAS_ID
      if (!drawingNow.current && id !== undefined && id !== null) basinChoice.current?.(String(id))
    })
    instance.on('mouseenter','basin-tint',()=>{
      if (basinChoice.current) instance.getCanvas().style.cursor = 'pointer'
    })
    instance.on('mouseleave','basin-tint',()=>{ instance.getCanvas().style.cursor = '' })
    const updateLabels = () => {
      const used: Array<{x:number;y:number}> = []
      const ranked = [...pins.current].filter(pin=>!pin.element.hidden).sort((a,b)=>
        Number(b.id===selectedId.current)-Number(a.id===selectedId.current) ||
        (priorities.current?.[b.id]?.priority ?? 0)-(priorities.current?.[a.id]?.priority ?? 0))
      const points=ranked.map(pin=>instance.project(pin.location))
      const width=instance.getContainer().clientWidth
      for (const [index,pin] of ranked.entries()) {
        const point=points[index]
        const overlaps=point.x<52||point.x>width-52||point.y<84||
          points.some((other,j)=>j!==index&&Math.abs(point.x-other.x)<60&&point.y-other.y>16&&point.y-other.y<94)||
          used.some(position=>Math.abs(position.x-point.x)<124&&Math.abs(position.y-point.y)<82)
        const lowZoom = instance.getZoom()<6.1
        const compact = compactLabel(instance.getZoom(),index,overlaps,pin.id===selectedId.current)
        pin.element.classList.toggle('pin-lowzoom',lowZoom)
        pin.element.classList.toggle('pin-compact',compact)
        if (!compact) used.push(point)
      }
    }
    labelUpdate.current = updateLabels
    let movementFrame=0
    const updateMovement=()=>{
      movementFrame=0
      const center = instance.getCenter()
      setZoomLevel(terrainZoomLevel(instance.getZoom()))
      setNearbyId(nearbyAt(center.lng,center.lat)?.id)
      if(instance.isMoving())setLoadingState(true)
      if(ref.current){ref.current.dataset.zoom=instance.getZoom().toFixed(2);ref.current.dataset.pitch=instance.getPitch().toFixed(1)}
    }
    instance.on('move',()=>{if(!movementFrame)movementFrame=requestAnimationFrame(updateMovement)})
    instance.on('idle',()=>setLoadingState(false))
    instance.on('sourcedataloading',()=>setLoadingState(true))
    instance.on('moveend', () => {
      updateLabels();updateMovement()
      setLoadingState(!instance.areTilesLoaded())
      setAtMaxZoom(instance.getZoom()>=instance.getMaxZoom()-.01)
      setModelTopDown(instance.getPitch()<1)
      const center=instance.getCenter()
      viewChange.current?.({lon:center.lng,lat:center.lat,zoom:instance.getZoom()})
    })
    const updateCompass=()=>{
      if(compass.current)compass.current.style.transform='rotate('+(-instance.getBearing())+'deg)'
    }
    instance.on('rotate',updateCompass)
    updateCompass()
    let width=ref.current.clientWidth,height=ref.current.clientHeight,resizeQueued=false
    const resizeMap=()=>{
      const container=ref.current
      if(!container || !container.clientWidth || !container.clientHeight ||
        width===container.clientWidth && height===container.clientHeight && instance.getPixelRatio()===mapPixelRatio())return
      // A summary reflow during a station flight must not cancel the camera animation.
      if(instance.isMoving()) {
        if(!resizeQueued){resizeQueued=true;instance.once('moveend',()=>{resizeQueued=false;resizeMap()})}
        return
      }
      width=container.clientWidth;height=container.clientHeight
      const whole=instance.getZoom()<=instance.getMinZoom()+.02
      if(instance.getPixelRatio()!==mapPixelRatio())instance.setPixelRatio(mapPixelRatio())
      else instance.resize()
      if(modelNow.current && modelData.current && whole)fitBasinModel(instance,modelData.current)
    }
    const resize = observeFrame(resizeMap)
    resize.observe(ref.current)
    window.addEventListener('resize',resizeMap)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize',resizeMap)
      cancelAnimationFrame(movementFrame);window.clearTimeout(retryTimer);prefetchTask.current?.abort()
      instance.remove()
      modelData.current?.dispose();modelData.current=null
      map.current = null
      readyMap.current = null
    }
  },[config,minMapZoom])

  useEffect(()=>{
    const instance=readyMap.current
    if(!instance || status!=='ready')return
    for (const station of stations) {
      const element = document.createElement('button')
      element.type = 'button'
      element.className = 'map-pin'
      element.dataset.station = station.id
      element.dataset.stationName = station.name
      element.setAttribute('aria-label', '地图定位 ' + station.name)
      const dot = document.createElement('span')
      dot.className = 'pin-shape'
      const label = document.createElement('span')
      label.className = 'pin-label'
      const name = document.createElement('strong')
      name.textContent = station.name
      label.append(name)
      const reading = document.createElement('small')
      reading.dataset.fallback = station.elevation == null ? '' : '高程 ' + Math.round(station.elevation) + ' m'
      label.append(reading)
      const metric = document.createElement('small')
      metric.className = 'pin-metric'
      label.append(metric)
      const glyph = document.createElement('i')
      glyph.textContent = station.type.includes('电站') ? '▥' : '≈'
      glyph.setAttribute('aria-hidden','true')
      dot.append(glyph)
      element.append(dot,label)
      element.onclick = event => {
        if(drawingNow.current)return
        // Overlapping touch areas must not make the last station in DOM order win.
        let target=station
        if(monitorMap && event.detail && !(event.target instanceof Element && event.target.closest('.pin-label'))){
          let closest=Infinity
          for(const hit of document.elementsFromPoint(event.clientX,event.clientY)){
            if(!(hit instanceof HTMLButtonElement) || !hit.classList.contains('map-pin'))continue
            const box=hit.querySelector('.pin-shape')?.getBoundingClientRect()
            if(!box)continue
            const distance=Math.hypot(event.clientX-box.x-box.width/2,event.clientY-box.y-box.height/2)
            if(distance<closest){
              closest=distance
              target=stations.find(row=>row.id===hit.dataset.station)??station
            }
          }
        }
        choices.current(target)
      }
      if (station.type.includes('电站')) element.classList.add('pin-dam')
      const marker = new Marker({ element, anchor:'bottom' }).setLngLat([station.lon,station.lat]).addTo(instance)
      pins.current.push({ id:station.id, location:[station.lon,station.lat], marker, element, reading, metric })
    }
    return () => {
      window.clearTimeout(pulseTimer.current)
      for (const pin of pins.current) pin.marker.remove()
      pins.current=[]
    }
  },[status,stations,config,monitorMap])

  useEffect(()=>{
    const instance=map.current
    if(!model || !instance || modelData.current)return
    const controller=new AbortController()
    setModelError('')
    const ready=readyMap.current===instance?Promise.resolve():instance.once('load')
    basinProtocol(config,controller.signal).then(async result=>{
      if(readyMap.current!==instance) {
        await Promise.race([ready,new Promise<void>(resolve=>controller.signal.addEventListener('abort',()=>resolve(),{once:true}))])
      }
      if(controller.signal.aborted || map.current!==instance){result.dispose();return}
      modelData.current=result
      if(config.modelTerrain) {
        for(const id of ['model-dem','model-dem-relief']){
          instance.addSource(id,{type:'raster-dem',tiles:[result.url('dem')],tileSize:256,minzoom:5,maxzoom:config.modelTerrain.maxZoom,encoding:'terrarium',bounds:result.bounds})
          instance.setSourceTileLodParams(2,3,id)
        }
      }
      if(config.regionalTerrain)for(const id of ['model-local','model-local-relief']){
        instance.addSource(id,{type:'raster-dem',tiles:[result.url('local')],tileSize:256,minzoom:5,maxzoom:7,encoding:'terrarium',bounds:result.bounds})
      }
      instance.addSource('model-rivers',{type:'raster',tiles:[result.url('rivers')],tileSize:256,minzoom:5,maxzoom:10,bounds:result.bounds})
      instance.setSourceTileLodParams(2,3,'model-rivers')
      instance.addLayer({id:'model-rivers',type:'raster',source:'model-rivers',layout:{visibility:'none'},paint:{'raster-fade-duration':0}})
      const shade={'hillshade-exaggeration':.42,'hillshade-shadow-color':'#172821','hillshade-highlight-color':'#e5dfc3','hillshade-illumination-direction':315}
      if(config.modelTerrain)instance.addLayer({id:'model-hillshade',type:'hillshade',source:'model-dem-relief',minzoom:MODEL_DETAIL_ZOOM,layout:{visibility:'none'},paint:shade},'basin-tint')
      if(config.regionalTerrain)instance.addLayer({id:'model-local-shade',type:'hillshade',source:'model-local-relief',layout:{visibility:'none'},paint:shade},'basin-tint')
      if(config.onlineImagery) {
        instance.addSource('model-imagery',{type:'raster',tiles:[result.url('imagery')],tileSize:256,minzoom:5,maxzoom:config.onlineImagery.maxZoom,bounds:result.bounds})
        instance.setSourceTileLodParams(2,3,'model-imagery')
        instance.addLayer({id:'model-imagery',type:'raster',source:'model-imagery',minzoom:MODEL_DETAIL_ZOOM,layout:{visibility:'none'},paint:{'raster-fade-duration':0}},'basin-tint')
      }
      setModelReady(true)
    }).catch(error=>{if(!controller.signal.aborted)setModelError(error instanceof Error?error.message:'流域模型补充中')})
    return ()=>controller.abort()
  },[model,config,retry,minMapZoom])

  useEffect(()=>{
    if(online)return
    for(const id of ['model-dem','model-dem-relief','model-imagery','detail-imagery'])failedTiles.current.delete(id)
    if(modelReady && !failedTiles.current.size){setModelError('');setLayerError('')}
  },[online,modelReady])

  useEffect(()=>{
    const instance=map.current
    if(!instance || status!=='ready' || model && !modelReady)return
    for(const item of nearbyPackages) {
      const id='nearby-image-'+item.id
      if(!offline && closeView && relief && nearbyId===item.id && !instance.getSource(id)) {
        const [w,s,e,n]=item.imagery.bounds
        instance.addSource(id,{type:'image',url:nearbyAsset(item.imagery.file),coordinates:[[w,n],[e,n],[e,s],[w,s]]})
        instance.addLayer({id,type:'raster',source:id,minzoom:MODEL_DETAIL_ZOOM,paint:{'raster-fade-duration':0}},'basin-tint')
      }
      if(instance.getLayer(id))instance.setLayoutProperty(id,'visibility',!offline && closeView && relief?'visible':'none')
    }
  },[status,closeView,relief,nearbyId,model,modelReady,offline])

  useEffect(()=>{
    const instance=map.current,result=modelData.current
    if(!instance || status!=='ready')return
    const active=model
    if(active && result) {
      const center=instance.getCenter()
      previousMapView.current={center:[center.lng,center.lat],zoom:instance.getZoom(),pitch:instance.getPitch(),bearing:instance.getBearing(),padding:instance.getPadding()}
      if(modelElevationSource)instance.setTerrain({source:modelElevationSource,exaggeration})
      if(restoreModelView.current && initialCamera.current) {
        const saved=initialCamera.current
        instance.setMinZoom(minMapZoom)
        instance.jumpTo({center:[saved.lon,saved.lat],zoom:Math.max(minMapZoom,saved.zoom),pitch:flat?0:48,bearing:38,padding:{top:0,bottom:0,left:0,right:0}})
        restoreModelView.current=false
      } else {
        fitBasinModel(instance,result)
      }
      setModelTopDown(false)
    }
    return ()=>{
      if(active && map.current===instance && previousMapView.current){instance.setMinZoom(minMapZoom);instance.easeTo({...previousMapView.current,duration:0})}
    }
  },[model,modelReady,status])

  useEffect(()=>{
    const instance=map.current
    if(!instance || status!=='ready')return
    const overview=model && !closeView
    for(const id of ['context-relief','satellite'])if(instance.getLayer(id))instance.setLayoutProperty(id,'visibility',overview?'none':'visible')
    const hideRelief=overview || offline || (model && modelReady && modelDetail && Boolean(config.modelTerrain))
    instance.setLayoutProperty('relief','visibility',hideRelief?'none':'visible')
    for(const item of nearbyPackages)instance.setLayoutProperty('nearby-shade-'+item.id,'visibility',offline?'none':'visible')
    if(offline)prefetchTask.current?.abort()
    instance.setLayoutProperty('model-base','visibility',overview?'visible':'none')
  },[status,model,closeView,offline,modelReady,modelDetail,config.modelTerrain])

  useEffect(()=>{
    if(previousEntire.current===entire)return
    previousEntire.current=entire
    if(!model || !modelReady || !map.current || !modelData.current)return
    if(entire){fitBasinModel(map.current,modelData.current);setModelTopDown(false)}
    else map.current.easeTo({...sceneCamera,duration:700})
  },[entire,model,modelReady,sceneCamera])

  useEffect(() => {
    const instance = map.current
    if (!instance || status !== 'ready' || readyMap.current !== instance) return
    const update=()=>{
      const center=instance.getCenter(),[west,south,east,north]=config.bounds
      const fine=center.lng>=west && center.lng<=east && center.lat>=south && center.lat<=north && instance.getZoom()>=6.5
      const source=nearbyElevation ?? ((!entire || fine || !config.regionalTerrain)?'dem':'regional')
      const terrain=instance.getTerrain()
      if(model && !modelReady){if(terrain)instance.setTerrain(null)}
      else if(model && modelReady) {
        if(modelElevationSource && (terrain?.source!==modelElevationSource || terrain.exaggeration!==exaggeration))instance.setTerrain({source:modelElevationSource,exaggeration})
      } else if(flat){if(terrain)instance.setTerrain(null)}
      else if(terrain?.source!==source || terrain.exaggeration!==1)instance.setTerrain({source,exaggeration:1})
    }
    update();instance.on('moveend',update)
    return ()=>{instance.off('moveend',update)}
  },[status,flat,entire,config,model,modelReady,modelElevationSource,exaggeration,nearbyElevation])

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange',onChange)
    return () => document.removeEventListener('fullscreenchange',onChange)
  },[])

  useEffect(() => {
    const instance = map.current
    if (!instance || status !== 'ready' || readyMap.current !== instance) return
    instance.setPaintProperty('satellite','raster-opacity', relief ? .96 : 0)
    instance.setPaintProperty('relief','hillshade-exaggeration',relief ? .1 : .35)
    if(instance.getLayer('detail-imagery'))instance.setLayoutProperty('detail-imagery','visibility',mapImagery?'visible':'none')
    if(instance.getLayer('model-imagery'))instance.setLayoutProperty('model-imagery','visibility',model && modelReady && modelImagery?'visible':'none')
    if(instance.getLayer('model-hillshade'))instance.setLayoutProperty('model-hillshade','visibility',model && modelReady && modelDetail?'visible':'none')
    if(instance.getLayer('model-local-shade'))instance.setLayoutProperty('model-local-shade','visibility',model && modelReady && modelElevationSource==='model-local'?'visible':'none')
    if(instance.getLayer('model-rivers')) {
      const riversHiddenByImagery=(modelImagery && imageReady || localImagery) && zoomLevel>=12
      instance.setLayoutProperty('model-rivers','visibility',model && modelReady && rivers && !riversHiddenByImagery?'visible':'none')
      instance.setPaintProperty('model-rivers','raster-opacity',modelImagery && imageReady || localImagery?['interpolate',['linear'],['zoom'],9,1,11,0]:1)
    }
    for (const layer of ['river-background','river-glow','river-core','river-flow']) {
      instance.setLayoutProperty(layer,'visibility',rivers && !model?'visible':'none')
    }
    const showBasins = border || scene === 'ecology'
    for (const layer of ['basin-tint','boundaries']) instance.setLayoutProperty(layer,'visibility',showBasins?'visible':'none')
    if (expanded && !instance.getSource('expanded') && config.expandedRiverUrl) {
      instance.addSource('expanded', { type:'geojson', data:config.expandedRiverUrl, tolerance:1 })
      instance.addLayer({
        id:'expanded-network', type:'line', source:'expanded',
        paint:{'line-color':'#4eacd0','line-opacity':.56,'line-width':['interpolate',['linear'],['zoom'],5,.42,9,1.45]}
      },'river-background')
    }
    if (instance.getLayer('expanded-network')) instance.setLayoutProperty('expanded-network','visibility',expanded && !model?'visible':'none')
    const [core,glow] = riverColors[scene] ?? ['#a5ebff','#1ba5ff']
    instance.setPaintProperty('river-core','line-color',['case',['==',['get','role'],'main'],core,'#4aa9cc'])
    instance.setPaintProperty('river-glow','line-color',glow)
    instance.setPaintProperty('river-flow','line-color',core)
  },[status, scene, relief, rivers, border, expanded, config.expandedRiverUrl,online,onlineFailed,model,modelReady,mapImagery,modelImagery,modelElevationSource,modelDetail,imageReady,localImagery,zoomLevel])

  useEffect(()=>{
    const instance=map.current
    if(!instance || status!=='ready' || readyMap.current!==instance)return
    if(!instance.getSource('analysis-bounds')) {
      instance.addSource('analysis-bounds',{type:'geojson',data:{type:'FeatureCollection',features:[]}})
      instance.addLayer({id:'analysis-bounds-fill',type:'fill',source:'analysis-bounds',paint:{'fill-color':'#87e7bd','fill-opacity':.12}})
      instance.addLayer({id:'analysis-bounds-line',type:'line',source:'analysis-bounds',paint:{'line-color':'#b2ffda','line-width':2,'line-dasharray':[3,2]}})
    }
    const set=(values:number[])=>{
      const [w,s,e,n]=values
      ;(instance.getSource('analysis-bounds') as GeoJSONSource).setData({type:'FeatureCollection',features:values.length===4 && values.every(Number.isFinite) && w<e && s<n ? [{type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]]]}}]:[]})
    }
    set(bbox?.split(',').map(Number) ?? [])
    if(!drawing)return
    const drag=instance.dragPan.isEnabled();instance.dragPan.disable();instance.getCanvas().style.cursor='crosshair'
    let start:[number,number]|null=null
    const down=(event:{lngLat:{lng:number;lat:number};originalEvent:MouseEvent})=>{if(event.originalEvent.button===0)start=[event.lngLat.lng,event.lngLat.lat]}
    const bounds=(end:{lng:number;lat:number})=>start?[Math.min(start[0],end.lng),Math.min(start[1],end.lat),Math.max(start[0],end.lng),Math.max(start[1],end.lat)]:[]
    const move=(event:{lngLat:{lng:number;lat:number}})=>{if(start)set(bounds(event.lngLat))}
    const up=(event:{lngLat:{lng:number;lat:number}})=>{
      if(!start)return
      const values=bounds(event.lngLat);start=null
      if(values[2]-values[0]>.001 && values[3]-values[1]>.001)boundsChoice.current(values.map(n=>n.toFixed(5)).join(','))
    }
    instance.on('mousedown',down);instance.on('mousemove',move);instance.on('mouseup',up)
    return ()=>{instance.off('mousedown',down);instance.off('mousemove',move);instance.off('mouseup',up);if(drag)instance.dragPan.enable();instance.getCanvas().style.cursor=''}
  },[status,bbox,drawing])

  useEffect(() => {
    const instance = map.current
    if (!instance || status !== 'ready' || readyMap.current !== instance) return
    const asColor = (value: number | null) => value == null ? '#647f90' : vegetationColors[Math.min(4,Math.floor(Math.max(0,value)*5))]
    const rseiValues=Object.entries(rsei?.values ?? {})
    instance.setPaintProperty('basin-tint','fill-color',rseiValues.length
      ? ['match',['to-string',['get','HYBAS_ID']],...rseiValues.flatMap(([id,value])=>[id,asColor(value)]),'#647f90'] as ExpressionSpecification
      : '#647f90')
    instance.setPaintProperty('basin-tint','fill-opacity',rseiValues.length ? .39 : 0)
    instance.setPaintProperty('boundaries','line-color',sampledBasinIds?.length
      ? ['match',['to-string',['get','HYBAS_ID']],sampledBasinIds,'#f0eedc','#a3adb6']
      : sampledBasinIds?'#a3adb6':'#67a6c7')
    instance.setPaintProperty('boundaries','line-opacity',sampledBasinIds?.length
      ? ['match',['to-string',['get','HYBAS_ID']],sampledBasinIds,.72,.42]
      : sampledBasinIds ? .42 : .31)
    instance.setLayoutProperty('basin-selected','visibility',basinId?'visible':'none')
    if (basinId) instance.setFilter('basin-selected',['==',['to-string',['get','HYBAS_ID']],basinId])
  },[status,basinId,rsei,sampledBasinIds])

  useEffect(()=>{
    const instance=map.current
    if(!instance || status!=='ready' || readyMap.current!==instance)return
    if(instance.getLayer('context-relief'))instance.setPaintProperty('context-relief','raster-opacity',.36)
    if(instance.getLayer('model-base'))instance.setPaintProperty('model-base','fill-color','#23352f')
    if(instance.getLayer('basin-selected'))instance.setPaintProperty('basin-selected','line-color','#32c79a')
  },[status])

  useEffect(()=>{
    const instance=map.current
    if(!instance || status!=='ready' || readyMap.current!==instance)return
    if(!raster) {
      if(instance.getLayer('remote-result'))instance.removeLayer('remote-result')
      if(instance.getSource('remote-result'))instance.removeSource('remote-result')
      return
    }
    const [w,s,e,n]=raster.bounds
    rasterFailed.current=false
    setRasterStatus('loading')
    const loaded=(event:{sourceId?:string})=>{if(!rasterFailed.current && event.sourceId==='remote-result' && instance.getSource('remote-result') && instance.isSourceLoaded('remote-result'))setRasterStatus('ready')}
    const failed=(event:unknown)=>{if(event && typeof event==='object' && 'sourceId' in event && event.sourceId==='remote-result'){rasterFailed.current=true;setRasterStatus('failed')}}
    instance.on('sourcedata',loaded);instance.on('error',failed)
    const coordinates:[[number,number],[number,number],[number,number],[number,number]]=[[w,n],[e,n],[e,s],[w,s]]
    const source=instance.getSource('remote-result') as ImageSource|undefined
    if(source)source.updateImage({url:raster.url,coordinates})
    else {
      instance.addSource('remote-result',{type:'image',url:raster.url,coordinates})
      instance.addLayer({id:'remote-result',type:'raster',source:'remote-result',paint:{'raster-opacity':raster.visible===false?0:raster.opacity ?? .85,'raster-resampling':'nearest','raster-fade-duration':0}},'river-background')
    }
    return ()=>{instance.off('sourcedata',loaded);instance.off('error',failed)}
  },[status,raster?.url,raster?.bounds[0],raster?.bounds[1],raster?.bounds[2],raster?.bounds[3]])

  useEffect(()=>{
    const instance=map.current
    if(status!=='ready' || !instance?.getLayer('remote-result'))return
    instance.setPaintProperty('remote-result','raster-opacity',raster?.visible===false?0:raster?.opacity ?? .85)
  },[status,raster?.url,raster?.opacity,raster?.visible])

  useEffect(()=>{
    const instance=map.current
    if(!focusBounds || !instance || status!=='ready' || model && !modelReady)return
    const [w,s,e,n]=focusBounds.bounds
    prepareView((w+e)/2,(s+n)/2,11)
    instance.fitBounds([[w,s],[e,n]],{padding:50,pitch:flat?0:45,duration:0,maxZoom:12})
  },[status,model,modelReady,flat,focusBounds?.tick,focusBounds?.bounds.join(',')])

  const dashboardModel = scene === 'dashboard' && model
  const waitingForStationModel = model && !modelReady
  function prepareView(lon:number,lat:number,zoom:number) {
    prefetchTask.current?.abort()
    if(offline)return
    const controller=new AbortController();prefetchTask.current=controller
    setNearbyId(nearbyAt(lon,lat)?.id)
    void prefetchNearby(lon,lat,zoom,controller.signal).catch(()=>{})
    if(online&&model&&relief&&zoom>=MODEL_DETAIL_ZOOM){
      const timer=window.setTimeout(()=>{
        if(onlineNow.current&&modelNow.current)void modelData.current?.prefetch(lon,lat,zoom,controller.signal)
      },550)
      controller.signal.addEventListener('abort',()=>window.clearTimeout(timer),{once:true})
    }
  }
  useEffect(() => {
    if (status !== 'ready' || waitingForStationModel) return
    for (const pin of pins.current) {
      const active = selected?.id === pin.id
      pin.element.classList.toggle('pin-active', active)
      pin.element.setAttribute('aria-pressed',String(active))
      if (active && focusTick) {
        pin.element.classList.remove('pin-pulse')
        void pin.element.offsetWidth
        pin.element.classList.add('pin-pulse')
        window.clearTimeout(pulseTimer.current)
        pulseTimer.current = window.setTimeout(()=>pin.element.classList.remove('pin-pulse'),1400)
      }
    }
    if (stationView.current?.id!==selected?.id || location)stationView.current=null
    if (selected && !location && map.current && (scene === 'dashboard' || focusTick)) {
      const zoom=stationView.current?.id===selected.id?stationView.current.zoom:10.5
      const stationCamera = {
        center: [selected.lon, selected.lat] as [number, number],
        zoom,
        pitch: flat ? 0 : zoom>=12 ? nearbyPitch : 42,
        padding: stationPadding
      }
      prepareView(selected.lon,selected.lat,stationCamera.zoom)
      if (focusTick) map.current.flyTo({...stationCamera, duration:650})
      else map.current.jumpTo(stationCamera)
    }
    labelUpdate.current()
  },[selected,status,location,flat,focusTick,stations,scene,dashboardModel,waitingForStationModel])

  useEffect(() => {
    if (status !== 'ready') return
    for (const pin of pins.current) {
      const mark = marks?.[pin.id]
      const metric = metricMarks?.[pin.id]
      const ndvi = vegetation?.[pin.id]
      let color = mark?.color
      if (vegetation) {
        const hue = 31 + Math.min(1,Math.max(0,((ndvi ?? 0)-.18)/.62))*131
        color = ndvi === undefined ? '#8392a0' : 'hsl('+hue+' 82% 62%)'
      }
      if (color) pin.element.style.setProperty('--pin',color)
      else pin.element.style.removeProperty('--pin')
      pin.element.style.setProperty('--status',metric?.color ?? '#8295a6')
      pin.reading.textContent = mark?.reading ?? (ndvi === undefined ? metric?.reading ?? '' : 'NDVI '+ndvi.toFixed(3))
      pin.reading.hidden = !pin.reading.textContent
      pin.metric.textContent = (mark?.reading || ndvi !== undefined) ? metric?.reading ?? '' : ''
      pin.metric.hidden = !pin.metric.textContent
      pin.element.setAttribute('aria-label','地图定位 '+pin.element.dataset.stationName+'，'+[pin.reading.textContent,pin.metric.textContent].filter(Boolean).join('，'))
      pin.element.hidden = stationIds !== undefined && !stationIds.includes(pin.id)
    }
    labelUpdate.current()
  },[vegetation,marks,metricMarks,stationIds,status,stations,config,monitorMap])

  useEffect(() => {
    const instance = map.current
    if (!instance || status !== 'ready' || readyMap.current !== instance) return
    if(!compare && !instance.getSource('comparison-a'))return
    const collection = (values:Record<string,number>):FeatureCollection<GeoPoint> => ({type:'FeatureCollection',features:stations.flatMap(station => {
      const value=values[station.id]
      return Number.isFinite(value) ? [{type:'Feature' as const,properties:{color:vegetationColors[Math.min(4,Math.floor(Math.max(0,value)*5))]},
        geometry:{type:'Point' as const,coordinates:[station.lon,station.lat]}}] : []
    })})
    for (const [key,values,opacity] of [['a',compare?.a,compare ? 1-compare.blend : 0],['b',compare?.b,compare?.blend ?? 0]] as const) {
      const source='comparison-'+key
      if (!instance.getSource(source)) {
        instance.addSource(source,{type:'geojson',data:{type:'FeatureCollection',features:[]}})
        instance.addLayer({id:source,type:'circle',source,paint:{'circle-radius':16,'circle-color':['get','color'],
          'circle-opacity':0,'circle-blur':.3,'circle-stroke-width':1,'circle-stroke-color':'#e4faff',
          'circle-stroke-opacity':0,'circle-opacity-transition':{duration:300},'circle-stroke-opacity-transition':{duration:300}}})
      }
      ;(instance.getSource(source) as GeoJSONSource).setData(collection(values ?? {}))
      instance.setPaintProperty(source,'circle-opacity',opacity*.72)
      instance.setPaintProperty(source,'circle-stroke-opacity',opacity*.9)
    }
  },[status,stations,compare])

  function fitRiver(instance:MapLibreMap) {
    if(!config.expandedRiverBounds)return
    const width=ref.current?.clientWidth??850
    const narrow=monitorMap && width<500
    const horizontal=narrow?26:Math.min(185,Math.floor(width/4))
    instance.fitBounds(config.expandedRiverBounds,{
      padding:{left:horizontal,right:horizontal,top:narrow?50:35,bottom:narrow?24:35},
      bearing:0,pitch:flat || !config.regionalTerrain?0:35,duration:1050
    })
  }
  useEffect(() => {
    if (status !== 'ready' || !map.current || readyMap.current !== map.current || selected || location || model) return
    if (skipInitialReframe.current) { skipInitialReframe.current = false; return }
    if (entire && config.expandedRiverBounds)fitRiver(map.current)
    else map.current.easeTo({ ...sceneCamera, pitch:flat?0:sceneCamera.pitch, duration:750 })
  },[entire, status, config.expandedRiverBounds, config.regionalTerrain, selected, location, sceneCamera,flat,model,monitorMap])

  useEffect(() => {
    const instance = map.current
    if (status !== 'ready' || !instance || readyMap.current !== instance || !location) return
    const marker = document.createElement('div')
    marker.className = 'external-pin'
    marker.textContent = location.name
    const position: [number,number] = [location.lon,location.lat]
    const pin = new Marker({ element:marker, anchor:'bottom' }).setLngLat(position).addTo(instance)
    instance.easeTo({ center:position, zoom:8.1, pitch:flat?0:50, duration:850, padding:{top:0,bottom:30,left:0,right:0} })
    return () => { pin.remove() }
  },[location,status,flat])

  const reframe = () => {
    stationView.current=null
    if(model && modelData.current && map.current){fitBasinModel(map.current,modelData.current);setModelTopDown(false)}
    else if(scene==='overview' && entire && map.current && config.expandedRiverBounds)fitRiver(map.current)
    else map.current?.easeTo({ ...sceneCamera, pitch:flat?0:sceneCamera.pitch,duration:950 })
  }
  useEffect(()=>{if(resetTick && status==='ready' && (!model || modelReady))reframe()},[resetTick,status,modelReady])
  function toggleFullscreen() {
    const root = ref.current?.closest('main')?.parentElement
    if (!root?.requestFullscreen) {
      setMapHint('浏览器未开放全屏控制')
      return
    }
    const change = document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()
    void change.then(()=>setMapHint("")).catch(()=>setMapHint('当前窗口无法切换全屏'))
  }
  function retryLayers() {
    const instance=map.current
    if(!instance)return
    for(const [id,tiles] of failedTiles.current)if(instance.getSource(id)) {
      for(const key of tiles.keys())tiles.set(key,0)
      refreshSource(instance,id)
    }
    if(!modelData.current)setRetry(value=>value+1)
    setModelError('');setLayerError('')
  }
  function toggleNearby() {
    const instance=map.current
    if(!instance || !selected)return
    const zoom=zoomLevel>=12?10.5:nearbyZoom
    stationView.current={id:selected.id,zoom}
    prepareView(selected.lon,selected.lat,zoom)
    const pitch=flat || model && modelTopDown?0:zoom>=12?nearbyPitch:42
    instance.easeTo({center:[selected.lon,selected.lat],zoom,pitch,duration:650,padding:stationPadding})
  }
  function switchView(nextModel:boolean,nextFlat:boolean) {
    const zoom=map.current?.getZoom()
    stationView.current=selected && zoom && zoom>=12?{id:selected.id,zoom}:null
    setModel(nextModel)
    onModelChange?.(nextModel)
    onFlatChange(nextFlat)
  }
  const mapView=model?'model':flat?'2d':'3d'
  return <div className={'map-surface'+(model?' basin-model-view':'')} data-map-status={status==='ready' && model && !modelReady?'loading':status} data-model-ready={modelReady}
    data-render-status={status==='ready' && (!model || modelReady) && !tilesLoading?'ready':'loading'}
    data-raster-status={raster?rasterStatus:undefined} data-raster-url={raster?.url} data-map-view={mapView} data-context-edge={!closeView&&!model&&!flat?'soft':undefined} data-terrain-source={model?modelElevationSource ?? 'none':flat?'none':'map-dem'}>
    <div ref={ref} className="terrain" hidden={status==='error'} aria-label={model?'金沙江流域三维模型':flat?'金沙江二维地图':'金沙江三维地形地图'}/>
    {status==='error' && (() => {
      const [w,s,e,n] = config.bounds
      const x = (lon:number) => 40 + 520 * (lon - w) / Math.max(0.01, e - w)
      const y = (lat:number) => 28 + 244 * (n - lat) / Math.max(0.01, n - s)
      return <div className="terrain terrain-svg-fallback" role="region" aria-label="二维矢量站点降级底图" style={{display:'grid',placeItems:'center',background:'#080d12',padding:'12px'}}>
        <svg viewBox="0 0 600 300" style={{width:'100%',maxWidth:'640px',height:'auto'}}>
          <rect x="16" y="16" width="568" height="268" rx="10" fill="#11161c" stroke="rgba(232,240,244,0.16)"/>
          <text x="30" y="38" fill="#2ec497" fontSize="12">已自动切换 2D 矢量站点分布（点选站点可联动右侧数据）</text>
          {stations.map(st=>{
            const active=selected?.id===st.id
            const cx=x(st.lon),cy=y(st.lat)
            return <g key={st.id} style={{cursor:'pointer'}} onClick={()=>onSelect(st)}>
              <circle cx={cx} cy={cy} r={active?7:4.5} fill={active?'#e8b349':'#2ec497'} stroke="#0a0e12" strokeWidth="1.5"/>
              <text x={cx+7} y={cy+4} fill={active?'#eef2f4':'#b4c1c8'} fontSize={active?12:10}>{st.name}</text>
            </g>
          })}
        </svg>
      </div>
    })()}
    <div className="terrain-controls">
      {scene==='overview'?<select className="monitor-map-mode" aria-label="地形展示方式" value={mapView}
        onChange={event=>switchView(event.target.value==='model',event.target.value==='2d')}>
        <option value="2d">二维地图</option>
        <option value="3d" disabled={offline}>三维地图</option>
        <option value="model" disabled={offline}>流域三维模型</option>
      </select>:<div className="terrain-view-switch" role="group" aria-label="地形展示方式">
        <button type="button" aria-pressed={!model && flat} onClick={()=>switchView(false,true)}>二维地图</button>
        <button type="button" disabled={offline} aria-pressed={!model && !flat} onClick={()=>switchView(false,false)}>三维地图</button>
        <button type="button" disabled={offline} aria-pressed={model} onClick={()=>switchView(true,false)}>流域三维模型</button>
      </div>}
      {model && <label className="basin-model-caption"><span>垂直比例</span><select aria-label="模型垂直比例" value={exaggeration} onChange={event=>setExaggeration(Number(event.target.value))}><option value={1}>1× 真实比例</option><option value={3}>3× 起伏增强</option><option value={5}>5× 起伏增强</option></select></label>}
      {selected && <button type="button" className="nearby-enter" disabled={offline || status!=='ready' || model && !modelReady} onClick={toggleNearby}>{zoomLevel>=12?'返回'+selected.name+'范围':'进入'+selected.name+'近景'}</button>}
    </div>
    {model && !modelReady && status==='ready' && <div className="map-status" role="status">{modelError || '正在按真实流域边界提取三维地形…'}{modelError && <button type="button" onClick={()=>setRetry(v=>v+1)}>重试模型</button>}</div>}
    {status !== 'ready' && <div className="map-status" role="status">{status === 'loading' ? '正在读取地形与河网' : '三维地图补充中'}</div>}
    <div className="map-tools" aria-label="地图控制">
      <button type="button" onClick={() => map.current?.setBearing(0)} aria-label="恢复北向"><Compass ref={compass} size={19}/></button>
      <button type="button" onClick={reframe} aria-label="复位地图"><LocateFixed size={17}/></button>
      <button type="button" disabled={atMaxZoom} onClick={() => map.current?.zoomIn()} aria-label="放大地图"><Plus size={17}/></button>
      <button type="button" onClick={() => map.current?.zoomOut()} aria-label="缩小地图"><Minus size={17}/></button>
      {(scene!=='overview'||model)&&<button type="button" disabled={offline} onClick={()=>{if(model){map.current?.easeTo({pitch:modelTopDown?(zoomLevel>=12?nearbyPitch:48):0,duration:400});setModelTopDown(!modelTopDown)}else switchView(false,!flat)}} aria-label={model?modelTopDown?'倾斜查看模型':'俯视模型':flat?'切换三维地形':'切换二维地图'}>{(model?modelTopDown:flat)?'3D':'2D'}</button>}
      <button type="button" onClick={toggleFullscreen} aria-label={fullscreen?'退出全屏':'全屏工作台'}><Maximize size={16}/></button>
      {mapHint && <small role="status" className="map-control-hint">{mapHint}</small>}
    </div>
    <div className="terrain-notes">
      {raster && raster.visible!==false && rasterStatus!=='ready' ? <p className="remote-map-status" role="status">{rasterStatus==='loading'?'正在加载本次遥感成果…':<>遥感图层补充中。<button type="button" onClick={()=>{if(map.current){rasterFailed.current=false;setRasterStatus('loading');refreshSource(map.current,'remote-result')}}}>重试遥感图层</button></>}</p>
        : status==='ready' && (!model || modelReady) && tilesLoading && <p className="map-loading-note" role="status">正在加载当前位置地形与图层…</p>}
      {!tilesLoading && atMaxZoom && <p className="map-loading-note" role="status">已放至最大，继续放大无法增加实测细节</p>}
      <details className="map-source-note basin-model-source" open={(model && modelError) || layerError?true:undefined}>
        <summary><b>{imageLabel}</b><span>数据与精度 <ChevronDown size={16}/></span></summary>
        {model ? <div>
            <span>金沙江流域 · 真实地形 · 垂直 {exaggeration}× · 右键拖动旋转</span>
            <span>{nearbyElevation?'随包 Mapzen / SRTM 高程，原生 z12 网格。':modelElevationSource==='model-dem'?'在线高程瓦片最高 14 级。':'当前采用内置真实高程。'}{closeView?'近景采用连续地形，边界线标注研究范围。':'按原始流域边界裁切，流域外底座为展示切面。'}</span>
            <span>{localImagery?'三处首层随产品提供；':'在线影像按需加载；'}影像为 2024 年合成，源采样约 10 m，最高 z14；继续放大不会增加实测细节。暂无亚米级正射或实测三维网格。</span>
            <a href="https://www.mapzen.com/rights/" target="_blank" rel="noreferrer">高程资料 · Mapzen Terrarium / SRTM 等</a>
            {(modelImagery || localImagery) && <ImageryCredit/>}
            {modelReady && (modelError || layerError) && <span role="status">{modelError || layerError}<button type="button" onClick={retryLayers}>重试待载地块</button></span>}
        </div> : <div>
            {offline&&<span>当前显示已缓存的流域图、河网和站点。联网后可查看三维地形与近景。</span>}
            <span>{mapImagery || localImagery?'影像源采样约 10 m，最高源瓦片 14 级':(relief && config.imagerySource?config.imagerySource+'。':'')+'流域边界、河网和站点随工作台提供。'}</span>
            {(mapImagery || localImagery) && <ImageryCredit/>}
            {layerError && <span role="status">{layerError}<button type="button" onClick={retryLayers}>重试待载地块</button></span>}
        </div>}
      </details>
    </div>
  </div>
}

type LakeCellInput={id:string;sector?:string;status?:string;high?:number|null;level:(number|null)[];ndvi?:(number|null)[];coverage?:number[];polygon:[number,number][]}
type LakeReportInput={month:string;publishedAt:string;sourceUrl:string;conditions:Record<string,string>;trophic:string}
type ForecastHourLite={time:string;windSpeed?:number|null;wind_speed_10m?:number|null;windDirection?:number|null;wind_direction_10m?:number|null;temperature?:number|null;temperature_2m?:number|null}
type ForecastStationLite={id:string;name:string;lon:number;lat:number;hours?:ForecastHourLite[]}
type FieldPointLite={recordId:string;name:string;observedAt:string;lon:number|null;lat:number|null;variable:string;value:number|null;unit:string;source:string}
type LakeDataMode='fai'|'diff'|'recurrent'|'shore'|'clean'
type AtmosphereMode='daylight'|'dark'

const TERRAIN_EXAGGERATION=1.6
const lakePresets=[
  {id:'basin',name:'全湖流域',center:[102.668,24.902] as [number,number],zoom:11.4,pitch:56,bearing:-28},
  {id:'xishan',name:'西山实景',center:[102.6335,24.9565] as [number,number],zoom:15.6,pitch:64,bearing:-58},
  {id:'haigeng',name:'海埂北岸',center:[102.6660,24.9625] as [number,number],zoom:15.0,pitch:62,bearing:-18},
  {id:'laoyuhe',name:'捞鱼河口',center:[102.7661,24.8117] as [number,number],zoom:16.6,pitch:54,bearing:26},
  {id:'haigeng-z18',name:'海埂岸线 z18',center:[102.6640,24.9672] as [number,number],zoom:18.0,pitch:48,bearing:-24},
] as const
const lakeLandmarks:{name:string;coords:[number,number];minZoom:number}[]=[
  {name:'西山龙门',coords:[102.6345,24.9565],minZoom:11.6},
  {name:'草海',coords:[102.6485,24.9920],minZoom:12.6},
  {name:'海埂大坝',coords:[102.6640,24.9685],minZoom:12.2},
  {name:'盘龙江口',coords:[102.6815,24.9640],minZoom:12.8},
  {name:'斗南湿地',coords:[102.7685,24.8920],minZoom:12.6},
  {name:'捞鱼河湿地',coords:[102.7661,24.8117],minZoom:11.2},
]

function clipSegmentToBounds(p0:[number,number],p1:[number,number],bounds:readonly [number,number,number,number]):[[number,number],[number,number]]|null{
  const [w,s,e,n]=bounds
  let t0=0,t1=1
  const dx=p1[0]-p0[0],dy=p1[1]-p0[1]
  for(const [p,q] of [[-dx,p0[0]-w],[dx,e-p0[0]],[-dy,p0[1]-s],[dy,n-p0[1]]]){
    if(Math.abs(p)<1e-12){if(q<0)return null}
    else{
      const r=q/p
      if(p<0){if(r>t1)return null;if(r>t0)t0=r}
      else{if(r<t0)return null;if(r<t1)t1=r}
    }
  }
  return [[p0[0]+t0*dx,p0[1]+t0*dy],[p0[0]+t1*dx,p0[1]+t1*dy]]
}
function clipCoordsList(pts:number[][],bounds:readonly [number,number,number,number]){
  const lines:number[][][]=[]
  let cur:number[][]=[]
  for(let i=0;i<pts.length-1;i++){
    const seg=clipSegmentToBounds([pts[i][0],pts[i][1]],[pts[i+1][0],pts[i+1][1]],bounds)
    if(!seg){if(cur.length>1)lines.push(cur);cur=[];continue}
    if(!cur.length)cur.push(seg[0],seg[1])
    else if(Math.abs(cur[cur.length-1][0]-seg[0][0])<1e-9&&Math.abs(cur[cur.length-1][1]-seg[0][1])<1e-9)cur.push(seg[1])
    else{if(cur.length>1)lines.push(cur);cur=[seg[0],seg[1]]}
  }
  if(cur.length>1)lines.push(cur)
  return lines
}
function clipLinesToBounds(fc:FeatureCollection|null,bounds:readonly [number,number,number,number]):FeatureCollection{
  if(!fc?.features?.length)return {type:'FeatureCollection',features:[]}
  const out:FeatureCollection['features']=[]
  for(const f of fc.features){
    const g=f.geometry
    if(g.type==='LineString'){
      const segs=clipCoordsList(g.coordinates,bounds)
      if(segs.length)out.push({...f,geometry:{type:'MultiLineString',coordinates:segs}})
    }else if(g.type==='MultiLineString'){
      const segs=g.coordinates.flatMap(ring=>clipCoordsList(ring,bounds))
      if(segs.length)out.push({...f,geometry:{type:'MultiLineString',coordinates:segs}})
    }else if(g.type==='Polygon'){
      const segs=g.coordinates.flatMap(ring=>clipCoordsList(ring,bounds))
      if(segs.length)out.push({...f,geometry:{type:'MultiLineString',coordinates:segs}})
    }else if(g.type==='MultiPolygon'){
      const segs=g.coordinates.flatMap(poly=>poly.flatMap(ring=>clipCoordsList(ring,bounds)))
      if(segs.length)out.push({...f,geometry:{type:'MultiLineString',coordinates:segs}})
    }
  }
  return {type:'FeatureCollection',features:out}
}

const fieldVarLabels:Record<string,string>={
  tp:'总磷 TP',nh3_n:'氨氮 NH3-N',chl_a:'叶绿素 a',cod_mn:'高锰酸盐指数',secchi:'透明度 SD',do:'溶解氧 DO',temperature:'水温',water_level:'水位',ndvi:'岸带 NDVI'
}

function compass8(deg:number|null){
  if(deg==null||!Number.isFinite(deg))return {arrow:'•',label:'静风',hint:''}
  const norm=((deg%360)+360)%360
  const idx=Math.round(norm/45)%8
  const labels=['北风','东北风','东风','东南风','南风','西南风','西风','西北风']
  const arrows=['↓','↙','←','↖','↑','↗','→','↘']
  const hint=idx>=3&&idx<=5?'向北岸/草海漂移':idx>=6?'向东岸漂移':'常规沿岸'
  return {arrow:arrows[idx],label:labels[idx],hint}
}

function haversineMeters(a:[number,number],b:[number,number]){
  const R=6371000
  const dLat=((b[1]-a[1])*Math.PI)/180
  const dLon=((b[0]-a[0])*Math.PI)/180
  const s1=Math.sin(dLat/2),s2=Math.sin(dLon/2)
  const q=s1*s1+Math.cos((a[1]*Math.PI)/180)*Math.cos((b[1]*Math.PI)/180)*s2*s2
  return 2*R*Math.asin(Math.sqrt(Math.min(1,q)))
}

function polygonCenter(poly:[number,number][]):[number,number]{
  if(!poly.length)return [102.668,24.902]
  let sx=0,sy=0
  for(const [x,y] of poly){sx+=x;sy+=y}
  return [sx/poly.length,sy/poly.length]
}

function sectorLabel(s?:string){
  if(s==='caohai')return '草海'
  if(s==='waihai')return '外海北岸'
  if(s==='panlongjiang')return '盘龙江岸带'
  if(s==='dounan')return '斗南湿地岸带'
  if(s==='laoyuhe')return '捞鱼河岸带'
  return s||'滇池北岸'
}

function statusLabel(s?:string){
  if(s==='recurrent')return '首达后反弹'
  if(s==='confirmed')return '首次消退达线'
  if(s==='insufficient')return '有效月不足'
  if(s==='unknown')return '缺测未定'
  return '一般观测'
}

function hasWebGL(){
  try{
    const c=document.createElement('canvas')
    return !!(c.getContext('webgl2')||c.getContext('webgl'))
  }catch{
    return false
  }
}

function applyAtmosphere(m:MapLibreMap,mode:AtmosphereMode){
  const isDay=mode==='daylight'
  try{
    if(m.getLayer('land'))m.setPaintProperty('land','background-color',isDay?'#d2e0e8':'#091319')
    if(m.getLayer('terrain-shade')){
      m.setPaintProperty('terrain-shade','hillshade-exaggeration',isDay?0.38:0.48)
      m.setPaintProperty('terrain-shade','hillshade-shadow-color',isDay?'#283946':'#0a1620')
      m.setPaintProperty('terrain-shade','hillshade-highlight-color',isDay?'#fffef9':'#f0e9dc')
      m.setPaintProperty('terrain-shade','hillshade-accent-color',isDay?'#3c5460':'#19353f')
    }
    m.setLight(isDay?{anchor:'viewport',color:'#ffffff',intensity:0.62,position:[1.3,315,54]}:{anchor:'viewport',color:'#f4eee4',intensity:0.45,position:[1.35,295,34]})
    m.setSky(isDay
      ?{'sky-color':'#5ca4df','horizon-color':'#cfe6f7','sky-horizon-blend':0.45,'horizon-fog-blend':0.04,'fog-color':'#d8eaf7','fog-ground-blend':0.0}
      :{'sky-color':'#0b1922','horizon-color':'#1e3b47','sky-horizon-blend':0.7,'horizon-fog-blend':0.78,'fog-color':'#12232c','fog-ground-blend':0.35})
  }catch{}
}

export function LakeTerrain({cells=[],frames=[],frameIndex=131,frameLabel='2025-12',shoreCells=[],shoreFrames=[],lakeReports=[],compareYears={base:2024,target:2025},onFrameChange,onBack,onInspectCell,onOpenFieldData}:{
  cells?:LakeCellInput[];frames?:string[];frameIndex?:number;frameLabel?:string;
  shoreCells?:LakeCellInput[];shoreFrames?:string[];lakeReports?:LakeReportInput[];
  compareYears?:{base:number;target:number};
  onFrameChange?:(index:number)=>void;onBack?:()=>void;
  onInspectCell?:(cellId:string,frameIndex:number)=>void;onOpenFieldData?:()=>void
}={}){
  const sites=nearbyPackages.filter(p=>p.center[0]>102.4&&p.center[0]<103.1&&p.center[1]>24.4&&p.center[1]<25.5)
  const webglSupported=useMemo(()=>hasWebGL(),[])
  const [fallback,setFallback]=useState(()=>!webglSupported)
  const [fallbackMsg,setFallbackMsg]=useState(()=>webglSupported?'':'当前设备未启用三维加速，已切换为静态底图。')
  const [preset,setPreset]=useState<string>('basin')
  const [pitch,tilt]=useState(true)
  const [dataMode,setDataMode]=useState<LakeDataMode>('fai')
  const [extrude,setExtrude]=useState(false)
  const [atmosphere,setAtmosphere]=useState<AtmosphereMode>('daylight')
  const [showHydrology,setShowHydrology]=useState(true)
  const [showReports,setShowReports]=useState(true)
  const [showWind,setShowWind]=useState(false)
  const [showFieldPoints,setShowFieldPoints]=useState(true)
  const [layerMenuOpen,setLayerMenuOpen]=useState(false)
  const [orbit,setOrbit]=useState(false)
  const [measureOn,setMeasureOn]=useState(false)
  const [measurePts,setMeasurePts]=useState<[number,number][]>([])
  const [playing,setPlaying]=useState(false)
  const [fullscreen,setFullscreen]=useState(false)
  const [picked,setPicked]=useState<{kind:'cell'|'field';id:string;field?:FieldPointLite}|null>(null)
  const [copiedCite,setCopiedCite]=useState(false)
  const [shotNotice,setShotNotice]=useState('')
  const [forecastStations,setForecastStations]=useState<ForecastStationLite[]>([])
  const [fieldPoints,setFieldPoints]=useState<FieldPointLite[]>([])
  const [hud,setHud]=useState({lon:102.668,lat:24.902,zoom:11.4,pitch:56,bearing:-28})
  const [mapReadyTick,setMapReadyTick]=useState(0)
  const [error,setError]=useState('')

  const stageRef=useRef<HTMLElement>(null),surface=useRef<HTMLDivElement>(null),current=useRef<MapLibreMap|null>(null)
  const markersRef=useRef<{mk:Marker;minZoom:number}[]>([])
  const reportMarkersRef=useRef<Marker[]>([])
  const windMarkersRef=useRef<Marker[]>([])
  const userPitchOverride=useRef(false)
  const programmaticMove=useRef(false)
  const measureOnRef=useRef(measureOn);measureOnRef.current=measureOn

  const recurrentCount=useMemo(()=>cells.filter(c=>c.status==='recurrent').length,[cells])

  useEffect(()=>{
    const stop=new AbortController()
    fetch('/api/live/forecast',{signal:stop.signal})
      .then(r=>r.ok?r.json():null)
      .then(v=>{
        const pts=(v?.snapshot?.stations??[]) as ForecastStationLite[]
        setForecastStations(pts.filter(s=>s.lon>=102.4&&s.lon<=103.1&&s.lat>=24.4&&s.lat<=25.5))
      })
      .catch(()=>{})
    return ()=>stop.abort()
  },[])

  useEffect(()=>{
    const stop=new AbortController()
    const reload=()=>{
      fetch('/api/field-data',{signal:stop.signal})
        .then(r=>r.ok?r.json():null)
        .then(v=>{
          const imports=(v?.imports??[]) as {records:FieldPointLite[]}[]
          const pts=imports.flatMap(b=>b.records??[]).filter(r=>r.lon!=null&&r.lat!=null&&Number.isFinite(r.lon)&&Number.isFinite(r.lat))
          setFieldPoints(pts)
        })
        .catch(()=>{})
    }
    reload()
    window.addEventListener('jinsha-workspace-change',reload)
    return ()=>{stop.abort();window.removeEventListener('jinsha-workspace-change',reload)}
  },[])

  // Resolve active MEE official report for current timeline month (exact match or latest <= frameLabel)
  const activeReport=useMemo(()=>{
    if(!lakeReports.length)return null
    const exact=lakeReports.find(r=>r.month===frameLabel)
    if(exact)return {report:exact,exact:true}
    const prior=lakeReports.filter(r=>r.month<=frameLabel).sort((a,b)=>a.month.localeCompare(b.month)).at(-1)
    if(prior)return {report:prior,exact:false}
    const oldest=[...lakeReports].sort((a,b)=>a.month.localeCompare(b.month))[0]
    return oldest?{report:oldest,exact:false}:null
  },[lakeReports,frameLabel])

  // Build dynamic GeoJSON for all 5 data view modes
  const cellsGeo=useMemo<FeatureCollection>(()=>{
    if(dataMode==='clean')return {type:'FeatureCollection',features:[]}
    if(dataMode==='shore'){
      const sIdx=Math.max(0,shoreFrames.indexOf(frameLabel)>=0?shoreFrames.indexOf(frameLabel):(shoreFrames.length?shoreFrames.length-1:0))
      const vals=shoreCells.map(c=>(c.ndvi??c.level)?.[sIdx]).filter((v):v is number=>v!=null&&Number.isFinite(v))
      const lo=vals.length?Math.min(...vals):0,hi=vals.length?Math.max(...vals):0.6
      return {
        type:'FeatureCollection',
        features:shoreCells.map(c=>{
          const v=(c.ndvi??c.level)?.[sIdx]??null
          const hasV=v!=null&&Number.isFinite(v)
          const norm=hasV?Math.max(0,Math.min(1,(v-lo)/(hi-lo||1))):null
          const ring=[...c.polygon,c.polygon[0]]
          return {
            type:'Feature' as const,
            geometry:{type:'Polygon' as const,coordinates:[ring]},
            properties:{
              id:c.id,
              kind:'shore',
              sector:c.sector??'盘龙江',
              status:c.status??'observed',
              value:v??-999,
              hasValue:hasV?1:0,
              norm:norm??-1,
              delta:0,
              recurrent:0,
              mode:'shore',
              height:norm!=null?Math.round(20+norm*260):0,
            },
          }
        }),
      }
    }

    const baseIdx=frames.flatMap((f,i)=>f.startsWith(String(compareYears.base))?[i]:[])
    const targetIdx=frames.flatMap((f,i)=>f.startsWith(String(compareYears.target))?[i]:[])
    const valid=cells.map(c=>c.level[frameIndex]).filter((v):v is number=>v!=null&&Number.isFinite(v))
    const lo=valid.length?Math.min(...valid):0,hi=valid.length?Math.max(...valid):1

    return {
      type:'FeatureCollection',
      features:cells.map(c=>{
        const ring=[...c.polygon,c.polygon[0]]
        if(dataMode==='diff'){
          const bVals=baseIdx.map(i=>c.level[i]).filter((v):v is number=>v!=null&&Number.isFinite(v))
          const tVals=targetIdx.map(i=>c.level[i]).filter((v):v is number=>v!=null&&Number.isFinite(v))
          const hasV=bVals.length>0&&tVals.length>0
          const bMean=hasV?bVals.reduce((a,b)=>a+b,0)/bVals.length:0
          const tMean=hasV?tVals.reduce((a,b)=>a+b,0)/tVals.length:0
          const d=hasV?tMean-bMean:0
          const norm=hasV?Math.max(0,Math.min(1,(d+0.008)/0.016)):null
          return {
            type:'Feature' as const,
            geometry:{type:'Polygon' as const,coordinates:[ring]},
            properties:{
              id:c.id,
              kind:'lake',
              sector:c.sector??'滇池北岸',
              status:c.status??'observed',
              value:hasV?d:-999,
              hasValue:hasV?1:0,
              norm:norm??-1,
              delta:d,
              recurrent:c.status==='recurrent'?1:0,
              mode:'diff',
              height:norm!=null?Math.round(25+Math.abs(d)*28000):0,
            },
          }
        }
        const v=c.level[frameIndex]
        const hasV=v!=null&&Number.isFinite(v)
        const norm=hasV?Math.max(0,Math.min(1,(v-lo)/(hi-lo||1))):null
        const rec=c.status==='recurrent'?1:0
        return {
          type:'Feature' as const,
          geometry:{type:'Polygon' as const,coordinates:[ring]},
          properties:{
            id:c.id,
            kind:'lake',
            sector:c.sector??'滇池北岸',
            status:c.status??'observed',
            value:v??-999,
            hasValue:hasV?(dataMode==='recurrent'?(rec?1:0.2):1):0,
            norm:norm??-1,
            delta:0,
            recurrent:rec,
            mode:dataMode,
            height:norm!=null?Math.round(25+Math.pow(norm,1.35)*380):0,
          },
        }
      }),
    }
  },[cells,frames,frameIndex,frameLabel,shoreCells,shoreFrames,dataMode,compareYears.base,compareYears.target])

  const fieldGeo=useMemo<FeatureCollection>(()=>({
    type:'FeatureCollection',
    features:fieldPoints.map(pt=>({
      type:'Feature' as const,
      geometry:{type:'Point' as const,coordinates:[pt.lon!,pt.lat!]},
      properties:{
        id:pt.recordId,
        name:pt.name,
        variable:pt.variable,
        value:pt.value??-999,
        unit:pt.unit,
        observedAt:pt.observedAt,
        source:pt.source,
        label:`${pt.recordId} ${fieldVarLabels[pt.variable]?.split(' ')[0]??pt.variable} ${pt.value!=null?pt.value:'缺测'}${pt.unit}`,
      },
    })),
  }),[fieldPoints])

  const measureGeo=useMemo<FeatureCollection>(()=>{
    const feats:FeatureCollection['features']=measurePts.map((pt,idx)=>({
      type:'Feature' as const,
      geometry:{type:'Point' as const,coordinates:pt},
      properties:{label:idx===0?'起点':'终点'},
    }))
    if(measurePts.length===2){
      feats.push({
        type:'Feature' as const,
        geometry:{type:'LineString' as const,coordinates:measurePts},
        properties:{},
      })
    }
    return {type:'FeatureCollection',features:feats}
  },[measurePts])

  const pickedDetails=useMemo(()=>{
    if(!picked)return null
    if(picked.kind==='field'&&picked.field){
      const f=picked.field
      return {
        kind:'field' as const,
        id:f.recordId,
        sector:f.name,
        subtitle:`${fieldVarLabels[f.variable]??f.variable}：${f.value!=null?f.value+' '+f.unit:'缺测'} · ${f.observedAt.slice(0,16).replace('T',' ')}`,
        status:f.source||'本单位实测录入',
        citation:`[实测点位 ${f.recordId}（${f.name}）] ${f.observedAt} ${fieldVarLabels[f.variable]??f.variable} = ${f.value!=null?f.value+' '+f.unit:'缺测'}，来源：${f.source||'人工导入'}。`,
      }
    }
    const list=dataMode==='shore'?shoreCells:cells
    const c=list.find(r=>r.id===picked.id)??cells.find(r=>r.id===picked.id)
    if(!c)return null
    const isShore=dataMode==='shore'&&shoreCells.some(r=>r.id===c.id)
    const series=isShore?(c.ndvi??c.level):c.level
    const timeline=isShore?shoreFrames:frames
    const idx=isShore?Math.max(0,timeline.indexOf(frameLabel)>=0?timeline.indexOf(frameLabel):timeline.length-1):frameIndex
    const val=series[idx]
    const cov=c.coverage?.[idx]
    const validPairs=series.flatMap((v,i)=>v!=null&&Number.isFinite(v)?[{i,v,m:timeline[i]??''}]:[])
    const peak=validPairs.reduce<{i:number;v:number;m:string}|null>((best,cur)=>!best||cur.v>best.v?cur:best,null)
    const lo=validPairs.length?Math.min(...validPairs.map(p=>p.v)):0
    const hi=validPairs.length?Math.max(...validPairs.map(p=>p.v)):1
    const span=hi-lo||1
    const polyPts=validPairs.map(p=>{
      const x=series.length>1?(p.i/(series.length-1))*228+6:120
      const y=40-((p.v-lo)/span)*32
      return `${x.toFixed(1)},${y.toFixed(1)}`
    }).join(' ')
    const curX=series.length>1?(idx/(series.length-1))*228+6:120
    const curY=val!=null&&Number.isFinite(val)?40-((val-lo)/span)*32:null
    const baseAvg=dataMode==='diff'?compareYears.base:null
    const metricName=isShore?'NDVI':'FAI'
    const citation=isShore
      ?`[岸带格网 ${c.id} · ${sectorLabel(c.sector)}] ${timeline[idx]??frameLabel} NDVI = ${val!=null?val.toFixed(5):'缺测'}（共 ${validPairs.length}/${series.length} 期有效${peak?`，峰值 ${peak.v.toFixed(5)} @ ${peak.m}`:''}）。`
      :`[水域格网 ${c.id} · ${sectorLabel(c.sector)}] ${frameLabel} ${metricName} = ${val!=null?val.toFixed(5):'缺测'}${cov!=null?`，有效覆盖 ${(cov*100).toFixed(1)}%`:''}；132 期有效 ${validPairs.length} / 缺测 ${series.length-validPairs.length} 期${peak?`，历史峰值 ${peak.v.toFixed(5)} (${peak.m})`:''}；状态：${statusLabel(c.status)}。`
    return {
      kind:'cell' as const,
      id:c.id,
      sector:sectorLabel(c.sector),
      value:val!=null&&Number.isFinite(val)?val:null,
      coverage:cov!=null?Math.round(cov*1000)/10:null,
      statusText:statusLabel(c.status),
      metricName,
      validCount:validPairs.length,
      missingCount:series.length-validPairs.length,
      peak,
      polyPts,
      curX,
      curY,
      baseYear:baseAvg,
      citation,
    }
  },[picked,cells,shoreCells,frames,shoreFrames,frameIndex,frameLabel,dataMode,compareYears.base])

  const cellsGeoRef=useRef(cellsGeo);cellsGeoRef.current=cellsGeo
  const fieldGeoRef=useRef(fieldGeo);fieldGeoRef.current=fieldGeo
  const atmosphereRef=useRef(atmosphere);atmosphereRef.current=atmosphere
  const showHydrologyRef=useRef(showHydrology);showHydrologyRef.current=showHydrology
  const pitchRef=useRef(pitch);pitchRef.current=pitch

  useEffect(()=>{
    const onFs=()=>setFullscreen(document.fullscreenElement===stageRef.current)
    document.addEventListener('fullscreenchange',onFs)
    return ()=>document.removeEventListener('fullscreenchange',onFs)
  },[])

  useEffect(()=>{
    if(fallback||!surface.current||!sites.length)return
    let alive=true
    const stop=new AbortController()
    setError('')
    nearbyProtocol()
    const basinImg=dianchiBasinScene.imagery
    const basinDem=dianchiBasinScene.elevation
    const [bw,bs,be,bn]=basinImg.bounds
    const closeups=(dianchiBasinScene as {closeups?:{id:string;file:string;bounds:number[]}[]}).closeups??[]
    const onlineParam=new URLSearchParams(location.search).get('online')
    const onlineWanted=(onlineParam==='1'||location.protocol==='https:'||document.documentElement.dataset.jinshaMode!=='public')&&(typeof navigator==='undefined'||navigator.onLine!==false)&&onlineParam!=='0'
    Promise.all([
      prefetchBasinScene(stop.signal),
      fetch('/api/layers/basin',{signal:stop.signal}).then(r=>r.ok?r.json():null).catch(()=>null),
      fetch('/api/layers/river-network',{signal:stop.signal}).then(r=>r.ok?r.json():null).catch(()=>null),
    ]).then(([,basinData,riverData])=>{
      if(!alive||!surface.current)return
      const empty:FeatureCollection={type:'FeatureCollection',features:[]}
      const rawBasin=(basinData as FeatureCollection|null)??empty
      const rawRivers=(riverData as FeatureCollection|null)??empty
      const sources:StyleSpecification['sources']={
        'basin-img':{type:'image',url:nearbyAsset(basinImg.file),coordinates:[[bw,bn],[be,bn],[be,bs],[bw,bs]]},
        'basin-dem':{type:'raster-dem',tiles:['jinsha-nearby://basin/{z}/{x}/{y}'],encoding:'terrarium',tileSize:256,minzoom:basinDem.zoom,maxzoom:basinDem.zoom},
        basin:{type:'geojson',data:onlineWanted?rawBasin:clipLinesToBounds(rawBasin,[bw,bs,be,bn])},
        rivers:{type:'geojson',data:onlineWanted?rawRivers:clipLinesToBounds(rawRivers,[bw,bs,be,bn])},
        ...(onlineWanted?{'hd-sat':{type:'raster' as const,tiles:['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],tileSize:256,minzoom:8,maxzoom:19}}:{}),
        'fai-cells':{type:'geojson',data:cellsGeoRef.current},
        'field-pts':{type:'geojson',data:fieldGeoRef.current},
        measure:{type:'geojson',data:empty},
      }
      for(const p of sites){
        const [w,s,e,n]=p.imagery.bounds
        sources['closeup-'+p.id]={type:'image',url:nearbyAsset(p.imagery.file),coordinates:[[w,n],[e,n],[e,s],[w,s]]}
      }
      for(const hd of closeups){
        const [w,s,e,n]=hd.bounds
        sources['hd-offline-'+hd.id]={type:'image',url:nearbyAsset(hd.file),coordinates:[[w,n],[e,n],[e,s],[w,s]]}
      }
      const isDay=atmosphereRef.current==='daylight'
      const hydroVis:'visible'|'none'=showHydrologyRef.current?'visible':'none'
      const layers:StyleSpecification['layers']=[
        {id:'land',type:'background',paint:{'background-color':isDay?'#d2e0e8':'#091319'}},
        {id:'basin-base',type:'raster',source:'basin-img',paint:{'raster-fade-duration':0}},
        ...sites.map(p=>({id:'closeup-'+p.id,type:'raster' as const,source:'closeup-'+p.id,paint:{'raster-fade-duration':0,'raster-opacity':['interpolate',['linear'],['zoom'],12.0,0,13.0,1] as ExpressionSpecification}})),
        ...closeups.map(hd=>({id:'hd-offline-'+hd.id,type:'raster' as const,source:'hd-offline-'+hd.id,paint:{'raster-fade-duration':0,'raster-opacity':['interpolate',['linear'],['zoom'],12.4,0,13.4,1] as ExpressionSpecification}})),
        ...(onlineWanted?[{id:'hd-sat-layer',type:'raster' as const,source:'hd-sat',minzoom:8,paint:{'raster-opacity':1,'raster-contrast':0.06,'raster-saturation':0.05,'raster-fade-duration':160}}]:[]),
        {id:'terrain-shade',type:'hillshade',source:'basin-dem',paint:{'hillshade-illumination-direction':315,'hillshade-exaggeration':isDay?0.34:0.46,'hillshade-shadow-color':isDay?'#283946':'#0a1620','hillshade-highlight-color':isDay?'#fffef9':'#f0e9dc','hillshade-accent-color':isDay?'#3c5460':'#19353f'}},
        {id:'basin-outline',type:'line',source:'basin',layout:{visibility:hydroVis,'line-cap':'round','line-join':'round'},paint:{'line-color':'#38b2ac','line-width':1.5,'line-opacity':['interpolate',['linear'],['zoom'],11.5,0.75,14.5,0.2] as ExpressionSpecification,'line-dasharray':[4,2]}},
        {id:'basin-rivers',type:'line',source:'rivers',layout:{visibility:hydroVis,'line-cap':'round','line-join':'round'},paint:{'line-color':'#3898ec','line-width':['case',['==',['get','role'],'main'],2.2,1.1],'line-opacity':0.78}},
        {id:'fai-hit',type:'fill',source:'fai-cells',paint:{'fill-color':'#000000','fill-opacity':0.001}},
        {id:'fai-flat',type:'fill',source:'fai-cells',filter:['>',['get','hasValue'],0],paint:{
          'fill-color':['case',
            ['==',['get','mode'],'diff'],['interpolate',['linear'],['get','delta'],-0.006,'#2563eb',-0.001,'#60a5fa',0,'#cbd5e1',0.001,'#f59e0b',0.006,'#ef4444'],
            ['==',['get','mode'],'shore'],['interpolate',['linear'],['get','norm'],0,'#b45309',0.45,'#65a30d',1,'#15803d'],
            ['interpolate',['linear'],['get','norm'],0,'#176063',0.45,'#2cc7a5',0.78,'#f0a34b',1,'#f2746b'],
          ],
          'fill-opacity':['interpolate',['linear'],['zoom'],
            12,['case',['==',['get','mode'],'recurrent'],['case',['==',['get','recurrent'],1],0.76,0.08],0.52],
            14.5,['case',['==',['get','mode'],'recurrent'],['case',['==',['get','recurrent'],1],0.60,0.06],0.34],
            16.5,['case',['==',['get','mode'],'recurrent'],['case',['==',['get','recurrent'],1],0.38,0.04],0.16],
          ] as ExpressionSpecification,
        }},
        {id:'fai-extrude',type:'fill-extrusion',source:'fai-cells',filter:['>',['get','hasValue'],0],layout:{visibility:'none'},paint:{
          'fill-extrusion-color':['case',
            ['==',['get','mode'],'diff'],['interpolate',['linear'],['get','delta'],-0.006,'#2563eb',0,'#cbd5e1',0.006,'#ef4444'],
            ['==',['get','mode'],'shore'],['interpolate',['linear'],['get','norm'],0,'#b45309',0.5,'#65a30d',1,'#15803d'],
            ['interpolate',['linear'],['get','norm'],0,'#176063',0.45,'#2cc7a5',0.78,'#f0a34b',1,'#f2746b'],
          ],
          'fill-extrusion-height':['get','height'],
          'fill-extrusion-base':0,
          'fill-extrusion-opacity':0.84,
          'fill-extrusion-vertical-gradient':true,
        }},
        {id:'fai-border',type:'line',source:'fai-cells',paint:{'line-color':['case',['==',['get','hasValue'],1],'rgba(234,244,242,0.28)','rgba(127,158,155,0.14)'],'line-width':0.8}},
        {id:'fai-selected',type:'line',source:'fai-cells',filter:['==',['get','id'],''],paint:{'line-color':'#fbbf24','line-width':3.4}},
        {id:'field-pts-circle',type:'circle',source:'field-pts',paint:{'circle-radius':7,'circle-color':'#38bdf8','circle-stroke-width':2.2,'circle-stroke-color':'#ffffff'}},
        {id:'measure-line',type:'line',source:'measure',filter:['==',['geometry-type'],'LineString'],paint:{'line-color':'#fbbf24','line-width':3,'line-dasharray':[2,1.5]}},
        {id:'measure-pts',type:'circle',source:'measure',filter:['==',['geometry-type'],'Point'],paint:{'circle-radius':6,'circle-color':'#fbbf24','circle-stroke-width':2,'circle-stroke-color':'#091319'}},
      ]
      const open=lakePresets[0]
      let map:MapLibreMap
      try{
        map=current.current=new MapLibreMap({
          container:surface.current,
          center:open.center,
          zoom:open.zoom,
          minZoom:onlineWanted?10.2:11.2,
          maxZoom:20.5,
          maxBounds:onlineWanted?[[102.30,24.42],[103.12,25.42]]:[[bw,bs],[be,bn]],
          pixelRatio:Math.min(2.5,window.devicePixelRatio||1),
          pitch:0,
          bearing:open.bearing,
          maxPitch:72,
          canvasContextAttributes:{preserveDrawingBuffer:true},
          attributionControl:false,
          style:{version:8,sources,layers},
        })
      }catch{
        if(alive){setFallbackMsg('三维底图未能初始化，已切换静态视图。');setFallback(true)}
        return
      }
      const syncHud=()=>{
        const c=map.getCenter(),z=Number(map.getZoom().toFixed(2))
        setHud({lon:Number(c.lng.toFixed(4)),lat:Number(c.lat.toFixed(4)),zoom:z,pitch:Math.round(map.getPitch()),bearing:Math.round(map.getBearing())})
        for(const row of markersRef.current)row.mk.getElement().style.display=z>=row.minZoom?'inline-flex':'none'
        for(const mk of reportMarkersRef.current)mk.getElement().style.display=z>=11.0?'inline-flex':'none'
      }
      const cancelOrbit=()=>setOrbit(false)
      map.on('mousedown',cancelOrbit)
      map.on('touchstart',cancelOrbit)
      map.on('wheel',cancelOrbit)
      map.on('pitchstart',ev=>{if(ev.originalEvent)userPitchOverride.current=true})
      map.on('move',syncHud)
      map.on('zoomend',()=>{
        if(programmaticMove.current){programmaticMove.current=false;return}
        if(!userPitchOverride.current&&pitchRef.current){
          const z=map.getZoom()
          if(z>13.5){
            const desired=Math.min(66,Math.round(52+(z-13.5)*4.5))
            if(Math.abs(map.getPitch()-desired)>5){
              programmaticMove.current=true
              map.easeTo({pitch:desired,duration:260})
            }
          }
        }
      })
      map.on('click',ev=>{
        if(measureOnRef.current){
          const pt:[number,number]=[Number(ev.lngLat.lng.toFixed(5)),Number(ev.lngLat.lat.toFixed(5))]
          setMeasurePts(prev=>prev.length>=2?[pt]:[...prev,pt])
          return
        }
        const fHits=map.queryRenderedFeatures(ev.point,{layers:['field-pts-circle'].filter(id=>map.getLayer(id))})
        const fid=fHits[0]?.properties?.id
        if(fid){
          const match=fieldGeoRef.current.features.find(f=>f.properties?.id===fid)?.properties
          if(match){
            setPicked({kind:'field',id:String(fid),field:{recordId:String(match.id),name:String(match.name),observedAt:String(match.observedAt),lon:ev.lngLat.lng,lat:ev.lngLat.lat,variable:String(match.variable),value:match.value===-999?null:Number(match.value),unit:String(match.unit),source:String(match.source)}})
            return
          }
        }
        const hits=map.queryRenderedFeatures(ev.point,{layers:['fai-extrude','fai-flat','fai-hit'].filter(id=>map.getLayer(id))})
        const id=hits[0]?.properties?.id
        if(id)setPicked({kind:'cell',id:String(id)})
      })
      for(const lyr of ['fai-hit','fai-flat','fai-extrude','field-pts-circle']){
        map.on('mouseenter',lyr,()=>{map.getCanvas().style.cursor=measureOnRef.current?'crosshair':'pointer'})
        map.on('mouseleave',lyr,()=>{map.getCanvas().style.cursor=measureOnRef.current?'crosshair':''})
      }
      map.on('error',e=>{
        const sid=(e as {sourceId?:string}).sourceId
        const msg=String(e.error?.message||'')
        if(/AbortError/i.test(msg)||(e.error instanceof DOMException&&e.error.name==='AbortError'))return
        if(sid==='hd-sat'||/arcgisonline|World_Imagery/i.test(msg))return
        if(/Failed to fetch|范围外/i.test(msg))return
        if(alive)setError('部分地形瓦片读取受限，已保留静态底图。')
      })
      map.once('load',()=>{
        if(!alive)return
        applyAtmosphere(map,atmosphereRef.current)
        map.setTerrain({source:'basin-dem',exaggeration:TERRAIN_EXAGGERATION})
        map.setPitch(surface.current?.dataset.pitch==='true'?open.pitch:0)
        markersRef.current=lakeLandmarks.map(lm=>{
          const el=document.createElement('div')
          el.className='dc-obs-marker'
          el.textContent=lm.name
          const mk=new Marker({element:el,anchor:'bottom'}).setLngLat(lm.coords).addTo(map)
          return {mk,minZoom:lm.minZoom}
        })
        if(surface.current)surface.current.dataset.mapReady='true'
        setMapReadyTick(n=>n+1)
        syncHud()
      })
    }).catch(()=>{if(alive&&!stop.signal.aborted){setFallbackMsg('三维底图未能初始化，已切换静态视图。');setFallback(true)}})
    return ()=>{alive=false;stop.abort();for(const row of markersRef.current)row.mk.remove();markersRef.current=[];for(const mk of reportMarkersRef.current)mk.remove();reportMarkersRef.current=[];for(const mk of windMarkersRef.current)mk.remove();windMarkersRef.current=[];current.current?.remove();current.current=null}
  },[fallback])

  useEffect(()=>{
    const m=current.current
    if(!m)return
    const src=m.getSource('fai-cells') as GeoJSONSource|undefined
    if(src)src.setData(cellsGeo)
  },[cellsGeo])

  useEffect(()=>{
    const m=current.current
    if(!m)return
    const src=m.getSource('field-pts') as GeoJSONSource|undefined
    if(src)src.setData(fieldGeo)
  },[fieldGeo])

  useEffect(()=>{
    const m=current.current
    if(!m)return
    const src=m.getSource('measure') as GeoJSONSource|undefined
    if(src)src.setData(measureGeo)
  },[measureGeo])

  useEffect(()=>{
    const m=current.current
    if(!m)return
    m.getCanvas().style.cursor=measureOn?'crosshair':''
  },[measureOn])

  useEffect(()=>{
    const m=current.current
    if(!m||!m.isStyleLoaded())return
    applyAtmosphere(m,atmosphere)
  },[atmosphere])

  useEffect(()=>{
    const m=current.current
    if(!m)return
    const vis=showHydrology?'visible':'none'
    for(const lid of ['basin-rivers','basin-outline'])if(m.getLayer(lid))m.setLayoutProperty(lid,'visibility',vis)
  },[showHydrology])

  useEffect(()=>{
    const m=current.current
    if(!m||!m.getLayer('field-pts-circle'))return
    m.setLayoutProperty('field-pts-circle','visibility',showFieldPoints?'visible':'none')
  },[showFieldPoints])

  useEffect(()=>{
    const m=current.current
    if(!m)return
    if(!pitch)userPitchOverride.current=false
    programmaticMove.current=true
    m.setPitch(pitch?58:0)
  },[pitch])

  useEffect(()=>{
    const m=current.current
    if(!m||!m.getLayer('fai-selected'))return
    m.setFilter('fai-selected',['==',['get','id'],picked?.kind==='cell'?picked.id:''])
  },[picked])

  // Manage synced MEE Official Lake Report floating badges
  useEffect(()=>{
    for(const mk of reportMarkersRef.current)mk.remove()
    reportMarkersRef.current=[]
    const m=current.current
    if(!m||!showReports||!activeReport)return
    const {report,exact}=activeReport
    const caohai=report.conditions['草海']||'—'
    const waihai=report.conditions['外海']||'—'
    const extra=report as LakeReportInput&{trophicByZone?:{草海?:string;外海?:string}}
    const caohaiTrophic=extra.trophicByZone?.草海??report.trophic
    const waihaiTrophic=extra.trophicByZone?.外海??report.trophic
    const items:[string,[number,number],string][]=[
      [`草海 · ${report.month}${exact?'':'(最近)'}`,[102.636,25.008],`官方月报：${caohai} · ${caohaiTrophic}`],
      [`外海 · ${report.month}${exact?'':'(最近)'}`,[102.724,24.855],`官方月报：${waihai} · ${waihaiTrophic}`],
    ]
    reportMarkersRef.current=items.map(([title,coords,sub])=>{
      const el=document.createElement('div')
      el.className='dc-obs-report-marker'
      el.style.display=m.getZoom()>=11.0?'inline-flex':'none'
      const b=document.createElement('b');b.textContent=title
      const sm=document.createElement('small');sm.textContent=sub
      el.append(b,sm)
      el.title='点击查看生态环境部原件 PDF'
      el.addEventListener('click',ev=>{ev.stopPropagation();window.open(report.sourceUrl,'_blank','noopener')})
      return new Marker({element:el,anchor:'bottom'}).setLngLat(coords).addTo(m)
    })
  },[showReports,activeReport,mapReadyTick])

  // Manage bundled 3-station Wind Direction & Algal Drift markers
  useEffect(()=>{
    for(const mk of windMarkersRef.current)mk.remove()
    windMarkersRef.current=[]
    const m=current.current
    if(!m||!showWind||!forecastStations.length)return
    windMarkersRef.current=forecastStations.map(st=>{
      const h=st.hours?.[0]
      const spd=h?.windSpeed??h?.wind_speed_10m??null
      const dir=h?.windDirection??h?.wind_direction_10m??null
      const tmp=h?.temperature??h?.temperature_2m??null
      const c=compass8(dir)
      const el=document.createElement('div')
      el.className='dc-obs-wind-marker'
      el.textContent=`${c.arrow} ${st.name} ${c.label}${spd!=null?' '+spd.toFixed(1)+'m/s':''}${tmp!=null?' · '+Math.round(tmp)+'°C':''}`
      el.title=c.hint?`${c.label}：${c.hint}`:c.label
      return new Marker({element:el,anchor:'center'}).setLngLat([st.lon,st.lat]).addTo(m)
    })
  },[showWind,forecastStations,mapReadyTick])

  useEffect(()=>{
    if(!orbit||!current.current)return
    let raf=0
    const step=()=>{
      const m=current.current
      if(!m)return
      m.setBearing(m.getBearing()+0.14)
      raf=requestAnimationFrame(step)
    }
    raf=requestAnimationFrame(step)
    return ()=>cancelAnimationFrame(raf)
  },[orbit])

  useEffect(()=>{
    if(!playing||!frames.length||!onFrameChange)return
    const timer=window.setInterval(()=>{
      onFrameChange((frameIndex+1)%frames.length)
    },520)
    return ()=>window.clearInterval(timer)
  },[playing,frames.length,frameIndex,onFrameChange])

  useEffect(()=>{
    const m=current.current
    if(!m||!m.getLayer('fai-flat'))return
    const visible=dataMode!=='clean'
    m.setLayoutProperty('fai-hit','visibility',visible?'visible':'none')
    m.setLayoutProperty('fai-flat','visibility',visible&&!extrude?'visible':'none')
    m.setLayoutProperty('fai-extrude','visibility',visible&&extrude?'visible':'none')
    m.setLayoutProperty('fai-border','visibility',visible?'visible':'none')
  },[dataMode,extrude])

  function flyTo(item:typeof lakePresets[number]){
    setPreset(item.id)
    setOrbit(false)
    userPitchOverride.current=false
    programmaticMove.current=true
    current.current?.flyTo({center:item.center,zoom:item.zoom,pitch:pitch?item.pitch:0,bearing:item.bearing,duration:900})
  }

  function locatePeak(){
    if(dataMode==='clean')setDataMode('fai')
    const targetMode=dataMode==='clean'?'fai':dataMode
    let bestId=''
    let bestPoly:[number,number][]=[]
    let bestScore=-Infinity
    if(targetMode==='shore'){
      const sIdx=Math.max(0,shoreFrames.indexOf(frameLabel)>=0?shoreFrames.indexOf(frameLabel):shoreFrames.length-1)
      for(const c of shoreCells){
        const v=(c.ndvi??c.level)?.[sIdx]
        if(v!=null&&Number.isFinite(v)&&v>bestScore){bestScore=v;bestId=c.id;bestPoly=c.polygon}
      }
    }else{
      const baseIdx=frames.flatMap((f,i)=>f.startsWith(String(compareYears.base))?[i]:[])
      const targetIdx=frames.flatMap((f,i)=>f.startsWith(String(compareYears.target))?[i]:[])
      for(const c of cells){
        if(targetMode==='recurrent'&&c.status!=='recurrent')continue
        let v:number|null=null
        if(targetMode==='diff'){
          const bVals=baseIdx.map(i=>c.level[i]).filter((x):x is number=>x!=null&&Number.isFinite(x))
          const tVals=targetIdx.map(i=>c.level[i]).filter((x):x is number=>x!=null&&Number.isFinite(x))
          if(bVals.length&&tVals.length)v=tVals.reduce((a,b)=>a+b,0)/tVals.length-bVals.reduce((a,b)=>a+b,0)/bVals.length
        }else{
          v=c.level[frameIndex]
        }
        if(v!=null&&Number.isFinite(v)&&v>bestScore){bestScore=v;bestId=c.id;bestPoly=c.polygon}
      }
    }
    if(!bestId||!bestPoly.length)return
    const center=polygonCenter(bestPoly)
    userPitchOverride.current=false
    programmaticMove.current=true
    setPicked({kind:'cell',id:bestId})
    current.current?.flyTo({center,zoom:15.2,pitch:pitch?64:0,bearing:-22,duration:850})
  }

  function saveSnapshotPng(){
    const glCanvas=current.current?.getCanvas()
    if(!glCanvas)return
    try{
      const out=document.createElement('canvas')
      out.width=glCanvas.width
      out.height=glCanvas.height
      const ctx=out.getContext('2d')
      if(!ctx)return
      ctx.drawImage(glCanvas,0,0)
      const stripH=Math.max(36,Math.round(out.height*0.055))
      ctx.fillStyle='rgba(10,18,23,0.88)'
      ctx.fillRect(0,out.height-stripH,out.width,stripH)
      ctx.fillStyle='#eaf4f2'
      ctx.font=`600 ${Math.max(13,Math.round(stripH*0.42))}px sans-serif`
      const modeName={fai:'单月 FAI',diff:`${compareYears.base}→${compareYears.target} 变化`,recurrent:'反弹重点盯防',shore:'岸带 NDVI',clean:'纯 3D 实景'}[dataMode]
      ctx.fillText(`滇池水华 3D 巡查存证 · ${frameLabel} · ${modeName} · Z ${hud.zoom.toFixed(2)}（严守 250 m 实测原值）`,18,out.height-Math.round(stripH*0.32))
      out.toBlob(blob=>{
        if(!blob)return
        const url=URL.createObjectURL(blob)
        const a=document.createElement('a')
        a.href=url
        a.download=`滇池3D巡查-${frameLabel}.png`
        a.click()
        setTimeout(()=>URL.revokeObjectURL(url),4000)
        setShotNotice('已下载 3D 巡查存证图')
        setTimeout(()=>setShotNotice(''),2400)
      },'image/png')
    }catch{}
  }

  const measureMeters=measurePts.length===2?haversineMeters(measurePts[0],measurePts[1]):null

  if(fallback){
    return <section className="dc-obs-stage" ref={stageRef} aria-label="三维滇池数字孪生观测台">
      <div className="dc-obs-fallback">
        <img src={nearbyAsset('dianchi-lake-imagery.webp')} loading="lazy" width={1280} height={800} alt="滇池与西山静态卫星影像底图"/>
        <div className="dc-obs-fallback-copy">
          <strong>三维滇池静态底图视图</strong>
          <p>{fallbackMsg||'当前设备未启用三维加速，已切换为静态底图。'}</p>
          <small>底图范围覆盖全滇池与西山（EOxCloudless 2024），不改变 250 m FAI 格网实测口径。</small>
          <div className="dc-row">
            <button type="button" className="claim-action" onClick={()=>onBack?onBack():location.assign('./')}>回到河湖会审</button>
            {webglSupported&&<button type="button" onClick={()=>{setFallback(false);setFallbackMsg('')}}>返回三维视图</button>}
          </div>
        </div>
      </div>
    </section>
  }

  return <section className="dc-obs-stage" ref={stageRef} data-fullscreen={fullscreen||undefined} data-picked={picked?.id||undefined} aria-label="三维滇池数字孪生观测台">
    {sites.length?<div ref={surface} className="dc-obs-canvas" data-pitch={pitch}/>:<p style={{padding:'24px'}}>西山—滇池本地地形包尚未接入。</p>}
    <div className="dc-obs-hud-top">
      <div className="dc-obs-pill-group" role="group" aria-label="视角预设与数据视图">
        <strong>滇池 3D 观测台</strong>
        {lakePresets.map(p=><button key={p.id} type="button" aria-pressed={preset===p.id} onClick={()=>flyTo(p)}>{p.name}</button>)}
        <select className="dc-obs-select" aria-label="三维数据视图" value={dataMode} onChange={e=>setDataMode(e.target.value as LakeDataMode)}>
          <option value="fai">单月 FAI</option>
          <option value="diff">{compareYears.base}→{compareYears.target} 变化</option>
          <option value="recurrent">反弹重点 ({recurrentCount}格)</option>
          {shoreCells.length>0&&<option value="shore">岸带 NDVI ({shoreCells.length}格)</option>}
          <option value="clean">纯 3D 实景</option>
        </select>
        <button type="button" disabled={dataMode==='clean'} aria-pressed={extrude} onClick={()=>setExtrude(v=>!v)}>3D 柱体</button>
        <button type="button" onClick={locatePeak} title="一键飞往当期最高值热点格网"><Flame size={13}/> 定位高值</button>
        <button type="button" aria-expanded={layerMenuOpen} onClick={()=>setLayerMenuOpen(v=>!v)}><Layers size={13}/> 图层</button>
      </div>
      {layerMenuOpen&&<div className="dc-obs-layer-popover" role="region" aria-label="三维叠加图层">
        <label><input type="checkbox" checked={showHydrology} onChange={e=>setShowHydrology(e.target.checked)}/> 河网与流域边界</label>
        <label><input type="checkbox" checked={showReports} onChange={e=>setShowReports(e.target.checked)}/> 官方月报浮牌</label>
        <label><input type="checkbox" checked={showWind} onChange={e=>setShowWind(e.target.checked)}/> 风向漂移箭头</label>
        <label><input type="checkbox" checked={showFieldPoints} onChange={e=>setShowFieldPoints(e.target.checked)}/> 本单位实测点 ({fieldPoints.length})</label>
        <div className="dc-obs-pop-actions">
          <button type="button" aria-pressed={atmosphere==='daylight'} onClick={()=>setAtmosphere(m=>m==='daylight'?'dark':'daylight')}>{atmosphere==='daylight'?'切换科研暗色':'切换晴昼高清'}</button>
          <button type="button" aria-pressed={orbit} onClick={()=>setOrbit(v=>!v)}>{orbit?'停止环绕':'缓慢环绕'}</button>
        </div>
      </div>}
    </div>
    <div className="dc-obs-tools" aria-label="三维控制">
      <button type="button" title="正北朝向" aria-label="正北朝向" onClick={()=>current.current?.easeTo({bearing:0,duration:450})}><Compass size={16} style={{transform:`rotate(${-hud.bearing}deg)`}}/></button>
      <button type="button" title="复位全湖视角" aria-label="复位全湖视角" onClick={()=>flyTo(lakePresets[0])}><LocateFixed size={16}/></button>
      <button type="button" title="放大" aria-label="放大" onClick={()=>current.current?.zoomIn({duration:250})}><Plus size={16}/></button>
      <button type="button" title="缩小" aria-label="缩小" onClick={()=>current.current?.zoomOut({duration:250})}><Minus size={16}/></button>
      <button type="button" disabled={!sites.length} onClick={()=>tilt(!pitch)} aria-label={pitch?'切换 2D':'切换 3D'}>{pitch?'3D':'2D'}</button>
      <button type="button" title="两点测距" aria-label="两点测距" aria-pressed={measureOn} onClick={()=>{setMeasureOn(v=>{if(v)setMeasurePts([]);return !v})}}><Ruler size={15}/></button>
      <button type="button" title="巡查截图存证" aria-label="巡查截图存证" onClick={saveSnapshotPng}><Camera size={15}/></button>
      <button type="button" title={fullscreen?'退出全屏':'全屏观测'} aria-label={fullscreen?'退出全屏':'全屏观测'} onClick={()=>{if(fullscreen)void document.exitFullscreen();else void stageRef.current?.requestFullscreen?.()}}><Maximize size={15}/></button>
    </div>
    {(measureOn||measureMeters!=null)&&<div className="dc-obs-measure-pill" role="status">
      <span>{measureMeters!=null?`两点距离：${measureMeters>=1000?(measureMeters/1000).toFixed(2)+' km':Math.round(measureMeters)+' m'}`:measurePts.length===1?'请点选第 2 个测量点':'测距已开启：点选地图两点'}</span>
      <button type="button" onClick={()=>{setMeasurePts([]);setMeasureOn(false)}}>退出测距</button>
    </div>}
    {shotNotice&&<div className="dc-obs-measure-pill" role="status">{shotNotice}</div>}
    {frames.length>0&&onFrameChange&&<div className="dc-obs-timebar" role="group" aria-label="三维月度时序演变">
      <button type="button" aria-label={playing?'暂停月度演变':'播放月度演变'} onClick={()=>setPlaying(v=>!v)}>{playing?<Pause size={13}/>:<Play size={13}/>}{playing?'暂停':'回放'}</button>
      <button type="button" aria-label="三维上一期" disabled={frameIndex<=0} onClick={()=>{setPlaying(false);onFrameChange(Math.max(0,frameIndex-1))}}>‹</button>
      <input type="range" min={0} max={frames.length-1} value={Math.min(frameIndex,frames.length-1)} aria-label="三维观测月份滑块" onChange={e=>{setPlaying(false);onFrameChange(+e.target.value)}}/>
      <button type="button" aria-label="三维下一期" disabled={frameIndex>=frames.length-1} onClick={()=>{setPlaying(false);onFrameChange(Math.min(frames.length-1,frameIndex+1))}}>›</button>
      <strong>{frameLabel}</strong>
    </div>}
    {dataMode!=='clean'&&<div className="dc-obs-legend" aria-label="三维格网图例">
      <span>{dataMode==='diff'?`${compareYears.base}→${compareYears.target} 降`:dataMode==='shore'?'NDVI 低':'FAI 低'}</span>
      <span className={`dc-obs-legend-bar${dataMode==='diff'?' is-diff':dataMode==='shore'?' is-shore':''}`} aria-hidden="true"/>
      <span>{dataMode==='diff'?'升 · 蓝降红升':dataMode==='recurrent'?'重点标红反复反弹':'高 · 留白为缺测 · 点击可查 132 期走势'}</span>
    </div>}
    <div className="dc-obs-telemetry">
      <span><Mountain size={13} style={{verticalAlign:'-2px',marginRight:4}}/><b>{frameLabel}</b></span>
      <span>Z <b>{hud.zoom.toFixed(2)}</b></span>
      <span>倾角 <b>{hud.pitch}°</b></span>
      <span>3D 实景定位 · 250 m 格网严守实测原值</span>
    </div>
    {pickedDetails&&<div className="dc-obs-inspector" role="region" aria-label="格网实测读取">
      <header>
        <strong>{pickedDetails.id} · {pickedDetails.sector}</strong>
        <button type="button" aria-label="关闭格网详情" style={{padding:'2px 6px',minHeight:'26px'}} onClick={()=>setPicked(null)}><X size={14}/></button>
      </header>
      {pickedDetails.kind==='field'?<>
        <p>{pickedDetails.subtitle}</p>
        <small>来源：{pickedDetails.status}</small>
        <div className="dc-row" style={{marginTop:8,gap:6}}>
          <button type="button" style={{minHeight:'28px',padding:'3px 9px',fontSize:'12px'}} onClick={async()=>{try{await navigator.clipboard.writeText(pickedDetails.citation);setCopiedCite(true);setTimeout(()=>setCopiedCite(false),2000)}catch{}}}>{copiedCite?<><Check size={12}/> 已复制</>:<><Copy size={12}/> 复制引文</>}</button>
          {onOpenFieldData&&<button type="button" style={{minHeight:'28px',padding:'3px 9px',fontSize:'12px'}} onClick={onOpenFieldData}>去实地录入管理 →</button>}
        </div>
      </>:<>
        <p>{frameLabel} · {pickedDetails.metricName} {pickedDetails.value!=null?pickedDetails.value.toFixed(5):'缺测'}{pickedDetails.coverage!=null?` · 有效覆盖 ${pickedDetails.coverage.toFixed(1)}%`:''}</p>
        <small>状态：{pickedDetails.statusText} · 有效 {pickedDetails.validCount} / 缺测 {pickedDetails.missingCount} 期{pickedDetails.peak?` · 峰值 ${pickedDetails.peak.v.toFixed(4)} (${pickedDetails.peak.m})`:''}</small>
        {pickedDetails.polyPts&&<svg className="dc-obs-sparkline" viewBox="0 0 240 46" aria-label="全期走势迷你折线图">
          <line x1="6" y1="23" x2="234" y2="23" stroke="rgba(196,222,218,0.18)" strokeDasharray="3 3" strokeWidth="1"/>
          <polyline fill="none" stroke="#38d9b8" strokeWidth="1.6" points={pickedDetails.polyPts}/>
          {pickedDetails.curY!=null&&<><line x1={pickedDetails.curX} y1="3" x2={pickedDetails.curX} y2="43" stroke="#fbbf24" strokeWidth="1" strokeDasharray="2 2"/>
            <circle cx={pickedDetails.curX} cy={pickedDetails.curY} r="3.4" fill="#fbbf24" stroke="#091319" strokeWidth="1.2"/></>}
        </svg>}
        <div className="dc-row" style={{marginTop:6,gap:6}}>
          <button type="button" style={{minHeight:'28px',padding:'3px 9px',fontSize:'12px'}} onClick={async()=>{try{await navigator.clipboard.writeText(pickedDetails.citation);setCopiedCite(true);setTimeout(()=>setCopiedCite(false),2000)}catch{}}}>{copiedCite?<><Check size={12}/> 已复制</>:<><Copy size={12}/> 复制引文</>}</button>
          {onInspectCell&&pickedDetails.metricName==='FAI'&&<button type="button" style={{minHeight:'28px',padding:'3px 9px',fontSize:'12px'}} onClick={()=>onInspectCell(pickedDetails.id,frameIndex)}>去会审页看详情 →</button>}
        </div>
      </>}
    </div>}
    {error&&<p role="alert" style={{position:'absolute',bottom:54,left:16,zIndex:5,padding:'6px 12px',background:'var(--ui-negative-bg)',border:'1px solid var(--ui-negative)',borderRadius:8}}>{error}</p>}
  </section>
}
