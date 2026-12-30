// The file download uses the standalone simulator. HTTP always requires the API.
const hosted = location.protocol !== 'file:';
let historyDirty=false, polling=false;
let directory, version, records=[], gateway='local', activity=[], waiting=false, generation=0;
const selected = () => directory.hotels[locationId];
const manager = () => !hosted || selected().owner===directory.me.id;

async function request(path, data) {
  const options = {cache:'no-store',signal:AbortSignal.timeout(path==='billing'?26000:15000)};
  if (data) Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const res = await fetch('/api/'+path,options);
  const result = await res.json();
  if (!res.ok) throw Object.assign(new Error(result.error),{status:res.status});
  return result;
}

function alertUser(error) {
  const message = error.status ? error.message : 'Conexión interrumpida. Actualiza para comprobar el estado.';
  if (modal.open) $('.modal-error').textContent=message;
  else notify(message);
}

function lock(value) {
  waiting=value;
  $('#shell').inert=value;
  modal.inert=value;
  document.body.classList.toggle('waiting',value);
  if(value) generation++;
}

function setSnapshot(hotel, result) {
  const initial = Easyco.seed(hotel.name,hotel.template,new Date(hotel.start));
  initial.sales.push(...result.sales);
  store = Object.assign(initial,result.state);
  historyDirty=false;
  version=result.version;
  activity=result.activity;
  records=result.payments;
  gateway=result.mode;
}

async function openHotel(id, nextPage=page, list=null) {
  if(waiting) return;
  lock(true);
  try {
    const next = list || await request('open',{});
    const index = Math.max(0,next.hotels.findIndex(h=>h.id===id));
    const hotel = next.hotels[index];
    const result = await request('state?hotel='+hotel.id+(nextPage==='operations'?'&ops=1':''));
    rememberFeed(hotel.id,result.monitor);
    if(directory && selected().id!==hotel.id) deviceFocus=null;
    directory=next;
    locationId=index;
    hotels=next.hotels.map(h=>h.owner===next.me.id?h.name:h.company+' · '+h.name);
    setSnapshot(hotel,result);
    go(nextPage);
  } catch(e) {
    modal.close();
    const message = e.status ? e.message : 'Comprueba la conexión y vuelve a intentarlo.';
    $('#shell').innerHTML=`<article class="welcome"><img src="logo.svg" width="36" alt="Easyco">
      <h2>No se pudo abrir la empresa</h2><p>${esc(message)}</p>
      ${button('retry','Volver a conectar','','primary')}</article>`;
    directory=null;
  } finally {lock(false);}
}

async function refresh() {
  if (!directory || polling || waiting || modal.open || document.hidden || page==='company' || page==='billing' ||
      document.activeElement?.matches('input,select,textarea')) return;
  const token=++generation;
  const hotel=selected();
  const live=page==='operations';
  polling=true;
  try {
    const result=await request('state?hotel='+hotel.id+(historyDirty?'':'&version='+version)+(live?'&ops=1':''));
    if(token!==generation || modal.open || document.activeElement?.matches('input,select,textarea')) return;
    const previous=live && page==='operations' && !opsExample && result.unchanged?opsSignals():null;
    rememberFeed(hotel.id,result.monitor);
    if(!result.unchanged) {
      setSnapshot(hotel,result);
      render();
    } else if(page==='planning' && !planExample && Date.now()-planRendered>=60000) render();
    else if(previous!==null && previous!==opsSignals()) render();
    else if(live && $('#opsSync')) $('#opsSync').innerHTML=feedLabel();
  } catch(e) {
    if(token!==generation) return;
    if(e.status===403 || e.status===401) await openHotel(null,'home');
    else if(live && page==='operations') {
      if(operationsFeed?.hotel===hotel.id) operationsFeed.failed=true;
      else operationsFeed={hotel:hotel.id,failed:true};
      if($('#opsSync')) $('#opsSync').innerHTML=feedLabel();
    } else alertUser(e);
  } finally {polling=false;}
}

