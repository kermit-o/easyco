import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from '../scripts/sqlite.mjs';
import {api} from '../server/api.mjs';

const origin='https://easyco.test';

async function setup(t,transport) {
  const DB=database();
  t.after(()=>DB.close());
  const env={DB};
  if(transport) Object.assign(env,{STRIPE_TEST_SECRET_KEY:'sk_test_'+'fixture',testTransport:transport});
  async function send(path,body) {
    const headers={origin,'content-type':'application/json','oai-authenticated-user-id':'manager'};
    const res=await api(new Request(origin+'/api/'+path,{
      headers,method:body?'POST':'GET',body:JSON.stringify(body)
    }),env);
    return {status:res.status,...await res.json()};
  }
  const hotel=(await send('open',{})).hotels[0].id;
  const read=()=>send('state?hotel='+hotel);
  for(const [version,name] of ['Lobby','Gym'].entries()){
    const data={name,location:name,trays:[{id:1,unit:520,stock:5}]};
    const res=await send('command',{hotel,version,action:'device',data,requestId:crypto.randomUUID()});
    assert.equal(res.status,200);
  }
  const {state,version}=await read();
  function client(device) {
    const key=crypto.randomUUID();
    let v=version,run;
    const post=async(path,action,data={},extra={})=>{
      const r=await send(path,{hotel,device,key,version:v,action,data,requestId:crypto.randomUUID(),...extra});
      if(r.status===200 && r.version!=null) v=r.version;
      return r;
    };
    const kiosk=(action,data,extra)=>post('terminal',action,data,extra);
    const staff=(action,data,extra)=>post('command',action,data,extra);
    const weigh=(qty,seq)=>staff('weigh',{device,run,seq,grams:{1:(5-qty)*520}});
    const basket=async qty=>{
      const armed=await staff('arm',{source:'demo'});
      assert.equal(armed.status,200,armed.error);
      run=armed.state.checkouts[device].session.sensor.run;
      assert.equal((await weigh(0,1)).status,200);
      assert.equal((await weigh(qty,2)).status,200);
      const review=await kiosk('review');
      assert.equal(review.status,200,review.error);
      assert.deepEqual(review.session.cart,{1:qty});
    };
    return {key,device,kiosk,staff,basket,weigh};
  }
  const [a,b]=state.devices.map(d=>client(d.id));
  return {a,b,client,read,DB,hotel,send};
}

const intent=id=>({id,amount:3000,amount_received:0,currency:'eur',livemode:false,status:'requires_capture',amount_capturable:3000});
function gateway() {
  const calls=[];
  const transport=async(url,options)=>{
    const fields=new URLSearchParams(options.body);
    const id=url.match(/(pi_\w+)/)?.[1]||'pi_'+(calls.length+1);
    calls.push({url,id,fields,key:options.headers['Idempotency-Key']});
    const result=intent(id);
    if(url.endsWith('/capture')) Object.assign(result,{status:'succeeded',amount_capturable:0,
      amount_received:Number(fields.get('amount_to_capture'))});
    if(url.endsWith('/cancel')) result.status='canceled';
    return Response.json(result);
  };
  return {transport,calls};
}

test('Two terminals, overlapping Stripe calls, same SKU, distinct references and receipts',async t=>{
  const {calls,transport}=gateway();
  const {a,b,read,client}=await setup(t,transport);
  const started=await Promise.all([a.kiosk('start'),b.kiosk('start')]);
  assert.deepEqual(started.map(r=>r.status),[200,200]);
  assert.equal((await client(a.device).kiosk('open')).busy,true);
  const view=await read();
  assert.ok(!JSON.stringify(view).includes(a.key) && !JSON.stringify(view).includes(b.key));
  assert.equal(view.payments.length,2);
  assert.notEqual(view.payments[0].reference,view.payments[1].reference);
  await Promise.all([a.basket(1),b.basket(2)]);
  const requestId=crypto.randomUUID();
  const [left,right]=await Promise.all([a.kiosk('pay',{}, {requestId}),b.kiosk('pay')]);
  assert.deepEqual([left.status,right.status],[200,200]);
  assert.deepEqual([left.receipt.amount,right.receipt.amount],[250,500]);
  assert.deepEqual([left.receipt.payment.released,right.receipt.payment.released],[2750,2500]);
  assert.notEqual(left.receipt.id,right.receipt.id);
  assert.equal((await a.kiosk('recover',{}, {requestId})).receipt.id,left.receipt.id);
  assert.equal((await a.kiosk('recover',{}, {requestId,device:b.device})).receipt,null);
  assert.equal((await b.kiosk('recover',{}, {requestId})).receipt,null);
  assert.equal((await a.kiosk('pay',{}, {requestId})).status,422);
  const {state,sales,payments}=await read();
  assert.equal(sales.length,2);
  assert.deepEqual(sales.map(s=>s.id),[10001,10002]);
  assert.deepEqual(state.devices.map(d=>d.trays[0].stock),[4,3]);
  assert.equal(state.products[0].stock,19);
  assert.equal(calls.length,4);
  assert.equal(new Set(calls.map(c=>c.key)).size,4);
  for(const c of [a,b]) {
    const pair=payments.filter(p=>p.device===c.device);
    assert.deepEqual(pair.map(p=>p.outcome),['captured','authorized']);
    assert.equal(pair[0].reference,pair[1].reference);
    assert.equal(pair[0].sale,sales.find(s=>s.device.id===c.device).id);
  }
});

