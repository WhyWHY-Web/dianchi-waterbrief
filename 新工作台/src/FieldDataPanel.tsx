import {piiHint} from './pii'
import {fieldColumns} from '../server/field-core'
import {windowLabel} from '../server/study-window.ts'
import { lazy,Suspense,useEffect,useState } from 'react'
import { Download,Upload } from 'lucide-react'
import { downloadText } from './assessment-export'
import { dateTime } from './live-state'
import type { FieldRecord } from '../server/field-types'
import type { MapConfig,Station } from './data'

const sites=[
  {id:'DC-01',name:'草海东风坝/大观楼',lon:'102.646',lat:'24.994'},
  {id:'DC-02',name:'海埂大坝',lon:'102.658',lat:'24.962'},
  {id:'DC-03',name:'盘龙江入湖河口公园',lon:'102.681',lat:'24.965'},
  {id:'DC-04',name:'斗南湿地',lon:'102.778',lat:'24.888'},
  {id:'DC-05',name:'捞鱼河湿地',lon:'102.772',lat:'24.832'},
]
const template=[fieldColumns.join(','),...sites.map(({id,name,lon,lat})=>['sensor',id,name,'',lon,lat,'','','','','tp','','mg/L',''].join(','))].join('\r\n')+'\r\n'
const privacyChecks=['已用点位编号替代个人姓名和联系方式','已去除人脸、车牌和证件信息','只保留公开点位，未暴露私人轨迹','照片已移除 EXIF 定位及设备信息','已核对授权、资料来源及可公开范围']
function sensitive(text:string){
  return piiHint(text.normalize('NFKC'))||(/(?:微信|电话|身份证|住址|姓名|学号|车牌|QQ)\s*[:：号]|[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Z][A-Z0-9]{5,6}/iu.test(text)?'请移除个人标识和车牌后再导入。':'')
}
type Preview={previewHash:string;records:FieldRecord[];errors:{line:number;message:string}[];duplicates:number}
const TerrainMap=lazy(()=>import('./TerrainMap').then(module=>({default:module.TerrainMap})))
export function FieldDataPanel({map,stations=[]}:{map?:MapConfig;stations?:Station[]}) {
  const [csv,setCsv]=useState(''),[reason,setReason]=useState(''),[preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [batches,setBatches]=useState<{id:string;at:string;reason:string;records:FieldRecord[]}[]>([]),[version,setVersion]=useState(0)
  const [checks,setChecks]=useState<boolean[]>(()=>privacyChecks.map(()=>false))
  const [filter,setFilter]=useState('all')
  const [focused,setFocused]=useState<FieldRecord|null>(null)
  const [flat,setFlat]=useState(true)
  const [manualOpen,setManualOpen]=useState(false)
  useEffect(()=>{
    const changed=()=>setVersion(value=>value+1)
    window.addEventListener('jinsha-workspace-change',changed)
    return ()=>window.removeEventListener('jinsha-workspace-change',changed)
  },[])
  const [manual,setManual]=useState({kind:'sensor',recordId:'DC-03',name:'盘龙江入湖河口公园',observedAt:'',lon:'102.681',lat:'24.965',bounds:'',variable:'tp',value:'',source:''})
  const variables:Record<string,{label:string;unit:string}>={
    tp:{label:'总磷 TP',unit:'mg/L'},
    nh3_n:{label:'氨氮 NH3-N',unit:'mg/L'},
    chl_a:{label:'叶绿素 a',unit:'μg/L'},
    cod_mn:{label:'高锰酸盐指数 CODMn',unit:'mg/L'},
    secchi:{label:'透明度 SD',unit:'m'},
    do:{label:'溶解氧 DO',unit:'mg/L'},
    temperature:{label:'水温 / 气温',unit:'°C'},
    water_level:{label:'水位',unit:'m'},
    ndvi:{label:'岸带 NDVI',unit:'1'},
  }
  function updateManual(value:Partial<typeof manual>){setManual(row=>({...row,...value}));setPreview(null);setError('')}
  const audit=preview?[
    {id:'valid',label:'有数值',count:preview.records.filter(row=>row.value!==null).length},
    {id:'missing',label:'缺测',count:preview.records.filter(row=>row.value===null).length},
    {id:'errors',label:'格式或坐标待核',count:preview.errors.filter(row=>!row.message.startsWith('同一源记录')).length},
    {id:'conflict',label:'记录冲突',count:preview.errors.filter(row=>row.message.startsWith('同一源记录')).length},
  ]:[]
  const shownErrors=preview?.errors.filter(row=>filter==='all' || (filter==='conflict')===row.message.startsWith('同一源记录') && ['errors','conflict'].includes(filter))
  const shownRecords=preview?.records.filter(row=>filter==='all' || filter==='valid' && row.value!==null || filter==='missing' && row.value===null)
  const focusPosition=focused?.bbox?{lon:(focused.bbox[0]+focused.bbox[2])/2,lat:(focused.bbox[1]+focused.bbox[3])/2}
    :focused?.lon!=null && focused.lat!=null?{lon:focused.lon,lat:focused.lat}:null
  useEffect(()=>{
    const controller=new AbortController()
    fetch('/api/field-data',{signal:controller.signal}).then(response=>{if(!response.ok)throw new Error('现场资料目录补充中');return response.json()}).then(value=>setBatches(value.imports??[])).catch(error=>{if(!controller.signal.aborted)setError(error.message)})
    return ()=>controller.abort()
  },[version])
  async function file(input?:File) {
    if(!input)return
    setChecks(privacyChecks.map(()=>false));setCsv('');setPreview(null)
    if(!input.name.toLowerCase().endsWith('.csv')){setError('仅支持 CSV 文件');return}
    if(input.size>12000){setError('每批 CSV 最多 12 KB，请分批导入');return}
    const text=await input.text()
    const warning=sensitive(text)
    if(warning){setError(warning);return}
    setCsv(text);setPreview(null);setFocused(null);setFilter('all');setError('')
  }
  async function send(commit:boolean,content=csv) {
    const warning=sensitive(content+'\n'+reason)
    if(warning||!checks.every(Boolean)){setError(warning||'请先完成五项脱敏核对。');return}
    setBusy(true);setError('')
    try {
      const response=await fetch('/api/field-data/'+(commit?'imports':'preview'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({csv:content,previewHash:preview?.previewHash,reason})})
      const value=await response.json();if(!response.ok)throw new Error(value.error ?? '导入未能完成')
      if(commit){setPreview(null);setFocused(null);setCsv('');setReason('');setVersion(v=>v+1);setChecks(privacyChecks.map(()=>false))}
      else {setPreview(value);setFocused(null);setFilter('all')}
    }catch(error){setError((error as Error).message)}finally{setBusy(false)}
  }
  async function previewManual(event:React.FormEvent) {
    event.preventDefault()
    const quote=(value:string)=>'"'+value.replaceAll('"','""')+'"'
    const bounds=manual.bounds.split(',').map(value=>value.trim())
    const fields=[manual.kind,manual.recordId,manual.name,manual.observedAt,manual.kind==='sensor'?manual.lon:'',manual.kind==='sensor'?manual.lat:'',...Array.from({length:4},(_,index)=>manual.kind==='uav'?bounds[index] ?? '':''),manual.variable,manual.value,variables[manual.variable].unit,manual.source]
    if(fields.some(value=>/[\r\n]/.test(value))){setError('单条记录不支持换行内容');return}
    const content='kind,record_id,object_name,observed_at,lon,lat,west,south,east,north,variable,value,unit,source\r\n'+fields.map(quote).join(',')
    setPreview(null);setCsv(content);await send(false,content)
  }
  return <section className="sheet-card connection-workspace" aria-label="现场设备与无人机真实资料导入"><div className="management-section-title"><h3>环湖实地核查</h3><span>五处公开点位 · 空白模板</span></div>
    <p>可导入 {windowLabel} 年的实际传感器观测或无人机区域统计。原始日期与换算后的 UTC 日期应在研究窗内。逐行校验时间、坐标、单位、范围和重复项；无人机区域值保留区域范围，不写成区内每站实测。导入资料标为“人工导入，待核查”，不冒充设备在线采集。</p>
    {document.documentElement.dataset.jinshaMode==='public' && <p className="management-footnote">导入资料保存在当前浏览器，刷新后保留。请保留原始 CSV；清除网站数据会移除浏览器中的记录。</p>}
    <ol className="dc-sites">{sites.map(site=><li key={site.id}><button type="button" style={{border:0,background:'transparent',padding:0,minHeight:'auto',fontSize:'inherit'}} onClick={()=>{setManualOpen(true);updateManual({kind:'sensor',recordId:site.id,name:site.name,lon:site.lon,lat:site.lat})}}><b>{site.id}</b> {site.name}</button></li>)}</ol>
    <p>已预置 5 处公开点位参考坐标；时间、变量数值与真实来源留空（点上方点位标签可直接自动填入经纬度，严禁倒填未来或研究窗外日期）。</p>
    <button type="button" onClick={()=>downloadText('滇池-环湖五点空模板.csv','\uFEFF'+template,'text/csv;charset=utf-8')}><Download size={16}/>下载环湖五点水质模板 CSV</button>
    <fieldset className="dc-checks"><legend>导入前逐项确认</legend>
      {privacyChecks.map((label,i)=><label key={label}><input type="checkbox" checked={checks[i]} onChange={e=>setChecks(checks.map((c,j)=>i===j?e.target.checked:c))}/>{label}</label>)}
      <button type="button" onClick={()=>setChecks(privacyChecks.map(()=>true))}>一键勾选全部五项脱敏确认</button>
    </fieldset>
    <div className="connection-form"><button type="button" onClick={()=>downloadText('滇池-现场资料模板.csv','\uFEFFkind,record_id,object_name,observed_at,lon,lat,west,south,east,north,variable,value,unit,source\r\n','text/csv;charset=utf-8')}><Download size={16}/>下载空白 CSV 模板</button>
      <button type="button" aria-expanded={manualOpen} onClick={()=>setManualOpen(!manualOpen)}>手动添加一条水质/实测记录</button><label className="button-label"><Upload size={16}/>读取真实 CSV<input aria-label="读取现场资料 CSV" type="file" accept=".csv,text/csv" onChange={event=>{void file(event.target.files?.[0]);event.target.value=''}}/></label><button type="button" disabled={!csv || busy} onClick={()=>void send(false)}>预览导入</button></div>
    {manualOpen && <form className="manual-field-form" onSubmit={event=>void previewManual(event)}><fieldset disabled={busy}><legend>指定点位或区域 · 原值与来源完整保留</legend><label>空间支持<select value={manual.kind} onChange={event=>updateManual({kind:event.target.value})}><option value="sensor">点位 / 传感器或断面实测</option><option value="uav">区域 / 无人机统计</option></select></label><label>滇池公开点位（自动填经纬度）<select value={sites.some(s=>s.id===manual.recordId)?manual.recordId:''} onChange={event=>{const site=sites.find(row=>row.id===event.target.value);if(site)updateManual({recordId:site.id,name:site.name,lon:site.lon,lat:site.lat})}}><option value="">手动填写位置</option>{sites.map(site=><option key={site.id} value={site.id}>{site.id} · {site.name}</option>)}</select></label><label>记录号<input required maxLength={100} value={manual.recordId} onChange={event=>updateManual({recordId:event.target.value})}/></label><label>对象名称<input required maxLength={80} value={manual.name} onChange={event=>updateManual({name:event.target.value})}/></label><label>观测时间（带时区 ISO）<input required placeholder="2025-12-01T10:00:00+08:00" value={manual.observedAt} onChange={event=>updateManual({observedAt:event.target.value})}/></label><button type="button" onClick={()=>updateManual({observedAt:'2025-12-01T10:00:00+08:00'})}>填入示例时间</button>{manual.kind==='sensor'?<><label>经度 °E<input type="number" min={-180} max={180} step="any" required value={manual.lon} onChange={event=>updateManual({lon:event.target.value})}/></label><label>纬度 °N<input type="number" min={-85} max={85} step="any" required value={manual.lat} onChange={event=>updateManual({lat:event.target.value})}/></label></>:<label>区域范围（西,南,东,北）<input required placeholder="102.62,24.94,102.70,25.01" value={manual.bounds} onChange={event=>updateManual({bounds:event.target.value})}/></label>}<label>变量<select aria-label="实测变量" value={manual.variable} onChange={event=>updateManual({variable:event.target.value})}>{Object.entries(variables).map(([id,row])=><option key={id} value={id}>{row.label} · {row.unit}</option>)}</select></label><label>数值（{variables[manual.variable].unit}，缺测留空）<input type="number" step="any" value={manual.value} onChange={event=>updateManual({value:event.target.value})}/></label><label>真实资料来源<input required minLength={2} maxLength={250} placeholder="如：盘龙江断面 2025-12 手工实验室检测" value={manual.source} onChange={event=>updateManual({source:event.target.value})}/></label><button type="submit">校验并预览这条记录</button></fieldset></form>}
    <p className="management-footnote">支持总磷 `tp`(mg/L)、氨氮 `nh3_n`(mg/L)、叶绿素 a `chl_a`(μg/L)、高锰酸盐 `cod_mn`(mg/L)、透明度 `secchi`(m)、溶解氧 `do`(mg/L)、水温/水位及岸带 `ndvi`。缺测 `value` 留空，每批最多 200 行 / 12 KB。</p>
    {error && <p className="research-notice" role="status">{error}</p>}
    {preview && <div className="field-preview">
      <p>可新增 {preview.records.length} 条 · 已有重复 {preview.duplicates} 条</p>
      <div className="field-audit" role="group" aria-label="导入校验筛选">
        <button type="button" aria-pressed={filter==='all'} onClick={()=>{setFilter('all');setFocused(null)}}>全部记录</button>
        {audit.map(row=><button key={row.id} type="button" aria-pressed={filter===row.id} onClick={()=>{setFilter(row.id);setFocused(null)}} disabled={!row.count}>
          {row.label} {row.count}<meter min={0} max={Math.max(1,preview.records.length+preview.errors.length)} value={row.count} aria-label={row.label+'记录数量'}/>
        </button>)}
      </div>
      {shownErrors?.map(error=><p role="alert" key={error.line}>第 {error.line} 行 · {error.message}</p>)}
      {Boolean(shownRecords?.length) && <div className="research-table"><table><thead><tr><th>对象 / 支持范围</th><th>观测时间</th><th>变量 / 数值</th><th>来源</th></tr></thead><tbody>{shownRecords?.map((row,index)=><tr key={index}>
        <td><button type="button" aria-pressed={row===focused} onClick={()=>setFocused(row)}>{row.name}</button><small>{row.kind==='uav'?'无人机区域 · '+row.bbox?.join(','):'传感器点 · '+row.lon+','+row.lat}</small></td>
        <td>{dateTime(row.observedAt)}</td><td>{row.variable} · {row.value ?? '缺测'} {row.unit}</td><td>{row.source}</td>
      </tr>)}</tbody></table></div>}
      {focused && focusPosition && map && <div className="field-map" aria-label="已通过坐标校验的位置"><Suspense fallback={<p>正在加载位置地图…</p>}>
        <TerrainMap key={[focused.recordId,focusPosition.lon,focusPosition.lat].join('|')} config={map} stations={[]} selected={null}
          scene="data" relief rivers border={false} expanded={false} entire={false} onSelect={()=>{}}
          initialView={{...focusPosition,zoom:9}} initialModel={false} online={false} flat={flat} onFlatChange={setFlat}
          location={focused.kind==='sensor'?{...focusPosition,id:focused.recordId,name:focused.name}:null}
          bbox={focused.bbox?.join(',')} drawing={false} onBounds={()=>{}}/>
      </Suspense></div>}
      <label className="field-reason">来源与导入说明<input value={reason} onChange={event=>setReason(event.target.value)} minLength={3} maxLength={600}/></label><button type="button" disabled={busy || !checks.every(Boolean) || preview.errors.length>0 || !preview.records.length || reason.trim().length<3} onClick={()=>void send(true)}>确认导入并留痕</button></div>}
    {batches.length>0&&<details><summary>已导入真实资料 · {batches.reduce((sum,batch)=>sum+batch.records.length,0)} 条</summary>{batches.slice().reverse().slice(0,8).map(batch=><article className="field-batch" key={batch.id}><b>{dateTime(batch.at)} · {batch.records.length} 条 · 人工导入，待核查</b><p>{batch.reason}</p>{batch.records.map((row,index)=><p key={index}>{row.name} · {dateTime(row.observedAt)} · {row.variable} {row.value ?? '缺测'} {row.unit} · {row.source}</p>)}</article>)}</details>}
  </section>
}
