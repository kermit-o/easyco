import './build.mjs';
import {database} from './sqlite.mjs';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';

const worker = (await import('../dist/server/index.js')).default;
mkdirSync('.local',{recursive:true});
const DB=database('.local/easyco.sqlite');
const i=process.argv.indexOf('--port');
const port=Number(i<0 ? process.env.PORT || 8080 : process.argv[i+1]);
const user=process.env.EASYCO_DEMO_USER || 'local-admin';

createServer(async(req,res)=>{
  try {
    const headers=new Headers(req.headers);
    // Local identities are process settings, never browser-supplied headers.
    headers.set('oai-authenticated-user-id',user);
    const method=req.method;
    const init={method,headers};
    if (!['GET','HEAD'].includes(method)) Object.assign(init,{body:req,duplex:'half'});
    const response=await worker.fetch(new Request('http://'+req.headers.host+req.url,init),{DB,STRIPE_TEST_SECRET_KEY:process.env.STRIPE_TEST_SECRET_KEY});
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500).end();
  }
}).listen(port,'127.0.0.1',()=>console.log('Easyco local http://127.0.0.1:'+port));
