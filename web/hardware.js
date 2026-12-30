// The bench runs the checkout rules against a private copy. It has no network
// or serial transport and never calls the hotel's command handler.
let bench;
function resetBench(id='') {
  const d=Easyco.fridge(store,id);
  const device=d?structuredClone(d):{id:'bench',name:'Nevera de ejemplo',location:'Vestíbulo',
    trays:[{id:1,unit:520,stock:4},{id:2,unit:200,stock:3},{id:3,unit:350,stock:3}]};
  const products=d?structuredClone(store.products):Easyco.initialProducts(1);
  device.paused=false;
  bench={id:d?.id||'',device,products,devices:[device],sales:[],session:null,
    log:['Simulador preparado'],grams:Object.fromEntries(device.trays.map(t=>[t.id,t.unit*t.stock]))};
}
function contactValues(g) {
  return [['Lector',g?.reader==='ready'?'Disponible':g?.reader==='offline'?'Sin servicio':'Sin señal'],
    ['Puerta',g?.door==='open'?'Abierta':g?.door==='closed'?'Cerrada':'Sin señal'],
    ['Pestillo',g?.locked===true?'Bloqueado':g?.locked===false?'Libre':'Sin señal']];
}
function controllerStatus(guard,emptyCart) {
  const hints={baseline:'Esperando inventario inicial y puerta bloqueada.',ready:'Inventario comprobado. Esperando apertura.',
    open:'Puerta abierta. La cesta se actualiza con cada lectura estable.',closing:'Falta confirmar el bloqueo del pestillo.',
    sealed:emptyCart?'Cesta vacía. Cancela la sesión para liberar la reserva.':'Pesaje cerrado. Falta la confirmación del cliente.'};
  return `<article class="contactBar"><div>${contactValues(guard).map(([k,v])=>`<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>
    <p>${hints[guard.stage]}</p></article>`;
}

function benchFrame(door,locked,grams=bench.grams,reader='ready') {
  const sensor=bench.session.sensor;
  Easyco.apply(bench,'weigh',{device:bench.device.id,run:sensor.run,channel:sensor.run,
    protocol:'easyco-1',seq:sensor.seq+1,grams:{...grams},door,locked,reader});
}
function benchClick(action,id) {
  if(!manager()||page!=='hardware') return;
  const b=bench,s=b.session;
  const guard=s?.sensor.guard;
  let event;
  try {
    switch(action) {
      case 'benchReset': resetBench(b.id);render();return;
      case 'benchReject':
        if(s) return;
        event='Tarjeta rechazada · Sin reserva';
        break;
      case 'benchStart':
        Easyco.apply(b,'start',{device:b.device.id});
        b.session.payment={mode:'local',reference:'bench'};
        Easyco.apply(b,'arm',{source:'usb',guarded:true});
        benchFrame('closed',true);
        event='Reserva simulada de 30 € · Peso inicial verificado';
        break;
      case 'benchOpen':
        benchFrame('open',false);
        event='Puerta abierta · Pestillo libre';
        break;
      case 'benchTake': case 'benchReturn': {
        const t=b.device.trays.find(t=>t.id===+id);
        const change=action==='benchTake'?-1:1;
        if(!t||guard.stage!=='open'||s.sensor.warning) return;
        const grams=b.grams[t.id]+t.unit*change;
        if(grams<0||grams>t.stock*t.unit) return;
        const next={...b.grams,[t.id]:grams};
        benchFrame('open',false,next);
        if(!s.sensor.warning) b.grams=next;
        event=(change<0?'Retirada · ':'Devolución · ')+b.products.find(p=>p.id===t.id).name;
        break;
      }
      case 'benchFault':
        benchFrame('open',false,b.grams,'offline');
        event='Fallo simulado del lector';
        break;
      case 'benchRestore':
        benchFrame('open',false);
        event='Lectura estable recuperada';
        break;
      case 'benchClose':
        benchFrame('closed',false);
        event='Puerta cerrada · Falta el pestillo';
        break;
      case 'benchLock':
        benchFrame('closed',true);
        event='Bloqueo confirmado · Pesaje terminado';
        break;
      case 'benchReview':
        Easyco.apply(b,'review');
        event='Cliente revisando la cesta';
        break;
      case 'benchConfirm':
        Easyco.apply(b,'pay');
        event='Compra simulada · '+money(b.sales[0].amount);
        break;
      case 'benchSensors': deviceFocus=b.id||null;go(b.id?'sensors':'devices');return;
      default:return;
    }
  } catch(e) {notify(e.message);return;}
  b.log.unshift(b.session?.sensor?.warning||event);
  b.log.length=Math.min(8,b.log.length);
  render();
}

function hardwareView() {
  const b=bench,s=b.session,receipt=b.sales[0],sensor=s?.sensor;
  const g=sensor?.guard||{reader:'ready',door:'closed',locked:true};
  const stage=receipt?'done':s?.phase==='review'?'review':g.stage||'idle';
  const state={
    idle:['Prueba el lector','Simula el resultado de una tarjeta. Una denegación mantiene la puerta bloqueada.'],
    ready:['Reserva aceptada','El peso coincide con el inventario. Ya puedes simular la apertura.'],
    open:['Retira un producto','Usa los controles de cada bandeja para retirar o devolver unidades.'],
    closing:['Comprueba el pestillo','La puerta está cerrada. La revisión sigue bloqueada hasta recibir la señal del pestillo.'],
    sealed:['Pesaje terminado','El cliente debe revisar la cesta antes de confirmar.'],
    review:['Revisión del cliente','Confirma el importe de la cesta para terminar la simulación.'],
    done:['Prueba completada','La venta solo existe en esta pantalla. No se han modificado las existencias del hotel.']
  }[stage];
  const options={'':'Nevera de ejemplo'};
  for(const d of store.devices||[]) if(d.trays.some(t=>t.stock)) options[d.id]=d.name+' · Copia';
  const items=receipt?.items|| (s?Easyco.lines(b):[]);
  const total=Easyco.total(items);
  const main=(action,label,symbol='')=>button(action,label,symbol,'primary');
  const controls={
    idle:main('benchStart','Aprobar tarjeta de prueba','card')+button('benchReject','Simular rechazo'),
    ready:main('benchOpen','Simular apertura','devices'),
    open:sensor?.warning?main('benchRestore','Restablecer lectura'):main('benchClose','Cerrar puerta')+button('benchFault','Simular fallo del lector'),
    closing:main('benchLock','Confirmar bloqueo','check')+button('benchOpen','Volver a abrir'),
    sealed:items.length?main('benchReview','Revisar cesta'):main('benchReset','Finalizar sin compra'),
    review:main('benchConfirm','Confirmar '+money(total)+' en prueba','check'),
    done:main('benchReset','Nueva prueba')
  };
  const display=contactValues(g);
  display.push(['Reserva',receipt?'Liberada':s?'30,00 €':'Sin reserva']);
  return `<div class="hardware">
    <div class="spread opsBar"><div><b>Simulación aislada</b>
      <small>Sin cobros, cambios de stock ni órdenes a la cerradura.</small></div>
      <div class="row">${select('benchDevice',options,b.id,'devices','Nevera de prueba')}
        ${button('benchReset','Reiniciar','','link')}</div></div>
    <div class="hwGrid">
      <article class="hwShelf"><div class="spread"><h2>${esc(b.device.name)}</h2>
        <span class="badge ${g.locked?'':'warn'}">${g.door==='open'?'Abierta':g.locked?'Bloqueada':'Sin bloquear'}</span></div>
        <small>${esc(b.device.location)} · ${b.device.trays.length} bandejas</small>
        <div class="hwCase ${g.door==='open'?'opened':''}">
          ${b.device.trays.map(t=>{
            const p=b.products.find(p=>p.id===t.id);
            const left=b.grams[t.id]/t.unit;
            const can=stage==='open'&&!sensor.warning;
            return `<div class="hwTray"><div class="spread"><b>B${t.id} · ${esc(p.name)}</b><small>${b.grams[t.id]} g</small></div>
              <div class="spread"><div class="hwGoods" aria-hidden="true">${art(p.art).repeat(Math.min(4,left))}</div>
              <div class="hwCounter"><button aria-label="Devolver ${esc(p.name)}" data-action="benchReturn" data-id="${t.id}" ${can&&left<t.stock?'':'disabled'}>${icon('minus',16)}</button>
              <span>${t.stock-left}</span>
              <button aria-label="Retirar ${esc(p.name)}" data-action="benchTake" data-id="${t.id}" ${can&&left?'':'disabled'}>${icon('plus',16)}</button></div></div>
              <small>${left} en bandeja · ${money(p.price)} por unidad</small></div>`;
          }).join('')}
        </div><small>El contador indica las unidades en la cesta.</small>
      </article>
      <div class="hwSide"><article class="hwAction" aria-live="polite">
        <h2>${state[0]}</h2><p>${sensor?.warning?esc(sensor.warning):stage==='sealed'&&!items.length?'Cesta vacía. Puedes terminar sin compra.':state[1]}</p>
        <div class="row">${controls[stage]}</div>
      </article><article><div class="hwContacts">${display.map(([k,v])=>`<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>
        ${items.map(i=>`<div class="spread hwItem"><span>${i.qty} × ${esc(i.name)}</span><b>${money(i.qty*i.price)}</b></div>`).join('')}
        <div class="spread total">${receipt?'Total simulado':'Cesta'}<strong>${money(total)}</strong></div>
        ${receipt?'<small>Saldo liberado · '+money(Easyco.hold-total)+'</small>':''}
      </article>
      <article class="hwLog"><h2>Últimos eventos</h2>${b.log.map((msg,i)=>`<div>${icon(i?'clock':'operations',16)} ${esc(msg)}</div>`).join('')}</article>
      </div>
    </div>
    <article class="hwGuide"><div><h2>Prueba con un controlador USB</h2>
      <p>En una nevera registrada, abre Sensores, inicia una reserva de prueba y selecciona <b>Controlador con puerta</b>. El protocolo Easyco 1 recibe pesos, estado del lector y contactos de puerta y pestillo.</p>
      <small>${navigator.serial?'Web Serial disponible':'Web Serial no disponible en este navegador'} · Lectores bancarios y FreedomPay pendientes de integración.</small></div>
      ${button('benchSensors',b.id?'Ir a Sensores':'Ir a Neveras','sensors')}</article>
  </div>`;
}
