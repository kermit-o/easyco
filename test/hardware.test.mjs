import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {runInNewContext} from 'node:vm';
import Easyco from '../web/store.js';
import Ops from '../web/operations.js';
import Payments from '../server/payments.mjs';
import {api} from '../server/api.mjs';
import {database} from '../scripts/sqlite.mjs';

const device='11111111-2222-3333-4444-555555555555';
const tray={id:1,stock:3,unit:520};
const fridge={name:'Bench',location:'Lobby',trays:[tray]};
function fixture() {
  const store={products:Easyco.initialProducts(1),devices:[{...structuredClone(fridge),id:device}],sales:[],issues:[]};
  const act=(action,data)=>Easyco.apply(store,action,data);
  act('start',{device});
  const arm=()=>act('arm',{source:'usb',guarded:true});
  assert.throws(arm,/reserva/);
  store.session.payment={mode:'local',reference:'demo_hold'};
  arm();
  const sensor=store.session.sensor;
  const frame=(overrides={})=>({device,protocol:'easyco-1',channel:sensor.run,run:sensor.run,seq:sensor.seq+1,
    door:'closed',locked:true,reader:'ready',grams:{1:1560},...overrides});
  const send=overrides=>act('weigh',frame(overrides));
  return {store,sensor,act,send,frame};
}
const opened={door:'open',locked:false},taken={grams:{1:1040}};
test('Guarded reader requires baseline, opening, closure and independent latch feedback',()=>{
  const {act,send,sensor,store}=fixture();
  send(opened);
  assert.match(sensor.warning,/pestillo/);
  send();
  assert.equal(sensor.guard.stage,'ready');
  send(taken);
  assert.match(sensor.warning,/sin apertura/);
  assert.deepEqual(store.session.cart,{});
  send({...opened,...taken});
  assert.equal(store.session.cart[1],1);
  send({...taken,locked:false});
  assert.equal(sensor.guard.stage,'closing');
  assert.throws(()=>act('seal',{run:sensor.run}));
  assert.throws(()=>act('review'));
  assert.throws(()=>act('pay'));
  send(taken);
  assert.equal(sensor.closed,true);
  assert.equal(store.sales.length,0);
  assert.throws(()=>send(opened));
  act('review');
  const first=sensor.run;
  sensor.armedAt=1;
  act('back');
  assert.notEqual(sensor.run,first);
  assert.ok(sensor.armedAt>1);
  assert.throws(()=>send({channel:first}));
  send(taken);
  assert.throws(()=>act('review'));
  send({...opened,...taken});
  send(taken);
  act('review');
  act('pay');
  assert.equal(store.sales[0].amount,250);
  assert.equal(store.devices[0].trays[0].stock,2);
});
test('A guarded frame cannot be reused as a weight-only reading',()=>{
  const {sensor,send}=fixture();
  delete sensor.guard;
  assert.throws(()=>send(),/Controlador con puerta/);
  assert.equal(sensor.seq,0);
  send({protocol:undefined});
  assert.equal(sensor.seq,1);
});
test('Stale or foreign inputs, conflicting contacts, reader loss and bad weight cannot finalize',()=>{
  const {send,sensor,store}=fixture();
  for(const bad of [{device:'wrong'},{channel:'old'},{protocol:undefined},{reader:'approved'},{locked:1},{door:'ajar'}])
    assert.throws(()=>send(bad));
  send();
  assert.throws(()=>send({seq:1}));
  send({...opened,...taken});
  for(const bad of [{reader:'offline'},{door:'open'},{grams:{1:710}}]) {
    send(bad);
    assert.ok(sensor.warning && !sensor.closed);
    assert.deepEqual(store.session.cart,{1:1});
  }
  send(taken);
  assert.ok(sensor.closed);
});
test('Operations reports a missing latch and stale samples independently of the USB heartbeat',()=>{
  const {send,sensor,store}=fixture();
  send();send(opened);send({...taken,locked:false});
  store.checkouts={[device]:{session:store.session}};
  const now=sensor.at+16000;
  const report=Ops.operationsReport(store,{now,links:{[device]:{status:'open',seen:now}}});
  assert.ok(report.alerts.some(a=>a.title==='Puerta sin bloquear'));
  assert.ok(report.alerts.some(a=>a.title==='Controlador sin lecturas'));
});
test('A guarded terminal can only be armed by its owner and charged explicitly by its customer',async t=>{
  const DB=database();
  t.after(()=>DB.close());
  const origin='https://easyco.test',key=crypto.randomUUID();
  const request=async(user,path,body)=>{
    const res=await api(new Request(origin+'/api/'+path,{method:'POST',
      headers:{'oai-authenticated-user-id':user,origin,'content-type':'application/json'},body:JSON.stringify(body)}),{DB});
    return {status:res.status,...await res.json()};
  };
  const hotel=(await request('owner','open',{})).hotels[0].id;
  const code=(await request('operator','open',{})).me.id;
  await request('owner','manage',{action:'grant',code});
  const id=(await request('owner','command',{action:'device',data:fridge,hotel,version:0,
    requestId:crypto.randomUUID()})).state.devices[0].id;
  const act=(action,version,data={},user='owner',path='command')=>request(user,path,
    {hotel,device:id,key,action,version,data,requestId:crypto.randomUUID()});
  const terminal=(action,version,data)=>act(action,version,data,'operator','terminal');
  const guard={source:'usb',guarded:true};
  const denied=await terminal('start',1,{profile:'declined'});
  assert.equal(denied.session,null);
  assert.equal((await act('arm',2,guard)).status,422);
  await terminal('start',2);
  assert.equal((await act('arm',3,guard,'operator')).status,403);
  const run=(await act('arm',3,guard)).state.session.sensor.run;
  const weigh=(version,extra={})=>act('weigh',version,{device:id,seq:version,run,channel:run,protocol:'easyco-1',
    grams:{1:1560},door:'closed',locked:true,reader:'ready',...extra});
  await weigh(4);
  await weigh(5,{...opened,...taken});
  assert.equal((await terminal('review',6)).status,422);
  const closed=await weigh(6,taken);
  assert.ok(closed.state.session.sensor.closed);
  assert.equal(closed.payment,null);
  await terminal('review',7);
  assert.equal((await act('pay',8)).status,409);
  const paid=await terminal('pay',8);
  assert.equal(paid.receipt.amount,250);
  assert.equal((await terminal('pay',8)).status,409);
});
test('Provider boundary rejects unregistered modes and mismatched amounts or references',async()=>{
  const job={mode:'mock_test',id:'job',action:'pay',device,amount:250,profile:'approved',reference:'ref'};
  await assert.rejects(Payments.execute(job));
  const result={mode:job.mode,outcome:'captured',reference:'ref',held:3000,captured:250,released:2750};
  const r=await Payments.runAdapter(input=>{
    assert.equal(input.operation,'capture');
    assert.equal(input.currency,'eur');
    assert.equal(input.device,device);
    assert.ok(!('key' in input));
    return result;
  },{...job,key:'tab-key'});
  assert.equal(r.captured,250);
  for(const bad of [{reference:'unknown'},{captured:275},{held:900},{released:900},{outcome:'authorized'}])
    await assert.rejects(Payments.runAdapter(()=>({...result,...bad}),job));
});
test('Firmware on host filters noise, then transmits stable frames through the browser USB bridge',async t=>{
  if(spawnSync('g++',['--version']).status!==0) return t.skip('No C++ compiler');
  const dir=mkdtempSync(join(tmpdir(),'easyco-bench-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const bin=join(dir,'controller');
  execFileSync('g++',['-std=c++17','-Wall','-Wextra','-Werror','test/controller.cpp','-o',bin]);
  const output=execFileSync(bin,{encoding:'utf8'});
  const messages=output.trim().split('\n').map(l=>JSON.parse(l));
  assert.deepEqual(messages.map(x=>x.seq),[8,9,10,11,12]);
  const {store,sensor,act}=fixture();
  sensor.run=messages[0].channel;
  sensor.seq=7;
  const commands=[],writes=[];
  const port=Object.assign(new EventTarget(),{
    open:async()=>{},close:async()=>{},
    writable:new WritableStream({write(chunk){writes.push(new TextDecoder().decode(chunk));}}),
    readable:new ReadableStream({start(controller){
      controller.enqueue(new TextEncoder().encode(output.slice(0,55)));
      controller.enqueue(new TextEncoder().encode(output.slice(55)));
      controller.close();
    }})
  });
  const context={navigator:{serial:{requestPort:async()=>port}},store,Easyco,crypto,TextEncoder,TextDecoder,
    selected:()=>({id:'hotel'}),page:'sensors',version:3,directory:true,waiting:false,modal:{open:false},
    setInterval(){},clearInterval(){},setTimeout,clearTimeout,render(){},request:async()=>{},
    notify:message=>assert.fail(message),commit:async(action,data)=>{commands.push(action);act(action,data);return true;}};
  await runInNewContext(readFileSync('web/sensors.js','utf8')+'\nconnectScale(true)',context);
  assert.deepEqual(writes,['EASYCO/1 '+device+' '+sensor.run+' 7\n']);
  assert.deepEqual(commands,Array(5).fill('weigh'));
  assert.ok(sensor.closed && store.session.phase==='shopping');
  assert.equal(store.session.cart[1],1);
  assert.equal(store.sales.length,0);
});
