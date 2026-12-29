import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {createRemoteSensingService,validateRemoteBounds} from '../server/remote-sensing.ts'
import {runEcologyAgent} from '../server/agent.ts'
import {createHash} from 'node:crypto'

assert.deepEqual(validateRemoteBounds([99.92,26.82,99.99,26.91]),[99.92,26.82,99.99,26.91])
for(const input of [null,[],[100,30,99,29],[90,20,110,40],[99,26,99.1,Infinity]])assert.throws(()=>validateRemoteBounds(input))
const result=spawnSync(process.env.JINSHA_GEO_PYTHON || 'python',['tools/verify_sentinel.py'],{encoding:'utf8',windowsHide:true})
if(result.error)throw result.error
assert.equal(result.status,0,result.stderr)
process.stdout.write(result.stdout)
const indices=spawnSync(process.env.JINSHA_GEO_PYTHON || 'python',['-B','-c',`
import sys
sys.path.insert(0,'tools')
from process_sentinel import calculate_index, NODATA
import numpy as np
scl=np.array([[6,4,5,3,8,9,10,11,0,6,6,6]])
inside=np.ones_like(scl,dtype=bool)
inside[0,-1]=False
arrays={'scl':scl,'red':np.full((2,24),2000),'nir':np.full((2,24),3000),
        'swir16':np.full_like(scl,1500),'green':np.full_like(scl,2500)}
arrays['red'][0,18]=0
arrays['swir16'][0,10]=900
cal={k:(.0001,-.1) for k in arrays}
fai,valid=calculate_index('FAI',arrays,cal,inside)
assert valid.tolist()==[[True,True]+[False]*10]
assert np.allclose(fai[valid],.2-(.1+(.05-.1)*168/949)) and np.all(fai[~valid]==NODATA)
m,v=calculate_index('MNDWI',arrays,cal,inside)
assert v.sum()==3 and np.allclose(m[v],.5)
arrays['green'][:]=1000
arrays['swir16'][:]=1000
assert not calculate_index('MNDWI',arrays,cal,inside)[1].any()
print('FAI/MNDWI: calibrated B08/B04/B11, B03, 2x2 support, SCL and missing values verified.')
`],{encoding:'utf8',windowsHide:true})
assert.equal(indices.status,0,indices.stderr)
process.stdout.write(indices.stdout)

const scratch=await mkdtemp(join(tmpdir(),'jinsha-remote-test-'))
const legacy=join(scratch,'archive'),runtime=join(scratch,'user-runtime')
const python=process.env.JINSHA_GEO_PYTHON
const updates=process.env.JINSHA_LIVE_UPDATES
let service
try {
 const tools=join(scratch,'tools'),mode=join(scratch,'fixture-mode')
 await mkdir(tools)
 await writeFile(join(tools,'process_sentinel.py'),`
import json, sys
from pathlib import Path

if sys.argv[1:] == ["--check"]:
    print("sentinel-ready")
    sys.exit(0)

request = json.load(sys.stdin)
mode = Path("fixture-mode").read_text()
if mode == "failed":
    print(json.dumps({"error": "fixture download failure"}))
    sys.exit(1)
if mode == "unchanged":
    print(json.dumps({"complete": {"result": request["previous"], "unchanged": True}}))
    sys.exit(0)

out = Path(request["output"])
out.mkdir(exist_ok=True)
for name in ("preview.png", "ndvi.tif", "item.json", "result.json"):
    (out / name).write_text("fixture " + mode)
result = {
    "artifactId": request["jobId"], "quality": "valid" if mode == "valid" else "insufficient_coverage",
    "observedAt": "2026-01-01T00:00:00Z", "statistics": {"coverage": 0.8 if mode == "valid" else 0.02}
}
print(json.dumps({"complete": {"result": result, "unchanged": False}}))
`)
 process.env.JINSHA_LIVE_UPDATES='off'
 service=createRemoteSensingService(scratch,legacy)
 assert.equal((await service.status()).processor.available,true)
 async function complete(modeName){
  await writeFile(mode,modeName)
  const {id}=await service.submit({name:'Fixture AOI',bbox:[99.92,26.82,99.99,26.91]})
  const deadline=Date.now()+5000
  while(Date.now()<deadline){
   const state=JSON.parse(await readFile(join(legacy,'state.json'),'utf8'))
   const job=state.jobs.find(job=>job.id===id)
   if(['succeeded','failed'].includes(job?.status))return {job,area:state.areas[0]}
   await delay(25)
  }
  assert.fail('Remote fixture failed to complete')
 }
 const first=await complete('low')
 assert.equal(first.area.result,undefined)
 assert.equal(first.area.lastCheck.status,'insufficient_coverage')
 const valid=await complete('valid')
 assert.equal(valid.area.result.artifactId,valid.job.id)
 assert.equal(valid.area.lastCheck.status,'published')
 assert.equal((await complete('unchanged')).area.lastCheck.status,'unchanged')
 const low=await complete('low')
 assert.equal(low.area.result.artifactId,valid.job.id)
 assert.equal(low.area.lastCheck.coverage,0.02)
 assert.equal(low.area.lastCheck.status,'insufficient_coverage')
 await assert.rejects(service.artifact(low.job.id,'preview.png'),/尚未发布/)
 const failed=await complete('failed')
 assert.equal(failed.area.result.artifactId,valid.job.id)
 assert.equal(failed.area.lastCheck.status,'failed')
 assert.equal(failed.area.lastCheck.detail,'fixture download failure')
 service.close()

 // Reproduce the older service overwriting the published pointer before migration.
 const legacyState=JSON.parse(await readFile(join(legacy,'state.json'),'utf8'))
 legacyState.areas[0].result=low.job.result
 delete legacyState.areas[0].lastCheck
 await writeFile(join(legacy,'state.json'),JSON.stringify(legacyState))
 process.env.JINSHA_GEO_PYTHON=join(scratch,'missing-python')
 service=createRemoteSensingService(scratch,runtime,legacy)
 const migrated=await service.status()
 assert.equal(migrated.processor.available,false)
 assert.match(migrated.processor.detail,/requirements-sentinel/)
 assert.equal(migrated.areas[0].result.artifactId,valid.job.id)
 assert.equal(migrated.areas[0].lastCheck.status,'failed')
 const raster=await service.artifact(valid.job.id,'preview.png')
 assert.equal(raster,join(runtime,valid.job.id,'preview.png'))
 assert.equal(await readFile(raster,'utf8'),'fixture valid')
 await assert.rejects(service.submit({name:'Fixture AOI',bbox:[99.92,26.82,99.99,26.91]}),/JINSHA_GEO_PYTHON/)
 service.close()
 service=createRemoteSensingService(scratch,runtime)
 assert.equal((await service.status()).areas[0].result.artifactId,valid.job.id)
 console.log('Remote publication checks passed: valid, unchanged, low coverage, failure, migration, restart and unavailable Python.')
}finally {
 service?.close()
 if(python===undefined)delete process.env.JINSHA_GEO_PYTHON;else process.env.JINSHA_GEO_PYTHON=python
 if(updates===undefined)delete process.env.JINSHA_LIVE_UPDATES;else process.env.JINSHA_LIVE_UPDATES=updates
 assert.equal(dirname(resolve(scratch)),resolve(tmpdir()))
 await rm(scratch,{recursive:true,force:true})
}

