'use strict';
const root = document.querySelector('#kiosk');
const dialog = document.querySelector('dialog');
const notice = document.querySelector('#notice');
const codes = Object.keys(languages);
const t = name => words[name][codes.indexOf(lang)];
const escapeHTML = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;');
const cash = cents => (cents/100).toLocaleString(lang,{style:'currency',currency:'EUR'});
const productName = item => escapeHTML(words.products.find(row=>row[0]===item.name)?.[codes.indexOf(lang)] || item.name);
let lang = 'es';
let hotel = new URLSearchParams(location.search).get('hotel');
const device=new URLSearchParams(location.search).get('device');
let current, busy=false, loading=0, receipt, deadline=0, resetAt=0, toastTimer, pendingPayment;
let sequence=0;
const storageKey='easyco-tab-'+(hotel || 'default')+(device?'-'+device:'');
let tabKey=crypto.randomUUID();
try {
  tabKey=sessionStorage.getItem(storageKey)||tabKey;
  sessionStorage.setItem(storageKey,tabKey);
} catch { /* Without browser storage only the current page can resume this session. */ }

function button(action,label,symbol='',style='',extra='') {
  return `<button type="button" class="${style}" data-action="${action}" ${extra}>${symbol?icon(symbol,23):''}${label}</button>`;
}

function toast(message) {
  notice.textContent=message;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>notice.textContent='',4000);
}

function show(name,body) {
  dialog.dataset.kind=name;
  dialog.innerHTML=`<div class="spread"><h2 id="dialog-title">${t(name)}</h2>
    ${button('close','','close','square',`aria-label="${t('close')}"`)}</div>${body}`;
  if(!dialog.open) dialog.showModal();
}

function pickCard() {
  show('cards',`<p>${current.mode==='stripe_test'?'Stripe · Test':t('local')} · ${cash(3000)}</p>
    ${['approved','declined','insufficient'].map(profile=>
      button('authorize',t(profile),'card',profile==='approved'?'primary':'',`data-id="${profile}"`)).join('')}
    <p>${t('demo')}</p>`);
}

function welcome() {
  return `<main class="welcome"><div class="intro">
    <h1>${t('title')} <span>${t('accent')}</span></h1>
    <p>${t('subtitle')}</p>
    ${button('start',t('start'),'tap','primary hero')}
    <div class="hold">${icon('card')} ${t('hold')} · ${cash(3000)}</div>
  </div><img class="illustration" src="/basket.svg" alt=""></main>`;
}

function catalogue() {
  const auto=current.session.automatic;
  return `<section class="shelf"><h1>${t('choose')}</h1><p>${t(auto?'automatic':'explain')}</p>
    <div class="products">${current.products.map(p=>{
      const qty=current.session.cart[p.id]||0;
      const name=productName(p);
      const counter=(action,label,sign,disabled)=>button(action,'',sign,'square',
        `data-id="${p.id}" aria-label="${t(label)} ${name}" ${disabled?'disabled':''}`);
      return `<article class="product ${qty?'picked':''}">
        <div class="pack ${p.art}">${art(p.art)}</div>
        <b>${name}</b><small>${escapeHTML(p.size)} · ${cash(p.price)}</small>
        ${auto?`<strong>${qty} × ${cash(p.price)}</strong>`:`<div class="spread">${counter('return','remove','minus',!qty)}
        <strong>${p.stock?qty:t('out')}</strong>${counter('take','add','plus',qty>=p.stock)}</div>`}</article>`;
    }).join('')}</div></section>`;
}

function lines(items) {
  return items.map(x=>`<div class="line"><span>${x.qty} × ${productName(x)}</span>
      <b>${cash(x.price*x.qty)}</b></div>`).join('');
}

function basket() {
  const {cart,phase,automatic}=current.session;
  const items=current.products.filter(p=>cart[p.id]).map(p=>({...p,qty:cart[p.id]}));
  const amount=items.reduce((sum,p)=>sum+p.price*p.qty,0);
  const review=phase==='review';
  return `<section class="sheet ${review?'review':'basket'}">
    <h2>${icon('bag',26)}${t(review?'review':'basket')}</h2>
    <div class="items">${lines(items)||'<p>'+t('empty')+'</p>'}</div>
    <div class="line total" aria-live="polite">${t('sum')}<b>${cash(amount)}</b></div>
    <div class="line muted">${t('release')}<b>${cash(3000-amount)}</b></div>
    ${review?
      button('pay',t('pay')+' · '+cash(amount),'check','primary')+
      button('back',t('modify'),'edit')+button('issue',t('issue'),'issues','plain'):
      button('review',t(automatic?.blocked?(automatic.warning?'checkTray':'weighing'):'review'),'bag','primary',items.length&&!automatic?.blocked?'':'disabled')+
      button('cancel',t('cancel'),'','plain')}
  </section>`;
}

