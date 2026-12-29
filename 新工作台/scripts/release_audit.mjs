import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {inStudyYear,studyWindow,studyYears} from '../server/study-window.ts'
import {unpackNetwork} from '../public-export/display-network.js'

if(import.meta.main)await auditDianchi()

async function auditDianchi(){
  const {dianchiReader}=await import('../server/recovery-dianchi.ts')
  const read=async path=>JSON.parse(await readFile(path,'utf8'))
  const reader=dianchiReader('data')
  const query=(path,args={})=>reader(path,new URLSearchParams(args))
  const catalog=await query('catalog',{area:'dianchi'})
  assert.deepEqual(catalog.areas.map(a=>a.area),['dianchi','shore'])
  const sample=await query('catalog',{area:'dianchi',sample:'1'})
  for(const a of [...catalog.areas,...sample.areas]){
    const book=await query('events',{area:a.area,sample:a.sample?'1':'0'})
    const run='runs/'+a.defaultRun
    const {info,cells,totals}=await query(run+'/export')
    assert.equal(book.events[0].id,info.event.id)
    assert.equal(info.frames.length,a.sample?36:132)
    assert.deepEqual((await query(run+'/cells',{limit:500})).cells,cells)
    assert.equal(totals.valid+totals.missing,cells.length*info.frames.length)
    for(const c of cells){
      if(a.sample||a.area==='shore'){
        assert.equal(c.status,'insufficient')
        continue
      }
      const ref=c.level.slice(12,72).filter(v=>v!==null).sort((a,b)=>a-b)
      const quantile=p=>{
        const i=(ref.length-1)*p
        return ref[Math.floor(i)]+(ref[Math.ceil(i)]-ref[Math.floor(i)])*(i%1)
      }
      if(ref.length<12||quantile(.5)>=quantile(.8)||c.level.slice(72).filter(v=>v!==null).length<12){
        assert.equal(c.status,'insufficient')
        continue
      }
      assert.ok(Math.abs(c.high-quantile(.8))<1e-10&&Math.abs(c.low-quantile(.5))<1e-10)
      const high=v=>v!=null&&v>=c.high
      const d=c.level.findIndex((v,i)=>i>=72&&high(v)&&high(c.level[i+1]))
      const f=d<0?-1:c.level.findIndex((v,i)=>i>d+1&&v!==null&&v<=c.low)
      const r=f<0?-1:c.level.findIndex((v,i)=>i>f&&high(v))
      assert.deepEqual([c.decline,c.confirm,c.rebound],[d,f,r].map(i=>i<0?null:i+1))
      const state=r>=0?'recurrent':f>=0?'confirmed':d<0?(c.level.slice(72).includes(null)?'unknown':'noDrop'):
        d+2===c.total?'truncated':c.level.slice(d+2).includes(null)?'unknown':'censored'
      assert.equal(c.status,state)
    }
    console.log(a.area,a.sample?'sample':'study',a.periods,cells.length,totals.valid,totals.missing,a.version)
  }
  const check=async(path,expected)=>{
    const bytes=await readFile(path)
    const hash=b=>createHash('sha256').update(b).digest('hex')
    if(hash(bytes)===expected)return
    assert.match(path,/\.(csv|geojson|json)$/)
    const lf=bytes.toString('utf8').replaceAll('\r\n','\n')
    assert.ok([hash(lf),hash(lf.replaceAll('\n','\r\n'))].includes(expected),path)
  }
  for(const [file,root] of [['dianchi-geo-manifest.json','data'],['dianchi-water/manifest.json','data'],['dianchi-live/manifest.json','data/dianchi-live']]){
    const m=await read('data/'+file)
    for(const [path,hash] of Object.entries(m.files))await check(join(root,path),hash)
  }
  const weather=await read('data/dianchi-ghcn/manifest.json')
  await check('data/dianchi-ghcn/'+weather.file,weather.sha256)
  assert.equal(weather.stations[0].stationId,'CHM00056778')
  assert.equal(gunzipSync(await readFile('data/dianchi-ghcn/'+weather.file)).toString().trim().split('\n').length-1,weather.rows)
  const grids=(await read('data/dianchi-live/forecast-latest.json')).stations
  assert.equal(grids.length,3)
  for(const g of grids){
    assert.equal(g.hours.length,168)
    assert.ok(g.hours.every(h=>'wind_speed_10m' in h&&'wind_direction_10m' in h))
  }
  const water=await read('data/dianchi-water-quality.json')
  assert.equal(water.sections.length,15)
  assert.equal(water.records.length,water.rows)
  assert.ok(Array.isArray(water.lakeReports)&&water.lakeReports.length>=2,'expected multi-period MEE lakeReports')
  for(const r of water.lakeReports){
    assert.match(r.month,/^\d{4}-\d{2}$/)
    assert.ok(r.sourceUrl?.startsWith('https://www.mee.gov.cn/')&&r.publishedAt)
    assert.ok(r.conditions?.草海&&r.conditions?.外海&&r.conditions?.全湖&&r.trophic)
  }
  const era5=await read('data/dianchi-era5/manifest.json')
  await check('data/dianchi-era5/'+era5.file,era5.sha256)
  await check('data/dianchi-era5/'+era5.annualFile,era5.annualSha256)
  const era5Annual=await read('data/dianchi-era5/'+era5.annualFile)
  assert.equal(era5Annual.years.length,11)
  assert.ok(era5Annual.years.every(y=>typeof y.precipitationMm==='number'&&typeof y.tempMeanC==='number'))
  assert.equal(Object.keys((await read('data/dianchi-water/gaps.json')).monthly).length,132)
  const packs=(await read('public/nearby/v1/manifest.json')).packages
  assert.equal(packs.length,3)
  for(const p of packs)for(const f of [p.imagery,p.elevation])await check('public/nearby/v1/'+f.file,f.sha256)
  const areas=(await read('public/remote-sensing/manifest.json')).areas
  assert.deepEqual(areas.map(a=>a.index).sort(),['FAI','MNDWI','NDVI'])
  for(const {result} of areas){
    for(const idx of ['fai','ndvi','mndwi']){
      assert.ok(result.files[idx+'.tif']&&result.files[idx+'-preview.png'],result.artifactId+' '+idx)
    }
    for(const [name,meta] of Object.entries(result.files))
      await check(join('public/remote-sensing',result.artifactId,name),meta.sha256)
  }
  console.log('Verified hashes, GHCN rows',weather.rows,'forecast grids',grids.length,'section records',water.rows,'AOIs',areas.length)
}

