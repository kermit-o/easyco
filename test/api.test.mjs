import test from 'node:test';
import assert from 'node:assert/strict';
import {api} from '../server/api.mjs';
import {database} from '../scripts/sqlite.mjs';

const origin='https://easyco.test';

function client(db, user='admin') {
  async function send(path, body, from=origin) {
    const headers={'content-type':'application/json',origin:from};
    if(user) headers['oai-authenticated-user-id']=user;
    const req=new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',headers,body:JSON.stringify(body)
    });
    const res=await api(req,{DB:db});
    return {status:res.status,...await res.json()};
  }
  return {
    send,
    open:()=>send('open',{}),
    manage:(action,fields)=>send('manage',{action,...fields}),
    read:(id,version='')=>send('state?hotel='+id+'&version='+version),
    act:(hotel,action,version,data={},requestId=crypto.randomUUID())=>
      send('command',{hotel,action,version,data,requestId})
  };
}
async function setup(t) {
  const db=database();
  t.after(()=>db.close());
  const admin=client(db);
  const {me,hotels}=await admin.open();
  return {db,admin,me,hotels,id:hotels[0].id,op:client(db,'operator')};
}

test('No anonymous access or cross-origin mutations',async t=>{
  const {db,admin}=await setup(t);
  assert.equal((await client(db,null).open()).status,401);
  assert.equal((await admin.send('manage',{action:'rename',name:'X'},'https://else.test')).status,403);
});

test('Stable personal company and private hotel directory',async t=>{
  const {admin,op,hotels,id}=await setup(t);
  assert.deepEqual((await admin.open()).hotels,hotels);
  assert.equal((await op.open()).hotels.length,2);
  assert.equal((await op.read(id)).status,403);
  assert.equal((await op.act(id,'start',0)).status,403);
});

test('Operators can sell but not edit the owner catalog, revocation blocks reads and writes',async t=>{
  const {admin,op,id}=await setup(t);
  const code=(await op.open()).me.id;
  assert.equal((await admin.manage('grant',{code})).members.length,1);
  assert.equal((await op.open()).hotels.length,4);
  assert.equal((await op.act(id,'save',0)).status,403);
  assert.equal((await op.act(id,'start',0)).status,200);
  assert.equal((await admin.read(id)).state.session.phase,'shopping');
  await admin.manage('revoke',{code});
  assert.equal((await op.read(id)).status,403);
  assert.equal((await op.act(id,'take',1,{id:1})).status,403);
});

test('A repeated sensor event cannot increment quantity twice even with a newer version',async t=>{
  const {admin,id}=await setup(t);
  await admin.act(id,'start',0);
  const sensor=()=>({id:1});
  await admin.act(id,'take',1,sensor(),'event-0001');
  assert.equal((await admin.act(id,'take',2,sensor(),'event-0001')).status,409);
  const r=await admin.read(id);
  assert.equal(r.state.session.cart[1],1);
  assert.equal(r.activity.length,2);
  assert.equal((await admin.read(id,2)).unchanged,true);
});

