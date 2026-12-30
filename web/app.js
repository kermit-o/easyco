const $ = selector => document.querySelector(selector);
const money = cents => (cents/100).toLocaleString('es-ES',{style:'currency',currency:'EUR'});
const fmt = (date,options) => new Date(date).toLocaleString('es-ES',options);
const short = date => fmt(date,{day:'numeric', month:'short'}).replace('.','');
const time = date => fmt(date,{hour:'2-digit',minute:'2-digit'});
const ref = id => '#EC-'+String(id).padStart(4,'0');
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
let hotels = ['Hotel Central · Bruselas','Hotel Norte · Amberes'];
const pages = {home:'Resumen',operations:'Operaciones',sales:'Ventas',stock:'Inventario',planning:'Reposición',issues:'Incidencias',demo:'Simulador',sensors:'Sensores',hardware:'Hardware',devices:'Neveras',company:'Mi empresa',billing:'Suscripciones',payments:'Pagos de prueba'};
const periods = {1:'Hoy',7:'Últimos 7 días',30:'Últimos 30 días'};
const modal = $('dialog');
let locationId = 0, page='home', days=7, limit=20, filter='', query='', timer;
let store, saved, baseCount, memoryOnly=false;
const cache = {};
const key = () => 'easyco-v1-'+locationId;
function loadHotel() {
  let json;
  try {json = localStorage.getItem(key());} catch {memoryOnly=true;}
  saved = memoryOnly ? cache[key()] : json;
  const data = saved ? JSON.parse(saved) : {start:Date.now()};
  store = Easyco.seed(hotels[locationId],locationId+1,new Date(data.start));
  baseCount = store.sales.length;
  if (data.products) {
    Object.assign(store,{products:data.products,issues:data.issues,session:data.session});
    store.sales.push(...data.sales);
  }
  store.start = data.start;
}

function notify(message) {
  clearTimeout(timer);
  $('#notice').textContent=message;
  timer=setTimeout(()=>$('#notice').textContent='',3600);
}

async function commit(action, data) {
  if(hosted) return sendCommand(action,data);
  try {
    if (!memoryOnly && localStorage.getItem(key()) !== saved) {
      loadHotel();
      modal.close();
      render();
      throw Error('Otra pestaña cambió los datos. Revisa el estado actualizado.');
    }
    Easyco.apply(store,action,data);
  } catch (e) {
    if (modal.open) $('.modal-error').textContent=e.message;
    else notify(e.message);
    return false;
  }
  const {start,products,issues,session,sales} = store;
  saved = JSON.stringify({start,products,issues,session,sales:sales.slice(baseCount)});
  cache[key()]=saved;
  try {if (!memoryOnly) localStorage.setItem(key(),saved);}
  catch {memoryOnly=true;}
  modal.close();
  render();
  return true;
}

function select(name, opts, value, iconName, label) {
  return `<label class="select">${icon(iconName,18)}<select id="${name}" aria-label="${label}">`+
    Object.entries(opts).map(([id,title])=>`<option value="${id}" ${id==value?'selected':''}>${esc(title)}</option>`).join('')+
    `</select>${icon('down',16)}</label>`;
}
const button=(action,label,symbol='',style='',id='')=>
  `<button class="${style}" data-action="${action}" data-id="${id}">${symbol?icon(symbol,18):''}${label}</button>`;
