import {useEffect,useState} from 'react'
import {ChevronDown,ChevronUp,Pause,Play,RotateCcw,Video,X} from 'lucide-react'
import './demo-guide.css'

export type DemoTarget='claims'|'overview'|'relapse'|'models'|'delivery'

const steps:readonly {id:DemoTarget;window:string;label:string;cue:string}[]=[
  {id:'claims',window:'0:00–0:25',label:'1　首屏破题',cue:'展示 Hero 4 处越界（1 处矛盾 + 3 处证据不足/范围不明）与 2025-10 官方月报对照卡，点击主按钮「查看示例核查」直达核查区。'},
  {id:'relapse',window:'0:25–0:55',label:'2　证据溯源',cue:'点开第 1 句，展示 401 条逐期记录并点击定位到 R01C10（2021-10，FAI -0.0176606）与卫星底图联动。'},
  {id:'claims',window:'0:55–1:25',label:'3　一数三稿与 AI 补充',cue:'打开「一数三稿」看河长/科研/公众版；再点「从空白开始」载入隐晦缺测样例并开启 AI 语义复核，确认规则不变、AI 仅作候选。'},
  {id:'overview',window:'1:25–1:55',label:'4　3D 与遥感叠置',cue:'切至三维滇池观测台（3× 浮雕），点击「海埂岸线 z18」直达 z18 细节；再切遥感解译滑调 20 m FAI 图层透明度对照真彩框。'},
  {id:'delivery',window:'1:55–2:25',label:'5　人工签发交接',cue:'在成果交接页查看「示例台账 · 3 条已复核」，点击「确认签发」并演示导出一页简报 PDF、10 文件 ZIP 交接包与台账 XLSX。'},
  {id:'models',window:'2:25–2:55',label:'6　受控评测与离线兜底',cue:'查看 18/18 开发集、30/30 受控问答零数字越界与断网兜底能力（未见 Holdout 7/13 收在折叠附录作诚实边界说明）。到 02:55 停止录制。'},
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
      <p className="demo-guide-cue"><b>{step.window}</b> · {step.cue}</p>
    </>}
  </aside>
}