function compareGeometry(source,display){
  assert.equal(source.length,display.length,'incorrect public map vertex or ring count')
  if(typeof source[0]==='number'){
    for(const [i,n] of source.entries())assert.ok(Math.abs(n-display[i])<=.000000501,'public map rounding')
  }else source.forEach((part,i)=>compareGeometry(part,display[i]))
}

function year(y,at){
  if(!inStudyYear(Number(y)))throw Error(at+' carries a year outside the study period: '+y)
}
function date(day,at){
  if(!/^\d{4}-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?$/.test(day))throw Error(at+' invalid date: '+day)
  year(day.slice(0,4),at)
}
const span=rows=>[...new Set(rows.map(row=>Number(row.year)))].sort((a,b)=>a-b)
const json=async(root,file)=>JSON.parse(await readFile(join(root,file),'utf8'))
// Inspect observation fields only. Publication dates, licences, elevations and
// retrieval times of live operational forecasts are not historical observations.
function observations(data,file){
  if(Array.isArray(data)){for(const row of data)observations(row,file);return}
  if(!data||typeof data!=='object')return
  for(const [key,value] of Object.entries(data)){
    if(value==null||key==='columnsDescription')continue
    if(key==='onlineImagery'){year(value.year.slice(0,4),file+' imagery');continue}
    if(['year','startYear','endYear','baseYear','targetYear','baselineYear','firstOperationYear'].includes(key))year(value,file+' '+key)
    if(['date','firstDate','lastDate','startDate','endDate','startMonth','endMonth','peakDate','start','end','month'].includes(key)
      &&typeof value==='string'&&/^\d{4}-/.test(value))date(value,file+' '+key)
    if(key==='rowsByYear'||key==='years'&&!Array.isArray(value)&&typeof value==='object')
      for(const y of Object.keys(value))year(y,file+' '+key)
    observations(value,file)
  }
}

