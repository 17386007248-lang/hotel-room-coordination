import test from 'node:test';import assert from 'node:assert/strict';
import {initialState,applyAction,assertInvariants,checkArrival,overlaps,isDate,handover} from '../dist/core/domain.mjs';
import {runAgent,runTool,parseReply,ruleAnswer} from '../dist/core/agent.mjs';
import {searchPolicy} from '../dist/core/policies.mjs';
const today='2026-12-03';const fresh=()=>initialState(today);const act=(s,a,role='frontdesk')=>applyAction(s,a,role,{today,now:'2026-12-03T04:30:00.000Z'});
const blocked=(fn,code)=>assert.throws(fn,e=>e.code===code);
test('模拟数据的在住、预订和房态一致',()=>assert.equal(assertInvariants(fresh()),true));
test('退房到再次入住必须经过清扫和主管复核',()=>{let s=fresh();s=act(s,{type:'checkout',roomId:'101',note:'模拟退房'});assert.equal(s.rooms[0].status,'dirty');s=act(s,{type:'start_clean',roomId:'101'},'housekeeping');s=act(s,{type:'finish_clean',roomId:'101',checks:['linen','bathroom','belongings']},'housekeeping');assert.equal(s.rooms[0].status,'inspection');s=act(s,{type:'inspect',roomId:'101',pass:true},'supervisor');s=act(s,{type:'assign',bookingId:'B006',roomId:'101'});s=act(s,{type:'checkin',bookingId:'B006',roomId:'101',identity:true});assert.equal(s.rooms[0].status,'occupied');assert.equal(s.audit.length,6);assert.equal(s.bookings.find(b=>b.id==='B001').status,'checked_out');});
test('前台不能冒充主管放行',()=>blocked(()=>act(fresh(),{type:'inspect',roomId:'201',pass:true}),'FORBIDDEN'));
test('主管不能代替前台办理入住',()=>blocked(()=>act(fresh(),{type:'checkin',bookingId:'B005',roomId:'103',identity:true},'supervisor'),'FORBIDDEN'));
test('客房不能办理退房',()=>blocked(()=>act(fresh(),{type:'checkout',roomId:'101'},'housekeeping'),'FORBIDDEN'));
test('清扫检查不完整时禁止进入待复核',()=>blocked(()=>act(fresh(),{type:'finish_clean',roomId:'104',checks:['linen']},'housekeeping'),'CHECKLIST'));
test('脏房禁止入住并保留原状态',()=>{const s=fresh(),raw=JSON.stringify(s);blocked(()=>act(s,{type:'checkin',bookingId:'B004',roomId:'102',identity:true}),'CHECKIN_BLOCKED');assert.equal(JSON.stringify(s),raw);});
test('入住前必须确认人工身份核验',()=>{const c=checkArrival(fresh(),'B005','103',today,false);assert.equal(c.ok,false);assert(c.issues.some(x=>x.includes('身份')));});
test('房型不匹配时禁止分房',()=>blocked(()=>act(fresh(),{type:'assign',bookingId:'B006',roomId:'103'}),'TYPE'));
test('相同房间的有效预订不能重叠',()=>{let s=act(fresh(),{type:'create_booking',id:'B007',booking:{guest:'模拟',type:'家庭房',arrival:today,departure:'2026-12-05'}});blocked(()=>act(s,{type:'assign',bookingId:'B007',roomId:'103'}),'CONFLICT');});
test('离店日与下一入住日相同不算重叠',()=>assert.equal(overlaps({arrival:'2026-12-01',departure:'2026-12-03'},{arrival:'2026-12-03',departure:'2026-12-05'}),false));
test('过期预订禁止入住',()=>{const s=fresh();s.bookings.find(b=>b.id==='B005').departure=today;assert.equal(checkArrival(s,'B005','103',today,true).ok,false);});
test('未知房间不被当作可入住',()=>assert.equal(checkArrival(fresh(),'B005','999',today,true).ok,false));
test('乐观锁阻止旧页面覆盖新操作',()=>{const s=act(fresh(),{type:'checkout',roomId:'101'});blocked(()=>act(s,{type:'checkout',roomId:'205',revision:0}),'STALE');});
test('在住房禁止直接标维修',()=>blocked(()=>act(fresh(),{type:'maintenance',roomId:'101',note:'故障'},'supervisor'),'STATE'));
test('维修结束不直接放行',()=>{const s=act(fresh(),{type:'finish_maintenance',roomId:'106',note:'空调已修复'},'supervisor');assert.equal(s.rooms.find(r=>r.id==='106').status,'inspection');});
test('主管复核退回时说明必填',()=>blocked(()=>act(fresh(),{type:'inspect',roomId:'201',pass:false},'supervisor'),'REASON'));
test('复核退回会重新生成清扫任务',()=>{const s=act(fresh(),{type:'inspect',roomId:'201',pass:false,note:'卫浴需重清'},'supervisor');assert.equal(s.rooms.find(r=>r.id==='201').status,'dirty');assert.equal(s.tasks.find(t=>t.roomId==='201').status,'todo');});
test('取消预订后释放分房占用',()=>{let s=act(fresh(),{type:'cancel',bookingId:'B005',note:'模拟取消'});s=act(s,{type:'create_booking',id:'B007',booking:{guest:'模拟',type:'家庭房',arrival:today,departure:'2026-12-04'}});s=act(s,{type:'assign',bookingId:'B007',roomId:'103'});assert.equal(s.bookings.find(b=>b.id==='B007').roomId,'103');});
test('不存在的日期不会通过验证',()=>assert.equal(isDate('2026-02-30'),false));
test('住店日期必须有正长度',()=>blocked(()=>act(fresh(),{type:'create_booking',booking:{guest:'模拟',type:'双床房',arrival:today,departure:today}}),'INVALID'));
test('重复预订编号不覆盖已有数据',()=>blocked(()=>act(fresh(),{type:'create_booking',id:'B004',booking:{guest:'模拟',type:'双床房',arrival:today,departure:'2026-12-05'}}),'DUPLICATE'));
test('交班优先项反映当日待清扫分房',()=>{const h=handover(fresh(),today);assert.equal(h.cleaning.find(r=>r.id==='102').urgent,true);});
test('导入损坏数据时校验拒绝双重在住',()=>{const s=fresh();s.bookings.push({...s.bookings[0],id:'BAD'});blocked(()=>assertInvariants(s),'INVARIANT');});
test('制度检索可找到清扫复核条款',()=>assert(searchPolicy('清扫完成可以直接入住吗').some(p=>p.id==='P02'||p.id==='P03')));
test('规则检索明确标记未调用模型',()=>assert.equal(ruleAnswer('大床房入住',fresh(),today).status,'rules_only'));
test('AI 工具白名单拒绝业务写操作',()=>assert.throws(()=>runTool('checkin',{roomId:'102'},fresh(),today),/只读/));
test('模型引用未知制度编号会失败',()=>assert.throws(()=>parseReply('{"answer":"可住","citations":["P99"]}'),/不存在/));
test('检索工具与模型回答构成闭环（桩模型，仅验证编排）',async()=>{const s=fresh(),raw=JSON.stringify(s);const result=await runAgent('可入住大床房',s,today,async()=>({choices:[{message:{content:'105 房为可入住大床房，办理前须核验身份。[P01]'}}],usage:{prompt_tokens:10,completion_tokens:10}}),'test-stub');assert.equal(result.provider,'llm');assert.equal(result.trace.filter(t=>t.kind==='tool').length,2);assert.equal(JSON.stringify(s),raw);});
test('空模型输出明确失败，不能伪造成功',async()=>{await assert.rejects(()=>runAgent('入住',fresh(),today,async()=>({choices:[{message:{content:''}}]}),'test-stub'),/为空/);});
test('未知角色不能触发业务操作',()=>blocked(()=>act(fresh(),{type:'checkout',roomId:'101'},'intruder'),'FORBIDDEN'));
test('格式归一化不改变模型返回的房号与制度编号',()=>{const p=parseReply('{"answer":{"id":"105","status":"可入住"},"citations":[P01,P05]}');assert(p.answer.includes('105'));assert.deepEqual(p.citations,['P01','P05']);assert.equal(p.normalizations.length,2);});

