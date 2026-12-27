// Local contract test. Runs the real DSL with Graphon behind a test HTTP server.
// Does not connect to Dify Cloud or require a production credential.
import http from 'node:http';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {chromium,expect} from 'playwright/test';

const credential='workflow-test-only';
let received=0;
const api=http.createServer(async(req,res)=>{
  assert.equal(req.url,'/v1/workflows/run');
  assert.equal(req.headers.authorization,'Bearer '+credential);
  let body='';
  for await(const chunk of req)body+=chunk;
  assert(!/示例住客|模拟预订|空调检修/.test(body));
  const {inputs,response_mode}=JSON.parse(body);
  assert.equal(response_mode,'blocking');
  assert.deepEqual(Object.keys(inputs).sort(),['advice','facts','sources','urgent']);
  const run=spawnSync('.venv/dify/bin/python',['workflow/dify_runner.py'],{
    input:JSON.stringify(inputs),encoding:'utf8',timeout:45000
  });
  assert.equal(run.status,0,run.stderr);
  const {card,nodes}=JSON.parse(run.stdout);
  assert.equal(nodes.length,3);
  received++;
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({data:{status:'succeeded',outputs:{card}}}));
});
api.listen(0,'127.0.0.1');
await once(api,'listening');
const port=Number(process.env.TEST_PORT||19776);
const server=spawn(process.execPath,['scripts/serve.mjs'],{env:{
  ...process.env,PORT:String(port),DIFY_BASE_URL:'http://127.0.0.1:'+api.address().port+'/v1',
  DIFY_WORKFLOW_KEY:credential
}});
let browser;
try{
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Server unavailable')})]);
  browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome'});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.goto('http://127.0.0.1:'+port+'/#handover');
  await page.getByText('使用 Dify API 制卡',{exact:true}).click();
  const ready=page.waitForResponse(r=>r.url().endsWith('/api/shift/dify'),{timeout:165000});
  await page.locator('[data-action="run-dify"]').click();
  const response=await ready;
  const result=await response.json();
  assert.equal(response.status(),200,JSON.stringify(result));
  assert.equal(received,1);
  assert.equal(result.output.engine,'Dify API');
  assert.equal(result.calls.length,2);
  assert(!JSON.stringify(result).includes(credential));
  await expect(page.locator('.shift-text')).toContainText('今日应退  101、205');
  await expect(page.locator('.shift-panel')).toContainText('Dify API · 工作流已完成');
  console.log('通过：本机 HTTP 契约、双岗位 Qwen 调用、Graphon 执行与网页展示。未访问 Dify Cloud。');
}finally{
  server.kill();
  api.close();
  await browser?.close();
}
