import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,applyAction} from '../dist/core/domain.mjs';
import {runAgent,ruleAnswer} from '../dist/core/agent.mjs';
const today='2026-12-10';
const reply=content=>async()=>({choices:[{message:{content}}]});

test('实际 AI 编排拒绝未知制度引用并保留原始输出',async()=>{
  const state=initialState(today),before=JSON.stringify(state);
  await assert.rejects(()=>runAgent('入住制度',state,today,reply('直接入住。[P99]'),'test-stub'),error=>{
    assert.match(error.message,/未提供/);
    assert.equal(error.trace.at(-1).raw,'直接入住。[P99]');return true;
  });
  assert.equal(JSON.stringify(state),before);
});
test('模型接口报错后保留查询证据且不改变业务',async()=>{
  const state=initialState(today),before=JSON.stringify(state);
  await assert.rejects(()=>runAgent('102 房能入住吗',state,today,async()=>{throw new Error('HTTP 503');},'test-stub'),error=>{
    assert.equal(error.message,'HTTP 503');assert.equal(error.trace[0].result[0].status,'待清扫');return true;
  });assert.equal(JSON.stringify(state),before);
});
test('模型返回 null 时明确报告空回答',async()=>{
  await assert.rejects(()=>runAgent('入住',initialState(today),today,async()=>null,'test-stub'),/模型回答为空/);
});
test('预订问题调用入住条件检查，脏房和身份核验都被列出',async()=>{
  const r=await runAgent('B004 预订现在可以入住 102 房吗',initialState(today),today,reply('前台须核对房态并确认身份。'),'test-stub');
  assert.equal(r.trace[0].tool,'check_arrival');assert.equal(r.trace[0].result.ok,false);
  assert.match(r.answer,/待清扫/);assert.match(r.answer,/身份核验/);
});
test('规则检索也针对指定房间，不能用可住房列表代替脏房结果',()=>{
  const r=ruleAnswer('102 房可以入住吗',initialState(today),today);
  assert.match(r.answer,/102号房.*待清扫/);assert.doesNotMatch(r.answer,/105号房/);assert.equal(r.status,'rules_only');
});
test('不存在的房间不会退回查询全部房间',async()=>{
  const r=await runAgent('999 房是什么状态',initialState(today),today,reply('请前台核对房间编号。'),'test-stub');
  assert.deepEqual(r.trace[0].result,[]);assert.match(r.answer,/没有满足查询条件/);
});
test('再次分析会读取维修后的新快照',async()=>{
  let state=initialState(today);
  const first=await runAgent('可入住的大床房',state,today,reply('前台须核验。'),'test-stub');
  assert.equal(first.trace[0].result[0].id,'105');
  state=applyAction(state,{type:'maintenance',roomId:'105',note:'测试检修'},'supervisor',{today});
  const second=await runAgent('可入住的大床房',state,today,reply('请核对准备情况。'),'test-stub');
  assert.deepEqual(second.trace[0].result,[]);
});
test('交班问题读取交接清单并保留紧急清扫标记',async()=>{
  const r=await runAgent('今天交班要关注什么',initialState(today),today,reply('先处理到店房间。'),'test-stub');
  assert.equal(r.trace[0].tool,'handover');assert.equal(r.trace[0].result.cleaning.find(r=>r.id==='102').urgent,true);
});
