import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from '../scripts/sqlite.mjs';
import {api} from '../server/api.mjs';
import Payments from '../server/payments.mjs';

const origin='https://easyco.test';
const testKey='sk_test_'+'fixture';
const intent={id:'pi_fixture',currency:'eur',amount:3000,amount_received:0,livemode:false,
  amount_capturable:3000,status:'requires_capture'};
const captured={...intent,status:'succeeded',amount_received:900,amount_capturable:0};
const canceled={...intent,status:'canceled',amount_capturable:0};
const json=(data,status=200)=>Response.json(data,{status});

async function shop(t,transport,key=transport?testKey:undefined) {
  const DB=database();
  t.after(()=>DB.close());
  const env={DB,STRIPE_TEST_SECRET_KEY:key,testTransport:transport};
  const calls=[];
  if(transport) env.testTransport=async (url,options)=>{
    calls.push({url,...options,fields:new URLSearchParams(options.body)});
    return transport(calls.at(-1),calls.length);
  };
  async function send(path,body) {
    const headers={origin,'content-type':'application/json','oai-authenticated-user-id':'guest'};
    const res=await api(new Request(origin+'/api/'+path,{
      headers, method:body?'POST':'GET',body:JSON.stringify(body)
    }),env);
    return {status:res.status,...await res.json()};
  }
  const hotel=(await send('open',{})).hotels[0].id;
  const act=(action,version,data={})=>send('command',{hotel,action,version,data,requestId:crypto.randomUUID()});
  const read=()=>send('state?hotel='+hotel);
  const retry=async()=>send('reconcile',{hotel,id:(await read()).state.pending.id});
  async function basket() {
    for(const [version,action] of ['start','take','take','review'].entries()) {
      const result=await act(action,version,{id:version});
      assert.equal(result.status,200);
    }
  }
  return {act,read,retry,calls,basket,env,send,hotel};
}

test('Local mode records a hold, partial capture and release against the same reference',async t=>{
  const {act,basket,read}=await shop(t);
  await basket();
  const paid=await act('pay',4,{amount:1});
  assert.equal(paid.receipt.amount,900);
  const {payments}=await read();
  assert.equal(payments[0].reference,payments[1].reference);
  assert.deepEqual(payments.map(p=>[p.outcome,p.held,p.captured,p.released]),
    [['captured',3000,900,2100],['authorized',3000,0,0]]);
  assert.equal(payments[0].sale,paid.receipt.id);
});

test('Local declines never reserve stock and cannot become sales',async t=>{
  const {act,read}=await shop(t);
  for (const [v,profile] of ['declined','insufficient'].entries()) {
    const result=await act('start',v,{profile});
    assert.equal(result.state.session,null);
    assert.equal(result.payment.reason,profile);
    assert.equal(result.payment.held,0);
  }
  assert.equal((await act('pay',2)).status,422);
  assert.equal((await read()).sales.length,0);
  assert.equal((await act('start',2,{profile:'custom'})).status,400);
});

test('Stripe uses a manual hold and one partial capture without multicapture parameters',async t=>{
  const {act,basket,calls,read}=await shop(t,(req,i)=>json(i===1?intent:captured));
  await basket();
  const result=await act('pay',4,{amount:100,reference:'pi_other'});
  assert.equal(result.payment.released,2100);
  assert.equal(calls.length,2);
  assert.equal(calls[0].url,'https://api.stripe.com/v1/payment_intents');
  assert.equal(calls[0].fields.get('payment_method'),'pm_card_visa');
  assert.equal(calls[0].fields.get('capture_method'),'manual');
  assert.equal(calls[0].fields.get('amount'),'3000');
  assert.equal(calls[0].fields.get('currency'),'eur');
  assert.equal(calls[1].url,calls[0].url+'/pi_fixture/capture');
  assert.equal(calls[1].fields.get('amount_to_capture'),'900');
  assert.equal(calls[1].fields.has('final_capture'),false);
  assert.notEqual(calls[1].headers['Idempotency-Key'],calls[0].headers['Idempotency-Key']);
  assert.ok(!JSON.stringify(await read()).includes(testKey));
});

test('Stripe refusal maps to insufficient funds and permits another attempt',async t=>{
  const {act,calls}=await shop(t,(_r,i)=>i===1?
    json({error:{code:'card_declined',decline_code:'insufficient_funds'}},402):json(intent));
  const result=await act('start',0,{profile:'insufficient'});
  assert.equal(result.payment.reason,'insufficient');
  assert.equal(calls[0].fields.get('payment_method'),'pm_card_visa_chargeDeclinedInsufficientFunds');
  assert.equal(result.state.session,null);
  assert.equal((await act('start',1)).state.session.phase,'shopping');
});

