import {useEffect,useState} from 'react'
import {ChevronDown,ChevronUp,Pause,Play,RotateCcw,Video,X} from 'lucide-react'
import './demo-guide.css'

export type DemoTarget='claims'|'overview'|'relapse'|'models'|'delivery'

const steps:readonly {id:DemoTarget;window:string;label:string;cue:string}[]=[
  {id:'claims',window:'0:00–0:30',label:'1　痛点破题',cue:'确认角标清晰。打开四处失实的构造简报，指出水华信号与断面水质的区别。'},
  {id:'relapse',window:'0:30–1:15',label:'2　审稿三稿',cue:'逐句核查，点 [E1] 看 250 m 格网 FAI 原值及缺测。打开一数三稿，核对河长、科研和公众用稿的引用。'},
  {id:'overview',window:'1:15–1:55',label:'3　河湖联动',cue:'问助手“飞到盘龙江入湖口，对比 2018 和 2025 岸带并查总磷月报”。查看环湖空表，再问“明年水华暴发概率”核对拒答。'},
  {id:'models',window:'1:55–2:30',label:'4　消融盲测',cue:'核对 30 题与 18 句三组对照的实际版本、编造项和误判。查看真人盲测填报状态，断网后展示本地规则。'},
  {id:'delivery',window:'2:30–2:55',label:'5　签发收尾',cue:'按复核进度导出一页 PDF 和十文件校验包，展示公开来源与 Gitee 仓库。到 02:55 停止录制。'},
]

const clockText=(sec:number)=>`${String(Math.floor(sec/60)).padStart(2,'0')}:${String(sec%60).padStart(2,'0')}`

export default function DemoGuide({onStep,onClose,compact}:{onStep:(step:DemoTarget)=>void;onClose:()=>void;compact:boolean}){
  const [active,setActive]=useState(0)
  const [running,setRunning]=useState(false)
  const [seconds,setSeconds]=useState(0)
  const [collapsed,setCollapsed]=useState(compact)

  useEffect(()=>{
    if(!running)return
    const start=performance.now()-seconds*1000
    const timer=window.setInterval(()=>setSeconds(Math.floor((performance.now()-start)/1000)),250)
    return ()=>window.clearInterval(timer)
  },[running])

  const step=steps[active]
  return <aside className="demo-guide-dock" data-collapsed={collapsed} aria-label="三分钟连续实录导引">
    <div className="demo-guide-bar">
      <span className="demo-corner-aigc" aria-label="全程生成内容标识">部分 AI 生成</span>
      <span className="demo-guide-title"><Video size={15}/>{collapsed?'三分钟演示':'连续录屏演练 · 请另行录屏'}</span>
      <span className="demo-guide-clock" data-warn={seconds>=150} title="脚本 175 秒，连续录屏，预留 5 秒">
        {clockText(seconds)} / 02:55{seconds>=175?' · 停止录制':''}
      </span>
      <div className="demo-guide-controls">
        <button type="button" onClick={()=>setRunning(r=>!r)} aria-label={running?'暂停计时':'开始计时'}>
          {running?<Pause size={13}/>:<Play size={13}/>}{running?'暂停':'计时'}
        </button>
        <button type="button" onClick={()=>{setRunning(false);setSeconds(0);setActive(0)}} aria-label="重置计时" title="重置计时"><RotateCcw size={13}/></button>
        <button type="button" onClick={()=>setCollapsed(c=>!c)} aria-expanded={!collapsed} aria-label={collapsed?'展开实录步骤':'收起实录步骤'}>
          {collapsed?<ChevronUp size={14}/>:<ChevronDown size={14}/>}
        </button>
        <button type="button" onClick={onClose} aria-label="关闭实录导引" title="关闭实录导引"><X size={14}/></button>
      </div>
    </div>
    {!collapsed&&<>
      <div className="demo-guide-steps" role="group" aria-label="实录演示步骤">
        {steps.map((item,idx)=><button key={item.id} type="button" aria-current={active===idx?'step':undefined}
          onClick={()=>{setActive(idx);onStep(item.id)}}>
          {item.label}
        </button>)}
      </div>
      <p className="demo-guide-cue"><b>{step.window}</b> · {step.cue} <a href="https://x-static.lanqiao.cn/upload/202611/courseimg/ad5f514e-91e6-480f-9e19-76efaf2a2f5a.rar" target="_blank" rel="noreferrer">赛事原件（RAR）</a></p>
    </>}
  </aside>
}
