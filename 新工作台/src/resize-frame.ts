// Commit layout writes after the observer delivery, once per paint. Keep only the latest size.
export function observeFrame(callback:(entries:ResizeObserverEntry[])=>void){
  let id=0
  let latest:ResizeObserverEntry[]
  const observer=new ResizeObserver(entries=>{
    latest=entries
    if(!id)id=requestAnimationFrame(()=>{id=0;callback(latest)})
  })
  return {
    observe:(target:Element)=>observer.observe(target),
    disconnect:()=>{observer.disconnect();cancelAnimationFrame(id)}
  }
}
