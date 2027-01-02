import {checkForest} from './check_forest_browser.mjs'
import {checkWorkbench} from './check_workbench_browser.mjs'
import {checkRecovery} from './check_recovery_browser.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtemp,mkdir,readFile,writeFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require=createRequire(import.meta.url)
const {chromium}=require(process.env.JINSHA_PLAYWRIGHT_MODULE || 'playwright-core')
const root=fileURLToPath(new URL('../',import.meta.url)),scratch=await mkdtemp(join(tmpdir(),'jinsha-browser-check-'))
const output=process.env.JINSHA_BROWSER_OUTPUT || join(scratch,'evidence')
await mkdir(output,{recursive:true})
const probe=createServer().listen(0,'127.0.0.1');await once(probe,'listening')
const port=probe.address().port;await new Promise(resolve=>probe.close(resolve))
let child,browser,page
let origin=process.env.JINSHA_BROWSER_ORIGIN || `http://127.0.0.1:${port}/`
async function startServer() {
  child=spawn(process.execPath,['server/index.ts'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,
    JINSHA_WORKBENCH_PORT:String(port),JINSHA_LIVE_UPDATES:'off',JINSHA_AGENT_MODEL:'off',JINSHA_WORKBENCH_STATE:join(scratch,'workflow.sqlite')}})
  let log='';child.stdout.on('data',value=>{log+=value});child.stderr.on('data',value=>{log+=value})
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Browser test service failed: '+log)),15000)
    const ready=()=>{if(log.includes(`:${port}`)){clearTimeout(timer);resolve()}}
    child.stdout.on('data',ready);child.once('exit',code=>{clearTimeout(timer);reject(new Error('Service exited '+code+' '+log))});ready()
  })
}
if(process.env.JINSHA_LEGACY_BROWSER!=='1'){
  const errors=[]
  try{
    if(!process.env.JINSHA_BROWSER_ORIGIN)await startServer()
    browser=await chromium.launch(process.env.JINSHA_CHROME?{executablePath:process.env.JINSHA_CHROME}:process.env.CI?{headless:true}:{channel:'chrome'})
    const catalog=await (await fetch(new URL('/api/recovery/catalog?area=dianchi',origin))).json()
    const id=catalog.areas.find(a=>a.area==='dianchi').defaultRun
    const batch=await (await fetch(new URL('/api/recovery/runs/'+id+'/export',origin))).json()
    assert.equal(batch.info.sample,false)
    for(const width of [390,1366,1920]){
      const p=await browser.newPage({viewport:{width,height:width===1366?768:1080},serviceWorkers:'block'})
      p.setDefaultTimeout(15000)
      p.on('pageerror',e=>errors.push(e.message))
      p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
      await p.goto(origin,{waitUntil:'domcontentloaded'})
      await p.getByLabel('待审原文').waitFor()
      await p.getByTestId('check-claims-btn').waitFor()
      const button=name=>p.getByRole('button',{name,exact:true})
      await p.locator('.claim-secondary-drawer > summary').click()
      await button('四处越界 · 构造简报').click()
      await button('一数三稿').waitFor()
      const verdicts=await p.locator('.claim-parts > button').evaluateAll(els=>els.map(e=>({v:e.getAttribute('data-verdict')||'',t:e.innerText})))
      assert.equal(verdicts.length,4)
      assert.ok(verdicts.every(x=>['矛盾','证据不足','范围不明'].includes(x.v)&&x.t.includes('待审')),JSON.stringify(verdicts))
      await button('一数三稿').click()
      const dialog=p.getByRole('dialog',{name:'一数三稿'})
      await dialog.waitFor()
      const tabs=dialog.getByRole('group',{name:'选择稿件受众'}).getByRole('button')
      assert.equal(await tabs.count(),3)
      for(let i=0;i<3;i++){
        await tabs.nth(i).click()
        await dialog.locator('.brief-cite').first().waitFor()
        assert.doesNotMatch(await dialog.innerText(),/实付|账单|计费|石鼓|林格|HTTP [0-9]/)
        assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1))
      }
      await button('关闭一数三稿').click()
      await dialog.waitFor({state:'hidden'})
      assert.doesNotMatch(await p.locator('body').innerText(),/实付|账单|计费|石鼓|林格|HTTP [0-9]/)
      await p.screenshot({path:join(output,'review-'+width+'.png')})
      console.log(width+'px · '+batch.cells.length+' 格 × '+batch.info.frames.length+' 期 · 逐句核查、三稿引用、关闭通过')
      await p.close()
    }
    assert.deepEqual(errors,[])
  }finally{await browser?.close();child?.kill()}
  process.exit(0)
}

