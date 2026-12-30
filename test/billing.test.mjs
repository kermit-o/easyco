import test from 'node:test';
import assert from 'node:assert/strict';
import Billing from '../server/billing.mjs';
import {api} from '../server/api.mjs';
import {database} from '../scripts/sqlite.mjs';

const jan=Date.UTC(2028,0,31,9);
const draft={action:'create',name:'Hotel Demo',plan:'basic',units:3,unit:1};
function setup(t,transport) {
  const DB=database();
  t.after(()=>DB.close());
  const env={DB,testTransport:transport,STRIPE_TEST_SECRET_KEY:transport?'sk_test_'+'fixture':undefined};
  const db={sql:(sql,...values)=>DB.prepare(sql).bind(...values),batch:s=>DB.batch(s),
    mode:transport?'stripe_test':'local',transport,secret:env.STRIPE_TEST_SECRET_KEY};
  const origin='https://easyco.test';
  async function send(user,path,body={}) {
    const res=await api(new Request(origin+'/api/'+path,{method:'POST',body:JSON.stringify(body),
      headers:{'oai-authenticated-user-id':user,origin,'content-type':'application/json'}}),env);
    return {status:res.status,...await res.json()};
  }
  return {send,async user(name='owner'){
    const {me,hotels}=await send(name,'open');
    return {me,hotel:hotels[0].id,run:async (body,now=jan)=>(await Billing.run(db,me.id,body,now)).clients[0]};
  }};
}
const command=(c,action,fields={})=>({id:c.id,revision:c.revision,action,...fields});

test('Company billing is private across accounts and unavailable in a delegated hotel',async t=>{
  const {user,send}=setup(t);
  const a=await user(),b=await user('staff');
  await send('owner','manage',{action:'grant',code:b.me.id});
  const result=await send('owner','billing',{hotel:a.hotel,...draft});
  assert.equal(result.status,200);
  assert.equal(result.clients[0].unit,2900);
  assert.equal((await send('staff','billing',{action:'list',hotel:a.hotel})).status,403);
  assert.deepEqual((await send('staff','billing',{action:'list',hotel:b.hotel,owner:a.me.id})).clients,[]);
  assert.equal((await send('staff','billing',{hotel:b.hotel,...command(result.clients[0],'activate',{mode:'local'})})).status,404);
  assert.equal((await send('owner','billing',{hotel:a.hotel,...draft})).status,409);
});
test('Rejects unknown plans, invalid quantities and unavailable Stripe without activation',async t=>{
  const {run}=await setup(t).user();
  for(const bad of [{units:0},{units:1.2},{units:1001},{plan:'constructor'},{name:'  '}])
    await assert.rejects(run({...draft,...bad}),{status:422});
  const c=await run(draft);
  for(const mode of ['stripe_test','live']) await assert.rejects(run(command(c,'activate',{mode})),{status:422});
  assert.equal((await run({action:'list'})).status,'draft');
});
test('Local monthly billing preserves the UTC day, prevents stale actions and freezes prior invoices',async t=>{
  const {run}=await setup(t).user();
  const c=await run(draft);
  const open=command(c,'activate',{mode:'local'});
  const active=await run(open);
  assert.equal(active.invoices[0].amount,8700);
  assert.equal(active.next,Date.UTC(2028,1,29,9));
  await assert.rejects(run(open),{status:409});
  const changed=await run(command(active,'edit',{units:4,plan:'plus'}));
  const next=await run({action:'list'},changed.next);
  assert.equal(next.next,Date.UTC(2028,2,31,9));
  assert.deepEqual(next.invoices.map(x=>x.amount),[19600,8700]);
  assert.equal((await run({action:'list'},changed.next)).revision,next.revision);
  const canceled=await run(command(next,'cancel'),changed.next);
  assert.equal(canceled.ending,true);
  const ended=await run({action:'list'},next.next);
  assert.equal(ended.status,'canceled');
  assert.equal(ended.invoices.length,2);
});
test('Undoing cancellation restores renewal. Advancing once does not auto-renew twice.',async t=>{
  const {run}=await setup(t).user();
  const active=await run(command(await run(draft),'activate',{mode:'local'}));
  const kept=await run(command(await run(command(active,'cancel')),'resume'));
  const advanced=await run(command(kept,'advance'));
  assert.equal(advanced.invoices.length,2);
  assert.equal((await run({action:'list'},active.next)).invoices.length,2);
  const later=await run({action:'list'},Date.UTC(2030,0,31,9));
  assert.equal(later.invoices.length,12);
  assert.equal(new Set(later.invoices.map(i=>i.id)).size,12);
});

