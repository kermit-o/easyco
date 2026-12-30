// Confirmed pilot receipts only. The historical examples on the home page
// have no payment and are deliberately excluded from operations.
function operationsReport(state,monitor,days=1) {
  const now=monitor.now;
  const start=new Date(now);
  start.setHours(0,0,0,0);
  start.setDate(start.getDate()-days+1);
  const rows=(state.devices||[]).map(d=>({...d,receipts:[],amount:0,units:0,alerts:[]}));
  const general={id:'general',name:'Terminal general',location:'Sin asignar',trays:[],receipts:[],amount:0,units:0,alerts:[]};
  const byId=new Map([...rows,general].map(d=>[d.id,d]));
  const products=new Map(state.products.map(p=>[p.id,p]));
  for(const sale of state.sales) {
    if(!sale.payment || sale.at<+start || sale.at>now) continue;
    const d=byId.get(sale.device?.id||'general');
    if(!d) continue;
    d.receipts.push(sale);
    d.amount+=sale.amount;
    d.units+=sale.items.reduce((sum,i)=>sum+i.qty,0);
  }
  const incidents=state.issues.filter(i=>i.open);
  if(general.receipts.length || state.checkouts?.general?.session || state.checkouts?.general?.pending ||
    incidents.some(i=>!i.device)) rows.push(general);
  const alerts=[];
  let amount=0, orders=0, active=0, units=0;
  for(const d of rows) {
    const add=(level,type,title,detail,action)=>{
      const item={id:d.id,name:d.name,level,type,title,detail,action};
      d.alerts.push(item);
      alerts.push(item);
    };
    const c=state.checkouts?.[d.id];
    const s=c?.session;
    const sensor=s?.sensor;
    d.active=!!(s||c?.pending);
    d.stock=d.trays.reduce((sum,t)=>sum+t.stock,0);
    d.cart=Object.entries(s?.cart||{}).reduce((sum,[id,n])=>sum+n*(products.get(+id)?.price||0),0);
    d.phase=c?.pending?'Pago pendiente':s?({shopping:'En compra',review:'En revisión',paused:'Incidencia'})[s.phase]:
      d.paused?'En pausa':d!==general && !d.stock?'Sin stock':'Disponible';
    d.signal=d===general?'—':d.paused?'En pausa':'Sin sesión USB';
    if(c?.pending) add(0,'payment','Pago pendiente','Comprueba la operación antes de continuar.','payments');
    for(const i of incidents.filter(i=>(i.device||'general')===d.id)) {
      add(0,'issue','Incidencia #'+i.id,i.note,'issues');
    }
    const link=monitor.links?.[d.id];
    if(sensor?.source==='usb' && !sensor.closed && s.phase==='shopping' && !c.pending && d!==general) {
      const guard=sensor.guard;
      if(guard && guard.door==='closed' && guard.locked===false)
        add(0,'signal','Puerta sin bloquear','Comprueba el pestillo antes de revisar la compra.','sensors');
      if(guard?.door==='open') d.phase='Puerta abierta';
      if(link?.status==='disconnected') {
        d.signal='USB desconectado';
        add(0,'signal',d.signal,'El navegador detectó que se retiró el controlador.','sensors');
      } else if(link?.status==='interrupted') {
        d.signal='Lectura interrumpida';
        add(0,'signal',d.signal,'Comprueba la pestaña de sensores y reabre el puerto.','sensors');
      } else if(now-(link?.seen||sensor.at||sensor.armedAt||0)>=35000) {
        d.signal='Sin señal';
        add(0,'signal',d.signal,'Sin comunicación de la pestaña USB durante al menos 35 s.','sensors');
      } else if(guard && now-(sensor.at||sensor.armedAt||0)>=15000) {
        d.signal='Controlador sin lecturas';
        add(0,'signal',d.signal,'Sin muestras desde hace al menos 15 s. Revisa el puerto y la báscula.','sensors');
      } else d.signal=link?'Puerto abierto':'Esperando señal';
    } else if(sensor?.source==='demo') d.signal='Simulación';
    else if(sensor?.closed) d.signal='Pesaje cerrado';
    if(d.usb?.warning && !d.paused) add(sensor?.guard?0:1,'signal',sensor?.guard?'Revisar controlador':'Revisar peso',d.usb.warning,d.active?'sensors':'device');
    if(sensor?.warning && (sensor.source==='demo' || d===general))
      add(1,'signal',sensor.source==='demo'?'Simulación en pausa':'Revisar peso',sensor.warning,'sensors');
    for(const tray of d.trays) {
      if(tray.stock>3 || d.paused) continue;
      add(tray.stock?2:1,'stock',tray.stock?'Stock bajo':'Agotado',
        'B'+tray.id+' · '+products.get(tray.id).name+' · '+tray.stock+' uds.','device');
    }
    if(d.active) active++;
    amount+=d.amount;
    orders+=d.receipts.length;
    units+=d.units;
  }
  alerts.sort((a,b)=>a.level-b.level || a.name.localeCompare(b.name));
  rows.sort((a,b)=>b.amount-a.amount || a.name.localeCompare(b.name));
  return {rows,alerts,amount,orders,units,active};
}

