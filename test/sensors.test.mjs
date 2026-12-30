import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import Easyco from '../web/store.js';

test('Serial bridge handles fragmented lines, duplicate frames and door closure without charging',async()=>{
  const store={products:Easyco.initialProducts(1),session:null};
  store.products[0].grams=520;
  store.products[1].grams=200;
  Easyco.apply(store,'start');
  const chunks=[
    '{"seq":1,"grams":{"1":11440,"2":16',
    '00}}\r\n{"seq":2,"grams":{"1":10400,"2":1600}}\n{"seq":2,"grams":{"1":10400,"2":1600}}\n',
    '{"seq":3,"grams":{"1":10400,"2":1400}}\n',
    '{"seq":4,"grams":{"1":10920,"2":1400},"closed":true}\n'
  ];
  let closed=false;
  const port={
    async open(options){assert.equal(options.baudRate,115200);},
    readable:new ReadableStream({start(controller){
      for(const part of chunks) controller.enqueue(new TextEncoder().encode(part));
      controller.close();
    }}),
    async close(){closed=true;}
  };
  const actions=[];
  const context={
    navigator:{serial:{requestPort:async()=>port}},TextDecoder,Easyco,store,
    selected:()=>({id:'demo'}),page:'sensors',version:1,directory:true,waiting:false,
    setInterval(){},render(){},modal:{open:false},notify:message=>assert.fail(message),
    commit:async(action,data)=>{
      actions.push(action);
      Easyco.apply(store,action,data);
      return true;
    }
  };
  await runInNewContext(readFileSync('web/sensors.js','utf8')+'\nconnectScale()',context);
  assert.deepEqual(actions,['arm','weigh','weigh','weigh','weigh','seal']);
  assert.ok(closed && store.session.sensor.closed);
  assert.equal(store.session.phase,'shopping');
  assert.equal(Easyco.total(Easyco.lines(store)),900);
  assert.equal(store.products[0].stock,22);
});