function countdown() {
  return `<p class="timer">${t('reset')} <span id="seconds"></span> s</p>`;
}

function ticket() {
  const date=new Date(receipt.at).toLocaleString(lang,{dateStyle:'medium',timeStyle:'short'});
  return `<main class="center"><section class="sheet ticket"><div class="success">${icon('check',34)}</div>
    <h1>${t('complete')}</h1><p>${escapeHTML(current.name)}<br>${t('receipt')} #EC-${receipt.id} · ${date}</p>
    ${lines(receipt.items)}
    <div class="line total">${t('sum')}<b>${cash(receipt.amount)}</b></div>
    <div class="line muted">${t('released')} <b>${cash(3000-receipt.amount)}</b></div>
    <p>${t('demo')}</p>${button('done',t('done'),'check','primary')}${button('print',t('print'),'print')}
    ${countdown()}</section></main>`;
}

function content() {
  const phase=current?.session?.phase;
  if(receipt) return ticket();
  if(current?.pending || current?.mode==='blocked') {
    return `<main class="center"><section class="sheet"><h2>${t('pending')}</h2>
      <p>${t('contact')}</p>${button('retry',t('retry'),'','primary')}</section></main>`;
  }
  if(!current || current.busy || (!phase && !current.products.some(p=>p.stock))) {
    const title=!current?'error':current.busy?'busy':'unavailable';
    return `<main class="center"><section class="sheet"><h2>${t(title)}</h2>
      ${button('retry',t('retry'),'','primary')}</section></main>`;
  }
  if(!phase) return welcome();
  if(phase==='paused') return `<main class="center"><section class="sheet">
    <h2>${icon('clock',26)}${t('paused')}</h2><p>${t('waiting')}</p>
    ${button('retry',t('retry'),'','primary')}${button('cancel',t('cancel'),'','plain')}</section></main>`;
  if(phase==='review') return `<main class="center">${basket()}</main>`;
  return `<main class="shop">${catalogue()}${basket()}</main>`;
}

function render() {
  document.documentElement.lang=lang;
  root.innerHTML=`<header><div class="brand"><img src="/logo.svg" alt="">easyco</div>
    <div class="location">${icon('pin',19)}${escapeHTML(current?.name||'')}</div>
    <div class="controls">
    ${button('language',languages[lang],'globe','language',`aria-label="${t('language')}"`)}
    ${document.fullscreenEnabled?button('full','','expand','square',`aria-label="${t('full')}"`):''}
    </div></header>${content()}
    <footer><span>${icon('card',20)}${t('demo')}</span>
    ${button('help',t('help'),'help','plain')}</footer>`;
  updateClock();
}

async function post(body) {
  const res=await fetch('/api/terminal',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({hotel,device,key:tabKey,...body}),signal:AbortSignal.timeout(12000)});
  const result=await res.json();
  if(!res.ok) throw Object.assign(new Error(result.error),{status:res.status});
  return result;
}

function finish() {
  receipt=null;
  pendingPayment=null;
  resetAt=deadline=0;
  lang='es';
  dialog.close();
  notice.textContent='';
  window.scrollTo(0,0);
  render();
  sync();
}

function accept(result) {
  hotel=result.hotel;
  current=result;
  deadline=result.session ? Date.now()+result.session.until-result.now : 0;
  if(result.receipt) {
    receipt=result.receipt;
    resetAt=Date.now()+35000;
  }
  dialog.close();
  render();
  if(result.reason) {
    const reason=result.reason==='expired'?'expired':result.reason;
    show(reason,'<p>'+t('noCharge')+'</p>'+button('close',t('close'),'','primary'));
  }
}

