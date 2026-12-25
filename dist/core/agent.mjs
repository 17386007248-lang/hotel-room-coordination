import {searchPolicy,POLICIES} from './policies.mjs';
import {checkArrival,handover,STATUS} from './domain.mjs';
export const TOOL_NAMES=['query_rooms','search_policy','check_arrival','handover'];
export function runTool(name,args,state,today){
  if(!TOOL_NAMES.includes(name))throw new Error('不允许的工具。AI 仅能使用只读工具。');
  if(name==='query_rooms')return state.rooms.filter(r=>(!args.roomId||r.id===args.roomId)&&(!args.status||r.status===args.status)&&(!args.type||r.type===args.type)).map(r=>({id:r.id,type:r.type,status:STATUS[r.status],note:r.note}));
  if(name==='search_policy')return searchPolicy(String(args.query||'入住清扫复核'),3).map(({id,title,text})=>({id,title,text}));
  if(name==='handover'){
    const report=handover(state,today);
    if(args?.scope!=='departures')return report;
    const departures=report.departures.filter(d=>
      (!args.roomId||d.roomId===args.roomId)&&
      (!args.type||state.rooms.some(r=>r.id===d.roomId&&r.type===args.type)));
    return {departures};
  }
  return checkArrival(state,String(args.bookingId||''),String(args.roomId||''),today,false);
}
function departureFacts(departures){
  const summary=overdue=>{
    const rooms=departures.filter(d=>d.overdue===overdue).map(d=>d.roomId+(d.arrivalToday?'（今日有到店）':''));
    return (overdue?'逾期未退':'今日应退')+' '+rooms.length+' 间'+(rooms.length?'：'+rooms.join('、'):'');
  };
  return summary(true)+'，'+summary(false)+'。';
}
function queryQuestion(question,state,today){
  const roomId=question.match(/\b\d{3}\b/)?.[0];
  const bookingId=question.match(/\bB[\da-z-]+\b/i)?.[0];
  const type=['大床房','双床房','家庭房'].find(t=>question.includes(t));
  const status=/可入住|可住|净房/.test(question)?'ready':/在住/.test(question)?'occupied':undefined;
  let tool='query_rooms',args=roomId?{roomId}:{...(type?{type}:{}),...(status?{status}:{})};
  if(bookingId){const b=state.bookings.find(b=>b.id.toLowerCase()===bookingId.toLowerCase());tool='check_arrival';args={bookingId:b?.id||bookingId,roomId:roomId||b?.roomId||''};}
  else if(/交班|交接|待办/.test(question)){tool='handover';args={};}
  else if(/应退|未退|逾期|退房|离店/.test(question)){
    tool='handover';args={scope:'departures',roomId,type};
  }
  const result=runTool(tool,args,state,today);
  if(args.scope==='departures')return {tool,args,result,factsText:departureFacts(result.departures)};
  const factsText=tool==='query_rooms'?(result.length?result.map(r=>r.id+'号房 · '+r.type+' · '+r.status).join('\n'):'当前没有满足查询条件的房间。'):tool==='check_arrival'?`预订 ${args.bookingId} · 房间 ${args.roomId||'未分房'}\n${result.issues.join('；')}。最终入住须由前台核验并确认。`:`今日待到店 ${result.arrivals.length} 单，清扫 ${result.cleaning.length} 间，待复核 ${result.inspection.length} 间，维修 ${result.maintenance.length} 间。\n${departureFacts(result.departures)}`;
  return {tool,args,result,factsText};
}
export function ruleAnswer(question,state,today){
  const policies=searchPolicy(question),{tool,args,result,factsText}=queryQuestion(question,state,today);
  return {provider:'rules',answer:`房态核对（程序结果）\n${factsText}\n\n${policies.map(p=>`[${p.id}] ${p.title}：${p.text}`).join('\n\n')||'没有检索到相关制度，请调整关键词。'}`,citations:policies.map(p=>p.id),trace:[{tool,arguments:args,result},{tool:'search_policy',arguments:{query:question},result:policies}],model:null,status:'rules_only'};
}
export function parseReply(raw){
  const txt=String(raw).trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,'');
  const begin=txt.indexOf('{'),end=txt.lastIndexOf('}');if(begin<0||end<begin)throw new Error('模型未返回有效 JSON');
  const normalizations=[];
  const chunk=txt.slice(begin,end+1),quoted=chunk.replace(/([\[,]\s*)(P\d{2})(?=\s*[,\]])/g,'$1"$2"');
  if(quoted!==chunk)normalizations.push('制度编号补齐 JSON 引号');
  const obj=JSON.parse(quoted);
  if(typeof obj.tool==='string')return {tool:obj.tool,arguments:obj.arguments&&typeof obj.arguments==='object'&&!Array.isArray(obj.arguments)?obj.arguments:{}};
  if(obj.answer&&typeof obj.answer==='object'&&!Array.isArray(obj.answer)){obj.answer=JSON.stringify(obj.answer,null,2);normalizations.push('保留结构化回答并格式化显示');}
  if(typeof obj.answer!=='string'||!obj.answer.trim())throw new Error('模型回答为空');
  const citations=Array.isArray(obj.citations)?obj.citations:[];
  if(citations.some(id=>!POLICIES.some(p=>p.id===id)))throw new Error('模型引用了不存在的制度编号');
  return {answer:obj.answer.slice(0,5000),citations,normalizations};
}
export async function runAgent(question,state,today,complete,model='unknown'){
  if(!question.trim()||question.length>1200)throw new Error('问题须为 1–1200 字');
  const policies=searchPolicy(question,3),trace=[];
  const {tool,args,result,factsText}=queryQuestion(question,state,today);
  trace.push({kind:'tool',tool,arguments:args,result},{kind:'tool',tool:'search_policy',arguments:{query:question},result:policies});
  const messages=[{role:'system',content:'你是酒店入住协同助手。页面会单独展示程序核对的房号、数量和状态，你只需根据提供的制度给出一句简短的办理建议。不要重复房号或数量，不编造事实，不输出JSON，不调用工具，不声称已办理入住。提醒入住还需前台核验身份和确认。可以引用提供的制度编号。'},
    {role:'user',content:JSON.stringify({question,date:today,tool,count:Array.isArray(result)?result.length:null,result,policies:policies.map(({id,title,text})=>({id,title,text}))})+'\n\n任务：上述房态由页面单独展示。请仅用一句中文说明依据制度需要注意的办理步骤，不要重复房号、数量或表格，不要输出JSON。'}];
  const start=performance.now();let response;
  try{response=await complete(messages);}catch(e){throw Object.assign(new Error(e?.message||String(e)),{trace});}
  const raw=response?.choices?.[0]?.message?.content;
  trace.push({kind:'model',model,turn:1,elapsedMs:Math.round(performance.now()-start),raw:raw||'',usage:response?.usage||null});
  if(typeof raw!=='string'||!raw.trim())throw Object.assign(new Error('模型回答为空'),{trace});
  const citations=[...new Set(raw.match(/P\d{2}/g)||[])];
  if(citations.some(id=>!policies.some(p=>p.id===id)))throw Object.assign(new Error('模型引用了未提供的制度编号，请核对后重试'),{trace});
  return {answer:'房态核对（程序结果）\n'+factsText+'\n\nAI 建议\n'+raw.slice(0,5000),citations,provider:'llm',model,status:'succeeded',trace,usage:response.usage||null};
}