test('Slow authorization leaves the other terminal free to finish before the first response',async t=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  const {calls,transport}=gateway();
  let first=true;
  const {a,b,read}=await setup(t,async(...args)=>{
    if(first){first=false;started.resolve();await gate.promise;}
    return transport(...args);
  });
  const slow=a.kiosk('start');
  await started.promise;
  assert.ok((await a.kiosk('open')).pending);
  assert.equal((await b.kiosk('start')).status,200);
  await b.basket(2);
  assert.equal((await b.kiosk('pay')).receipt.amount,500);
  gate.resolve();
  assert.equal((await slow).status,200);
  assert.equal((await a.kiosk('cancel')).status,200);
  assert.equal(calls.length,4);
  const final=await read();
  assert.deepEqual(final.state.devices.map(d=>d.trays[0].stock),[5,3]);
  assert.equal(final.sales.length,1);
});

test('Two pending captures are reconciled independently without another capture',async t=>{
  const {transport,calls}=gateway();
  const received=new Map();
  const {a,b,read,send,hotel}=await setup(t,async(url,options)=>{
    if(options.method==='GET'){
      const id=url.split('/').pop();
      return Response.json(received.get(id));
    }
    const r=await transport(url,options);
    if(!url.endsWith('/capture')) return r;
    const value=await r.json();
    received.set(value.id,value);
    throw Error('lost response');
  });
  await Promise.all([a.kiosk('start'),b.kiosk('start')]);
  await Promise.all([a.basket(1),b.basket(3)]);
  const failed=await Promise.all([a.kiosk('pay'),b.kiosk('pay')]);
  assert.deepEqual(failed.map(r=>r.status),[503,503]);
  const pending=await read();
  assert.ok(!JSON.stringify(pending).includes(a.key));
  assert.equal(pending.sales.length,0);
  const reconcile=c=>send('reconcile',{hotel,id:pending.state.checkouts[c.device].pending.id});
  assert.equal((await reconcile(b)).receipt.amount,750);
  assert.equal((await reconcile(b)).status,409);
  assert.equal((await a.kiosk('open')).pending,true);
  assert.equal((await reconcile(a)).receipt.amount,250);
  const final=await read();
  assert.equal(final.sales.length,2);
  assert.equal(final.state.products[0].stock,18);
  assert.equal(calls.length,4);
});

test('Resolving and cancelling issues cannot change another paused basket',async t=>{
  const {a,b,read}=await setup(t);
  await Promise.all([a.kiosk('start'),b.kiosk('start')]);
  await Promise.all([a.basket(1),b.basket(2)]);
  await Promise.all([a.kiosk('issue',{note:'A'}),b.kiosk('issue',{note:'B'})]);
  const issues=(await read()).state.issues;
  const id=issues.find(i=>i.note==='B').id;
  assert.equal((await a.staff('resolve',{id})).status,422);
  await a.kiosk('cancel');
  assert.equal((await read()).state.issues.find(i=>i.id===id).open,true);
  assert.equal((await b.staff('resolve',{id})).status,200);
  assert.deepEqual((await b.kiosk('open')).session.cart,{1:2});
});

test('Expiry is local to a single fridge and stale writes on it stay rejected',async t=>{
  const {a,b}=await setup(t);
  const start=await a.kiosk('start');
  t.mock.method(Date,'now',()=>start.session.until-20000);
  await b.kiosk('start');
  await b.basket(2);
  t.mock.method(Date,'now',()=>start.session.until+1);
  assert.equal((await a.kiosk('open')).session,null);
  assert.equal((await a.kiosk('start',{}, {version:start.version})).status,409);
  assert.equal((await b.kiosk('pay')).receipt.amount,500);
});

test('A legacy 0.6 fridge basket and its open issue survive the first concurrent write',async t=>{
  const {a,b,DB,hotel,read}=await setup(t);
  const old=JSON.parse(DB.prepare('SELECT state FROM hotels WHERE id=?').bind(hotel).first().state);
  delete old.checkouts;
  delete old.catalogVersion;
  old.session={phase:'paused',device:a.device,cart:{1:1}};
  old.issues=[{id:1,open:true,note:'Revisar',items:[],at:Date.now()}];
  DB.prepare('UPDATE hotels SET state=? WHERE id=?').bind(JSON.stringify(old),hotel).run();
  assert.equal((await b.kiosk('start')).status,200);
  const {state}=await read();
  assert.equal(state.issues[0].device,a.device);
  assert.deepEqual(state.checkouts[a.device].session.cart,{1:1});
  assert.equal((await a.staff('resolve',{id:1})).status,200);
  assert.equal((await b.kiosk('cancel')).status,200);
  assert.equal((await read()).state.session.phase,'shopping');
});

test('A decline at one fridge does not cancel the other reservation or enable another shopper',async t=>{
  const {a,b,client,read}=await setup(t);
  const [yes,no]=await Promise.all([a.kiosk('start'),b.kiosk('start',{profile:'declined'})]);
  assert.equal(yes.session.phase,'shopping');
  assert.equal(no.reason,'declined');
  assert.equal((await client(a.device).kiosk('open')).busy,true);
  assert.equal((await b.kiosk('start')).status,200);
  await a.basket(2);
  assert.equal((await b.kiosk('cancel')).status,200);
  assert.equal((await a.kiosk('pay')).receipt.amount,500);
  assert.equal((await read()).sales.length,1);
});
