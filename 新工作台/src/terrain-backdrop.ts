import {addProtocol} from 'maplibre-gl'
import {createTileCache} from './basin-tile-cache'

// Only the two display rasters use this protocol. Their bounds and all source
// samples (DEM, station values, research layers and zoomed imagery) stay intact.
const cache=createTileCache(12*1024*1024,4)
const scheme='jinsha-backdrop://'
let installed=false

async function soften(url:string,signal:AbortSignal){
  const response=await fetch(url,{signal})
  if(!response.ok)throw new Error('区域底图读取失败')
  const original=await response.blob()
  if(typeof OffscreenCanvas==='undefined'||typeof createImageBitmap==='undefined')return original
  const image=await createImageBitmap(original)
  try{
    const {width,height}=image
    const canvas=new OffscreenCanvas(width,height)
    const context=canvas.getContext('2d')
    if(!context)return original
    context.drawImage(image,0,0)
    context.globalCompositeOperation='destination-in'
    for(const edge of [context.createLinearGradient(0,0,width,0),context.createLinearGradient(0,0,0,height)]){
      edge.addColorStop(0,'transparent')
      edge.addColorStop(.065,'black')
      edge.addColorStop(.935,'black')
      edge.addColorStop(1,'transparent')
      context.fillStyle=edge
      context.fillRect(0,0,width,height)
    }
    signal.throwIfAborted()
    return await canvas.convertToBlob({type:'image/webp',quality:.96})
  }catch{
    signal.throwIfAborted()
    return original
  }finally{image.close()}
}

export function backdropUrl(url:string){
  if(!installed){
    addProtocol('jinsha-backdrop',async(request,controller)=>{
      const source=decodeURIComponent(request.url.slice(scheme.length))
      const blob=await cache(source,controller.signal,signal=>soften(source,signal))
      return {data:await blob.arrayBuffer()}
    })
    installed=true
  }
  return scheme+encodeURIComponent(url)
}