const report={origin,renderer:'headless Chromium, software WebGL; not a physical GPU FPS test',nearby:[],checks:[]}
try {
  if(!process.env.JINSHA_BROWSER_ORIGIN)await startServer()
  browser=await chromium.launch({headless:true,...(process.env.JINSHA_CHROME?{executablePath:process.env.JINSHA_CHROME}:{}),args:['--no-proxy-server','--use-angle=swiftshader','--disable-accelerated-2d-canvas','--enable-webgl','--ignore-gpu-blocklist']})
  await checkForest(browser,origin,output)
  const context=await browser.newContext({viewport:{width:1424,height:900},hasTouch:true,serviceWorkers:'block'})
  const errors=[]
  await context.route('https://**/*',route=>route.abort())
  page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>{errors.push(error.stack ?? error.message);console.error('Browser exception:',error.stack ?? error.message)})
  const assessmentData=await (await fetch(new URL('/api/ecology/assess?scope=basin&year=2025',origin))).json()
  let assessmentMode='delayed'
  const assessmentGate=Promise.withResolvers()
  await page.route('**/api/ecology/assess?**',async route=>{
    if(new URL(route.request().url()).searchParams.get('scope')!=='basin')return route.continue()
    if(assessmentMode==='delayed')await assessmentGate.promise
    if(assessmentMode==='failed')return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'回归：年度报告读取失败'})})
    const result=structuredClone(assessmentData)
    if(assessmentMode==='missing') {
      const removed=result.stations.pop();result.summary.count--;result.summary.riskLevels[removed.riskLevel]--;result.summary.grades[removed.grade]--
      result.quality.missingStations.push(removed.name)
    }
    await route.fulfill({contentType:'application/json',body:JSON.stringify(result)})
  })
  await page.goto(new URL('?scene=dashboard&board=charts&online=0&year=2025&station=shigu',origin).href,{waitUntil:'domcontentloaded'})
  await page.locator('.board-assessment-status').waitFor()
  assert.match(await page.locator('.board-assessment-status').textContent(),/加载中/)
  assert.ok((await page.getByRole('group',{name:'风险等级筛选'}).textContent()).includes('无法评估—'))
  assert.equal(await page.locator('.board-risk tbody tr').count(),0)
  await page.screenshot({path:join(output,'dashboard-loading.png')})
  assessmentGate.resolve()
  await page.waitForFunction(()=>document.querySelectorAll('.board-risk tbody tr').length===20)
  assert.equal(await page.getByRole('group',{name:'风险等级筛选'}).getByRole('button',{name:/^无法评估\s*0$/}).count(),1)
  assessmentMode='failed';await page.reload({waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>document.querySelectorAll('.board-risk tbody tr').length===20)
  await page.locator('.desk-snapshot-badge').waitFor()
  await page.screenshot({path:join(output,'dashboard-failed.png')})
  assessmentMode='missing';await page.reload({waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>document.querySelectorAll('.board-risk tbody tr').length===20)
  assert.equal(await page.getByRole('group',{name:'风险等级筛选'}).getByRole('button',{name:/^无法评估\s*1$/}).count(),1)
  await page.screenshot({path:join(output,'dashboard-real-missing.png')})
  await page.unroute('**/api/ecology/assess?**')
  report.checks.push('delayed reports show loading state cleanly; 503 falls back to offline snapshot cleanly; missingness retained on recovery')

  await page.locator('.assistant-launch').click()
  const earlyComposer=page.getByRole('textbox',{name:'问题或操作命令',exact:true})
  await earlyComposer.fill('比较石鼓和岗拖2025年的NDVI，哪个站更高？')
  await page.getByRole('button',{name:'发送',exact:true}).click()
  const resultTable=page.getByRole('table',{name:'助手逐对象逐指标结果'})
  await resultTable.waitFor()
  assert.match(await resultTable.textContent(),/石鼓.*0\.4889.*岗拖.*0\.6800/s)
  assert.match(await page.locator('.agent-turn>.agent-response').last().textContent(),/0\.1911.*岗拖更高/)
  await earlyComposer.fill('石鼓2025年的NDVI和降水各是多少？')
  await page.getByRole('button',{name:'发送',exact:true}).click()
  await page.waitForFunction(()=>[...document.querySelectorAll('table[aria-label="助手逐对象逐指标结果"]')].at(-1)?.textContent.includes('年降水量'))
  assert.match(await resultTable.last().textContent(),/无量纲.*0\.4889.*年降水量.*mm/s)
  const metricDownload=page.waitForEvent('download')
  await page.getByRole('button',{name:'下载摘要',exact:true}).last().click()
  const metricSummary=await readFile(await (await metricDownload).path(),'utf8')
  assert.match(metricSummary,/NDVI.*0\.4889.*年降水量.*mm/s)
  await resultTable.last().scrollIntoViewIfNeeded()
  await page.screenshot({path:join(output,'agent-multiple-metrics.png')})
  await page.evaluate(()=>localStorage.clear())
  report.checks.push('rendered multi-station and multi-metric result tables include both values, units, difference and source evidence')

  await page.goto(new URL('?scene=ecology&online=0&year=2025',origin).href,{waitUntil:'domcontentloaded'})
  await page.getByRole('table',{name:'年度站点排序'}).waitFor()
  assert.equal(await page.locator('.analysis-map-canvas').count(),0)
  await page.getByRole('button',{name:'地图与站点',exact:true}).click()
  await page.locator('.maplibregl-canvas').waitFor()
  await page.waitForFunction(()=>[...document.querySelectorAll('.map-status')].every(node=>!node.getClientRects().length))
  assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').filter(row=>row.name.includes('/nearby/')).length),0,'The basin overview must not fetch first-view packages')
  for(const [id,name] of [['shigu','石鼓'],['gangtuo','岗拖'],['xiluodu','溪洛渡']]) {
    const started=Date.now()
    await page.getByRole('combobox',{name:'工作区分析范围',exact:true}).selectOption('station:'+id)
    await page.waitForFunction(()=>Number(document.querySelector('.terrain')?.dataset.zoom)>=10.4)
    await page.locator('.map-source-note summary').filter({hasText:'随包真实近景'}).waitFor()
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const firstViewMs=Date.now()-started
    await page.getByRole('button',{name:'进入'+name+'近景',exact:true}).click()
    await page.waitForFunction(()=>Number(document.querySelector('.terrain')?.dataset.zoom)>=12.9)
    await page.waitForFunction(()=>document.querySelector('.map-source-note')?.textContent.includes('随包 Mapzen / SRTM 高程'))
    await page.screenshot({path:join(output,id+'-nearby.png'),animations:'disabled',timeout:45000})
    report.nearby.push({id,firstViewMs,zoom:await page.locator('.terrain').getAttribute('data-zoom'),externalNetwork:'blocked'})
    console.log(`Rendered ${name} first view in ${firstViewMs} ms and packaged elevation at z13 with external network blocked.`)
  }
  const bot=page.locator('.assistant-launch')
  await bot.click()
  assert.equal(await page.locator('main').getAttribute('inert'),null)
  assert.equal(await page.locator('.global-agent').getAttribute('aria-modal'),null)
  const handle=page.locator('.agent-drag-handle'),before=await page.locator('.global-agent').boundingBox(),grip=await handle.boundingBox()
  await page.mouse.move(grip.x+90,grip.y+12);await page.mouse.down();await page.mouse.move(400,120,{steps:10});await page.mouse.up()
  const after=await page.locator('.global-agent').boundingBox();assert.ok(Math.abs(after.x-before.x)>50)
  await handle.focus();await handle.press('m');await handle.press('ArrowLeft');await handle.press('Escape')
  assert.equal(await page.locator('.global-agent').isVisible(),true,'Escape exits keyboard movement before closing the window')
  const mapZoom=Number(await page.locator('.terrain').getAttribute('data-zoom'))
  await page.getByRole('button',{name:'放大地图',exact:true}).click()
  await page.waitForFunction(value=>Number(document.querySelector('.terrain')?.dataset.zoom)>value+.3,mapZoom)
  const composer=page.getByRole('textbox',{name:'问题或操作命令',exact:true})
  assert.ok((await composer.boundingBox()).height>=90)
  await page.getByRole('button',{name:'放大助手窗口',exact:true}).click()
  assert.ok((await page.locator('.global-agent').boundingBox()).width>before.width)
  await page.getByRole('button',{name:'还原助手窗口',exact:true}).click()
  await composer.fill('保留的草稿')
  await page.getByRole('button',{name:'最小化助手',exact:true}).click();await bot.click()
  assert.equal(await composer.inputValue(),'保留的草稿')
  const savedPosition=await page.locator('.global-agent').boundingBox()
  await page.reload({waitUntil:'domcontentloaded'});await bot.click()
  assert.equal(await composer.inputValue(),'保留的草稿')
  const restoredPosition=await page.locator('.global-agent').boundingBox()
  assert.ok(Math.abs(savedPosition.x-restoredPosition.x)<2 && Math.abs(savedPosition.y-restoredPosition.y)<2)
  report.checks.push('mouse drag, no false click, map remains active, keyboard movement, minimization, draft and layout restoration')

  const calls=[];let failEvidence=true
  await page.route('**/api/ecology/agent',async route=>{
    const body=route.request().postDataJSON();calls.push(body)
    if(body.stepId==='evidence' && failEvidence){failEvidence=false;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'浏览器回归：单步断网'})})}
    else await route.continue()
  })
  await composer.fill('先定位石鼓，再比较2020年和2025年的NDVI，最后列出来源')
  await page.getByRole('button',{name:'发送',exact:true}).click()
  await page.getByRole('button',{name:'继续未完成步骤',exact:true}).waitFor()
  const checkpoint=await page.evaluate(()=>JSON.parse(localStorage.getItem('jinsha-2015-2025-v1-agent-task')))
  assert.deepEqual(checkpoint.steps.slice(0,2).map(step=>step.state),['done','done'])
  if(child){child.kill();await once(child,'exit');await startServer()}
  await page.reload({waitUntil:'domcontentloaded'});await bot.click()
  await page.getByRole('button',{name:'继续未完成步骤',exact:true}).click()
  await page.locator('.agent-turn>.agent-response').filter({hasText:'研究摘要'}).waitFor()
  const answer=await page.locator('.agent-turn>.agent-response').last().textContent()
  assert.match(answer,/2020.*0\.4188.*2025.*0\.4889.*\+0\.0701/s)
  assert.equal(calls.filter(row=>row.stepId==='locate').length,1,'Completed location is never re-submitted')
  assert.equal(calls.filter(row=>row.stepId==='compare').length,1,'Completed comparison is never re-submitted')
  const downloadEvent=page.waitForEvent('download')
  await page.getByRole('button',{name:'保存研究记录',exact:true}).click()
  const exported=JSON.parse(await readFile(await (await downloadEvent).path(),'utf8'))
  assert.equal(exported.task.steps.filter(step=>step.state==='done').length,4)
  assert.equal(exported.reply.facts.fromYear,2020)
  assert.equal(exported.reply.facts.toYear,2025)
  await page.screenshot({path:join(output,'agent-completed.png')})
  report.checks.push('real four-step task, failed-step recovery after refresh, no repeated completed tools, exported facts and evidence')

  const held=Promise.withResolvers(),release=Promise.withResolvers();let holdCompare=true
  await page.route('**/api/ecology/agent',async route=>{
    const body=route.request().postDataJSON()
    if(body.stepId==='compare' && holdCompare){held.resolve();await release.promise}
    await route.fallback().catch(()=>{})
  })
  await composer.fill('先定位石鼓，再比较2020年和2025年的EEI，最后列出来源')
  await page.getByRole('button',{name:'发送',exact:true}).click();await held.promise
  await page.getByRole('button',{name:'停止后续步骤',exact:true}).click()
  await page.getByRole('button',{name:'继续未完成步骤',exact:true}).waitFor()
  const stopped=await page.evaluate(()=>JSON.parse(localStorage.getItem('jinsha-2015-2025-v1-agent-task')))
  assert.equal(stopped.steps[0].state,'done');assert.equal(stopped.steps[1].state,'queued')
  holdCompare=false;release.resolve()
  await page.getByRole('button',{name:'继续未完成步骤',exact:true}).click()
  await page.locator('.agent-turn>.agent-response').filter({hasText:'EEI 生态筛查指数'}).last().waitFor()
  report.checks.push('stopping pending comparison retains completed location and resumes the remaining tools')

  await page.getByRole('button',{name:'最小化助手',exact:true}).click()
  await page.getByRole('checkbox',{name:'在线增强',exact:true}).check()
  await page.getByRole('button',{name:'重试待载地块',exact:true}).waitFor()
  const failedZoom=Number(await page.locator('.terrain').getAttribute('data-zoom'))
  await page.getByRole('button',{name:'重试待载地块',exact:true}).click()
  assert.ok(Math.abs(Number(await page.locator('.terrain').getAttribute('data-zoom'))-failedZoom)<.05)
  await page.locator('.map-source-note summary').filter({hasText:/随包真实近景/}).waitFor()
  assert.match(await page.locator('.map-source-note summary').textContent(),/随包真实近景/)
  await page.getByRole('checkbox',{name:'在线增强',exact:true}).uncheck();await bot.click()
  report.checks.push('online tile failures preserve packaged imagery and retry preserves the camera')

  await page.getByRole('button',{name:'复位助手位置',exact:true}).click()
  await page.setViewportSize({width:390,height:844})
  const mobileBox=await page.locator('.global-agent').boundingBox()
  assert.ok(mobileBox.x>=0 && mobileBox.x+mobileBox.width<=390 && mobileBox.y>=0 && mobileBox.y+mobileBox.height<=844)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390),'No horizontal overflow at 390 px')
  await composer.fill('窄屏草稿');await composer.focus()
  assert.equal(await page.getByRole('button',{name:'最小化助手',exact:true}).isVisible(),true)
  await page.screenshot({path:join(output,'agent-mobile.png')})
  await page.getByRole('button',{name:'最小化助手',exact:true}).click()
  await page.locator('.assistant-launch').click()
  assert.equal(await composer.inputValue(),'窄屏草稿')
  await page.getByRole('button',{name:'最小化助手',exact:true}).click()
  await page.goto(new URL('?scene=dashboard&board=map&online=0&year=2025',origin).href,{waitUntil:'domcontentloaded'})
  report.checks.push('390 px bottom panel, input and minimize control stay accessible')
  await page.setViewportSize({width:1920,height:1080})
  await page.goto(new URL('?scene=methods&dataTab=algorithms&online=0',origin).href,{waitUntil:'domcontentloaded'})
  await page.getByRole('button',{name:'运行训练与回测',exact:true}).waitFor()
  await page.evaluate(()=>{
    window.jinshaOriginalWorker=window.Worker
    window.Worker=class extends window.jinshaOriginalWorker {
      constructor(url,options){
        if(String(url).includes('learning.worker'))throw new Error('fixture worker unavailable')
        super(url,options)
      }
    }
  })
  try {
    await page.getByRole('button',{name:'运行训练与回测',exact:true}).click()
    await page.getByRole('alert').filter({hasText:'浏览器无法启动计算线程'}).waitFor()
    assert.ok(await page.getByRole('button',{name:'运行训练与回测',exact:true}).isEnabled())
  }finally{await page.evaluate(()=>{window.Worker=window.jinshaOriginalWorker;delete window.jinshaOriginalWorker})}
  const workerScript='**/learning.worker-*.js'
  const gate=Promise.withResolvers()
  const hold=async route=>{await gate.promise;await route.continue().catch(()=>{})}
  await page.route(workerScript,hold)
  try{
    await Promise.all([page.waitForRequest(workerScript),page.getByRole('button',{name:'运行训练与回测',exact:true}).click()])
    await page.getByRole('button',{name:'取消本次计算',exact:true}).click()
    await page.getByRole('alert').filter({hasText:'本次计算已取消'}).waitFor()
  }finally{gate.resolve();await page.unroute(workerScript,hold)}
  assert.equal(await page.getByRole('table',{name:'逐折模型验证'}).count(),0)
  await page.getByRole('button',{name:'运行训练与回测',exact:true}).click()
  await page.getByRole('table',{name:'逐折模型验证'}).waitFor()
  const [rfExport]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'导出输入、参数和全部折 JSON',exact:true}).click()])
  const rfResult=JSON.parse(await readFile(await rfExport.path(),'utf8'))
  assert.equal(rfResult.model,'forest')
  assert.equal(rfResult.trainCount,120);assert.equal(rfResult.testCount,40)
  report.checks.push('Single-model RF worker failure/retry, cancellation and JSON export passed')
  await page.goto(new URL('?scene=methods&dataTab=compliance&online=0',origin).href,{waitUntil:'domcontentloaded'})
  const checklist=page.getByLabel('赛项合规与权威指标核对',{exact:true})
  await checklist.getByRole('table',{name:'当前材料口径'}).getByText(/R16C11/).first().waitFor()
  await checklist.getByLabel('作品名称').fill('林格复核')
  await checklist.getByLabel('队伍名称').fill('功能验证')
  await checklist.getByText('人工智能+公共应用-林格复核-功能验证.zip',{exact:true}).waitFor()
  await checklist.getByLabel('方案说明草稿').fill('测试草稿')
  await checklist.getByText(/还差 46 字/).waitFor()
  const [draft]=await Promise.all([page.waitForEvent('download'),checklist.getByRole('button',{name:'导出核对草稿'}).click()])
  const checklistText=await readFile(await draft.path(),'utf8')
  assert.match(checklistText,/R16C11/)
  assert.match(checklistText,/测试草稿/)
  assert.doesNotMatch(checklistText,/功能验证/)
  report.checks.push('Desktop-only submission checks load the observed batch and exclude the team name from draft exports')
  await checkWorkbench(page,origin)
  report.recovery=await checkRecovery(browser,origin,output,{isolated:!!child,inject:true})
  assert.deepEqual(errors,[],'No browser runtime exceptions')
  await context.close()
  await writeFile(join(output,'browser-report.json'),JSON.stringify(report,null,2)+'\n')
  console.log('Browser regression passed. Evidence: '+output)
} catch(error) {
  if(page && !page.isClosed()) {
    console.error('Visible map status:',await page.locator('.map-status').allTextContents())
    await page.screenshot({path:join(output,'failure.png')}).catch(()=>{})
  }
  throw error
} finally {
  await browser?.close()
  if(child && child.exitCode===null){child.kill();await once(child,'exit')}
  assert.ok(scratch.startsWith(join(tmpdir(),'jinsha-browser-check-')))
  await rm(scratch,{recursive:true,force:true})
}
