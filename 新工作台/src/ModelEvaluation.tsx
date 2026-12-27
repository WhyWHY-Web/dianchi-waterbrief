import {Download} from 'lucide-react'
import {dateTime} from './live-state'
import {downloadText} from './assessment-export'
import rules from './data/ai-eval-report.json'
import online from './data/llm-eval-report.json'
import previous from './data/ai-regression-history.json'
import editorial from './data/editorial-eval.json'

const arms={model:'纯模型',rules:'本地规则',hybrid:'规则 + 证据 + 模型'} as const
const labels:Record<string,string>=editorial.labels
const names=(keys:string[])=>keys.map(key=>labels[key]).join('、')||'无'
const hybrid=editorial.groups.find(row=>row.arm==='hybrid')!
const differences=editorial.cases.filter(row=>!row.hybrid.exact)
const scores=online.counts

function DownloadReport({name,data}:{name:string;data:unknown}){
  return <button type="button" onClick={()=>downloadText('金沙江-'+name+'.json',JSON.stringify(data,null,2))}><Download size={15}/>导出{name} JSON</button>
}

export function EvaluationSummary({onOpen}:{onOpen:()=>void}){
  return <article className="sheet-card eval-top-banner" aria-label="规则与大模型评测结论">
    <div className="management-section-title">
      <h3>简报审读能发现哪些问题？</h3>
      <button type="button" onClick={onOpen}>查看模型验证与回测</button>
    </div>
    <p>组合审读检出 <strong>{hybrid.hits}/{hybrid.expected}</strong> 个参考风险，漏报 {hybrid.missed} 个、误报 {hybrid.falsePositives} 个。另两套固定题中，证据问答与改写通过 {scores.passedCount}/{online.totalQuestions} 题，本地规则通过 {rules.metrics.passedCount}/{rules.totalQuestions} 题。</p>
  </article>
}

