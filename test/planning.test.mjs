import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import Easyco from '../web/store.js';
import Plan from '../web/planning.js';

const {inventoryPlan}=Plan;
const day=86400000,now=1800000000000;
const product={...Easyco.initialProducts(1)[0],stock:10};
const fridge=(id,stock,paused=false)=>({id,name:id,location:id,paused,trays:[{id:1,stock,unit:520}]});
const sale=(id,qty,ago=1,cost)=>({at:now-ago*day,device:id?{id,location:id}:undefined,
  payment:{mode:'local'},items:[{id:1,qty,price:250,cost}]});
const report=(devices,sales,days=7,horizon=3)=>inventoryPlan({products:[product],devices,sales},days,horizon,now);

test('Allocates hotel stock only once, including paused trays in the stock balance',()=>{
  const devices=[fridge('B',2),fridge('A',0),fridge('C',4,true)];
  const sales=[sale('B',14),sale('A',7),sale('C',10)];
  const state=structuredClone({devices,sales});
  const {rows,ranking}=report(devices,sales);
  assert.deepEqual(rows.map(r=>[r.device,r.coverage,r.need,r.move,r.buy]),
    [['A',0,3,3,0],['B',1,4,1,3]]);
  assert.equal(ranking.length,3);
  assert.deepEqual({devices,sales},state);
});
test('Ignores seed, future and expired sales, separates terminal and respects new locations',()=>{
  const a=fridge('A',2);
  const old=sale('A',9);
  old.device.location='Old lobby';
  const sales=[{...sale('A',101),payment:undefined},sale('A',3,-1),sale('A',7,8),
    sale(null,2),old,sale('A',5,0.5)];
  const {rows,ranking}=report([a],sales);
  assert.equal(rows[0].sold,5);
  assert.equal(rows[0].target,3);
  assert.equal(ranking.length,3);
  assert.equal(report([a],sales,30,14).rows[0].target,6);
  a.trays[0].since=now-day*0.6;
  assert.equal(report([a],sales,30,3).rows[0].target,15);
});
test('Without demand, show no forecast and refill only to four units',()=>{
  const {rows}=report([fridge('A',1),fridge('B',6)],[]);
  assert.equal(rows[0].coverage,Infinity);
  assert.deepEqual(rows.map(r=>[r.need,r.move]),[[3,3],[0,0]]);
});
test('Margin is based on historical price and cost including loss, zero and unknown costs',()=>{
  const sales=[sale('A',2,1,100),sale('A',1,2,80),sale('B',1,1,320),sale('C',1,1,0),sale('D',4)];
  const {ranking}=report([],sales);
  assert.deepEqual(ranking.map(l=>[l.location,l.margin]),[['A',470],['C',250],['B',-70],['D',null]]);
  const estimated=inventoryPlan({products:[{...product,cost:120,price:600}],sales},7,3,now).ranking;
  assert.equal(estimated[0].margin,520);
  assert.equal(estimated[0].estimated,true);
  assert.equal(estimated[1].margin,470);
  assert.equal(estimated[1].estimated,false);
});
test('Refills preserve observation time and totals, moves start a new window',()=>{
  const store={products:[product]};
  const data=fridge('A',2);
  delete data.id;
  Easyco.apply(store,'device',data,now-day);
  const d=store.devices[0];
  const restock={...d,trays:[{id:1,stock:7,unit:520,since:42}]};
  Easyco.apply(store,'device',restock,now);
  assert.equal(d.trays[0].since,now-day);
  assert.equal(Easyco.freeStock(store,product),3);
  Easyco.apply(store,'device',{...restock,location:'New hall'},now);
  assert.equal(d.trays[0].since,now);
  assert.equal(product.stock,10);
});
test('Checkout keeps the location and unit cost after editing the catalogue or moving the fridge',()=>{
  const d=fridge('A',5);
  const store={products:[{...product,cost:95}],devices:[d],sales:[],
    session:{device:'A',phase:'review',cart:{1:2}}};
  Easyco.apply(store,'pay',{},now);
  Easyco.apply(store,'save',{...store.products[0],cost:190,price:350});
  Easyco.apply(store,'device',{...d,location:'Pool'},now+50);
  assert.equal(store.sales[0].device.location,'A');
  assert.equal(store.sales[0].items[0].cost,95);
  assert.equal(store.sales[0].items[0].price,250);
});

test('The confirmation form permits partial moves, blocks excess and does not change other trays',async()=>{
  const d=fridge('A',1);
  const store={products:[product],devices:[d,fridge('B',5)],sales:[]};
  const form={dataset:{key:'A/1'},quantity:4};
  let writes=0;
  const confirm=runInNewContext(readFileSync('web/planning.js','utf8')+'\nconfirmMove',{
    Easyco,store,manager:()=>true,purchasesOpen:()=>false,notify:()=>{},$:()=>({}),
    FormData:class {constructor(f){this.form=f;} get(key){return this.form[key];}},
    commit:async(action,data)=>{Easyco.apply(store,action,data);writes++;return true;}
  });
  await confirm(form);
  assert.equal(writes,0);
  form.quantity=2;
  await confirm(form);
  assert.equal(writes,1);
  assert.deepEqual(store.devices.map(d=>d.trays[0].stock),[3,5]);
  assert.equal(Easyco.freeStock(store,product),2);
  assert.equal(product.stock,10);
});
