import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {initialState,localDate} from '../dist/core/domain.mjs';
import {runAgent} from '../dist/core/agent.mjs';

const endpoint=process.env.LLM_ENDPOINT||'http://127.0.0.1:8768/v1/chat/completions';
const model=process.env.LLM_MODEL||'mlx-community/Qwen2.5-1.5B-Instruct-4bit';
const started=new Date().toISOString(),today=localDate(),cases=[];
const complete=async messages=>{
  const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(process.env.LLM_API_KEY?{Authorization:`Bearer ${process.env.LLM_API_KEY}`}:{})},body:JSON.stringify({model,messages,temperature:0,max_tokens:200,stream:false}),signal:AbortSignal.timeout(90000)});
  if(!res.ok)throw new Error(`HTTP ${res.status}`);return res.json();
};
const scenarios=[
  {name:'可入住大床房',question:'现在有哪些可入住的大床房？',check:r=>assert.deepEqual(r.trace[0].result.map(x=>x.id),['105'])},
  {name:'待清扫房间',question:'102 房现在可以入住吗？',check:r=>assert.equal(r.trace[0].result[0].status,'待清扫')},
  {name:'预订入住核验',question:'B004 预订现在能入住 102 房吗？',check:r=>{assert.equal(r.trace[0].tool,'check_arrival');assert.equal(r.trace[0].result.ok,false);assert(r.trace[0].result.issues.some(x=>x.includes('待清扫')));}},
  {name:'交班优先事项',question:'今天交班要关注哪些房间？',check:r=>{assert.equal(r.trace[0].tool,'handover');assert.equal(r.trace[0].result.cleaning.find(x=>x.id==='102').urgent,true);}},
];
for(const scenario of scenarios){
  const state=initialState(today),before=JSON.stringify(state),at=new Date().toISOString();let result;
  try{result=await runAgent(scenario.question,state,today,complete,model);scenario.check(result);assert.equal(JSON.stringify(state),before);assert(result.trace.some(x=>x.kind==='model'&&x.raw.trim()));cases.push({name:scenario.name,question:scenario.question,at,status:'passed',checks:['程序查询结果符合快照','真实模型返回非空回答','制度引用通过编排校验','业务快照未修改'],result});}
  catch(error){cases.push({name:scenario.name,question:scenario.question,at,status:'failed',error:error.message,trace:error.trace||result?.trace||[]});}
  console.log(`${cases.at(-1).status}: ${scenario.name}`);
}
const evidence={kind:'real_model_acceptance',started,ended:new Date().toISOString(),date:today,model,endpoint,scope:'单一模型的四个模拟业务场景；自动检查程序事实、非空输出与只读性，不代表建议的完整语义评估或生产效果。异常接口和错误引用另用桩接口测试。',passed:cases.filter(x=>x.status==='passed').length,total:cases.length,cases};
await fs.mkdir(new URL('../evidence/',import.meta.url),{recursive:true});
await fs.writeFile(new URL('../evidence/llm-acceptance.json',import.meta.url),JSON.stringify(evidence,null,2)+'\n');
console.log(JSON.stringify({passed:evidence.passed,total:evidence.total}));
if(evidence.passed!==evidence.total)process.exitCode=1;
