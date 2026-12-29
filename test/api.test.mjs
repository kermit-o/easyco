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