async function sendCommand(action,data) {
  if(waiting) return false;
  lock(true);
  let error;
  try {
    const result=await request('command',{
      hotel:selected().id,device:deviceFocus,action,data,version,requestId:crypto.randomUUID()
    });
    if(result.version!==version+1) historyDirty=true;
    version=result.version;
    activity=[result.event,...activity].slice(0,20);
    Object.assign(store,result.state);
    if(result.receipt) store.sales.push(result.receipt);
    if(result.payment) records=[result.payment,...records].slice(0,100);
    modal.close();
    render();
    if(result.payment?.reason) {
      notify(cardProfiles[result.payment.reason]||'La reserva se canceló sin cobro.');
      return false;
    }
    return true;
  } catch(e) { error=e; }
  finally {lock(false);}
  if(error.status===409 || error.status===403 || error.status>=500 || !error.status) await openHotel(selected().id);
  alertUser(error);
  return false;
}

async function manageCompany(action,fields) {
  if(waiting) return;
  lock(true);
  let result;
  try { result=await request('manage',{action,...fields}); }
  catch(e) {alertUser(e);return;}
  finally {lock(false);}
  const id=result.selected || selected().id;
  await openHotel(id,result.selected?'stock':'company',result);
  if(directory) notify(result.selected?'Establecimiento creado. Añade tu primer producto.':'Empresa actualizada.');
}