test('Concurrent payment commands result in one receipt and one stock change',async t=>{
  const {admin,id}=await setup(t);
  await admin.act(id,'start',0);
  await admin.act(id,'take',1,{id:1,price:1});
  await admin.act(id,'review',2);
  const results=await Promise.all([admin.act(id,'pay',3,{amount:1}),admin.act(id,'pay',3)]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const r=await admin.read(id);
  assert.equal(r.state.products[0].stock,21);
  assert.equal(r.sales.length,1);
  assert.equal(r.sales[0].amount,250);
  assert.equal(r.sales[0].id,10001);
  assert.equal(r.version,4);
  assert.equal(r.activity.filter(e=>e.action==='pay').length,1);
});

test('Empty hotel, independent catalogue and no duplicate names',async t=>{
  const {admin,id}=await setup(t);
  const {selected}=await admin.manage('addHotel',{name:'Hotel nuevo'});
  assert.equal((await admin.manage('addHotel',{name:'Hotel nuevo'})).status,409);
  assert.deepEqual((await admin.read(selected)).state.products,[]);
  const product={name:'Zumo',price:300,size:'250 ml',stock:10,category:'Bebidas'};
  assert.equal((await admin.act(selected,'save',0,product)).status,200);
  assert.equal((await admin.read(selected)).state.products[0].name,'Zumo');
  assert.equal((await admin.read(id)).version,0);
});

test('An incident blocks payments across devices, then a different member can reopen it',async t=>{
  const {admin,op,id}=await setup(t);
  await admin.manage('grant',{code:(await op.open()).me.id});
  await op.act(id,'start',0);
  await op.act(id,'take',1,{id:2});
  await op.act(id,'review',2);
  await op.act(id,'issue',3,{note:'No es el producto seleccionado.'});
  assert.equal((await admin.act(id,'pay',4)).status,422);
  assert.equal((await admin.act(id,'resolve',4,{id:1})).status,200);
  const state=await op.read(id);
  assert.equal(state.state.session.phase,'shopping');
  assert.equal(state.sales.length,0);
});

test('A failure writing the event rolls back the state change',async t=>{
  const {admin,db,id}=await setup(t);
  const batch=db.batch;
  db.batch=statements=>batch([...statements,
    db.prepare('INSERT INTO accounts VALUES (NULL,NULL,NULL,NULL)').bind()]);
  assert.equal((await admin.act(id,'start',0)).status,500);
  db.batch=batch;
  const r=await admin.read(id);
  assert.equal(r.version,0);
  assert.equal(r.state.session,null);
  assert.deepEqual(r.activity,[]);
});

function terminal(client,hotel,key=crypto.randomUUID()) {
  return (action='open',version=0,data={},requestId=crypto.randomUUID()) =>
    client.send('terminal',{hotel,key,action,version,data,requestId});
}

test('Terminal provisions the first demo for a new identity and returns no admin data',async t=>{
  const {op}=await setup(t);
  const view=await terminal(op)();
  assert.equal(view.status,200);
  assert.equal(view.products[0].price,250);
  assert.equal(view.hotel,(await op.open()).hotels[0].id);
  for(const field of ['issues','activity','owner','sales','members','me']) assert.ok(!(field in view));
  const device=terminal(op,view.hotel);
  assert.equal((await device('save')).status,403);
  assert.equal((await device('resolve')).status,403);
});

test('A different terminal cannot read or manipulate an occupied basket',async t=>{
  const {admin,id,op}=await setup(t);
  const left=terminal(admin,id),right=terminal(admin,id);
  await left('start');
  await left('take',1,{id:1});
  const other=await right();
  assert.equal(other.busy,true);
  assert.equal(other.session,undefined);
  assert.equal((await right('cancel',2)).status,409);
  assert.deepEqual((await left()).session.cart,{1:1});
  assert.equal((await terminal(op,id)()).status,403);
  const staff=(await admin.read(id)).state.session;
  assert.equal(staff.terminal,true);
  assert.equal(staff.actor,undefined);
  assert.equal((await admin.act(id,'take',2,{id:3})).status,409);
});

test('Cashier can reopen a dispute but cannot capture a guest payment',async t=>{
  const {admin,id}=await setup(t);
  const device=terminal(admin,id);
  await device('start');
  await device('take',1,{id:2});
  await device('review',2);
  assert.equal((await admin.act(id,'pay',3)).status,409);
  const paused=await device('issue',3,{note:'Cantidad incorrecta'});
  assert.equal(paused.session.phase,'paused');
  assert.equal((await device('pay',4)).status,422);
  assert.equal((await admin.act(id,'resolve',4,{id:1})).status,200);
  assert.equal((await device()).session.phase,'shopping');
  await device('return',5,{id:2});
  await device('take',6,{id:1});
  await device('review',7);
  const paid=await device('pay',8);
  assert.equal(paid.receipt.amount,250);
  assert.equal(paid.session,null);
  assert.equal((await admin.read(id)).sales[0].id,paid.receipt.id);
});

test('Lost response recovery is tab-specific and never repeats a sale',async t=>{
  const {admin,id}=await setup(t);
  const device=terminal(admin,id),requestId=crypto.randomUUID();
  await device('start');
  await device('take',1,{id:3});
  await device('review',2);
  await device('pay',3,{},requestId);
  assert.equal((await device('recover',0,{},requestId)).receipt.amount,390);
  assert.equal((await terminal(admin,id)('recover',0,{},requestId)).receipt,null);
  assert.equal((await device('pay',3,{},requestId)).status,409);
  assert.equal((await admin.read(id)).sales.length,1);
  assert.equal((await device()).receipt,null);
});

test('Expired sessions are released without a sale and cannot be revived by payment',async t=>{
  const {admin,id}=await setup(t);
  const device=terminal(admin,id);
  await device('start');
  await device('take',1,{id:1});
  const review=await device('review',2);
  t.mock.method(Date,'now',()=>review.session.until+1);
  assert.equal((await device('pay',3)).status,409);
  const idle=await terminal(admin,id)();
  assert.equal(idle.session,null);
  assert.equal(idle.products[0].stock,22);
  assert.deepEqual((await admin.read(id)).sales,[]);
  assert.equal((await device('start',4)).status,200);
});

test('Extending an active session keeps the basket and restores the time limit',async t=>{
  const {admin,id}=await setup(t);
  const device=terminal(admin,id);
  await device('start');
  const first=await device('take',1,{id:1});
  t.mock.method(Date,'now',()=>first.session.until-20000);
  const next=await device('extend',2);
  assert.equal(next.session.until,Date.now()+180000);
  assert.deepEqual(next.session.cart,first.session.cart);
  assert.equal((await device('cancel',3)).session,null);
});

test('Automatic basket uses absolute measurements, tracks returns and never confirms a guest payment',async t=>{
  const {admin,id,op}=await setup(t);
  const terminal=(action,version,data={})=>admin.send('terminal',{
    hotel:id,key:tab,action,version,data,requestId:crypto.randomUUID()
  });
  const tab=crypto.randomUUID();
  const code=(await op.open()).me.id;
  await admin.manage('grant',{code});
  const started=await terminal('start',0);
  assert.equal((await terminal('arm',1,{source:'demo'})).status,403);
  assert.equal((await op.act(id,'arm',1,{source:'demo'})).status,403);
  const active=await admin.act(id,'arm',1,{source:'demo'});
  const run=active.state.session.sensor.run;
  const grams={1:11440,2:1600,3:4900,4:270,5:3975,6:450,7:4200,8:110,9:1750};
  const frame=(v,seq,weights={})=>admin.act(id,'weigh',v,{run,seq,grams:{...grams,...weights}});
  assert.equal((await frame(2,1)).state.session.sensor.ready,true);
  assert.equal((await terminal('take',3,{id:1})).status,422);
  assert.equal((await op.act(id,'weigh',3,{run,seq:2,grams})).status,403);
  assert.deepEqual((await frame(3,2,{1:10400})).state.session.cart,{1:2});
  assert.equal((await frame(4,2)).status,422);
  assert.equal((await frame(4,1)).status,422);
  assert.deepEqual((await frame(4,3,{1:10400})).state.session.cart,{1:2});
  const read=await frame(5,4,{1:10918,2:1400});
  assert.deepEqual(read.state.session.cart,{1:1,2:1});
  assert.equal(read.state.products[0].stock,22);
  const guest=await terminal('open',6);
  assert.equal(guest.session.until,started.session.until);
  assert.deepEqual(guest.session.cart,{1:1,2:1});
  assert.ok(!JSON.stringify(guest).includes(run));
  assert.equal((await admin.act(id,'review',6)).status,409);
  assert.equal((await terminal('review',6)).status,200);
  assert.equal((await frame(7,5)).status,422);
  assert.equal((await admin.act(id,'pay',7)).status,409);
  const paid=await terminal('pay',7);
  assert.equal(paid.receipt.amount,900);
  assert.equal(paid.receipt.payment.released,2100);
  assert.equal((await admin.read(id)).state.products[0].stock,21);
  assert.equal((await frame(8,6)).status,422);
  await admin.act(id,'start',8);
  await admin.act(id,'arm',9,{source:'demo'});
  assert.equal((await frame(10,7)).status,422);
});

test('USB requires configured channels, baseline, complete frames, valid stock and fresh sealing',async t=>{
  const {admin,id}=await setup(t);
  const product=(await admin.read(id)).state.products[0];
  const act=(action,v,data)=>admin.act(id,action,v,data);
  assert.equal((await act('save',0,{...product,grams:0.1})).status,422);
  await act('save',0,{...product,grams:500});
  await act('start',1);
  const run=(await act('arm',2,{source:'usb'})).state.session.sensor.run;
  const weigh=(v,seq,g)=>act('weigh',v,{run,seq,grams:{1:g}});
  for(const grams of [{},{1:500,2:0},{1:-1},{1:'11000'},{1:2.5}]) {
    assert.equal((await act('weigh',3,{run,seq:1,grams})).status,422);
  }
  assert.ok((await weigh(3,1,10500)).state.session.sensor.warning);
  assert.equal((await weigh(4,2,11000)).state.session.sensor.ready,true);
  assert.deepEqual((await weigh(5,3,10500)).state.session.cart,{1:1});
  for(const [i,grams] of [10250,11500,0].entries()){
    const reading=await weigh(6+i,4+i,grams);
    assert.ok(reading.state.session.sensor.warning);
    assert.deepEqual(reading.state.session.cart,{1:1});
    assert.equal((await act('seal',7+i,{run})).status,422);
    assert.equal((await act('review',7+i)).status,422);
  }
  await weigh(9,7,10000);
  assert.equal((await act('review',10)).status,422);
  assert.equal((await act('seal',10,{run})).status,200);
  assert.equal((await weigh(11,8,10500)).status,422);
  assert.equal((await act('review',11)).status,200);
  await act('back',12);
  assert.equal((await act('seal',13,{run})).status,422);
  assert.equal((await act('review',13)).status,422);
  assert.equal((await act('cancel',13)).status,200);
  assert.equal((await admin.read(id)).state.products[0].stock,22);
});

const fridgeData=(name,stock=4)=>({name,location:'Vestíbulo',trays:[{id:1,unit:520,stock}]});

test('Device registration respects hotel, privileges, name, allocation and maintenance',async t=>{
  const {admin,id,op,hotels}=await setup(t);
  const act=(type,v,data)=>admin.act(id,type,v,data);
  await admin.manage('grant',{code:(await op.open()).me.id});
  const data=fridgeData('Norte',20);
  assert.equal((await op.act(id,'device',0,data)).status,403);
  const first=(await act('device',0,data)).state.devices[0];
  assert.equal((await act('device',1,fridgeData(' norte ',1))).status,422);
  assert.equal((await act('device',1,fridgeData('Sur',3))).status,422);
  assert.equal((await act('device',1,{...data,name:'Sur',trays:[...data.trays,...data.trays]})).status,422);
  assert.equal((await act('device',1,{...data,name:'Sur',trays:[{id:1,unit:0,stock:1}]})).status,422);
  const other=hotels[1].id;
  assert.equal((await admin.act(other,'device',0,{...data,id:first.id})).status,422);
  assert.equal((await admin.act(other,'start',0,{device:first.id})).status,422);
  assert.equal((await admin.read(other)).state.devices,undefined);
  assert.equal((await act('device',1,fridgeData('Sur',2))).status,200);
  const product=(await admin.read(id)).state.products[0];
  assert.equal((await act('save',2,{...product,stock:21})).status,422);
  const pause={id:first.id,paused:true};
  assert.equal((await op.act(id,'pauseDevice',2,pause)).status,403);
  await act('pauseDevice',2,pause);
  assert.equal((await act('start',3,{device:first.id})).status,422);
  await act('start',3);
  assert.equal((await act('take',4,{id:1})).status,422);
  assert.equal((await act('device',4,{...data,id:first.id})).status,422);
  await act('cancel',4);
  const edited=await act('device',5,{...fridgeData('Lobby',12),id:first.id});
  assert.equal(edited.state.devices[0].id,first.id);
  assert.equal(edited.state.devices[0].paused,true);
  await act('pauseDevice',6,{...pause,paused:false});
  assert.equal((await act('start',7,{device:first.id})).status,200);
});

test('A dedicated terminal accepts only its fridge and uses its own weight and quantity',async t=>{
  const {admin,id}=await setup(t);
  const act=(type,v,data)=>admin.act(id,type,v,data);
  await act('device',0,fridgeData('A',4));
  const [a,b]=(await act('device',1,fridgeData('B',5))).state.devices;
  const key=crypto.randomUUID();
  const kiosk=(action,version,device=a.id)=>admin.send('terminal',{
    hotel:id,device,key,action,version,requestId:crypto.randomUUID()
  });
  const result=await kiosk('start',2);
  assert.equal(result.products.length,1);
  assert.equal(result.products[0].stock,4);
  assert.ok(result.session.automatic.blocked);
  assert.ok((await kiosk('open',3,b.id)).busy);
  assert.equal((await kiosk('take',3)).status,422);
  assert.equal((await kiosk('cancel',3,b.id)).status,409);
  const run=(await act('arm',3,{source:'usb'})).state.session.sensor.run;
  const frame=(v,device,seq,g)=>act('weigh',v,{run,device,seq,grams:{1:g}});
  assert.equal((await frame(4,b.id,1,2080)).status,422);
  assert.equal((await frame(4,null,1,2080)).status,422);
  await frame(4,a.id,1,2080);
  await frame(5,a.id,2,1560);
  await act('seal',6,{run});
  await kiosk('review',7);
  assert.equal((await kiosk('pay',8,b.id)).status,409);
  const sale=await kiosk('pay',8);
  assert.equal(sale.receipt.amount,250);
  assert.equal(sale.receipt.device.name,'A');
  assert.equal(sale.products[0].stock,3);
  const {state}=await admin.read(id);
  assert.equal(state.products[0].stock,21);
  assert.equal(state.devices[0].trays[0].stock,3);
  assert.equal(state.devices[1].trays[0].stock,5);
  assert.equal(state.devices[0].usb.grams[1],1560);
  assert.equal(state.devices[1].usb,undefined);
  assert.equal((await kiosk('open',9,null)).products[0].stock,13);
});

test('Diagnostics work without payment and simulations cannot overwrite USB warnings',async t=>{
  const {admin,id,op}=await setup(t);
  const act=(type,v,data)=>admin.act(id,type,v,data);
  const device=(await act('device',0,fridgeData('Sala'))).state.devices[0].id;
  const data={id:device,device,seq:1,grams:{1:2000}};
  await admin.manage('grant',{code:(await op.open()).me.id});
  assert.equal((await op.act(id,'checkDevice',1,data)).status,403);
  assert.equal((await act('checkDevice',1,{...data,device:'other'})).status,422);
  assert.equal((await act('checkDevice',1,{...data,grams:{}})).status,422);
  assert.ok((await act('checkDevice',1,data)).state.devices[0].usb.warning);
  assert.deepEqual((await admin.read(id)).payments,[]);
  await act('start',2,{device});
  assert.equal((await act('checkDevice',3,data)).status,422);
  const run=(await act('arm',3,{source:'demo'})).state.session.sensor.run;
  await act('weigh',4,{device,run,seq:1,grams:{1:2080}});
  const {state}=await act('cancel',5);
  assert.ok(state.devices[0].usb.warning);
  assert.equal(state.devices[0].demo.warning,'');
  assert.equal(state.devices[0].trays[0].stock,4);
  const checked=await act('checkDevice',6,{...data,seq:2,grams:{1:2082}});
  assert.equal(checked.state.devices[0].usb.warning,'');
  assert.equal(checked.state.devices[0].usb.diagnostic,true);
});

test('Costs are owner-only in catalogue, command replies, snapshots and recovered receipts',async t=>{
  const {admin,id,op}=await setup(t);
  await admin.manage('grant',{code:(await op.open()).me.id});
  const p=(await admin.read(id)).state.products[0];
  for(const cost of [-1,1.3,'150',1000000]) {
    assert.equal((await admin.act(id,'save',0,{...p,cost})).status,422);
  }
  assert.equal((await admin.act(id,'save',0,{...p,cost:150})).status,200);
  assert.equal((await admin.act(id,'save',1,p)).state.products[0].cost,150);
  const kiosk=terminal(admin,id);
  const requestId=crypto.randomUUID();
  assert.ok(!('cost' in (await kiosk('start',2)).products[0]));
  await kiosk('take',3,{id:1});
  await kiosk('review',4);
  const paid=await kiosk('pay',5,{},requestId);
  assert.ok(!('cost' in paid.receipt.items[0]));
  assert.ok(!('cost' in (await kiosk('recover',0,{},requestId)).receipt.items[0]));
  await op.act(id,'start',6);
  await op.act(id,'take',7,{id:1});
  await op.act(id,'review',8);
  const result=await op.act(id,'pay',9);
  assert.ok(!('cost' in result.state.products[0]));
  assert.ok(!('cost' in result.receipt.items[0]));
  const snapshot=await op.read(id);
  assert.ok(!('cost' in snapshot.state.products[0]));
  assert.ok(snapshot.sales.every(s=>!('cost' in s.items[0])));
  assert.deepEqual((await admin.read(id)).sales.map(s=>s.items[0].cost),[150,150]);
  assert.equal((await admin.act(id,'save',10,{...p,stock:20,cost:null})).state.products[0].cost,null);
});
