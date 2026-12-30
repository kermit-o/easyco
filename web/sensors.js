// Only the authenticated manager's browser bridges the scale and the server.
let serialLink=null, playing=false;
const sensorBusy=()=>playing || !!serialLink;
function sensorsView() {
  const s=store.session, sensor=s?.sensor;
  if(!manager()) return '<article>Solo el administrador puede conectar sensores.</article>';
  if(s?.terminal && s.phase==='review') return simulator();
  if(store.pending || s && s.phase!=='shopping' || !store.products.length ||
    s && !sensor && Easyco.lines(store).length) {
    const [label,target]=store.pending?['Comprobar el pago','payments']:
      !store.products.length?['Añadir productos','stock']:s.phase==='paused'?['Revisar incidencia','issues']:['Ver compra','demo'];
    return `<article><h2>Se necesita una cesta vacía para conectar los sensores</h2>
      <p>Inicia una nueva compra cuando termines la actual y haya productos en el inventario.</p>
      ${button('go',label,'','primary',target)}</article>`;
  }
  const fridge=currentDevice();
  const device=fridge?.id;
  if(fridge?.paused) return '<article>Nevera en pausa. '+button('go','Ver neveras','','link','devices')+'</article>';
  const usb=sensor?.source==='usb';
  const shelves=Easyco.channels(store,usb?'usb':'demo',device);
  const items=s?Easyco.lines(store):[];
  const amount=Easyco.total(items);
  const guard=sensor?.guard;
  const canPlay=!sensor && shelves.filter(p=>p.stock>0).length>=1;
  const connected=serialLink && serialLink.run===sensor?.run;
  const label=usb?(sensor.closed?'Pesaje cerrado':connected?'USB conectado':'USB desconectado'):
    sensor?'Pesos simulados':'Vista previa';
  const serialTrays=Easyco.channels(store,'usb',device);
  const usbReady=serialTrays.length;
  return `<article class="scaleHead">
    <div><div class="row"><i>${icon('sensors',24)}</i><h2>${fridge?esc(fridge.name)+' · '+esc(fridge.location):'Estantes inteligentes'}</h2></div>
    ${!fridge&&store.devices?.length?'<p>Stock sin asignar. Para probar una nevera, ábrela desde Neveras.</p>':''}
    <p>${!s?'Inicia una compra de prueba con una reserva de 30 €. También puedes abrir el terminal del cliente y acercar allí la tarjeta.':
      !sensor?'Reserva activa. Elige cómo recibir los pesos antes de retirar productos.':
      guard?'Controlador de prueba. El cierre requiere el peso final y la confirmación del pestillo.':
      usb?'Una bandeja por producto. El controlador puede cerrar el pesaje al cerrar la puerta.':
      'Cada retirada reduce el peso del estante y actualiza la cesta. Prueba también a devolver un producto.'}</p></div>
    <div class="scaleButtons">
      ${!sensor?(canPlay?button('demoRun',s?'Reproducir recorrido':'Probar recorrido · 30 €','play','primary'):'')+
        (s?button('demoArm','Simular pesos','sensors'):button('start','Acercar tarjeta','card')):''}
      ${s && !sensor && usbReady || usb && !connected && !sensor.closed ?
        button('usbArm',guard?'Reconectar controlador':'Conectar USB','sensors'):''}
      ${device && s && !sensor && usbReady && s.payment?.reference?
        button('doorArm','Controlador con puerta','hardware'):''}
      ${button('go','Banco de pruebas','','link','hardware')}
      ${connected&&!guard?button('seal','Cerrar pesaje','check','primary'):''}
      ${button('refresh','Actualizar','','link')}
    </div></article>
    ${guard?controllerStatus(guard,sensor.closed && !items.length):''}
    <div class="sim scales">
      <article class="basket"><div class="spread"><h2>Cesta en directo</h2>${icon('bag')}</div>
        <p>${s?.terminal?'Terminal del cliente':s?'Simulador · Reserva de 30 €':'Sin sesión'}</p>
        <div aria-live="polite">${sensor?.warning?`<p class="scaleWarn">${esc(sensor.warning)} Se muestra la última cesta válida.</p>`:''}
        ${order(items)||empty('Los productos aparecerán aquí.')}
        <div class="spread total">Total <strong>${money(amount)}</strong></div></div>
        ${s?`<p>Saldo a liberar · ${money(3000-amount)}</p>
          ${s.terminal?'<p>La compra se confirma en el terminal.</p>':
            `<button class="primary" data-action="review" ${!items.length||sensor?.warning||usb&&!sensor.closed||playing?'disabled':''}>Revisar compra</button>`}
          ${button('cancel','Cancelar sesión','','plain')}`:
          `<a class="terminal-link" href="${deviceTerminal(device)}" target="_blank" rel="noopener">${icon('terminal')}Abrir terminal</a>`}
        <small>Pruebas sin cargos reales</small>
      </article>
      <div>
        <div class="spread scaleStatus"><b>${label}</b><small>${sensor?.seq?'Lectura #'+sensor.seq+' · '+time(sensor.at):'Peso total por bandeja'}</small></div>
        <div class="shelf">${shelves.map(({id,unit,stock})=>{
          const p=store.products.find(p=>p.id===id);
          const qty=s?.cart[id]||0;
          const weight=sensor?.grams?.[id]??unit*stock;
          return `<div class="product scaleCard ${qty?'picked':''}">
            <div>${art(p.art)}<span>B${id}</span></div><b>${esc(p.name)}</b>
            <small>${unit} g/ud. · ${money(p.price)}</small>
            <strong>${usb&&!sensor.seq?'—':weight.toLocaleString('es-ES')+' g'}</strong>
            <meter min="0" max="${Math.max(stock*unit,1)}" value="${weight}" aria-label="Peso sobre la bandeja ${id}"></meter>
            ${sensor && !usb?`<div class="counter">
            <button data-action="scaleChange" data-id="-${id}" aria-label="Devolver ${esc(p.name)}" ${playing||weight>=stock*unit?'disabled':''}>${icon('minus',16)}</button>
            ${Math.round(stock-weight/unit)} uds.
            <button data-action="scaleChange" data-id="${id}" aria-label="Retirar ${esc(p.name)}" ${playing||weight<unit?'disabled':''}>${icon('plus',16)}</button></div>`:
            `<small>${qty} en cesta · ${stock} iniciales</small>`}
            </div>`;
        }).join('')}</div>
        ${guard?'<article class="scaleGuide"><h2>Controlador Easyco 1</h2><p>El puerto transmite el identificador de sesión al controlador. Solo se leen los contactos de puerta, pestillo y lector y los pesos. No se acciona la cerradura.</p></article>':`<article class="scaleGuide"><h2>Conectar una balanza</h2>
        <p>${fridge?'Configura el controlador con el identificador de esta nevera.':'En Inventario, edita cada producto y guarda el peso con envase.'} Tara cada bandeja sin productos y coloca las unidades indicadas en el stock. Abre una cesta vacía y conecta el controlador USB.</p>
        <small>${usbReady} bandejas configuradas · ${navigator.serial?'Puerto serie disponible':'Este navegador no ofrece acceso al puerto serie'}</small>
        <p>Usa un controlador a 115200 baudios que envíe una línea JSON por lectura estable. Incluye todos los pesos en gramos, con el número de bandeja como clave y una secuencia creciente.</p>
        <code>${esc(JSON.stringify({device,seq:1,grams:Object.fromEntries(serialTrays.map(c=>[c.id,c.unit*c.stock]))}))}</code></article>`}
      </div>
    </div>`;
}

