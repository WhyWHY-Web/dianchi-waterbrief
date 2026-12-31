import {useEffect,useState} from 'react'
import {ChevronDown,ChevronUp,Pause,Play,RotateCcw,Video,X} from 'lucide-react'
import './demo-guide.css'

export type DemoTarget='claims'|'overview'|'relapse'|'models'|'delivery'

const steps:readonly {id:DemoTarget;window:string;label:string;cue:string}[]=[
  {id:'claims',window:'0:00–0:18',label:'1　首屏破题',cue:'展示 Hero 主标题「简报发出前，先查哪句话缺少实测依据」与 2025-10 官方月报对照卡，点击「查看 4 句示例核查」直达核查区。'},
  {id:'relapse',window:'0:18–0:47',label:'2　证据溯源',cue:'点开第 1 句，展示 401 条逐期记录并点击定位到 R01C10（2021-10，FAI -0.0176606）与卫星底图联动。'},
  {id:'overview',window:'0:47–1:13',label:'3　3D 与历年演变',cue:'切至三维演变页（3× 浮雕），点「看 2024 vs 2025 样本反转」对比全样本与共同样本并展示分图拆轴四图。'},
  {id:'delivery',window:'1:13–1:39',label:'4　人工签发交接',cue:'在交接与审计页查看「示例台账 · 3 条已复核」，点击「确认签发」并演示导出一页简报 PDF、10 文件 ZIP 交接包与台账 XLSX。'},
  {id:'claims',window:'1:39–2:23',label:'5　一数三稿与 AI 解析',cue:'回到首页核查区，载入隐晦缺测样例先跑本地规则，再点「AI 结构化解析（实验性）」展示发送前确认清单并确认发送。'},
  {id:'models',window:'2:23–2:45',label:'6　受控评测与离线边界',cue:'查看 18/18 开发集、30/30 受控问答零数字越界与 15 句未见 Holdout 折叠附录，到 02:45（165 秒）停止录制。'},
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
      <span className="demo-guide-title"><Video size={15}/>{collapsed?'165 秒演示':'连续录屏演练 · 请另行录屏'}</span>
      <span className="demo-guide-clock" data-warn={seconds>=150} title="脚本 165 秒，连续录屏">
        {clockText(seconds)} / 02:45{seconds>=165?' · 停止录制':''}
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
      <p className="demo-guide-cue"><b>{step.window}</b> · {step.cue}</p>
    </>}
  </aside>
}
