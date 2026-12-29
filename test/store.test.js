const test = require('node:test');
const assert = require('node:assert/strict');
const {seed, apply, lines, total, report, hold} = require('../dist/store');
const now = new Date(2026, 11, 29, 19, 30);

function fixture() {
  const store = seed('Hotel', 1, now);
  const act = (type,id) => apply(store,type,{id},+now);
  act('start');
  return {store,act};
}

test('Review is mandatory and a sale changes stock and revenue once', () => {
  const {store,act}=fixture();
  const before=report(store,7,now);
  assert.throws(()=>act('review'));
  act('take',1);
  act('take',2);
  assert.throws(()=>act('pay'));
  assert.equal(store.products[0].stock,22);
  act('review');
  assert.throws(()=>act('take',1));
  act('pay');
  assert.throws(()=>act('pay'));
  const after=report(store,7,now);
  assert.equal(after.sales.length,before.sales.length+1);
  assert.equal(after.sales[0].amount,900);
  assert.equal(hold-after.sales[0].amount,2100);
  assert.equal(store.products[0].stock,21);
  assert.equal(store.products[1].stock,7);
  assert.equal(after.periods[0][6].amount-before.periods[0][6].amount,900);
});

test('Returning an item and cancelling releases the entire basket', () => {
  const {store,act}=fixture();
  const count=store.sales.length;
  act('take',1);
  act('review');
  act('back');
  act('return',1);
  assert.throws(()=>act('return',1));
  assert.equal(lines(store).length,0);
  act('take',3);
  act('cancel');
  assert.equal(store.products[2].stock,14);
  assert.equal(store.sales.length,count);
  assert.equal(store.session,null);
});

test('Preauthorization is a hard limit in cents', () => {
  const {store,act}=fixture();
  for(let i=0;i<4;i++) act('take',9);
  assert.throws(()=>act('take',1),/30/);
  assert.equal(total(lines(store)),hold);
  act('review');
  act('pay');
  assert.equal(store.sales.at(-1).amount,hold);
});

test('Stock cannot go negative and prices stay fixed during a session', () => {
  const {store,act}=fixture();
  act('take',8);
  act('take',8);
  assert.throws(()=>act('take',8));
  assert.throws(()=>apply(store,'save',{...store.products[7],price:100}));
  act('review');
  act('pay');
  assert.equal(store.products[7].stock,0);
  act('start');
  assert.throws(()=>act('take',8));
});

test('An incident blocks capture until resolution and a new review', () => {
  const {store,act}=fixture();
  act('take',3);
  act('review');
  apply(store,'issue',{note:'Producto incorrecto'},+now);
  assert.throws(()=>act('pay'));
  assert.throws(()=>act('back'));
  act('resolve',1);
  assert.throws(()=>act('pay'));
  act('return',3);
  act('take',1);
  act('review');
  act('pay');
  assert.equal(store.issues[0].open,false);
  assert.equal(store.issues[0].items[0].id,3);
  assert.equal(store.sales.at(-1).amount,250);
});

test('Cancelling closes the incident without a sale', () => {
  const {store,act}=fixture();
  const count=store.sales.length;
  act('take',1);
  act('review');
  apply(store,'issue',{note:'Duplicado'});
  act('cancel');
  assert.equal(store.sales.length,count);
  assert.equal(store.issues[0].open,false);
  assert.throws(()=>act('resolve',1));
});

test('Changing the catalogue preserves receipts and validates inputs', () => {
  const {store,act}=fixture();
  act('take',1);
  act('review');
  act('pay');
  apply(store,'save',{...store.products[0],name:'Otro',price:120});
  assert.equal(store.sales.at(-1).items[0].name,'Agua mineral');
  assert.equal(store.sales.at(-1).items[0].price,250);
  const p={name:'Manzana',size:'1 ud.',price:100,stock:4,category:'Comida'};
  for (const invalid of [{price:-1},{stock:1.5},{name:' '},{price:3001}]) {
    assert.throws(()=>apply(store,'save',{...p,...invalid}));
  }
  apply(store,'save',p);
  assert.equal(store.products.at(-1).name,p.name);
});

test('Hotels have independent data and report totals reconcile', () => {
  const {store,act}=fixture();
  const other=seed('Otro',2,now);
  act('take',2);
  act('review');
  act('pay');
  assert.equal(other.products[1].stock,9);
  for (const days of [1,7,30]) {
    const {sales,periods}=report(store,days,now);
    assert.equal(periods[0].reduce((n,b)=>n+b.count,0),sales.length);
    assert.equal(periods[0].reduce((n,b)=>n+b.amount,0),sales.reduce((n,s)=>n+s.amount,0));
    assert.ok(sales.every(s=>s.amount<=hold));
  }
});