export function ModelEvaluation(){
  return <div className="model-evaluation">
    <article className="sheet-card">
      <div className="management-section-title">
        <h3>同一份石鼓证据，三种简报审读方式</h3>
        <span>{editorial.model} · {dateTime(editorial.generatedAt)}</span>
      </div>
      <p>{hybrid.sentences} 条构造句共标注 {hybrid.expected} 个风险。组合审读检出 <strong>{hybrid.implicitHits}/{hybrid.implicitExpected}</strong> 个隐晦风险，{hybrid.cautious} 条审慎表述中有 {hybrid.cautiousFlagged} 条被标错。漏报和误报仍需人工复核。</p>
      <div className="research-table" tabIndex={0} role="region" aria-label="三组结果，可横向滚动">
        <table aria-label="三种审读方式对照"><thead><tr>
          <th>审读方式</th><th>风险检出</th><th>隐晦风险检出</th><th>漏报</th><th>误报</th><th>整句判断全对</th><th>原文可定位</th>
        </tr></thead><tbody>{editorial.groups.map(row=><tr key={row.arm} data-combined={row.arm==='hybrid'}>
          <th scope="row">{arms[row.arm as keyof typeof arms]}</th><td>{row.hits}/{row.expected}</td><td>{row.implicitHits}/{row.implicitExpected}</td>
          <td>{row.missed}</td><td>{row.falsePositives}</td><td>{row.exact}/{row.sentences}</td><td>{row.traceable}/{row.predicted}</td>
        </tr>)}</tbody></table>
      </div>
      <details open={differences.length>0}>
        <summary>组合审读有分歧的原句 · {differences.length} 条</summary>
        {differences.map(row=><div key={row.id} className="eval-sample"><span>{row.id}　{row.sentence}</span>
          <small>{row.hybrid.missing.length>0&&<>漏报　{names(row.hybrid.missing)} </>}{row.hybrid.extra.length>0&&<>误报　{names(row.hybrid.extra)}</>}</small>
        </div>)}
      </details>
      <details><summary>查看全部 {hybrid.sentences} 条及各组判定</summary>
        {editorial.cases.map(row=><div key={row.id} className="eval-sample">
          <b>{row.id} · {row.group}　{row.sentence}</b><span>参考标注　{names(row.expected)}</span>
          {(Object.keys(arms) as (keyof typeof arms)[]).map(arm=><span key={arm}>{arms[arm]}　{names(row[arm].actual)}</span>)}
        </div>)}
      </details>
      <details><summary>查看样本、判分方式与证据指纹</summary>
        <p>{editorial.methodology}</p>
        <p>比较的是三种完整审读流程，提示和输出约束随流程变化。参考标注来自开发阶段，样本量小。原文可定位统计每个报出风险的摘录是否出现在输入中，定位成功仍可能判错。</p>
        {editorial.evidence.map(item=><p key={item.id}>{item.id}　{item.text}</p>)}
        <p>证据 SHA-256　<code>{editorial.evidenceSha256}</code></p>
      </details>
      <div className="research-actions"><DownloadReport data={editorial} name="三组审读对照"/></div>
    </article>
    <article className="sheet-card">
      <div className="management-section-title"><h3>证据问答与改写 · {scores.passedCount}/{online.totalQuestions} 题通过</h3>
        <span>{online.model} · {dateTime(online.generatedAt)}</span></div>
      <p>引用命中 {scores.citationHits}/{scores.citationDenominator}，拒答或纠错 {scores.refusalHits}/{scores.refusalDenominator}。{scores.receivedCount} 题收到可检查的回答，其中 {scores.fabricatedCount} 题触发指定编造模式。请求耗时第 95 百分位为 {(online.metrics.p95LatencyMs/1000).toFixed(2)} 秒。</p>
      <p>{online.method} 单轮固定题成绩不能保证开放问答的正确率和响应时间。</p>
      <details>
        <summary>此前 {previous.length} 轮开发复测 · {previous.map(row=>row.passed+'/'+row.total).join('、')}</summary>
        <p>使用同一批问题，期间调整了证据选择、输出校验和追问逻辑。各轮独立列出，不合并计算准确率。</p>
        {previous.map(row=><div className="eval-sample" key={row.generatedAt}>
          <b>{dateTime(row.generatedAt)}　{row.model}　{row.passed}/{row.total} 题通过</b>
          <span>可检查 {row.received} 题，触发指定编造模式 {row.flagged} 题。耗时第 95 百分位为 {(row.p95/1000).toFixed(2)} 秒。</span>
          {row.failures.map(f=><span key={f.id}>{f.id}　{f.prompt}　{f.reason}</span>)}
        </div>)}
      </details>
      <details><summary>逐题核对模型输出、参考答案与耗时</summary>
        {online.cases.map(row=><div className="eval-sample" key={row.id}><b>{row.id} · {row.category} · {row.passed?'通过':'未通过'} · {row.latencyMs} ms</b>
          <span>{row.prompt}</span><span>模型　{row.modelVerdict}　{row.modelOutput}</span>
          <span>参考　{row.humanGold}</span>
          {'failureReason' in row&&<small>{String(row.failureReason)}</small>}
        </div>)}
      </details>
      <div className="research-actions"><DownloadReport data={online} name="证据问答与改写"/></div>
    </article>
    <article className="sheet-card">
      <div className="management-section-title"><h3>本地规则回归 · {rules.metrics.passedCount}/{rules.totalQuestions} 题通过</h3><span>{dateTime(rules.generatedAt)}</span></div>
      <p>断网可复现。引用命中 {rules.metrics.citationHits}/{rules.metrics.citationNeeded}，拒答命中 {rules.metrics.refusalHits}/{rules.metrics.refusalExpected}。两套题目不同，不能直接用通过率比较模型与规则。</p>
      <details><summary>逐题查看本地规则结果</summary>
        {rules.cases.map(row=><div className="eval-sample" key={row.id}><b>{row.id} · {row.category} · {row.passed?'通过':'未通过'}　{row.prompt}</b><span>{row.detail}</span></div>)}
      </details>
      <div className="research-actions"><DownloadReport data={rules} name="本地规则回归"/></div>
    </article>
  </div>
}
