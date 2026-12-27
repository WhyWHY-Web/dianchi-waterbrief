export const rulesUrl='https://x-static.lanqiao.cn/upload/202611/courseimg/ad5f514e-91e6-480f-9e19-76efaf2a2f5a.rar'

export const declarations=[
  '列明各成员角色、具体任务和成果。',
  '说明使用的 AI 工具、使用环节和团队独立完成的部分。',
  '列出第三方模型、代码、数据集、接口和素材的版本、来源及用法。',
  '确认作品原创，核查是否涉及往届获奖作品及其修改版本。',
  '核对授权、真实数据来源和脱敏方式，去除个人及敏感信息。',
  '核实核心功能可以实际运行，材料与真实运行情况一致。',
  '核对文字、图片、视频和系统中的 AI 生成内容标识。',
  '由全体成员阅读原件，确认授权和配合核查的承诺。',
]

export const materials={
  document:{label:'解决方案',limit:20,accept:'.doc,.docx'},
  video:{label:'连续录屏',limit:300,accept:'.mp4'},
  zip:{label:'提交包',limit:400,accept:'.zip'},
}
type Kind=keyof typeof materials
export type Movie={width:number;height:number;duration:number}
export function packName(direction:string,work:string,team:string){
  const parts=[direction,work,team].map(part=>part.trim())
  return parts.every(s=>s&&!/[\\/:*?"<>|\u0000-\u001f]/.test(s))?parts.join('-')+'.zip':''
}

export function checkMaterial(kind:Kind,file:Pick<File,'name'|'size'>,expectedZip:string){
  const {accept,limit}=materials[kind]
  if(!accept.split(',').some(ext=>file.name.toLowerCase().endsWith(ext)))return '扩展名应为 '+accept
  if(!file.size)return '文件为空'
  if(file.size>limit*1024*1024)return '超过 '+limit+' M'
  if(kind==='zip'&&(!expectedZip||expectedZip!==file.name))return expectedZip?'文件名和预览不一致':'请先完善上方三项名称'
  if(file.size>limit*1_000_000)return '接近大小上限，请压缩后再核对报名系统的限制'
  return ''
}

export function checkMovie({duration,width,height}:Movie){
  if(!Number.isFinite(duration)||duration<=0||!width||!height)return '未能读到有效的视频参数'
  const problems=[]
  if(duration>180)problems.push('超过 3 分钟')
  if(Math.min(width,height)<720||Math.max(width,height)<1280)problems.push('请复核 720P 要求')
  return problems.join('，')
}