if(typeof module!=='undefined') module.exports={operationsReport};

let operationsFeed=null, opsPeriod=1, opsFilter='all', opsExample=false;
function rememberFeed(hotel,monitor) {
  operationsFeed=monitor?{hotel,monitor,received:Date.now(),failed:false}:null;
}
function opsData() {
  const feed=operationsFeed?.hotel===selected().id?operationsFeed:null;
  if(opsExample) return demoOperations();
  return operationsReport(store,feed?.monitor||{now:Date.now()},opsPeriod);
}
// Do not rebuild controls on every heartbeat. Only new signal states or a
// calendar day change can alter the report when the hotel version is unchanged.
function opsSignals() {
  const day=new Date(operationsFeed?.monitor?.now||Date.now()).toDateString();
  return JSON.stringify([day,opsData().rows.map(d=>d.signal)]);
}
function demoOperations() {
  const now=Date.now();
  const products=Easyco.initialProducts(1);
  const devices=['Vestíbulo','Gimnasio','Terraza'].map((name,i)=>({
    id:'sample'+i,name,location:['Planta baja','Planta 1','Planta 6'][i],
    trays:[{id:1,stock:[12,2,6][i]},{id:2,stock:[5,0,4][i]}]
  }));
  const sales=Array.from({length:opsPeriod===1?10:opsPeriod===7?48:138},(_,i)=>({
    at:now-Math.floor(i/10)*86400000,device:devices[[0,1,0,2,1,0,2,0,0,1][i%10]],payment:{mode:'local'},
    items:[{qty:i%2+1}],amount:i%2?900:250
  }));
  const checkouts={sample0:{session:{phase:'shopping',cart:{1:1,2:1},sensor:{source:'usb'}}},
    sample2:{session:{phase:'shopping',cart:{1:1},sensor:{source:'usb'}}}};
  return operationsReport({devices,sales,products,issues:[],checkouts},{now,links:{
    sample0:{status:'open',seen:now},sample2:{status:'disconnected',seen:now-45000}
  }},opsPeriod);
}

function feedLabel() {
  const feed=operationsFeed;
  if(opsExample) return '<span class="opsSync sample">Ejemplo ficticio</span>';
  if(!feed || feed.hotel!==selected().id) return '<span class="opsSync sample">Conectando…</span>';
  if(!feed.monitor) return '<span class="opsSync stale">Sin conexión</span>';
  const stale=feed.failed || Date.now()-feed.received>12000;
  return `<span class="opsSync ${stale?'stale':''}">${stale?'Sin actualizar':'Actualizado'} · ${fmt(feed.monitor.now,{hour:'2-digit',minute:'2-digit',second:'2-digit'})}</span>`;
}

