import { addProtocol } from 'maplibre-gl'
import manifest from '../public/nearby/v1/manifest.json'
import basinScene from '../public/nearby/v1/basin-scene.json'
import { createTileCache } from './basin-tile-cache'

export const nearbyPackages=manifest.packages
export const nearbyVersion=manifest.version
export const dianchiBasinScene=basinScene
export const nearbyAsset=(file:string)=>{
  const all=[...nearbyPackages.flatMap(item=>[item.imagery,item.elevation]),basinScene.imagery,basinScene.elevation]
  const hash=all.find(asset=>asset.file===file)?.sha256
  return new URL('nearby/v1/'+file+'?v='+(hash ?? nearbyVersion),new URL(import.meta.env.BASE_URL,window.location.href)).href
}
export const nearbyAt=(lon:number,lat:number)=>nearbyPackages.find(item=>{
  const [w,s,e,n]=item.imagery.bounds
  return lon>=w && lon<=e && lat>=s && lat<=n
})

const readTile=createTileCache(6*1024*1024)
const readAsset=createTileCache(8*1024*1024,12)
function loadAsset(asset:{file:string;sha256:string},signal:AbortSignal) {
  return readAsset(asset.sha256,signal,async sharedSignal=>{
    const response=await fetch(nearbyAsset(asset.file),{signal:sharedSignal})
    if(!response.ok)throw new Error('近景资料包读取失败')
    const bytes=await response.arrayBuffer()
    const digest=await crypto.subtle.digest('SHA-256',bytes)
    const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
    if(hash!==asset.sha256)throw new Error('近景资料包校验失败')
    return new Blob([bytes])
  })
}
let installed=false
export function nearbyProtocol() {
  if(installed)return
  installed=true
  addProtocol('jinsha-nearby',async(request,controller)=>{
    const match=/^jinsha-nearby:\/\/([a-z]+)\/(\d+)\/(\d+)\/(\d+)$/.exec(request.url)
    const id=match?.[1]
    const item=id==='basin'?{id:'basin',elevation:basinScene.elevation}:nearbyPackages.find(row=>row.id===id)
    if(!match || !item)throw new Error('未登记的近景高程')
    const z=Number(match[2]),x=Number(match[3]),y=Number(match[4])
    const asset=item.elevation as typeof basinScene.elevation & {countY?:number}
    const countY=asset.countY ?? asset.count
    if(z!==asset.zoom || x<asset.x || x>=asset.x+asset.count || y<asset.y || y>=asset.y+countY)throw new Error('近景高程范围外')
    const tile=await readTile(`${asset.sha256}/${id}/${z}/${x}/${y}`,controller.signal,async signal=>{
      const bitmap=await createImageBitmap(await loadAsset(asset,signal),{colorSpaceConversion:'none'})
      try {
        const canvas=new OffscreenCanvas(256,256),ctx=canvas.getContext('2d')!
        ctx.drawImage(bitmap,(x-asset.x)*256,(y-asset.y)*256,256,256,0,0,256,256)
        signal.throwIfAborted()
        return await canvas.convertToBlob({type:'image/png'})
      } finally {bitmap.close()}
    })
    return {data:await tile.arrayBuffer()}
  })
}

export async function prefetchNearby(lon:number,lat:number,zoom:number,signal:AbortSignal) {
  const item=nearbyAt(lon,lat)
  if(!item)return
  await Promise.all([item.imagery,...(zoom>=12?[item.elevation]:[])].map(asset=>loadAsset(asset,signal)))
}

export async function prefetchBasinScene(signal:AbortSignal) {
  const core=[basinScene.imagery,basinScene.elevation,...nearbyPackages.flatMap(item=>[item.imagery,item.elevation])]
  await Promise.all(core.map(asset=>loadAsset(asset,signal)))
}