const dateSelect = () => select('days',periods,days,'calendar','Período');
const countOpen = () => store.issues.filter(i=>i.open).length;
const empty = text => `<p class="empty">${text}</p>`;
function render() {
  if(hosted) focusCheckout();
  if(hosted && manager() && (store.session?.sensor||store.session?.device) && page==='demo' &&
    store.session.phase==='shopping' && !store.pending) page='sensors';
  if(page==='sensors' && store.session?.phase==='review' && !store.session.terminal) page='demo';
  const num = countOpen();
  const heading = page==='home' ? 'Resumen general' : page==='hardware' ? 'Banco de pruebas' : page==='operations' ? 'Centro de operaciones' : page==='planning' ? 'Inventario inteligente' : pages[page]+
    (hosted && page==='demo' && deviceFocus?' · '+checkoutName(deviceFocus):'');
  const content = {home:overview,operations:operationsView,sales:salesView,stock:inventory,planning:planningView,issues:issuesView,demo:simulator,sensors:sensorsView,hardware:hardwareView,devices:devicesView,company:companyView,billing:billingView,payments:paymentsView};
  const nav = (id) => button('go',pages[id]+(id==='issues'&&num?`<b class="count">${num}</b>`:''),id,page===id?'active':'',id);
  $('#shell').innerHTML = `
    <aside><div class="brand"><img src="logo.svg" alt="" width="34">easyco</div>
      <nav><small>Gestión</small>${['home',...(hosted?['operations']:[]),'sales','stock',...(hosted?['planning','devices']:[]),'issues',...(hosted?['payments']:[])].map(nav).join('')}
        <small>Herramientas</small>${hosted?`<a class="terminal-link" href="/terminal?hotel=${selected().id}" target="_blank" rel="noopener">${icon('terminal')}Terminal</a>`:''}${hosted&&manager()?nav('sensors')+nav('hardware'):''}${nav('demo')}${hosted?nav('company'):''}${hosted&&manager()?nav('billing'):''}
      </nav>
      <div class="bottom">${button('help','Guía rápida','help','plain')}
        <div class="profile"><b>${manager()?'AD':'OP'}</b><div>${manager()?'Administrador':'Operador'}<span>${hosted?esc(selected().company):'Cuenta demo'}</span></div></div>
      </div>
    </aside>
    <div id="overlay" data-action="menu"></div>
    <div class="workspace"><header>${button('menu','<span class="sr">Menú</span>','menu','plain mobile')}
      ${select('hotel',hotels,locationId,'shop','Establecimiento')}
      <div class="header-right"><span class="mode">${hosted?'Demo conectada':memoryOnly?'Sin guardar':'Demo local'}</span>
      ${page==='demo'?button('go','Ver panel','home','','home'):button('go',store.session?.terminal?'Ver sesión':store.session?'Continuar compra':'Simular compra','demo','primary','demo')}</div>
    </header>
    <main><div class="title"><h1>${heading}</h1>
      ${['home','sales'].includes(page)?dateSelect():page==='devices'&&manager()&&store.devices?.length&&!purchasesOpen()?button('editDevice','Registrar nevera','plus','primary'):page==='stock'&&manager()?button('new','Añadir producto','plus','primary'):''}
    </div>${content[page]()}</main></div>`;
  document.title=heading+' · Easyco';
}

function overview() {
  const report=Easyco.report(store,days);
  const [current,previous]=report.periods;
  const totals = series => {
    const sum = key => series.reduce((v,s)=>v+s[key],0);
    return [sum('amount'),sum('count'),sum('amount')/(sum('count')||1),sum('units')];
  };
  const old=totals(previous);
  const cards=totals(current).map((value,i)=>{
    const pct = old[i] ? Math.round((value/old[i]-1)*1000)/10 : null;
    const series=current.map(b=>totals([b])[i]);
    return `<article class="metric m${i}">
      <div class="row"><i>${icon(['euro','bag','ticket','stock'][i],18)}</i>${['Ingresos','Ventas','Ticket medio','Artículos vendidos'][i]}</div>
      <strong>${i%2?value:money(value)}</strong>
      <div class="delta ${pct<0?'negative':''}" title="Variación frente al período anterior">${pct===null?'Sin base':(pct>0?'+':'')+pct.toLocaleString('es-ES')+' %'}</div>
      ${spark(series,i)}</article>`;
  }).join('');
  return `<div class="metrics">${cards}</div><div class="split">
    <article><h2>Evolución de ingresos</h2>${chart(report)}</article>
    <article><h2>Productos más vendidos</h2><div class="ranking">${report.ranking.slice(0,5).map(([id,qty])=>{
      const p=store.products.find(x=>x.id===id);
      return `<div class="rank"><i>${art(p.art)}</i><span>${esc(p.name)}</span><b>${qty} <em>uds.</em></b></div>`;
    }).join('')||empty('Aún no hay ventas en este período.')}</div></article></div>
    <article class="table"><div class="spread"><h2>Últimas ventas</h2>${button('go','Ver todas','','link','sales')}</div>
    ${salesTable(report.sales.slice(0,5))}</article>`;
}