export function auditCsv(bytes,manifest){
  const lines=gunzipSync(bytes).toString('utf8').trimEnd().split(/\r?\n/)
  const columns=lines.shift().replace(/^\uFEFF/,'').split(',')
  const when=columns.indexOf('date'),annual=columns.indexOf('year'),{id}=manifest
  assert.equal(lines.length,manifest.rows,id+' CSV rows')
  if(when===-1&&annual===-1)return
  const hash=manifest.csvGzipSha256??manifest.sha256
  if(hash)assert.equal(createHash('sha256').update(bytes).digest('hex'),hash,id+' compressed SHA-256')
  let min=Infinity,max=-Infinity
  const totals={}
  for(const line of lines){
    const row=line.split(',')
    if(when!==-1)date(row[when],id)
    const y=annual===-1?Number(row[when].slice(0,4)):Number(row[annual])
    year(y,id)
    if(when!==-1&&Number(row[when].slice(0,4))!==y)throw Error(id+' inconsistent CSV dates')
    min=Math.min(min,y);max=Math.max(max,y)
    totals[y]=(totals[y]??0)+1
  }
  assert.equal(min,manifest.startYear,id+' first year')
  assert.equal(max,manifest.endYear,id+' last year')
  if(manifest.rowsByYear)assert.deepEqual(totals,manifest.rowsByYear,id+' yearly counts')
}

