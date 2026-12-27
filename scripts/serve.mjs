import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {assertInvariants} from '../dist/core/domain.mjs';

const project=fileURLToPath(new URL('../',import.meta.url));
const root=path.join(project,'dist'),port=Number(process.env.PORT||8766);
const mime={'.html':'text/html;charset=utf-8','.css':'text/css;charset=utf-8','.mjs':'text/javascript;charset=utf-8','.json':'application/json;charset=utf-8','.txt':'text/plain;charset=utf-8'};
const run=promisify(execFile);
let running=false;

async function shift(req,res,useDify){
  res.setHeader('Content-Type',mime['.json']);
  res.setHeader('Cache-Control','no-store');
  function error(code,message){res.writeHead(code);res.end(JSON.stringify({error:message}));}
  const host=req.headers.host;
  if(!['127.0.0.1:'+port,'localhost:'+port].includes(host)||req.headers.origin!=='http://'+host)
    return error(403,'仅支持本机同源请求');
  if(req.method!=='POST'||req.headers['content-type']!=='application/json')
    return error(400,'请通过交班记录页面生成');
  if(useDify&&!process.env.DIFY_WORKFLOW_KEY?.trim())
    return error(503,'本机服务尚未配置 DIFY_WORKFLOW_KEY。请使用本地生成，或配置密钥后重启服务。');
  if(running)return error(409,'已有交班卡正在生成，请稍后重试');
  let dir;
  running=true;
  try{
    let size=0;
    const chunks=[];
    for await(const chunk of req){
      size+=chunk.length;
      if(size>512000)return error(413,'房态数据超过上限');
      chunks.push(chunk);
    }
    let state;
    try{
      state=JSON.parse(Buffer.concat(chunks).toString());
      assertInvariants(state);
      if(!state.rooms.every(r=>/^\d{3}$/.test(r.id)))throw Error();
    }catch{return error(400,'房态校验失败，请核对数据');}
    dir=await fs.mkdtemp(path.join(os.tmpdir(),'hotel-shift-'));
    const source=path.join(dir,'state.json'),report=path.join(dir,'report.json');
    await fs.writeFile(source,JSON.stringify(state),{mode:0o600});
    await run(path.join(project,'.venv/bin/python'),['workflow/run.py',source,'--report',report],{
      cwd:project,timeout:150000,env:{...process.env,DIFY_WORKFLOW_KEY:useDify?process.env.DIFY_WORKFLOW_KEY:''}
    });
    res.end(await fs.readFile(report));
  }catch{
    error(503,useDify?'请检查 Dify 工作流、密钥和本地模型服务。':'本机交班助手不可用。请检查 Python 环境与 8768 端口的 Qwen 服务。');
  }finally{
    running=false;
    if(dir)await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});
  }
}

http.createServer(async(req,res)=>{
  try{
    const u=new URL(req.url,'http://localhost');
    if(['/api/shift','/api/shift/dify'].includes(u.pathname))return await shift(req,res,u.pathname==='/api/shift/dify');
    const file=path.resolve(root,'.'+decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));
    if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
    const bytes=await fs.readFile(file);
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
    res.end(bytes);
  }catch{res.writeHead(404);res.end('Not found');}
}).listen(port,'127.0.0.1',()=>console.log('Local: http://127.0.0.1:'+port));