function activeRun(run) {
  return page==='sensors' && store.session?.phase==='shopping' &&
    store.session.sensor?.run===run && !store.session.sensor.closed;
}

async function changeScale(id) {
  const sensor=store.session?.sensor;
  if(sensor?.source!=='demo' || !activeRun(sensor.run)) return false;
  const shelves=Easyco.channels(store,'demo');
  const grams={...sensor.grams};
  if(!sensor.seq) for(const c of shelves) grams[c.id]=c.stock*c.unit;
  if(id) grams[Math.abs(id)]-=Math.sign(id)*shelves.find(c=>c.id===Math.abs(id)).unit;
  return commit('weigh',{device:store.session.device,run:sensor.run,seq:sensor.seq+1,grams});
}

async function sensorAction(action,id) {
  if(waiting || playing || !manager()) return;
  if(action==='scaleChange') return changeScale(Number(id));
  if(action==='usbArm'||action==='doorArm') return connectScale(action==='doorArm');
  if(action==='seal') {
    const link=serialLink;
    if(!link || !activeRun(link.run)) return;
    if(store.session.sensor.seq<=link.initialSeq) return notify('Espera una lectura nueva del controlador.');
    if(await commit('seal',{run:link.run})) await link.reader.cancel().catch(()=>{});
    return;
  }
  playing=true;
  const hotel=selected().id;
  try {
    if(!store.session && !await commit('start',{profile:'approved',device:currentDevice()?.id})) return;
    if(!await commit('arm',{source:'demo'})) return;
    const run=store.session.sensor.run;
    if(!await changeScale(0) || action!=='demoRun') return;
    const [first,second]=Easyco.channels(store,'demo').filter(t=>t.stock>0)
      .map(t=>({...t,price:store.products.find(p=>p.id===t.id).price}));
    if(!first) return;
    const twice=first.stock>1 && first.price*2<=Easyco.hold;
    const route=[first.id];
    if(twice) route.push(first.id);
    if(second && first.price*route.length+second.price<=Easyco.hold) route.push(second.id);
    if(twice) route.push(-first.id);
    for(const step of route) {
      await new Promise(resolve=>setTimeout(resolve,1250));
      if(!activeRun(run) || modal.open || waiting || !await changeScale(step)) return;
    }
  } finally {
    playing=false;
    if(directory && selected().id===hotel && page==='sensors' && !waiting) render();
  }
}

