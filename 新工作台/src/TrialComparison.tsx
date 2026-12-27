import {useEffect,useRef,useState} from 'react'
import type {RunInfo} from '../server/recovery-types.ts'
import {downloadText} from './assessment-export'
import {readRecovery,root,type GridList} from './recovery-data'
import {patrolRun} from './recovery-view'
import {emptyTrials,parseTrials,trialMethods,trialTask,trialChecks,trialSummary,trialKey,trialTable,type TrialEntry} from './trial-comparison'

function load(){
  try{
    const raw=localStorage.getItem(trialKey)
    return {raw,rows:parseTrials(raw),error:''}
  }catch{return {raw:null,rows:emptyTrials(),error:'无法读取本机试用记录，暂不写入。请检查浏览器存储。'}}
}

export function TrialComparison(){
  const [state,setState]=useState(load)
  const [editing,setEditing]=useState(()=>state.rows.some(r=>r.start!==null))
  const [message,setMessage]=useState('')
  const [now,setNow]=useState(Date.now)
  const {rows,raw,error}=state
  const summary=trialSummary(rows)
  const running=rows.some(row=>row.start!==null)
  const downloading=useRef(false)
  useEffect(()=>{
    if(!running)return
    const timer=window.setInterval(()=>setNow(Date.now()),500)
    return ()=>window.clearInterval(timer)
  },[running])
  useEffect(()=>{
    const sync=(e:StorageEvent)=>{if(!e.key||e.key===trialKey)setState(load())}
    window.addEventListener('storage',sync)
    return ()=>window.removeEventListener('storage',sync)
  },[])
  function update(index:number,change:Partial<TrialEntry>){
    const next=rows.map((r,i)=>i===index?{...r,...change}:r)
    try{
      if(localStorage.getItem(trialKey)!==raw){
        setState(load())
        setMessage('其他页面已修改记录，已同步。请重新核对本次输入。')
        return
      }
      const value=JSON.stringify(next)
      localStorage.setItem(trialKey,value)
      setState({rows:next,raw:value,error:''})
      setMessage('')
    }catch{setMessage('保存失败，仍显示上次保存的记录。请检查本机存储。')}
  }
  async function exportManual(){
    if(downloading.current)return
    downloading.current=true
    setMessage('正在核对石鼓原始观测…')
    try{
      const path=root(patrolRun)
      const [info,batch]=await Promise.all([readRecovery<RunInfo>(path),readRecovery<GridList>(path+'/cells?limit=500')])
      if(batch.runId!==info.runId)throw Error('档案版本不一致。')
      downloadText('石鼓-手工对照-72条观测.csv',trialTable(info,batch.cells),'text/csv;charset=utf-8')
      setMessage('已生成 72 条观测，不附系统判断。请分别保留两份简报供独立复核。')
    }catch(e){setMessage(e instanceof Error?e.message:'导出未完成。')}
    finally{downloading.current=false}
  }
  return <article className="sheet-card trial-comparison" aria-label="匿名对照试用">
    <div className="management-section-title"><h3>手工查表与工作台对照试用</h3><span>本浏览器记录 · {summary.paired} 组完整配对</span></div>
    <p>{trialTask}</p>
    <p>由主持人计时，三位试用者使用 A、B、C 代号。建议交替安排先后顺序。交给复核者的稿件隐藏来源，每项只记一次错漏。只保存在此浏览器，可跨页面计时。</p>
    <div className="research-actions">
      <button type="button" onClick={exportManual}>下载手工对照表</button>
      <button type="button" disabled={Boolean(error)||running||!rows.some(r=>r.seconds)} onClick={()=>{
        downloadText('石鼓-匿名对照试用.json',JSON.stringify({runId:patrolRun,task:trialTask,at:new Date().toISOString(),checks:trialChecks,
          note:'由操作者录入，未验证身份。仅统计双侧计时且复核完整的配对，不能据此推断普遍提效。',
          rows:rows.map((row,i)=>({participant:'ABC'[Math.floor(i/2)],method:trialMethods[i%2],seconds:Number(row.seconds)||null,checks:row.checks})),summary},null,2))
      }}>导出试用记录</button>
    </div>
    {error?<p role="alert">{error}</p>:<p role="status">{summary.paired?summary.results.map(r=>r.method+'平均 '+r.meanSeconds+' 秒，错漏 '+r.errors+'/'+r.assessed+' 项').join('。')+'。仅代表已录入样本。':'暂无完整配对。两次耗时和四项复核都填齐后，再统计平均耗时与错漏。'}</p>}
    {message&&<p role="status">{message}</p>}
    <details open={editing} onToggle={e=>setEditing(e.currentTarget.open)}><summary>填写或复核记录{running?' · 计时中':''}</summary>
      <div className="research-table" tabIndex={0} role="region" aria-label="试用记录横向滚动区">
        <table aria-label="配对试用记录"><thead><tr><th>编号与方式</th><th>用时（秒）</th>{trialChecks.map(c=><th key={c}>{c}</th>)}<th>操作</th></tr></thead>
          <tbody>{rows.map((r,i)=>{
            const label='ABC'[Math.floor(i/2)]+' · '+trialMethods[i%2]
            const timing=r.start!==null
            return <tr key={label}><th scope="row">{label}</th>
              <td><input aria-label={label+'用时'} inputMode="numeric" maxLength={6} placeholder="秒数" value={timing?Math.max(0,Math.floor((now-r.start!)/1000)):r.seconds}
                disabled={!!error||timing} onChange={e=>{if(/^\d{0,6}$/.test(e.target.value))update(i,{seconds:e.target.value})}}/>
                <button type="button" aria-label={label+(timing?'停止计时':'开始计时')} disabled={!!error||!timing&&(running||!!r.seconds)}
                  onClick={()=>{
                    const stamp=Date.now()
                    if(timing){
                      const value=Math.round((stamp-r.start!)/1000)
                      update(i,{seconds:value>0&&value<=999999?String(value):'',start:null})
                    }else{setNow(stamp);update(i,{start:stamp})}
                  }}>{timing?'停止':'计时'}</button></td>
              {trialChecks.map((c,k)=><td key={c}><select aria-label={label+c} disabled={!!error} value={r.checks[k]}
                onChange={e=>update(i,{checks:r.checks.map((v,j)=>j===k?e.target.value:v)})}>
                <option value="">待核</option><option>准确</option><option>错漏</option></select></td>)}
              <td><button type="button" disabled={!!error} onClick={()=>{if(window.confirm('清空 '+label+' 的计时和复核记录？'))update(i,emptyTrials()[i])}}>清空</button></td>
            </tr>
          })}</tbody>
        </table>
      </div>
    </details>
  </article>
}