// A response from a previous poll must never replace a newer cart.
async function sync(quiet=false) {
  if(busy || receipt || quiet && loading) return;
  const token=++sequence;
  loading=token;
  try {
    const result=await post({action:'open'});
    if(token!==sequence) return;
    if(pendingPayment && !result.pending) {
      const match=await post({action:'recover',requestId:pendingPayment});
      if(token!==sequence) return;
      result.receipt=match.receipt;
      pendingPayment=null;
    }
    if(quiet && result.checkoutVersion===current?.checkoutVersion && !!result.busy===!!current?.busy && !!result.pending===!!current?.pending && !result.receipt) return;
    const ended=current?.session && !result.session && !result.receipt;
    if(ended) lang='es';
    accept(result);
    if(ended) toast(t('expired'));
  } catch(e) {
    if(token!==sequence) return;
    if(!quiet || [401,403].includes(e.status) || deadline && Date.now()>=deadline) {
      current=null;
      deadline=0;
      dialog.close();
      render();
    } else toast(t('error'));
  } finally { if(loading===token) loading=0; }
}

async function command(action,data={}) {
  if(busy || !current) return;
  const requestId=crypto.randomUUID();
  const original=current.version;
  if(action==='pay') pendingPayment=requestId;
  busy=true;
  ++sequence;
  root.inert=true;
  dialog.inert=true;
  document.body.classList.add('working');
  let error;
  try {
    const result=await post({action,data,requestId,version:original});
    pendingPayment=null;
    if(action==='cancel') lang='es';
    accept(result);
    if(!['take','return','extend'].includes(action)) window.scrollTo(0,0);
  } catch(e) { error=e; }
  finally {
    busy=false;
    root.inert=dialog.inert=false;
    document.body.classList.remove('working');
  }
  if(error) {
    if(error.status===422 && action==='take') return toast(t('limit'));
    dialog.close();
    if(error.status && error.status<500) pendingPayment=null;
    current=null;
    deadline=0;
    render();
    await sync();
    if(!receipt && !current?.pending) toast(t(error.status===409?'conflict':'error'));
  } else if(data.id) {
    const target=root.querySelector(`[data-action="${action}"][data-id="${data.id}"]`);
    if(target && !target.disabled) target.focus({preventScroll:true});
  }
}

document.addEventListener('click',async e=>{
  const btn=e.target.closest('button[data-action]');
  if(!btn || busy) return;
  const {action,id}=btn.dataset;
  switch(action) {
    case 'language':
      show('language',codes.map(code=>button('lang',languages[code],lang===code?'check':'','',`data-id="${code}"`)).join(''));
      break;
    case 'lang': lang=id; dialog.close(); render(); break;
    case 'help': show('help',`<p>${t('subtitle')}</p><p>${t(current?.session?.automatic?'automatic':'explain')}</p><p>${t('hold')} · ${cash(3000)}</p>`); break;
    case 'full':
      try { if(document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
      catch {toast(t('full')+' · '+t('retry'));}
      break;
    case 'cancel': show('sure','<p>'+t('confirmCancel')+'</p>'+button('confirmCancel',t('cancel'),'','primary')); break;
    case 'confirmCancel': await command('cancel'); break;
    case 'issue':
      show('why',words.reasons.map((row,i)=>button('reason',row[codes.indexOf(lang)],'','',`data-id="${i}"`)).join(''));
      break;
    case 'reason': await command('issue',{note:words.reasons[+id][0]}); break;
    case 'close': dialog.close(); break;
    case 'retry': await sync(); break;
    case 'done': finish(); break;
    case 'print': window.print(); break;
    case 'take': case 'return': await command(action,{id:+id}); break;
    case 'start': pickCard(); break;
    case 'authorize': await command('start',{profile:id}); break;
    case 'back': case 'review': case 'extend': case 'pay': await command(action); break;
  }
});

function updateClock() {
  const target=document.querySelector('#seconds');
  if(target) target.textContent=Math.max(0,Math.ceil(((resetAt||deadline)-Date.now())/1000));
}

setInterval(()=>{
  if(busy) return;
  const now=Date.now();
  if(receipt && now>=resetAt) return finish();
  if(deadline && now>=deadline) {
    dialog.close();
    deadline=0;
    lang='es';
    root.innerHTML='<main class="center"><img width="56" src="/logo.svg" alt="Easyco"></main>';
    sync();
    return;
  }
  if(deadline && deadline-now<=30000 && (!dialog.open || dialog.dataset.kind!=='idle')) {
    show('idle',countdown()+button('extend',t('continue'),'clock','primary'));
  }
  updateClock();
},500);
setInterval(()=>{
  if(!document.hidden && (current?.pending || current?.session || current?.busy)) sync(true);
},2000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden) sync(true);});
if(device) setInterval(()=>{
  if(!document.hidden && current && !current.session && !current.busy && !current.pending && !dialog.open) sync(true);
},15000);
window.addEventListener('pageshow',e=>{ if(e.persisted) finish(); });
sync();