// Report the reader's presence even when the shelf weight stays constant.
// Send events in order, and stop the timer as soon as the reader is released.
function monitorPort(port,hotel,device,run) {
  if(!device) return ()=>{};
  const connection=crypto.randomUUID();
  let registered=false,ended=false,writing=false,disconnected=false;
  const send=async event=>{
    await request('usb',{hotel,device,run,connection,event});
    registered=true;
  };
  const lost=()=>{disconnected=true;};
  port.addEventListener('disconnect',lost);
  let current;
  function heartbeat() {
    if(writing || ended) return;
    writing=true;
    current=send(registered?'beat':'open').catch(e=>{
      if(e.status===409 || e.status===403) ended=true;
    }).finally(()=>{writing=false;});
  }
  heartbeat();
  const interval=setInterval(heartbeat,10000);
  return async()=>{
    clearInterval(interval);
    port.removeEventListener('disconnect',lost);
    await current;
    if(registered && !ended) {
      await send(disconnected?'disconnected':'interrupted').catch(()=>{});
    }
  };
}

// The only outbound message is a session handshake. No actuator command.
async function controllerHello(port,device,run,after) {
  const writer=port.writable.getWriter();
  try {
    await writer.write(new TextEncoder().encode('EASYCO/1 '+device+' '+run+' '+after+'\n'));
  } finally {writer.releaseLock();}
}

async function connectScale(guarded=false) {
  if(serialLink || !navigator.serial || page!=='sensors') return notify('Acceso al puerto serie no disponible.');
  const hotel=selected().id, initial=version;
  let port,reader,link,stopMonitor,helloTimer,timeout;
  try {
    port=await navigator.serial.requestPort();
    await port.open({baudRate:115200});
    if(page!=='sensors'||selected().id!==hotel || version!==initial || serialLink) return;
    if(!store.session.sensor && !await commit('arm',{source:'usb',guarded})) return;
    const {source,run,guard}=store.session.sensor;
    if(source!=='usb' || !activeRun(run)) return;
    reader=port.readable.getReader();
    serialLink=link={reader,run,initialSeq:store.session.sensor.seq};
    stopMonitor=monitorPort(port,hotel,store.session.device,run);
    if(guard) {
      const device=store.session.device;
      const hello=()=>controllerHello(port,device,run,link.initialSeq);
      await hello();
      // Some serial boards reset when the port opens.
      helloTimer=setTimeout(()=>{if(activeRun(run)) hello().catch(()=>{});},1800);
      timeout=setTimeout(()=>{
        if(serialLink===link) {
          notify('El controlador no ha respondido. Comprueba el identificador y la calibración.');
          reader.cancel().catch(()=>{});
        }
      },12000);
    }
    render();
    let buffer='';
    const decoder=new TextDecoder();
    while(activeRun(run)) {
      const {value,done}=await reader.read();
      if(done || !activeRun(run)) break;
      buffer+=decoder.decode(value,{stream:true});
      const frames=buffer.split('\n');
      buffer=frames.pop();
      if(buffer.length>3800) throw Error();
      for(const line of frames) {
        if(!line.trim()) continue;
        if(!activeRun(run) || modal.open || waiting) return;
        if(line.length>3800) throw Error();
        if(guard && !line.trimStart().startsWith('{')) continue;
        const {seq,grams,closed,device,protocol,channel,door,locked,reader:status}=JSON.parse(line);
        if(!guard && protocol==='easyco-1') {
          notify('Este equipo requiere el modo Controlador con puerta. Cancela la sesión vacía y vuelve a empezar.');
          return;
        }
        if((device??null)!==(store.session.device??null)) {
          notify('El controlador pertenece a otra nevera. Revisa su identificador.');
          return;
        }
        if(Number.isSafeInteger(seq) && seq<=store.session.sensor.seq) continue;
        if(guard) {
          if(channel!==run) continue;
          clearTimeout(helloTimer);
          clearTimeout(timeout);
          if(!await commit('weigh',{run,seq,grams,device,protocol,channel,door,locked,reader:status})) return;
          if(store.session?.sensor?.closed) return;
          continue;
        }
        if(!await commit('weigh',{run,seq,grams,device})) return;
        // A door switch may finish weighing, but never approve or initiate payment.
        if(closed===true && activeRun(run) && !store.session.sensor.warning && Easyco.lines(store).length) {
          if(await commit('seal',{run})) return;
        }
      }
    }
  } catch(e) {
    if(e.name!=='NotFoundError') notify('Conexión interrumpida. Verifica el puerto y las lecturas.');
  } finally {
    if(helloTimer) clearTimeout(helloTimer);
    if(timeout) clearTimeout(timeout);
    stopMonitor?.();
    if(serialLink===link) serialLink=null;
    reader?.releaseLock();
    if(port) await port.close().catch(()=>{});
    if(directory && page==='sensors' && !waiting) render();
  }
}

setInterval(()=>{
  if(serialLink && (!activeRun(serialLink.run) || modal.open))
    serialLink.reader.cancel().catch(()=>{});
},400);
