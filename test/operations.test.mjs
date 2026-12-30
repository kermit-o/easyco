import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {api} from '../server/api.mjs';
import {database} from '../scripts/sqlite.mjs';
import Easyco from '../web/store.js';
import Ops from '../web/operations.js';

const {operationsReport}=Ops;
const now=+new Date(2026,11,30,10,0);
function fixture(){
  const store=Easyco.seed('Test',1,new Date(now));
  store.devices=['a','b'].map((id,i)=>({
    id,name:'Nevera '+id,location:'Planta '+i,
    trays:[{id:1,unit:520,stock:i?3:4},{id:2,unit:200,stock:i?0:4}]
  }));
  store.checkouts={};
  return store;
}

test('Confirmed pilot receipts only, grouped by immutable device and local calendar day',()=>{
  const store=fixture();
  const sale=(id,amount,at=now)=>({at,amount,items:[{qty:2}],payment:{mode:'local'},
    device:id?{id,name:'Previous name'}:undefined});
  store.sales.push(sale('a',500),sale('b',900),sale('a',200,now-86400000),
    sale(null,100),sale('b',9999,now+1000),sale('b',300,now-7*86400000));
  const today=operationsReport(store,{now});
  assert.equal(today.amount,1500);
  assert.equal(today.orders,3);
  assert.equal(today.units,6);
  assert.deepEqual(today.rows.map(d=>d.id),['b','a','general']);
  assert.equal(today.rows[1].name,'Nevera a');
  assert.equal(operationsReport(store,{now},7).amount,1700);
  assert.equal(operationsReport(store,{now},30).amount,2000);
});

test('Urgent alerts precede restocking, separate pending payments, carts and closed issues',()=>{
  const store=fixture();
  store.checkouts.a={session:{phase:'paused',cart:{1:2}}};
  store.checkouts.b={pending:{id:'payment'}};
  store.issues=[{id:1,device:'a',open:true,note:'Ayuda'},{id:2,device:'b',open:false}];
  const result=operationsReport(store,{now});
  assert.equal(result.active,2);
  assert.equal(result.rows[0].cart,500);
  assert.deepEqual(result.alerts.map(x=>x.type),['issue','payment','stock','stock']);
  assert.deepEqual(result.alerts.map(x=>x.level),[0,0,1,2]);
  assert.match(result.alerts[2].detail,/Sándwich/);
  assert.match(result.alerts[3].detail,/3 uds/);
  store.devices[1].paused=true;
  store.checkouts.b={};
  assert.deepEqual(operationsReport(store,{now}).alerts.map(a=>a.type),['issue']);
});

test('Only an active USB session expects a signal. Silence is distinct from a disconnect',()=>{
  const store=fixture();
  store.devices[0].usb={at:now-86400000};
  const signal=(link,at=now)=>operationsReport(store,{now:at,links:{a:link}}).rows[0].signal;
  assert.equal(signal(),'Sin sesión USB');
  const sensor={source:'usb',armedAt:now};
  store.checkouts.a={session:{phase:'shopping',cart:{},sensor}};
  assert.equal(signal(),'Esperando señal');
  const link={status:'open',seen:now};
  assert.equal(signal(link,now+34999),'Puerto abierto');
  assert.equal(signal(link,now+35000),'Sin señal');
  assert.equal(signal({status:'disconnected',seen:now}),'USB desconectado');
  assert.equal(signal({status:'interrupted',seen:now}),'Lectura interrumpida');
  sensor.closed=true;
  assert.equal(signal(link,now+36000),'Pesaje cerrado');
  sensor.source='demo';
  assert.equal(signal({status:'disconnected',seen:now}),'Simulación');
});

test('Presence requires owner and active run, preserves checkout versions and survives reconnect races',async t=>{
  const DB=database();
  t.after(()=>DB.close());
  const origin='https://easyco.test';
  async function send(path,body,user='owner'){
    const headers={'content-type':'application/json',origin,'oai-authenticated-user-id':user};
    const req=new Request(origin+'/api/'+path,{method:body?'POST':'GET',headers,body:JSON.stringify(body)});
    const r=await api(req,{DB});
    return {status:r.status,...await r.json()};
  }
  const hotel=(await send('open',{})).hotels[0].id;
  const code=(await send('open',{},'operator')).me.id;
  await send('manage',{action:'grant',code});
  await send('open',{},'other');
  const act=(action,version,data)=>send('command',{hotel,version,data,action,requestId:crypto.randomUUID()});
  const device=(await act('device',0,{name:'Bar',location:'Hall',trays:[{id:1,unit:520,stock:5}]})).state.devices[0].id;
  await act('start',1,{device});
  const run=(await act('arm',2,{device,source:'usb'})).state.session.sensor.run;
  const first=crypto.randomUUID(),second=crypto.randomUUID();
  const report=(event,connection=first,extra={},user)=>send('usb',{hotel,device,run,connection,event,...extra},user);
  const poll=user=>send('state?hotel='+hotel+'&ops=1&version=3',undefined,user);
  assert.equal((await report('open',first,{},'operator')).status,403);
  assert.equal((await report('open',first,{run:'other'})).status,409);
  assert.equal((await report('open')).status,200);
  assert.equal((await report('beat')).status,200);
  assert.equal((await poll('other')).status,403);
  const snapshot=await poll('operator');
  assert.ok(snapshot.unchanged);
  assert.equal(snapshot.monitor.links[device].status,'open');
  assert.ok(!JSON.stringify(snapshot).includes(first));
  assert.equal((await report('open',second)).status,200);
  assert.equal((await report('disconnected')).status,409);
  assert.equal((await poll()).monitor.links[device].status,'open');
  assert.equal((await report('disconnected',second)).status,200);
  assert.equal((await report('beat',second)).status,409);
  assert.equal((await poll()).monitor.links[device].status,'disconnected');
  assert.equal((await act('weigh',3,{device,run,seq:1,grams:{1:2600}})).status,200);
  await act('cancel',4,{device});
  assert.equal((await report('open')).status,409);
  const end=await poll();
  assert.deepEqual(end.monitor.links,{});
  assert.equal(end.version,5);
  assert.equal(end.payments.length,2);
  assert.equal(end.sales.length,0);
});

test('Browser USB bridge reports only an explicit disconnect as disconnected',async()=>{
  for(const disconnected of [true,false]){
    const messages=[];
    const port=new EventTarget();
    let tick,cleared=false;
    const context={crypto,port,request:async(path,body)=>{messages.push({path,...body});},
      setInterval(fn,ms){if(ms===10000) tick=fn;return ms;},
      clearInterval(){cleared=true;}};
    const stop=runInNewContext(readFileSync('web/sensors.js','utf8')+
      "\nmonitorPort(port,'hotel','device','run')",context);
    await new Promise(resolve=>setImmediate(resolve));
    tick();
    if(disconnected) port.dispatchEvent(new Event('disconnect'));
    await stop();
    assert.ok(cleared);
    assert.deepEqual(messages.map(x=>x.event),['open','beat',disconnected?'disconnected':'interrupted']);
    assert.equal(new Set(messages.map(x=>x.connection)).size,1);
  }
});
