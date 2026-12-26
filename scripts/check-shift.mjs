import {chromium,expect} from 'playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const url=process.argv[2]||'http://127.0.0.1:8766/';
const local=new URL(url).hostname==='127.0.0.1';
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome'});
try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url+'#handover');
  const action=name=>page.locator('[data-action="'+name+'"]');
  await expect(page.locator('.shift-panel')).toBeVisible({timeout:10000});
  const card=page.locator('.shift-text');
  for(const [index,line] of ['今日应退  101、205','待清扫  101、102、204','逾期未退  205'].entries()){
    await action('shift-example').nth(index).click();
    await expect(card).toContainText(line,{useInnerText:false});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  console.log('三份回放与手机宽度通过');
  if(local){
    const before=await page.evaluate(()=>localStorage.getItem('qiyun-hotel-v1'));
    const ready=page.waitForResponse(r=>r.url().endsWith('/api/shift'),{timeout:165000});
    await action('run-shift').click();
    const response=await ready;
    assert(!/示例住客|模拟预订|空调检修/.test(response.request().postData()));
    const data=await response.json();
    assert.equal(response.status(),200,JSON.stringify(data));
    assert.equal(data.calls.length,2);
    await expect(card).toContainText('今日应退  101、205');
    assert.equal(await page.evaluate(()=>localStorage.getItem('qiyun-hotel-v1')),before);
    const saved=page.waitForEvent('download');
    await action('download-shift').click();
    assert.equal(await fs.readFile(await (await saved).path(),'utf8'),data.output.card);
    await page.getByRole('button',{name:'办理 101 房退房'}).click();
    await page.locator('#note-form textarea').fill('测试离店');
    await page.locator('#note-form button').click();
    await expect(card).toHaveCount(0);
    await expect(page.locator('.shift-panel')).toContainText('重新生成');
    console.log('真实模型生成、隐私过滤、只读、下载与过期卡清除通过');
  }else await expect(action('run-shift')).toHaveCount(0);
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
