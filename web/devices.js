const sensorQuery=new URLSearchParams(location.hash.split('?')[1]||'');
let deviceFocus=location.hash.startsWith('#sensores?')?sensorQuery.get('device'):null;
const livePurchases=()=>Object.entries(store.checkouts||{}).filter(([,c])=>c.session||c.pending);
const purchasesOpen=()=>livePurchases().length>0;
const checkoutName=id=>esc(Easyco.fridge(store,id)?.name||'Terminal general');

function focusCheckout() {
  if(!store.checkouts) return;
  if(deviceFocus && !Easyco.fridge(store,deviceFocus)) {
    deviceFocus=null;
    page='devices';
  }
  const checkout=store.checkouts[deviceFocus||'general'];
  store.session=checkout?.session||null;
  store.pending=checkout?.pending||null;
}

function checkoutSummary(c) {
  if(c?.pending) return 'Pago pendiente';
  if(!c?.session) return 'Disponible';
  const items=Easyco.lines(store,c.session.cart);
  const phase={shopping:'Compra',review:'Revisión',paused:'Incidencia'}[c.session.phase];
  return phase+' · '+items.reduce((n,i)=>n+i.qty,0)+' uds. · '+money(Easyco.total(items));
}

function currentDevice() {
  const id=store.session?store.session.device:deviceFocus;
  return Easyco.fridge(store,id);
}
function deviceTerminal(id) {
  return '/terminal?hotel='+selected().id+(id?'&device='+id:'');
}
function deviceStatus(d) {
  const checkout=store.checkouts?.[d.id];
  if(checkout?.pending) return ['Pago pendiente','warning'];
  if(checkout?.session?.phase==='paused') return ['Incidencia','warning'];
  if(checkout?.session) return ['En uso','busy'];
  if(d.paused) return ['En pausa','paused'];
  if(d.usb?.warning) return ['Revisar peso','warning'];
  if(!d.trays.some(t=>t.stock)) return ['Sin stock','warning'];
  if(!d.usb) return ['Sin datos USB','quiet'];
  return Date.now()-d.usb.at<60000?['Lectura reciente','recent']:['Sin lectura reciente','quiet'];
}
function readingStamp(r) {
  return r?short(r.at)+' · '+time(r.at)+' · #'+r.seq:'Sin lecturas';
}
function deviceCard(d) {
  const [status,tone]=deviceStatus(d);
  const own=manager(),checkout=store.checkouts?.[d.id];
  const active=checkout?.session||checkout?.pending;
  const total=d.trays.reduce((n,t)=>n+t.stock,0);
  const last=d.usb;
  return `<article class="cooler">
    <div class="spread"><div><h2>${esc(d.name)}</h2><small>${icon('pin',15)} ${esc(d.location)}</small></div>
      <span data-status="${d.id}" class="devicePill ${tone}">${status}</span></div>
    ${active?`<div class="liveSummary">${checkoutSummary(checkout)}</div>`:''}
    <div class="trayList">${d.trays.map(t=>{
      const p=store.products.find(p=>p.id===t.id);
      return `<div class="row">${art(p.art)}
        <div><b>${esc(p.name)}</b><small>B${t.id} · ${t.unit} g/ud.</small></div>
        <div><b>${t.stock} uds.</b><small>${last?last.grams[t.id]+' g USB':'Peso sin medir'}</small></div></div>`;
    }).join('')}</div>
    <div class="spread reading"><span>${d.trays.length} bandejas · ${total} uds.</span>
      <span>${last?.diagnostic?'Control USB':'USB'} · ${readingStamp(last)}</span></div>
    ${last?.warning?`<p class="scaleWarn">${esc(last.warning)}</p>`:''}
    ${d.demo?`<small>Simulación · ${readingStamp(d.demo)} ${esc(d.demo.warning)}</small>`:''}
    <div class="deviceActions">
      ${own&&!purchasesOpen()?button('checkDevice','Verificar USB','sensors','link',d.id):''}
      ${checkout?.pending?button('go','Ver pagos','card','primary','payments'):
        own && !d.paused && (active||total)?button('deviceSensors',active?'Ver sesión':'Sensores','sensors','primary',d.id):''}
      ${own&&!d.paused?`<a href="/#sensores?hotel=${selected().id}&device=${d.id}" target="_blank" rel="noopener">Sensores en otra pestaña ↗</a>`:''}
      ${!d.paused?`<a href="${deviceTerminal(d.id)}" target="_blank" rel="noopener">${icon('terminal',17)} Terminal</a>`:''}
      ${own?button('editDevice',purchasesOpen()?'Detalles':'Configurar','edit','link',d.id):''}
      ${own&&!purchasesOpen()?button('pauseDevice',d.paused?'Reactivar':'Pausar','','link',d.id):''}
    </div>
  </article>`;
}
function devicesView() {
  const devices=store.devices||[];
  const trays=devices.flatMap(d=>d.trays);
  const issues=devices.filter(d=>deviceStatus(d)[1]==='warning').length;
  return `<article class="fleetHead">
    <div><h2>${esc(selected().name)}</h2>
      <p>Una compra por nevera. Para usar varios controladores USB, abre los sensores de cada nevera en una pestaña independiente.</p></div>
    ${button('refresh','Actualizar','','link')}</article>
    ${!devices.length?`<article class="fleetEmpty">
      <div class="coldCase" aria-hidden="true">${['water','juice','chocolate','coffee'].map(art).join('')}</div>
      <h2>Tu primera nevera</h2>
      <p>Asigna los productos de cada bandeja y su peso con envase. Aquí verás el stock y las últimas lecturas de cada nevera.</p>
      ${!manager()?'<small>El administrador puede registrar las neveras.</small>':
        !store.products.length?button('go','Crear productos','stock','primary','stock'):
          button('editDevice','Registrar nevera','plus','primary')}</article>`:
    `<div class="fleetStats">${[[devices.length,'Neveras'],[trays.length,'Bandejas'],
        [trays.reduce((n,t)=>n+t.stock,0),'Unidades asignadas'],[issues,'Con avisos']].map(([n,k])=>
        `<div><b>${n}</b><small>${k}</small></div>`).join('')}</div>
      ${purchasesOpen()?`<p><b>${livePurchases().length} en curso</b> · La configuración se habilita cuando terminan todas las compras.</p>`:''}
      ${store.checkouts?.general?.session||store.checkouts?.general?.pending?`<article class="spread fleetHead"><b>Terminal general · ${checkoutSummary(store.checkouts.general)}</b>${button('focusPurchase','Ver sesión','','link','general')}</article>`:''}
      <div class="fleetGrid">${devices.map(deviceCard).join('')}</div>`}`;
}
function editDevice(id) {
  const d=Easyco.fridge(store,id);
  if(!d && purchasesOpen()) return notify('Finaliza primero la compra.');
  if(!store.products.length) return go('stock');
  const example=d?JSON.stringify({device:d.id,seq:1,
    grams:Object.fromEntries(d.trays.map(t=>[t.id,t.unit*t.stock]))}):'';
  show(d?'Configurar nevera':'Registrar nevera',`
    <form id="deviceForm" data-id="${id}">
    <fieldset ${purchasesOpen()?'disabled':''}>
    <div class="deviceFields">
      <label>Nombre<input name="name" required maxlength="50" placeholder="Nevera 01" value="${esc(d?.name||'')}"></label>
      <label>Ubicación<input name="location" required maxlength="50" placeholder="Vestíbulo" value="${esc(d?.location||'')}"></label>
    </div>
    <h3>Bandejas</h3><p>Marca un producto por bandeja. Indica las unidades que colocas y el peso de una unidad con envase.</p>
    <div class="traySetup">${store.products.map(p=>{
      const t=d?.trays.find(t=>t.id===p.id);
      const max=Easyco.freeStock(store,p,id||null);
      return `<div class="trayRow"><label><input type="checkbox" name="sku" value="${p.id}" ${t?'checked':''}>
        <span>B${p.id} · ${esc(p.name)}<small>Máximo ${max} uds.</small></span></label>
        <label>Unidades<input type="number" min="0" max="${max}" name="stock${p.id}" required value="${t?.stock??Math.min(1,max)}" ${t?'':'disabled'}></label>
        <label>Gramos<input type="number" min="1" max="10000" name="unit${p.id}" required value="${t?.unit||p.grams||''}" ${t?'':'disabled'}></label></div>`;
    }).join('')}</div>
    ${purchasesOpen()?'':'<button class="primary">Guardar nevera</button>'}</fieldset></form>
    ${d?`<p>Lectura inicial de ejemplo para este controlador USB</p><code class="frameExample">${esc(example)}</code>`:''}`);
}
async function saveDevice(form) {
  const fields=new FormData(form);
  const trays=fields.getAll('sku').map(key=>({
    id:Number(key),stock:Number(fields.get('stock'+key)),unit:Number(fields.get('unit'+key))
  }));
  if(await commit('device',{id:form.dataset.id||null,name:fields.get('name'),
    location:fields.get('location'),trays})) notify('Nevera guardada.');
}
document.addEventListener('change',e=>{
  if(e.target.name!=='sku') return;
  for(const input of e.target.closest('.trayRow').querySelectorAll('input[type=number]'))
    input.disabled=!e.target.checked;
});

