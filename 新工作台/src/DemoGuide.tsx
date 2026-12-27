import {useEffect,useState} from 'react'
import {ChevronDown,ChevronUp,Pause,Play,RotateCcw,Video,X} from 'lucide-react'
import './demo-guide.css'

export type DemoTarget='claims'|'overview'|'relapse'|'models'|'delivery'

const steps:readonly {id:DemoTarget;window:string;label:string;cue:string}[]=[
  {id:'claims',window:'0:00–0:25',label:'1　审读简报',cue:'石鼓南侧有 5 格首次达线、4 格缺测未定。选择政务简报例句，核对范围、持续性、缺测和归因。'},
  {id:'relapse',window:'0:25–1:05',label:'2　逐期核查',cue:'R16C11 第 2 期首次达线，第 3 期偏差降至 −0.05085。回到简报核查，打开一数三稿并点引用回查来源。'},
  {id:'overview',window:'1:05–1:50',label:'3　地图联动',cue:'打开证据助手，要求定位 2020 到 2025 年绿度降幅最大的站点并切换双年对比和三维地形。再核对为何不能预测 2030 年滑坡概率。'},
  {id:'models',window:'1:50–2:25',label:'4　验证误差',cue:'比较三种方式对同一批原句的命中、漏报和误报。展示固定样本与真实试用的区别。'},
  {id:'delivery',window:'2:25–2:55',label:'5　交接证据',cue:'检查待补查林格、脱敏范围和校验指纹，按实际进度导出交接材料。预留 5 秒停止录制。'},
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
      <span className="demo-corner-aigc" aria-label="全程生成内容标识">部分AI生成</span>
      <span className="demo-guide-title"><Video size={15}/>{collapsed?'三分钟演示':'连续录屏演练 · 计时不录屏'}</span>
      <span className="demo-guide-clock" data-warn={seconds>=150} title="选拔赛视频硬门槛：连续无剪辑 ≤ 3 分钟">
        {clockText(seconds)} / 03:00{seconds>180?' · 已超时':''}
      </span>
      <div className="demo-guide-controls">
        <button type="button" onClick={()=>setRunning(r=>!r)} aria-label={running?'暂停计时':'开始计时'}>
          {running?<Pause size={13}/>:<Play size={13}/>}{running?'暂停':'计时'}
        </button>
        <button type="button" onClick={()=>{setRunning(false);setSeconds(0)}} aria-label="重置计时" title="重置计时"><RotateCcw size={13}/></button>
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