function chart({periods,start}) {
  const [now,before]=periods.map(list=>list.map(b=>b.amount));
  const top=Math.max(400,Math.ceil(Math.max(...now,...before)/4000)*4000);
  const label=i=>days===1?String(i).padStart(2,'0')+' h':short(Easyco.day(start,i));
  const path=line(now,600,200,top);
  const ticks=Array.from({length:days===7?7:6},(_,i)=>Math.round(i*(now.length-1)/(days===7?6:5)));
  return `<div class="legend"><span>Período actual</span><span>Período anterior</span></div>
    <div class="plot">
      ${[0,1,2,3,4].map(i=>`<div class="gridline" style="top:${25*i}%"><span>${(4-i)*top/400} €</span></div>`).join('')}
      <svg viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="wash" x2="0" y2="100%"><stop stop-color="#6555ff" stop-opacity=".24"/><stop offset="1" stop-color="#6555ff" stop-opacity=".01"/></linearGradient></defs>
        <path d="${path} L600 200H0Z" fill="url(#wash)"/>
        <path d="${line(before,600,200,top)}" stroke="#bac1d1" stroke-dasharray="5 6" stroke-width="2" fill="none"/>
        <path d="${path}" stroke="#5249ef" stroke-width="3" fill="none"/>
      </svg>
      ${ticks.map(i=>`<span class="tick" style="left:${100*i/(now.length-1)}%">${label(i)}</span>`).join('')}
      ${now.map((val,i)=>`<div class="point" tabindex="0" style="left:${100*i/(now.length-1)}%;width:${100/now.length}%;--y:${100-val*100/top}%"><div style="left:${i<2?'10%':i>now.length-3?'auto':'50%'};right:${i>now.length-3?'10%':'auto'};transform:translateX(${i<2||i>now.length-3?'0':'-50%'})">${label(i)} · ${money(val)}<br>Anterior · ${money(before[i])}</div></div>`).join('')}
    </div>`;
}