let calls=0
const context={sourceData:'unused',stations:[{id:'shigu',name:'石鼓',lon:99.98,lat:26.88}],overrides:()=>({}),submitRemote:async(id)=>{
 assert.equal(id,'shigu');calls++
 return {id:'test-task',name:'石鼓周边',areaId:'test-area',bbox:[99.92,26.82,99.99,26.91],status:'queued',stage:'等待真实处理',createdAt:'2026-11-28T00:00:00Z',updatedAt:'2026-11-28T00:00:00Z'}
}}
const reply=await runEcologyAgent({prompt:'更新石鼓周边最新植被'},context)
assert.equal(calls,1)
assert.equal(reply.action.type,'showData')
assert.equal(reply.evidence[0].url,'/api/remote-sensing/jobs/test-task')
await runEcologyAgent({prompt:'用 AI Earth 更新石鼓周边最新植被'},context)
assert.equal(calls,1,'未配置云平台不能暗中改为其他执行端')
console.log('Remote agent checks passed: actual task dispatch and explicit cloud authorization boundary.')

const seedRoot=resolve('public/remote-sensing')
const seed=JSON.parse(await readFile(join(seedRoot,'manifest.json'),'utf8'))
assert.equal(seed.areas.length,3)
for(const area of seed.areas) {
  assert.equal(area.result.quality,'valid')
  assert.equal(area.automatic,false)
  for(const idx of ['fai','ndvi','mndwi']) {
    assert.ok(area.result.files[idx+'.tif'],`${area.name} missing ${idx}.tif`)
    assert.ok(area.result.files[idx+'-preview.png'],`${area.name} missing ${idx}-preview.png`)
  }
  for(const [name,metadata] of Object.entries(area.result.files)) {
    const bytes=await readFile(join(seedRoot,area.result.artifactId,name))
    assert.equal(bytes.length,metadata.bytes)
    assert.equal(createHash('sha256').update(bytes).digest('hex'),metadata.sha256)
  }
}
const fresh=await mkdtemp(join(tmpdir(),'jinsha-remote-seed-'))
const previousUpdates=process.env.JINSHA_LIVE_UPDATES
process.env.JINSHA_LIVE_UPDATES='off'
const seeded=createRemoteSensingService(resolve('.'),fresh)
try {
  assert.equal((await seeded.status()).areas.length,3)
  assert.equal((await seeded.status()).jobs.length,0)
  for(const area of seed.areas) {
    assert.equal(area.result.index,area.index)
    for(const idx of ['fai','ndvi','mndwi']) {
      for(const fileName of [idx+'.tif',idx+'-preview.png']) {
        const file=await seeded.artifact(area.result.artifactId,fileName)
        assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'),area.result.files[fileName].sha256)
      }
    }
  }
} finally {
  seeded.close()
  if(previousUpdates===undefined)delete process.env.JINSHA_LIVE_UPDATES
  else process.env.JINSHA_LIVE_UPDATES=previousUpdates
  assert.equal(dirname(resolve(fresh)),resolve(tmpdir()))
  await rm(fresh,{recursive:true,force:true})
}
console.log('Three published AOI x 3 indices (9 GeoTIFFs + 9 previews), hashes and offline seeding passed.')