test('Full authorization is released on cancel, with no sale',async t=>{
  const {act,basket,calls,read}=await shop(t,(_r,i)=>json(i===1?intent:canceled));
  await basket();
  const result=await act('cancel',4);
  assert.ok(calls[1].url.endsWith('/pi_fixture/cancel'));
  assert.equal(result.payment.released,3000);
  assert.equal((await read()).sales.length,0);
});

test('Concurrent authorization reserves the hotel before contacting the gateway',async t=>{
  const {act,calls}=await shop(t,()=>json(intent));
  const results=await Promise.all([act('start',0),act('start',0)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(calls.length,1);
});

test('Uncertain capture blocks changes until a read confirms it, without a second POST',async t=>{
  const {act,basket,calls,read,retry}=await shop(t,(_r,i)=>{
    if(i===2) throw Error('Connection interrupted');
    return json(i===1?intent:captured);
  });
  await basket();
  assert.equal((await act('pay',4)).status,503);
  const view=await read();
  assert.equal(view.state.products[0].stock,22);
  assert.equal(view.sales.length,0);
  assert.deepEqual(Object.keys(view.state.pending).sort(),['action','at','id']);
  assert.equal((await act('cancel',4)).status,409);
  assert.equal((await retry()).receipt.amount,900);
  assert.equal(calls[2].method,'GET');
  assert.equal((await read()).sales.length,1);
  assert.equal((await read()).state.products[0].stock,21);
});

test('Authorization retry reuses the original idempotency key and test method',async t=>{
  const {act,calls,retry}=await shop(t,(_r,i)=>i===1?json({},503):json(intent));
  assert.equal((await act('start',0)).status,503);
  assert.equal((await retry()).payment.outcome,'authorized');
  assert.equal(calls[1].headers['Idempotency-Key'],calls[0].headers['Idempotency-Key']);
  assert.equal(calls[1].body,calls[0].body);
});

test('Missing test secret mid-session cannot silently simulate a Stripe capture',async t=>{
  const {act,basket,read,env}=await shop(t,()=>json(intent));
  await basket();
  delete env.STRIPE_TEST_SECRET_KEY;
  assert.equal((await act('pay',4)).status,503);
  assert.equal((await read()).sales.length,0);
});

test('Reject incompatible credentials and live responses',async t=>{
  assert.equal(Payments.mode('sk_live_'+'invalid'),'blocked');
  const {act,calls}=await shop(t,()=>json(intent),'not-a-test-key');
  assert.equal((await act('start',0)).status,503);
  assert.equal(calls.length,0);
  const other=await shop(t,()=>json({...intent,livemode:true}));
  assert.equal((await other.act('start',0)).status,503);
  assert.equal((await other.read()).state.session,null);
});

test('Cancellation by the provider never produces a receipt or a stock change',async t=>{
  const {act,basket,read,retry}=await shop(t,(_r,i)=>i===2?json({},503):json(i===1?intent:canceled));
  await basket();
  await act('pay',4);
  assert.equal((await retry()).payment.reason,'expired');
  const view=await read();
  assert.equal(view.state.session,null);
  assert.equal(view.state.products[0].stock,22);
  assert.equal(view.sales.length,0);
});

test('Payment recovery keeps the original fridge and decrements its trays exactly once',async t=>{
  const {act,read,retry,calls}=await shop(t,(_r,i)=>{
    if(i===1 || i===3) return json({},503);
    return json(i===2?intent:captured);
  });
  const trays=[{id:1,stock:3,unit:520},{id:2,stock:4,unit:200}];
  const device=(await act('device',0,{name:'Bar',location:'Hall',trays})).state.devices[0].id;
  assert.equal((await act('start',1,{device})).status,503);
  assert.equal((await retry()).state.session.device,device);
  const run=(await act('arm',2,{source:'demo'})).state.session.sensor.run;
  await act('weigh',3,{run,device,seq:1,grams:{1:1560,2:800}});
  await act('weigh',4,{run,device,seq:2,grams:{1:1040,2:600}});
  await act('review',5);
  assert.equal((await act('pay',6)).status,503);
  assert.equal((await read()).state.devices[0].trays[0].stock,3);
  assert.equal((await retry()).receipt.device.id,device);
  const result=await read();
  assert.equal(result.sales.length,1);
  assert.deepEqual(result.state.devices[0].trays.map(t=>t.stock),[2,3]);
  assert.equal(calls[3].method,'GET');
});