const labels = {
  checkDevice:'Comprobación de peso por USB',device:'Nevera configurada',pauseDevice:'Disponibilidad de nevera actualizada',
  arm:'Sensores activados',weigh:'Peso registrado',seal:'Pesaje cerrado',
  declined:'Tarjeta rechazada',extend:'Sesión ampliada',start:'Preautorización simulada',take:'Producto retirado',return:'Producto devuelto',
  review:'Revisión de la cesta',back:'Cesta reabierta',pay:'Pago simulado confirmado',
  issue:'Incidencia abierta',resolve:'Incidencia revisada',cancel:'Sesión cancelada',save:'Catálogo actualizado'
};
function companyView() {
  const {me,members}=directory;
  const mine=directory.hotels.filter(h=>h.owner===me.id);
  return `<div class="company">
    <article><div class="spread"><h2>${esc(me.company)}</h2>${button('rename','Editar','edit','link')}</div>
      <p>Tu código de operador permite que otra empresa te añada a su equipo.</p>
      <input class="code" readonly aria-label="Mi código" value="${me.id}">
      <div class="spread section"><h2>Establecimientos</h2>${button('addHotel','Añadir','plus','link')}</div>
      ${mine.map(h=>`<div class="spread entry"><div>${esc(h.name)}<small>${h.template?'Datos de ejemplo':'Catálogo propio'}</small></div>
        ${button('selectHotel','Abrir','','link',h.id)}</div>`).join('')}
    </article>
    <article><div class="spread"><h2>Mi equipo</h2>${button('grant','Añadir operador','plus','link')}</div>
      <p>Los operadores pueden consultar tus establecimientos, simular ventas y revisar incidencias. Solo tú puedes modificar el catálogo y gestionar el equipo.</p>
      <div class="spread entry"><b>Mi cuenta</b><span class="badge">Administrador</span></div>
      ${members.map(m=>`<div class="spread entry"><div>${esc(m.company)}<small>Operador · ${m.id.slice(0,8)}</small></div>
        ${button('revoke','Retirar acceso','','link',m.id)}</div>`).join('')}
      <p class="note">El acceso a la aplicación privada se gestiona por separado. Añadir a una persona aquí no le envía correos ni cambia la visibilidad del sitio.</p>
    </article>
    <article class="journal"><div class="spread"><h2>Actividad · ${esc(selected().name)}</h2>${button('refresh','Actualizar','','link')}</div>
      ${activity.map(e=>`<div class="spread entry"><span>${labels[e.action]}</span><small>${short(e.at)} · ${time(e.at)} · #${e.version}</small></div>`).join('') || empty('Las nuevas operaciones aparecerán aquí.')}
    </article></div>`;
}

function companyForm(action,id) {
  if(action==='revoke') {
    const member=directory.members.find(m=>m.id===id);
    show('Retirar acceso',`<p>¿Quitar a ${esc(member.company)} de todos tus establecimientos?</p>
      ${button('confirmRevoke','Retirar acceso','','primary',id)}`);
    return;
  }
  const [title,label,value]={
    addHotel:['Nuevo establecimiento','Nombre del establecimiento',''],
    grant:['Añadir operador','Código de la otra cuenta',''],
    rename:['Editar empresa','Nombre de tu empresa',directory.me.company]
  }[action];
  show(title,`<form id="companyForm" data-operation="${action}"><label>${label}
    <input required name="${action==='grant'?'code':'name'}" maxlength="${action==='grant'?36:60}" value="${esc(value)}"></label>
    ${action==='grant'?'<p>Usa el código que figura en Mi empresa de la otra cuenta. Se concederá acceso a todos tus establecimientos.</p>':''}
    <button class="primary">${action==='grant'?'Conceder acceso':'Guardar'}</button></form>`);
}

const gatewayNames={local:'Simulador local',stripe_test:'Stripe · Pruebas',blocked:'Configuración no válida'};
const outcomeNames={authorized:'Preautorización',declined:'Rechazo',captured:'Cobro',canceled:'Cancelación'};
const cardProfiles={approved:'Pago aprobado',declined:'Tarjeta rechazada',insufficient:'Fondos insuficientes'};
function cardPicker() {
  show('Tarjetas de prueba',`<p>${gatewayNames[gateway]} · 30,00 €</p>
    <div class="profiles">${Object.entries(cardProfiles).map(([id,name])=>
      button('authorize',name,'card',id==='approved'?'primary':'',id)).join('')}</div>
    <p>No se utilizan tarjetas ni fondos reales.</p>`);
}
function paymentsView() {
  const sums=records.reduce((a,p)=>({captured:a.captured+p.captured,released:a.released+p.released,
    declined:a.declined+Number(p.outcome==='declined')}),{captured:0,released:0,declined:0});
  const active=livePurchases();
  const pending=active.filter(([,c])=>c.pending).length;
  const status=pending?pending+' por comprobar':active.length?active.length+' en curso':'Sin reserva activa';
  const info=gateway==='local'?'Las operaciones se procesan en Easyco sin contactar con un banco.':
    gateway==='stripe_test'?'Conexión de prueba con Stripe. Se utilizan tarjetas ficticias.':
    'Solo se admiten credenciales de prueba. No se puede iniciar una compra.';
  return `<article class="payment-top">
    <div class="spread"><h2>${gatewayNames[gateway]}</h2><span class="badge ${pending?'warn':''}">${status}</span></div>
    <p>${pending?'Solo se bloquea la cesta con el pago pendiente. Comprueba esa operación antes de continuar.':info}</p>
    ${active.map(([id,c])=>`<div class="spread liveSummary"><div><b>${checkoutName(id)}</b>
       <small>${checkoutSummary(c)}</small></div>
       ${c.pending?(manager()?button('reconcile','Comprobar operación','card','primary',c.pending.id):''):
        button('focusPurchase','Ver sesión','demo','link',id)}</div>`).join('')}
    ${!active.length && gateway!=='blocked'?button('start','Probar una tarjeta','card','primary'):''}
    </article>
    <article class="table">
    <div class="spread"><h2>Últimos movimientos</h2>${button('refresh','Actualizar','','link')}</div>
    ${records.length?`<div class="payment-summary">
      <span>Cobrado <b>${money(sums.captured)}</b></span>
      <span>Liberado <b>${money(sums.released)}</b></span>
      <span>Rechazos <b>${sums.declined}</b></span>
      <small>Totales de los últimos ${records.length} movimientos</small></div>
    ${table(['Fecha','Operación','Referencia','Reserva inicial','Cobrado','Liberado','Recibo'],records.map(p=>`<tr>
      <td>${short(p.at)} · ${time(p.at)}<small>${p.device?checkoutName(p.device):'—'}</small></td><td><span class="badge ${p.reason?'warn':''}">${outcomeNames[p.outcome]}</span>
      ${p.reason?'<small>'+esc(cardProfiles[p.reason]||'Reserva caducada')+'</small>':''}</td>
      <td><span title="${esc(p.reference)}">…${esc(p.reference.slice(-9))}</span><small>${gatewayNames[p.mode]}</small></td>
      <td>${money(p.held)}</td><td>${money(p.captured)}</td><td>${money(p.released)}</td>
      <td>${p.sale?(store.sales.some(s=>s.id===p.sale)?button('receipt',ref(p.sale),'','link',p.sale):ref(p.sale)):'—'}</td></tr>`))}`:
      empty('Prueba una tarjeta para ver aquí la reserva, el cobro o el rechazo.')}</article>`;
}
async function reconcilePayment(id) {
  if(waiting) return;
  lock(true);
  try { await request('reconcile',{hotel:selected().id,id}); }
  catch(e) {alertUser(e);return;}
  finally {lock(false);}
  await openHotel(selected().id,'payments');
  notify('Operación comprobada. Consulta los últimos movimientos.');
}
