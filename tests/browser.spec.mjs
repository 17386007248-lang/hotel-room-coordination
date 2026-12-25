import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import {chromium,expect} from 'playwright/test';

const root=new URL('../',import.meta.url),base=`http://127.0.0.1:${process.env.TEST_PORT||18766}`;
const evidence={kind:'browser_acceptance',started:new Date().toISOString(),engine:'Chromium',channel:process.env.BROWSER_CHANNEL||'bundled',scope:'隔离的模拟数据；AI 接口异常与成功均为桩接口，真实模型见 llm-acceptance.json。',cases:[]};
let server,browser;
before(async()=>{
  server=spawn(process.execPath,['scripts/serve.mjs'],{cwd:root,env:{...process.env,PORT:new URL(base).port},stdio:'pipe'});
  let ready=false;
  for(let i=0;i<60;i++){try{const r=await fetch(base);if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
  assert(ready,'本地测试服务器未启动');
  browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
  evidence.browserVersion=browser.version();
  await fs.mkdir(new URL('../evidence/screenshots/',import.meta.url),{recursive:true});
});
after(async()=>{
  if(browser)await browser.close();if(server)server.kill();
  evidence.expected=10;evidence.ended=new Date().toISOString();evidence.passed=evidence.cases.filter(x=>x.status==='passed').length;evidence.total=evidence.cases.length;evidence.status=evidence.passed===evidence.expected?'passed':'failed';
  await fs.writeFile(new URL('../evidence/browser-acceptance.json',import.meta.url),JSON.stringify(evidence,null,2)+'\n');
});
const state=page=>page.evaluate(()=>JSON.parse(localStorage.getItem('qiyun-hotel-v1')));
function scenario(name,run,options={}){
  test(name,{timeout:45000},async()=>{
    const context=await browser.newContext({viewport:{width:1360,height:950},timezoneId:'Asia/Singapore',...options});
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    try{await run(page,context);assert.deepEqual(errors,[],'页面出现未捕获异常');evidence.cases.push({name,status:'passed'});}
    catch(error){evidence.cases.push({name,status:'failed',error:error.message});throw error;}
    finally{await context.close();}
  });
}

scenario('脏房拦截 → 清扫 → 主管放行 → 入住 → 刷新持久化 → 导出',async page=>{
  await page.goto(base);await page.getByRole('button',{name:'预订与入住',exact:true}).click();
  await page.locator('[data-action="checkin"][data-id="B004"]').click();
  await page.locator('#identity-check').check();await page.getByRole('button',{name:'确认入住',exact:true}).click();
  await expect(page.locator('#toast')).toContainText('还不能入住');
  assert.equal((await state(page)).rooms.find(r=>r.id==='102').status,'dirty');
  await page.getByRole('button',{name:'关闭弹窗'}).click();
  await page.getByLabel('演示角色').selectOption('housekeeping');
  await page.getByRole('button',{name:'客房任务',exact:true}).click();
  await page.locator('[data-action="start-clean"][data-id="102"]').click();
  await page.locator('[data-action="finish-clean"][data-id="102"]').click();
  for(const name of ['linen','bathroom','belongings'])await page.locator(`[name="${name}"]`).check();
  await page.getByRole('button',{name:'提交主管复核',exact:true}).click();
  assert.equal((await state(page)).rooms.find(r=>r.id==='102').status,'inspection');
  await page.getByLabel('演示角色').selectOption('supervisor');
  await page.locator('[data-action="inspect"][data-id="102"]').click();
  await page.getByLabel('复核说明（退回时必填）').fill('自动化验收：清扫检查已完成');
  await page.getByRole('button',{name:'记录复核结果',exact:true}).click();
  await page.getByLabel('演示角色').selectOption('frontdesk');
  await page.getByRole('button',{name:'预订与入住',exact:true}).click();
  await page.locator('[data-action="checkin"][data-id="B004"]').click();await page.locator('#identity-check').check();
  await page.getByRole('button',{name:'确认入住',exact:true}).click();
  const saved=await state(page);assert.equal(saved.rooms.find(r=>r.id==='102').status,'occupied');assert.equal(saved.audit.length,4);
  await page.reload();await expect(page.locator('[data-action="room"][data-id="102"]')).toContainText('在住');
  assert.deepEqual(await state(page),saved);
  const promise=page.waitForEvent('download');await page.getByRole('button',{name:'导出业务与运行记录',exact:true}).click();
  const download=await promise;const exported=JSON.parse(await fs.readFile(await download.path(),'utf8'));assert.deepEqual(exported,saved);
  await page.screenshot({path:new URL('../evidence/screenshots/desktop.png',import.meta.url).pathname,fullPage:true});
});
scenario('前台不能替客房开始清扫',async page=>{
  await page.goto(base);await page.getByRole('button',{name:'客房任务',exact:true}).click();
  const before=await state(page);await page.locator('[data-action="start-clean"][data-id="102"]').click();
  await expect(page.locator('#toast')).toContainText('当前角色不能执行');assert.deepEqual(await state(page),before);
});
scenario('规则检索区分指定房间、预订核验和未知房间',async page=>{
  await page.goto(base);await page.getByRole('button',{name:'智能协同助手',exact:true}).click();
  for(const [q,expected] of [['102 房可以入住吗','102号房 · 大床房 · 待清扫'],['B004 现在可以入住吗','尚未确认人工身份核验'],['999 房是什么状态','没有满足查询条件']]){
    await page.locator('#question').fill(q);await page.getByRole('button',{name:'规则检索',exact:true}).click();
    await expect(page.locator('#answer')).toContainText(expected);await expect(page.locator('#answer')).toContainText('本次未调用模型');
  }
});
scenario('桩模型：成功、HTTP失败、空回答与错误引用都正确记录',async page=>{
  await page.goto(base);await page.getByRole('button',{name:'智能协同助手',exact:true}).click();
  await page.locator('#settings-open').click();await page.locator('#model-mode').selectOption('openai');
  await page.locator('[name="endpoint"]').fill('http://127.0.0.1:18767/v1/chat/completions');
  await page.locator('[name="model"]').fill('browser-test-stub');
  await page.getByRole('button',{name:'保存接口设置',exact:true}).click();
  const before=await state(page);
  for(const [content,http,expected] of [['前台须核对房态并确认身份。',200,'succeeded'],['',503,'failed'],['',200,'failed'],['依据 P99 立即入住',200,'failed']]){
    await page.unroute('http://127.0.0.1:18767/**');
    await page.route('http://127.0.0.1:18767/**',route=>route.fulfill({status:http,contentType:'application/json',body:JSON.stringify({choices:[{message:{content}}]})}));
    await page.locator('#question').fill('102 房现在可以入住吗？');await page.getByRole('button',{name:'AI 分析',exact:true}).click();
    await expect(page.getByRole('button',{name:'AI 分析',exact:true})).toBeEnabled();
    assert.equal((await state(page)).agentRuns[0].status,expected);
  }
  const after=await state(page);assert.deepEqual(after.rooms,before.rooms);assert.deepEqual(after.bookings,before.bookings);assert.deepEqual(after.audit,before.audit);
});
scenario('跨午夜自动更新日期并关闭旧表单，过期入住被阻止且记录不重置',async page=>{
  await page.clock.install({time:new Date('2026-12-10T23:59:50+08:00')});await page.goto(base);
  await page.getByRole('button',{name:'新增预订',exact:true}).click();const before=await state(page);
  await page.clock.fastForward(40000);
  await expect(page.locator('#today')).toContainText('12月11日');await expect(page.locator('#modal')).not.toBeVisible();
  assert.deepEqual(await state(page),before);
  await page.getByRole('button',{name:'预订与入住',exact:true}).click();await page.locator('[data-action="checkin"][data-id="B005"]').click();
  await page.locator('#identity-check').check();await page.getByRole('button',{name:'确认入住',exact:true}).click();
  await expect(page.locator('#toast')).toContainText('当前日期不在预订入住区间');assert.deepEqual(await state(page),before);
});
scenario('同一浏览器两个标签页同步已提交的房态',async(page,context)=>{
  await page.goto(base);const other=await context.newPage();await other.goto(base);
  await page.getByRole('button',{name:'预订与入住',exact:true}).click();await page.locator('[data-action="checkout"][data-id="101"]').click();
  await page.locator('#note-form [name="note"]').fill('自动化验收退房');await page.locator('#note-form button').click();
  await expect(other.locator('[data-action="room"][data-id="101"]')).toContainText('待清扫');
  assert.deepEqual(await state(other),await state(page));
});
scenario('手机宽度可查看房态与切换页面',async page=>{
  await page.goto(base);await expect(page.getByRole('heading',{name:'房态总览',exact:true})).toBeVisible();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'页面发生整体横向溢出');
  await page.getByRole('button',{name:'智能协同助手',exact:true}).click();await expect(page.locator('#question')).toBeVisible();
  await page.screenshot({path:new URL('../evidence/screenshots/mobile.png',import.meta.url).pathname,fullPage:true});
},{viewport:{width:390,height:844},isMobile:true,hasTouch:true});

scenario('接口保存不冒充连接成功，刷新可继续验证且失败后能重试',async page=>{
  await page.goto(base);await page.getByRole('button',{name:'智能协同助手',exact:true}).click();
  await page.locator('#settings-open').click();await page.locator('#model-mode').selectOption('openai');
  await page.locator('[name="endpoint"]').fill('http://127.0.0.1:18767/v1/chat/completions');
  await page.locator('[name="model"]').fill('status-test-stub');await page.locator('[name="apiKey"]').fill('test-only-not-a-real-key');
  await page.getByRole('button',{name:'保存接口设置',exact:true}).click();
  await expect(page.locator('.model-state')).toContainText('尚未验证');
  assert(!JSON.stringify(await page.evaluate(()=>({...localStorage}))).includes('test-only-not-a-real-key'));
  await page.reload();await page.getByRole('button',{name:'智能协同助手',exact:true}).click();
  await expect(page.locator('.model-state')).toContainText('尚未验证');
  let calls=0;
  await page.route('http://127.0.0.1:18767/**',route=>{calls++;assert.equal(route.request().headers().authorization,undefined);return route.fulfill({status:calls===1?503:200,contentType:'application/json',body:JSON.stringify({choices:[{message:{content:'请前台核验身份并确认房态。'}}]})});});
  await page.locator('#question').fill('102 房现在可以入住吗？');
  await page.getByRole('button',{name:'AI 分析',exact:true}).click();await expect(page.locator('.model-state')).toContainText('调用失败');
  await page.getByRole('button',{name:'AI 分析',exact:true}).click();await expect(page.locator('.model-state')).toContainText('最近调用成功');
  assert.equal(calls,2);assert.equal((await state(page)).agentRuns[0].status,'succeeded');
  await page.screenshot({path:new URL('../evidence/screenshots/model-status.png',import.meta.url).pathname,fullPage:true});
});

scenario('退房提醒跨日、交班导出、前台确认与清扫任务同步',async page=>{
  await page.clock.install({time:new Date('2026-12-25T23:59:50+08:00')});
  await page.goto(base);
  const panel=page.locator('.departures');
  await expect(panel.locator('.mini-row')).toHaveCount(2);
  await expect(page.locator('.room[data-id="101"]')).toContainText('今日应退');
  await page.clock.fastForward(40000);
  await expect(page.locator('.room[data-id="101"]')).toContainText('逾期未退');
  await expect(page.locator('.room[data-id="202"]')).toContainText('今日应退');
  await page.locator('[data-view="handover"]').click();
  await expect(panel.locator('.mini-row')).toHaveCount(3);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'交班页面横向溢出');
  const ready=page.waitForEvent('download');
  await page.locator('[data-action="export-handover"]').click();
  const report=await fs.readFile(await (await ready).path(),'utf8');
  assert.match(report,/101 房 · 逾期未退 · 计划离店 2026-12-25/);
  assert.match(report,/202 房 · 今日应退 · 计划离店 2026-12-26/);
  await page.clock.fastForward(5000);
  await expect(page.locator("#toast")).toHaveCSS("opacity","0");
  await page.screenshot({path:new URL('../evidence/screenshots/departures.png',import.meta.url).pathname,fullPage:true});
  await panel.getByRole('button',{name:'办理 101 房退房'}).click();
  await page.locator('#note-form [name="note"]').fill('离店已核实');
  await page.locator('#note-form button').click();
  await expect(panel).not.toContainText('101 房');
  await expect(page.locator('.handover-grid')).toContainText('101 · 待清扫');
  assert.equal((await state(page)).audit[0].action,'checkout');
},{viewport:{width:390,height:844},isMobile:true,hasTouch:true});

scenario('老师演示版按岗位展示退房按钮，前台可从提醒办理退房',async(page,context)=>{
  for(const role of ['housekeeping','supervisor','frontdesk']){
    const tab=role==='frontdesk'?page:await context.newPage();
    await tab.goto(base+'/classroom.html');
    await tab.locator('[name="account"]').fill(role);
    await tab.locator('[name="password"]').fill('QiyunDemo2026');
    await tab.locator('#staff-login button').click();
    await expect(tab.locator('.departures')).toContainText('今日应退');
    await expect(tab.locator('.departures button')).toHaveCount(role==='frontdesk'?2:0);
    if(tab!==page)await tab.close();
  }
  await page.getByRole('button',{name:'办理 101 房退房'}).click();
  await page.locator('#note-form [name="note"]').fill('演示退房');
  await page.locator('#note-form button').click();
  await expect(page.locator('.room[data-id="101"]')).toContainText('待清扫');
  await expect(page.locator('.departures .mini-row')).toHaveCount(1);
});