function table(head,rows) {
  return `<div class="scroll"><table><thead><tr>${head.map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}
function salesTable(sales) {
  if (!sales.length) return empty('Sin ventas en este período.');
  return table(['Venta','Fecha y hora','Artículos','Pago','Estado','Total'],sales.map(s=>`
    <tr><td>${button('receipt',ref(s.id),'','link',s.id)}</td><td>${short(s.at)}, ${time(s.at)}</td>
      <td>${s.items.reduce((v,x)=>v+x.qty,0)}</td><td><span class="row">${icon('card',17)} Tarjeta</span></td>
      <td><span class="badge">Completada</span></td><td><b>${money(s.amount)}</b></td></tr>`));
}
function salesView() {
  const {sales}=Easyco.report(store,days);
  return `<article class="table"><div class="spread"><h2>${sales.length} ventas</h2><b>${money(sales.reduce((sum,s)=>sum+s.amount,0))}</b></div>
    ${salesTable(sales.slice(0,limit))}${sales.length>limit?button('more','Mostrar más','','more'):''}</article>`;
}
function inventory() {
  const low=store.products.filter(p=>p.stock<=3).length;
  return `${hosted?'<div class="spread opsBar"><small>Consulta la cobertura de cada bandeja y el stock libre del hotel.</small>'+button('go','Plan de reposición','planning','link','planning')+'</div>':''}<article class="table"><div class="tools">
    <label class="row">${icon('search')}<input id="query" type="search" placeholder="Buscar producto" aria-label="Buscar producto" value="${esc(query)}"></label>
    ${select('filter',{'':'Todo el stock',low:'Stock bajo ('+low+')'},filter,'stock','Filtrar existencias')}</div>
    <div id="list">${productsTable()}</div></article>`;
}
function productsTable() {
  const list=store.products.filter(p=>(!filter||p.stock<=3)&&p.name.toLowerCase().includes(query.toLowerCase().trim()));
  return list.length?table(['Producto','Categoría','Precio','Stock','Estado','Acciones'],list.map(p=>`
    <tr><td><div class="row">${art(p.art)}<div><b>${esc(p.name)}</b><small>${esc(p.size)}</small></div></div></td>
    <td>${p.category}</td><td>${money(p.price)}${manager()?'<small>Coste · '+(p.cost==null?'Sin definir':money(p.cost))+'</small>':''}</td><td>${p.stock}${store.devices?.length?'<small>'+Easyco.freeStock(store,p)+' libres</small>':''}</td>
    <td><span class="badge ${p.stock<=3?'warn':''}">${p.stock===0?'Agotado':p.stock<=3?'Stock bajo':'Disponible'}</span></td>
    <td>${manager()?button('edit','Editar','edit','link',p.id):'Solo lectura'}</td></tr>`)):empty('No hay productos con estos filtros.');
}
function order(items) {
  return items.map(x=>`<div class="spread item"><span>${x.qty} × ${esc(x.name)}</span><b>${money(x.price*x.qty)}</b></div>`).join('');
}
function issuesView() {
  return store.issues.slice().reverse().map(i=>`<article class="issue">
    <div class="spread"><h2>Incidencia #${i.id}</h2><span class="badge ${i.open?'warn':''}">${i.open?'Pendiente':i.cancelled?'Cancelada':'Revisada'}</span></div>
    <p>${hosted?checkoutName(i.device)+' · ':''}${short(i.at)} · ${time(i.at)}</p><p><b>${esc(i.note)}</b></p>${order(i.items)}
    ${i.open?button('resolve','Reabrir cesta para corregir','check','primary',i.id):''}</article>`).join('')||
    `<article>${empty('Sin incidencias. Las solicitudes de revisión del simulador aparecerán aquí.')}</article>`;
}

function simulator() {
  if(store.pending) return '<article><h2>Operación pendiente</h2><p>Comprueba el estado antes de continuar.</p>'+button('go','Pagos de prueba','card','primary','payments')+'</article>';
  if (!store.products.length) return '<article>'+empty('El catálogo de este establecimiento está vacío.')+button('go','Ir al inventario','stock','primary','stock')+'</article>';
  const s=store.session;
  const items=s?Easyco.lines(store):[];
  if((s?.sensor||s?.device) && s.phase==='shopping' && !s.terminal)
    return '<article><h2>Cesta automática</h2>'+order(items)+'<p>El administrador gestiona los sensores.</p></article>';
  const amount=Easyco.total(items);
  if(s?.terminal) return `<article class="issue"><h2>Compra en el terminal</h2>
    <p>La cesta se actualiza desde la pantalla del cliente. Solo el cliente puede confirmar el pago.</p>
    ${order(items)}<div class="spread total">Total <strong>${money(amount)}</strong></div>
    ${s.phase==='paused'?button('go','Revisar incidencia','issues','primary','issues'):''}
    ${button('cancel','Cancelar sesión','','plain')}</article>`;
  const review=s?.phase==='review', paused=s?.phase==='paused';
  const products=store.products.map(p=>{
    const qty=s?.cart[p.id]||0, free=Easyco.freeStock(store,p);
    return `<div class="product"><div>${art(p.art)}</div><b>${esc(p.name)}</b>
      <small>${esc(p.size)} · ${money(p.price)}</small>
      <div class="counter"><button aria-label="Devolver ${esc(p.name)}" data-action="return" data-id="${p.id}" ${!qty?'disabled':''}>${icon('minus',17)}</button>
      ${free?qty:'Agotado'}
      <button aria-label="Tomar ${esc(p.name)}" data-action="take" data-id="${p.id}" ${!s||qty>=free?'disabled':''}>${icon('plus',17)}</button></div></div>`;
  }).join('');
  return `<div class="sim">
    <article class="basket"><h2>${s?'Tu cesta':'Acceso con tarjeta'}</h2>
      ${s?`<p class="row">${icon('card')} Preautorización de 30,00 €</p>
        ${order(items)||empty('Toma un producto para empezar.')}
        <div class="spread total">Total <strong>${money(amount)}</strong></div>
        <p>Saldo a liberar · ${money(Easyco.hold-amount)}</p>
        ${paused?button('go','Ver incidencia','issues','primary','issues'):review?
          button('pay','Confirmar pago de '+money(amount),'check','primary')+button('back','Modificar cesta')+button('report','Solicitar revisión','issues','plain'):
          '<button class="primary" data-action="review" '+(!items.length?'disabled':'')+'>Revisar compra</button>'}
        ${button('cancel','Cancelar sesión','','plain')}`:
        `<div class="credit">${icon('card',32)}<strong>easyco</strong><span>•••• &nbsp; •••• &nbsp; •••• &nbsp; 4242</span></div>
        <p>Simula una preautorización de <b>30,00 €</b> para abrir la nevera.</p>
        ${button('start','Acercar tarjeta','card','primary')}`}
      <small>Simulación sin cargos reales.</small>
    </article>
    ${review||paused?`<article><h2>${paused?'Cobro en pausa':'Revisa tu compra'}</h2>
      <p>${paused?'Abre Incidencias para revisar el caso como administrador.':'Comprueba los productos antes de confirmar el pago simulado. Si hay un error, puedes modificar la cesta o solicitar una revisión.'}</p>
      ${items.map(x=>`<div class="row detail">${art(store.products.find(p=>p.id===x.id).art)}<b>${esc(x.name)}</b><span>${x.qty} × ${money(x.price)}</span></div>`).join('')}</article>`:
    `<div><p class="hint">${s?'Usa + para tomar un producto y − para devolverlo. Cada pulsación simula un sensor.':'Acerca la tarjeta de prueba para activar los sensores simulados.'}</p><div class="shelf">${products}</div></div>`}
    </div>`;
}

function show(title,html) {
  modal.innerHTML=`<div class="spread"><h2 id="modal-title">${title}</h2>${button('close','<span class="sr">Cerrar</span>','close','plain')}</div>${html}<div role="alert" class="modal-error"></div>`;
  modal.showModal();
}
function edit(id) {
  if(hosted?purchasesOpen():store.session) return notify('Finaliza las compras antes de editar el catálogo.');
  const p=store.products.find(x=>x.id===id)||{name:'',size:'',price:0,stock:0};
  show(id?'Editar producto':'Nuevo producto',`<form id="product" data-id="${id}">
    <label>Nombre<input name="name" required maxlength="50" value="${esc(p.name)}"></label>
    <label>Formato<input name="size" required maxlength="20" placeholder="250 ml" value="${esc(p.size)}"></label>
    <label>Categoría<select name="category">${['Bebidas','Snacks','Comida','Otros'].map(c=>`<option ${c===p.category?'selected':''}>${c}</option>`).join('')}</select></label>
    <label>Precio (€)<input name="price" type="number" step=".01" min=".01" max="30" value="${p.price/100||''}" required></label>
    <label>Coste unitario (€) · opcional<input name="cost" type="number" step=".01" min="0" max="9999.99" placeholder="Sin definir" value="${p.cost==null?'':p.cost/100}"></label>
    <label>Stock (unidades)<input name="stock" type="number" min="0" max="9999" value="${p.stock}" required></label>
    <label>Peso con envase (g) · opcional para USB<input name="grams" type="number" min="0" max="10000" placeholder="Sin sensor" value="${p.grams||''}"></label>
    <button class="primary">Guardar producto</button></form>`);
}
function receipt(sale) {
  show('Recibo '+ref(sale.id),`<p>${esc(store.name)}<br>${fmt(sale.at,{dateStyle:'medium',timeStyle:'short'})}</p>
    ${sale.device?'<p>Nevera · '+esc(sale.device.name)+'</p>':''}
    ${order(sale.items)}<div class="spread total">Pagado <strong>${money(sale.amount)}</strong></div>
    <p>Preautorización · 30,00 €<br>Importe liberado · ${money(Easyco.hold-sale.amount)}</p>
    <p>${sale.payment?gatewayNames[sale.payment.mode]:'Pago simulado'} · Sin validez fiscal</p>${button('print','Imprimir recibo','print')}`);
}

function go(id) {
  page=['billing','hardware'].includes(id)&&!manager()?'company':id;
  if(page==='billing') billingData=null;
  if(page==='hardware') resetBench();
  planExample=false;
  planLocation='';
  opsExample=false;
  opsFilter='all';
  limit=20;
  filter=query='';
  document.body.classList.remove('open');
  modal.close();
  render();
  if(page==='operations' && !waiting) refresh();
  if(page==='billing') loadBilling();
  window.scrollTo(0,0);
}

document.addEventListener('click',async e=>{
  const btn=e.target.closest('[data-action]');
  if(!btn) return;
  const {action,id}=btn.dataset;
  if(action.startsWith('bench')) return benchClick(action,id);
  if(action.startsWith('bill')) return billingClick(action,id);
  switch(action) {
    case 'planExample': planExample=!planExample; planLocation=''; render(); break;
    case 'planHelp': planningHelp(); break;
    case 'planMove': planMove(id); break;
    case 'syncOps': return refresh();
    case 'opsFilter': opsFilter=id; render(); break;
    case 'opsDetail': opsDetail(id); break;
    case 'opsTarget': opsTarget(id); break;
    case 'opsExample':
      opsExample=!opsExample;
      opsFilter='all';
      render();
      if(!opsExample) refresh();
      break;
    case 'checkDevice': return checkUSB(id);
    case 'editDevice': editDevice(id); break;
    case 'pauseDevice': await commit('pauseDevice',{id,paused:!Easyco.fridge(store,id).paused}); break;
    case 'focusPurchase': deviceFocus=id==='general'?null:id; go('demo'); break;
    case 'deviceSensors': deviceFocus=id; go('sensors'); break;
    case 'demoRun': case 'demoArm': case 'scaleChange': case 'usbArm': case 'doorArm': case 'seal':
      return sensorAction(action,id);
    case 'retry': await openHotel(null,'home'); break;
    case 'selectHotel': await openHotel(id,'home'); break;
    case 'refresh': await openHotel(selected().id); break;
    case 'rename': case 'addHotel': case 'grant': case 'revoke': companyForm(action,id); break;
    case 'confirmRevoke': await manageCompany('revoke',{code:id}); break;
    case 'menu': document.body.classList.toggle('open'); break;
    case 'close': modal.close(); break;
    case 'go':
      if(id==='sensors'||(id==='demo'&&btn.closest('nav'))) deviceFocus=null;
      go(id);
      break;
    case 'help': show('Guía rápida',`<p>Selecciona un hotel y pulsa <b>Simular compra</b>. Acerca la tarjeta de prueba y usa + y − para simular los sensores.</p>
      <p>Revisa la cesta. Al confirmar, verás el recibo y se actualizarán las ventas y las existencias. Si solicitas una revisión, abre Incidencias para reactivar la cesta.</p>
      <p>Los hoteles y las ventas iniciales son ficticios. ${hosted?'Las operaciones se guardan en el servidor. Puedes crear un establecimiento sin ventas de ejemplo en Mi empresa.':'Los cambios se guardan en este navegador.'} Los porcentajes comparan el período elegido con el anterior de igual duración.</p>
      ${button('go','Ir al simulador','demo','primary','demo')}`); break;
    case 'more': limit+=20; render(); break;
    case 'receipt': receipt(store.sales.find(s=>s.id===+id)); break;
    case 'print': window.print(); break;
    case 'edit': case 'new': edit(+id); break;
    case 'cancel': show('¿Cancelar la sesión?',`<p>Se devolverán todos los artículos y se liberarán los 30 € simulados.</p>${button('confirmCancel','Sí, cancelar sesión','','primary')}`); break;
    case 'confirmCancel': if(await commit('cancel')) notify('Sesión cancelada. Se han liberado 30,00 €.'); break;
    case 'report': show('Solicitar revisión',`<form id="report"><label>¿Qué error has detectado?<textarea name="note" required maxlength="240" rows="4"></textarea></label><button class="primary">Enviar y pausar el cobro</button></form>`); break;
    case 'resolve':
      if(hosted) deviceFocus=store.issues.find(i=>i.id===+id)?.device??null;
      if(await commit('resolve',{id:+id})) go('demo');
      break;
    case 'pay': if(await commit('pay')) receipt(store.sales.at(-1)); break;
    case 'reconcile': await reconcilePayment(id); break;
    case 'authorize':
      if(page!=='sensors') deviceFocus=null;
      if(await commit('start',{profile:id,device:deviceFocus})) go(page==='sensors'?'sensors':'demo');
      break;
    case 'start':
      if(hosted) cardPicker();
      else await commit('start');
      break;
    case 'review': case 'back': case 'take': case 'return':
      if(await commit(action,{id:+id})) {
        if(['review','back'].includes(action)) window.scrollTo(0,0);
        if(['take','return'].includes(action)) {
          const btn=$( `[data-action="${action}"][data-id="${id}"]` );
          if(!btn.disabled) btn.focus({preventScroll:true});
        }
      }
  }
});
document.addEventListener('submit',async e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(e.target));
  if(e.target.id==='billForm') return submitBilling(e.target,data);
  if(e.target.id==='moveStock') return confirmMove(e.target);
  if(e.target.id==='deviceForm') return saveDevice(e.target);
  if(e.target.id==='companyForm') return manageCompany(e.target.dataset.operation,data);
  if(e.target.id==='report') {
    if(await commit('issue',data)) notify('Incidencia registrada. Cobro en pausa.');
  } else {
    if(await commit('save',{...data,id:+e.target.dataset.id,stock:+data.stock,grams:+data.grams,cost:data.cost===''?null:Math.round(+data.cost*100),price:Math.round(+data.price*100)})) {
      go(page==='planning'?'planning':'stock');
      notify('Producto guardado.');
    }
  }
});
document.addEventListener('change',e=>{
  const {id,value}=e.target;
  if(id==='hotel'){
    if(hosted) return openHotel(directory.hotels[+value].id,page);
    locationId=+value;loadHotel();go(page);
  }
  if(id==='benchDevice'){resetBench(value);render();}
  if(id==='planDays'){planDays=+value;render();}
  if(id==='planHorizon'){planHorizon=+value;render();}
  if(id==='planLocation'){planLocation=value;render();}
  if(id==='opsPeriod'){opsPeriod=+value;render();}
  if(id==='days'){days=+value;limit=20;render();}
  if(id==='filter'){filter=value;render();}
});
document.addEventListener('input',e=>{
  if(e.target.id==='query'){query=e.target.value;$('#list').innerHTML=productsTable();}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape')document.body.classList.remove('open');});
if (hosted) {
  openHotel(sensorQuery.get('hotel'),location.hash==='#hardware'?'hardware':location.hash==='#suscripciones'?'billing':location.hash==='#reposicion'?'planning':location.hash==='#operaciones'?'operations':location.hash==='#neveras'?'devices':location.hash.startsWith('#sensores')?'sensors':'home');
  setInterval(()=>{if(['devices','payments'].includes(page)||page==='sensors' && !sensorBusy()) refresh();},3000);
  setInterval(()=>{
    if(page!=='operations'||document.hidden||opsExample||!directory) return;
    const sync=$('#opsSync');
    if(sync) sync.innerHTML=feedLabel();
    refresh();
  },3000);
  setInterval(()=>{if(page!=='operations') refresh();},15000);
  document.addEventListener('visibilitychange',refresh);
} else {
  loadHotel();
  render();
}
