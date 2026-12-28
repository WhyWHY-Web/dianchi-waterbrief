// Small constructed unit-test fixture. These readings are never monitoring records.
export function lakeFixture(){
  const frames=Array.from({length:5},(_,i)=>({
    i,start:`2025-0${i+4}-01`,end:`2025-0${i+4}-28`,slot:i+1,
    phase:i?'after':'event',step:i||null
  }))
  const cell=(id,status,confirm,values)=>({
    id,status,confirm,rebound:status==='recurrent'?3:null,decline:0,followed:4,level:values,delta:values.slice(),
    validity:values.map(v=>v===null?0:1),base:values.map(()=>0),rainId:0
  })
  const visible=[
    cell('R01C01','recurrent',2,[.04,.001,.002,.038,.042]),
    cell('R01C02','confirmed',3,[.04,.03,.001,.002,.001]),
    cell('R01C03','unknown',null,[.04,null,null,null,null]),
    cell('R01C04','censored',null,[.04,.03,.04,.032,.03])
  ]
  const info={
    runId:'b'.repeat(32),name:'草海构造样区',algorithm:'unit-test-only',
    spec:{area:'caohai',index:'FAI',eventId:'example',version:'test-v1',drop:.03,tolerance:.01},
    event:{start:frames[0].start,end:frames[0].end},frames,
    totals:{included:6,judged:5,declined:4,confirmed:1,statuses:{confirmed:1,recurrent:1,unknown:1,censored:1}},
  }
  return {info,visible,rows:visible,selection:info.runId+'?status=drop',catalog:{areas:[{area:'caohai',name:info.name}]}}
}
