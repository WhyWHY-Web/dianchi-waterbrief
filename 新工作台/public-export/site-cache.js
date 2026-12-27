// Keep an active analysis intact when a new release becomes available.
export async function enableSiteCache(address) {
  if(!('serviceWorker' in navigator)||!window.isSecureContext)return
  const worker=navigator.serviceWorker
  const firstVisit=!worker.controller
  const registration=await worker.register(new URL('site-worker.js',address),{
    scope:address.href,updateViaCache:'none',
  }).catch(()=>worker.getRegistration(address.href))
  if(!registration)return
  const prompt=()=>{
    if(worker.controller&&registration.waiting)document.body.dataset.updateReady='true'
  }
  window.addEventListener('jinsha-apply-update',()=>{
    const waiting=registration.waiting
    delete document.body.dataset.updateReady
    if(!waiting){location.reload();return}
    worker.addEventListener('controllerchange',()=>location.reload(),{once:true})
    waiting.postMessage('jinsha-update')
  })
  function watch(){
    const installing=registration.installing
    installing?.addEventListener('statechange',()=>{
      if(installing.state==='installed')prompt()
    })
  }
  registration.addEventListener('updatefound',watch)
  watch()
  prompt()
  const connection=navigator.connection
  await worker.ready
  const canPrepare=()=>navigator.onLine!==false&&!connection?.saveData&&!/2g/.test(connection?.effectiveType)
  let requested=0
  const warm=()=>{
    if(!canPrepare()||!registration.active)return
    const tier=connection?.effectiveType==='3g'?1:2
    if(tier<=requested)return
    requested=tier
    registration.active.postMessage(tier===1?'jinsha-warm':'jinsha-warm-map')
  }
  const afterLoad=()=>window.setTimeout(()=>{
    if(window.requestIdleCallback)window.requestIdleCallback(warm,{timeout:4500})
    else warm()
  },1200)
  if(document.readyState==='complete')afterLoad()
  else window.addEventListener('load',afterLoad,{once:true})
  // Connectivity estimates can change during a cold start. Fill in missing
  // map and export resources on an upgrade without requiring a new visit.
  connection?.addEventListener?.('change',afterLoad)
  window.addEventListener('offline',()=>{requested=0})
  window.addEventListener('online',afterLoad)
  // A saved link can fetch its year or grid before the first worker takes
  // control. Keep only the public files actually read by that view.
  if(firstVisit){
    const sent=new Set()
    return path=>{
      if(!canPrepare()||sent.has(path))return
      sent.add(path)
      registration.active?.postMessage({type:'jinsha-viewed',path:'snapshot/'+path})
    }
  }
}
