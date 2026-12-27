import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'

export async function checkBriefOffline(browser,origin,output,setOriginOffline){
  const context=await browser.newContext({viewport:{width:1280,height:720},acceptDownloads:true,reducedMotion:'reduce'})
  const errors=[]
  context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)))
  await context.route('https://**/*',r=>r.abort())
  await context.addInitScript(()=>navigator.serviceWorker?.addEventListener('message',e=>{
    if(e.data?.type==='jinsha-status')window.__briefCacheReady=e.data.ready
  }))
  let page=await context.newPage();page.setDefaultTimeout(25000)
  try{
    const home=new URL('?board=study&mode=recovery&pane=meeting&online=0&model=0',origin).href
    await page.goto(home,{waitUntil:'domcontentloaded'})
    await page.locator('.mt-landing').waitFor()
    assert.equal(await page.title(),await page.locator('h1').innerText().then(s=>s.replace(/\s+/g,'')))
    const ai=page.locator('.mt-landing-prop').filter({hasText:'贴一段生态简报'})
    await ai.waitFor();assert.ok((await ai.boundingBox()).y<720)
    await page.evaluate(async()=>{const r=await navigator.serviceWorker.ready;r.active.postMessage('jinsha-warm')})
    await page.waitForFunction(()=>window.__briefCacheReady===true,{},{timeout:90000})
    await page.close()
    setOriginOffline(true)
    await context.setOffline(true)
    page=await context.newPage();page.setDefaultTimeout(25000)
    await page.goto(home,{waitUntil:'domcontentloaded'})
    await page.getByRole('textbox',{name:/待审原文/}).fill('5格首次达线不代表完全恢复。缺测不能判为退化。')
    await page.getByRole('button',{name:'逐句核查',exact:true}).click()
    await page.locator('.claim-parts button').first().waitFor()
    assert.equal(await page.locator('.claim-parts button').count(),2)
    for(const text of await page.locator('.claim-parts button').allTextContents())assert.match(text,/规则 支持/)
    await page.getByRole('button',{name:'一数三稿',exact:true}).click()
    const studio=page.getByRole('dialog',{name:'一数三稿'})
    const action=name=>studio.getByRole('button',{name,exact:true})
    assert.match(await studio.locator('.brief-mode').innerText(),/本地编排/)
    assert.equal(await studio.locator('.brief-tasks button').count(),16)
    for(const audience of ['公众科普稿','林草业务稿','科研备忘录']){
      await action(audience).click()
      assert.deepEqual((await studio.locator('.brief-cite').allTextContents()).sort(),['[E1]','[E2]','[E3]','[E4]','[E5]','[E6]'])
    }
    const download=async name=>{
      const [file]=await Promise.all([page.waitForEvent('download'),action(name).click()])
      return readFile(await file.path())
    }
    const bytes=await download('下载证据 JSON')
    const hash=createHash('sha256').update(bytes).digest('hex')
    assert.equal(JSON.parse(bytes.toString()).cells.length,9)
    assert.equal(await studio.locator('.brief-hash code').textContent(),hash)
    assert.ok((await download('下载三稿')).toString().includes(hash))
    await action('查看依据 E4').click()
    await studio.locator('aside').getByRole('button',{name:/R16C11.*第 3 期/}).click()
    await page.getByRole('combobox',{name:'当前林格',exact:true}).waitFor()
    assert.equal(await page.getByRole('combobox',{name:'当前林格',exact:true}).inputValue(),'R16C11')
    await page.locator('.mt-readings strong').first().waitFor()
    await page.screenshot({path:join(output,'offline-brief-1280.png'),animations:'disabled'})
    assert.deepEqual(errors,[])
    console.log('Offline brief: cold start, rules, 3 drafts, 16 gaps, SHA-256 export, citation jump, first-screen AI and title/H1 passed.')
  }finally{setOriginOffline(false);await context.close()}
}
