// The file download uses the standalone simulator. HTTP always requires the API.
const hosted = location.protocol !== 'file:';
let directory, version, activity=[], waiting=false, generation=0;
const selected = () => directory.hotels[locationId];
const manager = () => !hosted || selected().owner===directory.me.id;

async function request(path, data) {
  const options = {cache:'no-store',signal:AbortSignal.timeout(15000)};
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
  version=result.version;
  activity=result.activity;
}

async function openHotel(id, nextPage=page, list=null) {
  if(waiting) return;
  lock(true);
  try {
    const next = list || await request('open',{});
    const index = Math.max(0,next.hotels.findIndex(h=>h.id===id));
    const hotel = next.hotels[index];
    const result = await request('state?hotel='+hotel.id);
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
  if (!directory || waiting || modal.open || document.hidden || page==='company' ||
      document.activeElement?.matches('input,select,textarea')) return;
  const token=++generation;
  const hotel=selected();
  try {
    const result=await request('state?hotel='+hotel.id+'&version='+version);
    if(token!==generation || modal.open || result.unchanged ||
      document.activeElement?.matches('input,select,textarea')) return;
    setSnapshot(hotel,result);
    render();
  } catch(e) {
    if(token!==generation) return;
    if(e.status===403 || e.status===401) await openHotel(null,'home');
    else alertUser(e);
  }
}

async function sendCommand(action,data) {
  if(waiting) return false;
  lock(true);
  let error;
  try {
    const result=await request('command',{
      hotel:selected().id,action,data,version,requestId:crypto.randomUUID()
    });
    version=result.version;
    activity=[result.event,...activity].slice(0,20);
    Object.assign(store,result.state);
    if(result.receipt) store.sales.push(result.receipt);
    modal.close();
    render();
    return true;
  } catch(e) { error=e; }
  finally {lock(false);}
  if(error.status===409 || error.status===403 || !error.status) await openHotel(selected().id);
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
  extend:'Sesión ampliada',start:'Preautorización simulada',take:'Producto retirado',return:'Producto devuelto',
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
