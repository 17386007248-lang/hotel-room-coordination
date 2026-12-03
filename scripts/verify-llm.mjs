import fs from 'node:fs/promises';
import {initialState,localDate} from '../dist/core/domain.mjs';
import {runAgent} from '../dist/core/agent.mjs';
const endpoint=process.env.LLM_ENDPOINT||'http://127.0.0.1:8767/v1/chat/completions';
const model=process.env.LLM_MODEL||'mlx-community/Qwen2.5-0.5B-Instruct-4bit';
const question=process.env.LLM_QUESTION||'现在有哪些可入住的大床房？请核对房态后回答。';
const today=localDate(),snapshot=initialState(today),started=new Date().toISOString();
const complete=async messages=>{const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,messages,temperature:0,max_tokens:420,stream:false}),signal:AbortSignal.timeout(90000)});if(!res.ok)throw new Error('HTTP '+res.status);return res.json();};
let result;try{result=await runAgent(question,snapshot,today,complete,model);if(question.includes('可入住的大床房')&&(!result.answer.includes('105')||result.answer.includes('105间')))throw Object.assign(new Error('回答未包含该快照中正确的可入住大床房 105'),{trace:result.trace});}catch(e){result={status:'failed',error:e.message,trace:e.trace||[]};}
const evidence={kind:'real_model_integration',started,ended:new Date().toISOString(),question,model,endpoint,roomState:snapshot.rooms,result};
await fs.writeFile(new URL('../evidence/llm-integration.json',import.meta.url),JSON.stringify(evidence,null,2));
console.log(JSON.stringify({status:result.status,error:result.error,answer:result.answer,turns:result.trace?.length,usage:result.usage}));
if(result.status!=='succeeded')process.exitCode=1;