function sandbox() {
  const calls=[];
  let sub;
  const invoice={livemode:false,subscription:'sub_1',customer:'cus_1',currency:'eur',id:'in_1',status:'paid',
    created:jan/1000,total:8700,lines:{data:[{quantity:3,price:{unit_amount:2900}}]}};
  async function transport(url,options) {
    const {pathname}=new URL(url);
    const fields=new URLSearchParams(options.body);
    calls.push({path:pathname,fields,key:options.headers['Idempotency-Key']});
    const reply=obj=>Response.json({livemode:false,...obj});
    if(pathname==='/v1/customers') return reply({id:'cus_1'});
    if(pathname==='/v1/products') return reply({id:'prod_1'});
    if(pathname==='/v1/invoices') return reply({object:'list',data:[invoice,{...invoice,id:'in_2',created:jan/1000+86400}]});
    if(pathname==='/v1/subscriptions') sub={id:'sub_1',metadata:{easyco:fields.get('metadata[easyco]')},
      customer:'cus_1',cancel_at_period_end:false,current_period_end:Date.UTC(2028,1,29)/1000,status:'active',latest_invoice:invoice};
    else assert.equal(pathname,'/v1/subscriptions/sub_1');
    if(fields.has('items[0][quantity]')) sub.items={data:[{id:'si_1',quantity:+fields.get('items[0][quantity]'),
      price:{unit_amount:+fields.get('items[0][price_data][unit_amount]'),currency:'eur',product:'prod_1',recurring:{interval:'month'}}}]};
    if(fields.has('cancel_at_period_end')) sub.cancel_at_period_end=fields.get('cancel_at_period_end')==='true';
    return reply(sub);
  }
  return {transport,calls};
}
test('Test provider uses server pricing and anonymous customer, updates without proration, syncs and stops renewal',async t=>{
  const {transport,calls}=sandbox();
  const {run}=await setup(t,transport).user();
  const active=await run(command(await run(draft),'activate',{mode:'stripe_test',units:99}));
  assert.equal(active.status,'active');
  assert.equal(active.invoices[0].amount,8700);
  assert.equal(calls[0].fields.get('source'),'tok_visa');
  assert.ok(calls.every(c=>!c.fields.has('email')&&!c.fields.toString().includes('Hotel')));
  assert.equal(calls[2].fields.get('items[0][quantity]'),'3');
  const edited=await run(command(active,'edit',{units:5,plan:'pro'}));
  assert.equal(calls.at(-1).fields.get('proration_behavior'),'none');
  assert.equal(calls.at(-1).fields.get('items[0][id]'),'si_1');
  assert.equal(edited.unit,7900);
  const cancel=await run(command(edited,'cancel'));
  assert.ok(cancel.ending);
  const resume=await run(command(cancel,'resume'));
  assert.equal(resume.ending,false);
  const sync=await run(command(resume,'sync'));
  assert.equal(sync.invoices.length,2);
  assert.equal(sync.invoices[0].id,'in_2');
  await assert.rejects(run(command(sync,'advance')),{status:422});
});
test('Lost response uses the same keys for all writes and cannot spawn a second subscription',async t=>{
  const {transport,calls}=sandbox();
  const {run}=await setup(t,async (...args)=>{
    const res=await transport(...args);
    if(calls.length===3) throw Error('lost');
    return res;
  }).user();
  const d=await run(draft);
  await assert.rejects(run(command(d,'activate',{mode:'stripe_test'})),{status:502});
  const pending=await run({action:'list'});
  assert.equal(pending.pending,'activate');
  await assert.rejects(run(command(pending,'activate',{mode:'local'})),{status:409});
  assert.equal((await run(command(pending,'retry'))).status,'active');
  assert.deepEqual(calls.slice(0,3).map(c=>c.key),calls.slice(3).map(c=>c.key));
});
test('Refuses live provider responses and expired retries',async t=>{
  const {run}=await setup(t,async()=>Response.json({id:'cus_1',livemode:true})).user();
  const c=await run(draft);
  await assert.rejects(run(command(c,'activate',{mode:'stripe_test'})),{status:502});
  const pending=await run({action:'list'});
  await assert.rejects(run(command(pending,'retry'),jan+86400000),{status:409});
  assert.equal(pending.invoices.length,0);
});
test('A definitive test-mode rejection on initial activation leaves an editable draft',async t=>{
  const {run}=await setup(t,async()=>Response.json({error:{type:'invalid_request_error'}},{status:400})).user();
  const draftClient=await run(draft);
  await assert.rejects(run(command(draftClient,'activate',{mode:'stripe_test'})),{status:409});
  const after=await run({action:'list'});
  assert.equal(after.status,'draft');
  assert.equal(after.pending,undefined);
  assert.equal((await run(command(after,'activate',{mode:'local'}))).status,'active');
});