test('只提醒到期的在住客房，不改变业务数据或带入住客信息',()=>{
  const s=fresh(),before=structuredClone(s);
  assert.deepEqual(handover(s,today).departures,['101','205'].map(roomId=>({
    roomId,departure:today,overdue:false,arrivalToday:false
  })));
  assert.deepEqual(s,before);
});
test('跨日未退房按离店日期排列，逾期不会自动变成待清扫',()=>{
  const s=fresh(),report=handover(s,'2026-12-04');
  assert.deepEqual(report.departures.map(d=>[d.roomId,d.overdue]),[['101',true],['205',true],['202',false]]);
  assert.equal(report.cleaning.some(r=>r.id==='101'),false);
  assert.equal(s.rooms[0].status,'occupied');
});
test('同日接房优先提示，确认退房后转为紧急清扫，清扫前仍禁止入住',()=>{
  let s=act(fresh(),{type:'assign',bookingId:'B006',roomId:'101'});
  assert.equal(handover(s,today).departures[0].arrivalToday,true);
  s=act(s,{type:'checkout',roomId:'101'});
  const report=handover(s,today);
  assert.deepEqual(report.departures.map(d=>d.roomId),['205']);
  assert.equal(report.cleaning.find(r=>r.id==='101').urgent,true);
  blocked(()=>act(s,{type:'checkin',bookingId:'B006',roomId:'101',identity:true}),'CHECKIN_BLOCKED');
  assert.deepEqual(handover(act(s,{type:'checkout',roomId:'205'}),today).departures,[]);
});