// A maintenance read never authorizes payment or changes the book stock.
async function checkUSB(id) {
  if(waiting || sensorBusy() || !manager() || purchasesOpen()) return;
  if(!navigator.serial) return notify('Este navegador no ofrece acceso al puerto serie.');
  const hotel=selected().id, initial=version;
  let reader,port,timer,frame;
  lock(true);
  try {
    port=await navigator.serial.requestPort();
    await port.open({baudRate:115200});
    reader=port.readable.getReader();
    timer=setTimeout(()=>reader.cancel().catch(()=>{}),12000);
    notify('Esperando un peso estable del controlador…');
    const decoder=new TextDecoder();
    let buffer='';
    while(!frame) {
      const {value,done}=await reader.read();
      if(done) throw Error();
      buffer+=decoder.decode(value,{stream:true});
      const lines=buffer.split('\n');
      buffer=lines.pop();
      if(buffer.length>3800) throw Error();
      for(const line of lines) {
        if(!line.trim()) continue;
        frame=JSON.parse(line);
        if(frame?.device!==id) return notify('Este controlador no corresponde a la nevera seleccionada.');
        break;
      }
    }
  } catch(e) {
    if(e.name!=='NotFoundError') notify('No se pudo leer el controlador. Revisa el puerto y el formato.');
    return;
  } finally {
    clearTimeout(timer);
    reader?.releaseLock();
    if(port) await port.close().catch(()=>{});
    lock(false);
  }
  if(page!=='devices'||initial!==version||selected().id!==hotel) return;
  const {device,seq,grams}=frame;
  if(await commit('checkDevice',{id,device,seq,grams}))
    notify(Easyco.fridge(store,id).usb.warning||'Los pesos coinciden con el inventario.');
}

// Recency changes even when the server reports an unchanged version.
setInterval(()=>{
  if(!directory || page!=='devices' || document.hidden) return;
  for(const badge of document.querySelectorAll('[data-status]')) {
    const d=Easyco.fridge(store,badge.dataset.status);
    if(!d) continue;
    const [label,tone]=deviceStatus(d);
    badge.textContent=label;
    badge.className='devicePill '+tone;
  }
},5000);