function operationsView() {
  const data=opsData();
  const {alerts,rows}=data;
  const count=type=>alerts.filter(a=>a.type===type).length;
  const filters=[['all','Todos',alerts.length],['urgent','Urgentes',alerts.filter(a=>!a.level).length],
    ['stock','Stock',count('stock')],['signal','Sensores',count('signal')]];
  const shown=alerts.filter(a=>opsFilter==='all'||(opsFilter==='urgent'?!a.level:a.type===opsFilter));
  const stats=[
    ['demo','Compras activas',data.active,'Ahora'],
    ['bell','Avisos',alerts.length,filters[1][2]+(filters[1][2]===1?' urgente':' urgentes')],
    ['ticket','Recibos',data.orders,data.units+(data.units===1?' artículo':' artículos')],
    ['euro','Importe vendido',money(data.amount),periods[opsPeriod]]
  ];
  return `<div class="operations">
    <div class="spread opsBar">
      <div class="row"><span id="opsSync" role="status">${feedLabel()}</span>
        ${opsExample?'':button('syncOps','Actualizar','','link')}</div>
      <div class="row">${button('opsExample',opsExample?'Volver a mis datos':'Ver ejemplo','','link')}
        ${select('opsPeriod',periods,opsPeriod,'calendar','Período de ventas')}</div>
    </div>
    <div class="metrics">${stats.map(([symbol,label,value,caption],i)=>`<article class="metric m${[0,2,3,1][i]}">
      <div class="row"><i>${icon(symbol,18)}</i>${label}</div><strong>${value}</strong><small>${caption}</small></article>`).join('')}</div>
    ${!store.devices?.length&&!opsExample?`<article class="opsIntro spread"><div><h2>Supervisa tus neveras</h2>
      <p>${manager()?'Registra la primera nevera para ver sus ventas y recibir avisos de reposición y conexión.':'El administrador puede registrar las neveras del hotel.'}</p></div>
      ${button('go','Ir a Neveras','devices','primary','devices')}</article>`:''}
    <div class="opsPanels">
      <article class="opsSales"><div class="spread"><h2>Ventas por dispositivo</h2><small>${periods[opsPeriod]}</small></div>
        ${rows.map(d=>`<div class="opsDevice">
          <div class="spread"><div><b>${esc(d.name)}</b><small>${esc(d.location)} · ${d.phase}${d.active?' · '+money(d.cart):''}</small></div>
          <div class="opsAmount"><b>${money(d.amount)}</b><small>${d.receipts.length} ${d.receipts.length===1?'venta':'ventas'} · ${d.units} uds.</small></div></div>
          <progress aria-label="Parte de las ventas de ${esc(d.name)}" max="${data.amount||1}" value="${d.amount}"></progress>
          <div class="spread"><small>${d.id==='general'?'Stock libre':d.stock+' uds. en stock · '+d.signal}</small>
          ${opsExample?'':button('opsDetail','Ver detalle','','link',d.id)}</div></div>`).join('')||empty('Aún no hay dispositivos ni ventas registradas.')}
        <small>${opsExample?'Los datos del ejemplo no se guardan.':'Solo recibos confirmados del piloto.'} El período se aplica a las ventas.</small></article>
      <article class="opsAlerts"><h2>Avisos actuales</h2><div class="opsFilters">
        ${filters.map(([id,label,n])=>`<button data-action="opsFilter" data-id="${id}" aria-pressed="${id===opsFilter}">${label} ${n}</button>`).join('')}</div>
        ${shown.map(a=>`<div class="opsAlert level${a.level}">${icon(a.type==='stock'?'stock':a.type==='signal'?'sensors':a.type==='payment'?'card':'issues')}
          <div><b>${a.title}</b><small>${esc(a.name)} · ${esc(a.detail)}</small>
          ${opsExample?'':button('opsTarget',{device:'Ver bandejas',payments:'Revisar pago',issues:'Ver incidencias',sensors:'Ver sensores'}[a.action],'','link',a.action+'_'+a.id)}</div></div>`).join('')||empty(alerts.length?'Sin avisos en este filtro.':'No hay avisos activos.')}
        <small>Se avisa cuando quedan 3 unidades o menos en una bandeja activa.</small>
      </article>
    </div></div>`;
}

function opsDetail(id) {
  const d=opsData().rows.find(row=>row.id===id);
  if(!d || opsExample) return;
  const usb=d.usb?readingStamp(d.usb):'Sin lecturas';
  show('Detalle de ventas',`<p><b>${esc(d.name)}</b> · ${esc(d.location)}<br>${d.phase}${d.active?' · '+money(d.cart):''}</p>
    ${id==='general'?'':`<p>${d.signal}<br>Último peso USB · ${usb}</p>`}
    <div class="spread total">${periods[opsPeriod]}<strong>${money(d.amount)}</strong></div>
    ${d.receipts.slice().reverse().map(s=>`<div class="spread item">${button('receipt',ref(s.id),'','link',s.id)}
      <small>${short(s.at)} · ${time(s.at)}</small><b>${money(s.amount)}</b></div>`).join('')||empty('Sin ventas confirmadas en este período.')}
    ${d.active?button('focusPurchase','Ver sesión','demo','primary',id):''}
    ${id==='general'?'':button('opsTarget','Ver bandejas','stock','link','device_'+id)}`);
}
function opsTarget(id) {
  const [route,device]=id.split('_');
  modal.close();
  if(route==='device') return manager()?editDevice(device):go('devices');
  if(route==='sensors') {
    if(!manager()) return go('devices');
    deviceFocus=device==='general'?null:device;
    return go('sensors');
  }
  go(route);
}