export async function auditRelease(root,{web=false}={}){
  const read=file=>json(root,file),derived=web?'derived/':'data/'
  const annual=await read('source/climate_annual.json'),monthly=await read('source/climate_monthly.json')
  for(const rows of [annual,monthly])assert.deepEqual(span(rows),studyYears,'climate years')
  const ledger=await read('source/climate.json')
  for(const s of Object.values(ledger.stations))for(const [y] of s.years)year(y,'climate ledger')
  const stationList=(await read('source/stations.json')).stations
  assert.ok(stationList.length&&!stationList.some(s=>'temp' in s||'precip' in s||'climSrc' in s),'untimed registry means')
  for(const series of Object.values(await read('source/gee/annual.json')))
    for(const rows of Object.values(series))for(const [y] of rows)year(y,'vegetation')
  const support=await read(derived+'ecology/rsei-support.json')
  observations(support,'RSEI')
  const engineering=await read(web?'api/engineering.json':'data/engineering/catalog.json')
  observations(engineering,'engineering')
  for(const entry of engineering.dispatch)year(entry.date.slice(0,4),'dispatch '+entry.id)
  assert.deepEqual(span(await read('source/rsei/rsei_all.json')),support.rasterSources.map(r=>r.year),'RSEI years')
  const daily=JSON.parse(gunzipSync(await readFile(join(root,derived+'flood/glofas-daily.json.gz'))).toString('utf8'))
  for(const {daily:{time,river_discharge}} of daily){
    assert.equal(time.length,river_discharge.length,'daily discharge length')
    for(const day of time)date(day,'daily discharge')
  }
  const archives={}
  const inspect=async(manifest,file)=>{
    observations(manifest,manifest.id)
    auditCsv(await readFile(join(root,file)),manifest)
    archives[manifest.id]=manifest.rows
  }
  if(web){
    for(const layer of ['basin','river-network']){
      const full=await read('map/'+layer+'.geojson')
      if(layer==='basin')assert.deepEqual(full,await read('source/basin/jinsha_basin.geojson'))
      const display=unpackNetwork(await read('map/display/'+layer+'.json'))
      assert.equal(full.features.length,display.features.length,layer)
      for(const [i,{properties,geometry}] of full.features.entries()){
        const item=display.features[i]
        assert.equal(properties.HYBAS_ID,item.properties.HYBAS_ID)
        assert.equal(properties.role,item.properties.role)
        assert.equal(geometry.type,item.geometry.type)
        compareGeometry(geometry.coordinates,item.geometry.coordinates)
      }
    }
    const dashboard=await read('api/dashboard.json')
    const stationIds=stationList.map(s=>s.id).sort()
    for(const base of ['previous',...studyYears]){
      const file='derived/ecology/years/'+base+'.json',history=await read(file)
      observations(history,file)
      assert.equal(history.revision,0,'personal edits in annual snapshot')
      assert.deepEqual(history.stations.map(s=>s.id).sort(),stationIds)
      assert.deepEqual(history.frames.map(frame=>frame.year),studyYears)
      for(const [i,frame] of history.frames.entries()){
        assert.equal(frame.before,base==='previous'?(studyYears[i-1]??null):base)
        assert.deepEqual(frame.points.map(p=>p.id).sort(),stationIds)
        assert.match(frame.sha256,/^[a-f0-9]{64}$/)
      }
    }
    assert.deepEqual(dashboard.studyWindow,studyWindow)
    assert.deepEqual(span(dashboard.climate),studyYears)
    observations(dashboard,'dashboard')
    for(const file of ['api/series.json','api/flood/replay.json','source/rain-reference.json'])observations(await read(file),file)
    const catalog=await read('api/catalog.json')
    observations(catalog,'catalog')
    for(const item of catalog.datasets.filter(d=>d.queryable)){
      assert.match(item.id,/^[\w-]+$/)
      await inspect(item,'archives/'+item.id+'.csv.gz')
    }
    const forest=await read('recovery/catalog.json')
    assert.deepEqual(forest.window,studyWindow)
    const primary=new Map(forest.primary.map(r=>[r.runId,r]))
    assert.ok(primary.size&&primary.size===forest.primary.length,'missing or duplicate primary event entries')
    observations(forest.primary,'primary events')
    for(const area of forest.areas){
      assert.equal(area.months,studyYears.length*12)
      assert.equal(area.periods,studyYears.length*23)
      assert.match(area.area,/^[a-z]+$/)
      for(const rule of new Set(area.choices.map(c=>c.spec.rain))){
        assert.match(rule,/^[a-z0-9]+$/)
        const file='recovery/'+area.area+'/'+rule+'.json'
        observations(await read(file),file)
      }
      for(const choice of area.choices){
        assert.match(choice.runId,/^[0-9a-f]{32}$/)
        const info=await read('recovery/runs/'+choice.runId+'/info.json')
        assert.deepEqual(info.window,studyWindow)
        observations([info.frames,info.event],choice.runId)
        const row=primary.get(choice.runId)
        if(row){
          assert.equal(row.area,area.area)
          assert.equal(row.start,info.event.start)
          assert.equal(row.end,info.event.end)
          assert.equal(row.lastFrame,info.frames.length-1)
          for(const key of ['included','judged','declined','confirmed','rain','statuses'])assert.deepEqual(row[key],info.totals[key],choice.runId+' '+key)
          primary.delete(choice.runId)
        }
      }
    }
    assert.equal(primary.size,0,'primary event entry without a published run')
  }else{
    for(const file of ['hydro_monthly','hydro_annual'])observations(await read('source/'+file+'.json'),file)
    for(const folder of ['ghcn','precipitation','landcover','scientific']){
      const path='data/'+folder+'/',manifest=await read(path+'manifest.json')
      assert.match(manifest.file,/^[\w.-]+\.csv\.gz$/)
      await inspect(manifest,path+manifest.file)
    }
  }
  assert.ok(archives['ghcn-daily']&&archives['chirps-monthly'],'missing projected climate archives')
  return {years:studyYears,stations:stationList.length,climateRows:annual.length,monthlyRows:monthly.length,
    rseiYears:support.rasterSources.map(r=>r.year),dischargeGrids:daily.length,archives}
}
