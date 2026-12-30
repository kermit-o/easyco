// Commands use integer cents. No card or guest data enters the simulator.
const Easyco = (() => {
  const hold = 3000;
  const catalog = [
    ['Agua mineral', 'Bebidas', '500 ml', 250, 22, 'water'],
    ['Sándwich de pollo', 'Comida', '180 g', 650, 8, 'sandwich'],
    ['Zumo de naranja', 'Bebidas', '330 ml', 390, 14, 'juice'],
    ['Chocolate negro', 'Snacks', '80 g', 320, 3, 'chocolate'],
    ['Café frío', 'Bebidas', '250 ml', 450, 15, 'coffee'],
    ['Chips de sal marina', 'Snacks', '45 g', 280, 9, 'chips'],
    ['Agua con gas', 'Bebidas', '330 ml', 290, 12, 'sparkling'],
    ['Barrita de avena', 'Snacks', '50 g', 240, 2, 'bar'],
    ['Ensalada fresca', 'Comida', '220 g', 750, 7, 'salad']
  ];

  function assert(valid, message) {
    if (!valid) throw Error(message);
  }

  function day(date, offset = 0) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  }

  function initialProducts(seedNumber) {
    return catalog.map(([name, category, size, price, stock, art], i) =>
      ({id: i + 1, name, category, size, price, stock: stock + seedNumber - 1, art}));
  }

  function seed(name, seedNumber, now = new Date()) {
    const products = initialProducts(seedNumber || 1);
    const store = {name, products, sales: [], issues: [], session: null};
    if (!seedNumber) return store;
    let n = seedNumber;
    const random = () => (n = (n * 16807) % 2147483647) / 2147483647;
    const recent = [30, 44, 36, 57, 48, 65, 53];
    for (let d = 59; d >= 0; d--) {
      const start = +day(now, -d);
      const duration = (d ? +day(now, 1-d) : +now) - start;
      const count = Math.floor((d < 7 ? recent[6-d] : 19 + random()*28) * (seedNumber === 1 ? 1 : .68));
      for (let i=0; i<count; i++) {
        const cart = {};
        const units = 1 + Math.floor(random()*4);
        for (let u=0; u<units; u++) {
          const id = 1 + Math.floor(9 * random() ** 1.65);
          cart[id] = (cart[id] || 0) + 1;
        }
        const items = lines(store, cart);
        store.sales.push({id:store.sales.length+1, at: Math.floor(start + duration*(i+random())/count),
          items, amount: total(items)});
      }
    }
    return store;
  }

  function lines(store, cart = store.session.cart) {
    return store.products.filter(p => cart[p.id]).map(({id, name, price}) => ({id, name, price, qty:cart[id]}));
  }

  function total(items) {
    return items.reduce((sum, p) => sum + p.price * p.qty, 0);
  }

  // One tared scale per SKU. Demo masses include illustrative packaging.
  const sampleGrams={water:520,sandwich:200,juice:350,chocolate:90,coffee:265,
    chips:50,sparkling:350,bar:55,salad:250};
  function fridge(store,id) {
    return store.devices?.find(d=>d.id===id);
  }

  // The hotel stock includes units on every tray, also while paused.
  function freeStock(store,p,except=null) {
    return p.stock-(store.devices||[]).reduce((sum,d)=>sum+
      (d.id===except?0:d.trays.find(t=>t.id===p.id)?.stock||0),0);
  }

  function configure(store,data,now) {
    assert(!store.session,'Termina la compra antes de editar las neveras.');
    const {id,name,location,trays}=data;
    const existing=fridge(store,id);
    assert(id==null || existing,'Nevera desconocida.');
    assert([name,location].every(v=>typeof v==='string' && v.trim() && v.length<=50),
      'Indica nombre y ubicación.');
    const devices=store.devices||[];
    assert(!devices.some(d=>d.id!==id && d.name.toLowerCase()===name.trim().toLowerCase()),
      'Ese nombre ya está en uso en este hotel.');
    assert(Array.isArray(trays) && trays.length && trays.length<=64 &&
      new Set(trays.map(t=>t.id)).size===trays.length,'Elige entre 1 y 64 productos distintos.');
    const checked=trays.map(({id:sku,stock,unit})=>{
      const p=store.products.find(p=>p.id===sku);
      assert(p && Number.isInteger(stock) && stock>=0 && stock<=freeStock(store,p,id),
        'Las unidades asignadas superan el stock libre.');
      assert(Number.isInteger(unit) && unit>=1 && unit<=10000,'Peso por unidad no válido.');
      // Preserve the observation window across ordinary refills. A new
      // location or a newly assigned product starts a new window.
      const prior=existing?.location===location.trim() && existing.trays.find(t=>t.id===sku);
      const since=prior?prior.since:now;
      return {id:sku,stock,unit,...(since==null?{}:{since})};
    });
    const fields={name:name.trim(),location:location.trim(),trays:checked};
    if(existing) {
      if(JSON.stringify(existing.trays)!==JSON.stringify(checked)) {
        delete existing.usb;
        delete existing.demo;
      }
      Object.assign(existing,fields);
    } else {
      store.devices=[...devices,{...fields,id:crypto.randomUUID(),paused:false}];
    }
  }

  function channels(store,source,device=store.session?.device) {
    if(device) return fridge(store,device)?.trays || [];
    return store.products.filter(p=>source==='demo'||p.grams).map(p=>({
      id:p.id,stock:freeStock(store,p),unit:source==='demo'?(p.grams||sampleGrams[p.art]||100):p.grams
    }));
  }

  function checkFrame(shelves,grams) {
    assert(grams && typeof grams==='object' && !Array.isArray(grams) &&
      Object.keys(grams).length===shelves.length && shelves.every(({id})=>
        Number.isSafeInteger(grams[id]) && grams[id]>=0 && grams[id]<=100000000),
      'Se necesita un peso entero en gramos por bandeja.');
  }

  // The door controller reports contacts. Only the server can authorize a basket.
  function doorSample(sensor,data) {
    assert(data.protocol==='easyco-1' && data.channel===sensor.run &&
      ['open','closed'].includes(data.door) && typeof data.locked==='boolean' &&
      ['ready','offline'].includes(data.reader),'Señal de controlador no válida para este pesaje.');
    const {door,locked,reader}=data;
    Object.assign(sensor.guard,{door,locked,reader});
    if(reader==='offline') return 'Lector sin servicio. Comprueba el equipo.';
    if(door==='open' && locked) return 'Señales incompatibles de puerta y pestillo.';
    if(sensor.guard.stage==='baseline' && (door!=='closed' || !locked))
      return 'Para empezar, cierra la puerta y comprueba el pestillo.';
    return '';
  }

  function weigh(store,data,now) {
    const s=store.session, sensor=s?.sensor;
    const {run,seq,grams}=data;
    assert(s?.phase==='shopping' && sensor && !sensor.closed && run===sensor.run,
      'Lectura fuera de la sesión activa.');
    assert((data.device??null)===(s.device??null),'La lectura pertenece a otra nevera.');
    assert(Number.isSafeInteger(seq) && seq>sensor.seq,'Lectura repetida o antigua.');
    const shelves=channels(store,sensor.source);
    checkFrame(shelves,grams);
    const cart={};
    const guard=sensor.guard;
    assert(guard || data.protocol!=='easyco-1','Selecciona Controlador con puerta para este equipo.');
    let warning=guard?doorSample(sensor,data):'';
    for(const {id,stock,unit} of shelves) {
      if(warning) break;
      const remaining=Math.round(grams[id]/unit);
      if(remaining>stock || Math.abs(grams[id]-remaining*unit)>unit*0.1) {
        warning='Revisa el peso de la bandeja '+id+'.';
        break;
      }
      if(stock>remaining) cart[id]=stock-remaining;
    }
    const items=lines(store,cart);
    if (!warning && total(items)>hold) warning='Superas los 30 € de reserva. Devuelve algún producto.';
    if (!warning && !sensor.ready && items.length) warning='Comprueba el stock inicial antes de retirar productos.';
    if(!warning && guard && ['baseline','ready'].includes(guard.stage) && guard.door==='closed' &&
      JSON.stringify(cart)!==JSON.stringify(s.cart)) warning='Cambio de peso sin apertura registrada.';
    if(!warning && guard) {
      if(guard.stage==='baseline') guard.stage='ready';
      else if(guard.door==='open') guard.stage='open';
      else if(['open','closing'].includes(guard.stage)) {
        guard.stage=guard.locked?'sealed':'closing';
        sensor.closed=guard.locked;
      }
    }
    // Reject the whole frame on ambiguity. Record the warning so checkout stays locked.
    Object.assign(sensor,{seq,grams,at:now,warning});
    if(s.device) {
      const device=fridge(store,s.device);
      device[sensor.source]={seq,at:now,warning,grams};
    }
    if(!warning) {
      s.cart=cart;
      sensor.ready=true;
    }
  }

  function reopen(sensor,now) {
    sensor.closed=false;
    sensor.at=0;
    if(sensor.guard) {
      sensor.guard={stage:'baseline'};
      sensor.armedAt=now;
      sensor.run=crypto.randomUUID();
      sensor.seq=0;
    }
  }

  function apply(store, type, data = {}, now = Date.now()) {
    const s = store.session;
    const p = store.products.find(x => x.id === data.id);
    switch (type) {
      case 'device':
        configure(store,data,now);
        break;
      case 'checkDevice': {
        const d=fridge(store,data.id);
        const {seq,device,grams}=data;
        assert(d && !s && device===d.id,'Comprueba la nevera seleccionada y cierra la compra activa.');
        assert(Number.isSafeInteger(seq) && seq>0,'Número de lectura no válido.');
        checkFrame(d.trays,grams);
        const mismatch=d.trays.filter(t=>Math.abs(grams[t.id]-t.stock*t.unit)>t.unit*0.1);
        const warning=mismatch.length?'El peso no coincide con el inventario en '+
          mismatch.map(t=>'B'+t.id).join(', ')+'.':'';
        d.usb={at:now,seq,grams,warning,diagnostic:true};
        break;
      }
      case 'pauseDevice': {
        const d=fridge(store,data.id);
        assert(d && !s && typeof data.paused==='boolean','Nevera desconocida o compra en curso.');
        d.paused=data.paused;
        break;
      }
      case 'start':
        assert(!s, 'Ya hay una sesión en curso.');
        if(data.device!=null) {
          const d=fridge(store,data.device);
          assert(d && !d.paused && d.trays.some(t=>t.stock>0),'Nevera no disponible.');
        }
        store.session = {phase:'shopping', cart:{}};
        if(data.device) store.session.device=data.device;
        break;
      case 'arm': {
        assert(s?.phase==='shopping' && !s.sensor && !lines(store).length,'Se necesita una cesta vacía.');
        assert(['demo','usb'].includes(data.source) && channels(store,data.source).length,
          'Configura el peso por unidad en Inventario.');
        if(data.guarded) assert(data.source==='usb' && s.device && s.payment?.reference &&
          ['local','stripe_test'].includes(s.payment.mode),'Se necesita una nevera con reserva de prueba confirmada.');
        s.sensor={source:data.source,armedAt:now,run:crypto.randomUUID(),seq:0,ready:false,closed:false};
        if(data.guarded) s.sensor.guard={stage:'baseline'};
        break;
      }
      case 'weigh':
        weigh(store,data,now);
        break;
      case 'seal': {
        const sensor=s?.sensor;
        assert(s?.phase==='shopping' && sensor?.source==='usb' && !sensor.guard && sensor.run===data.run &&
          !sensor.closed && sensor.ready && !sensor.warning && sensor.at>0 && now-sensor.at<15000 && lines(store).length,
          'Espera una lectura válida y reciente con productos.');
        sensor.closed=true;
        break;
      }
      case 'take':
      case 'return': {
        assert(s?.phase === 'shopping' && p, 'Abre una sesión de compra.');
        assert(!s.sensor && !s.device,'La cesta se actualiza desde los sensores.');
        const qty = (s.cart[p.id] || 0) + (type === 'take' ? 1 : -1);
        assert(qty >= 0 && qty <= freeStock(store,p), 'Cantidad no disponible.');
        const next = {...s.cart, [p.id]:qty};
        assert(total(lines(store,next)) <= hold, 'Superas los 30 € preautorizados. Devuelve algún producto.');
        s.cart = next;
        break;
      }
      case 'review':
        assert(s?.phase === 'shopping' && lines(store).length, 'Elige al menos un producto.');
        assert(!s.sensor || (s.sensor.ready && !s.sensor.warning &&
          (s.sensor.source==='demo' || s.sensor.closed)), 'Espera la confirmación de los sensores.');
        s.phase = 'review';
        break;
      case 'back':
        assert(s?.phase === 'review', 'Revisión no disponible.');
        s.phase = 'shopping';
        if(s.sensor) reopen(s.sensor,now);
        break;
      case 'issue':
        assert(s?.phase === 'review', 'Revisa la cesta primero.');
        assert(typeof data.note === 'string' && data.note.trim() && data.note.length <= 240, 'Describe el problema.');
        store.issues.push({id:store.issues.length+1, at:now, device:s.device??null, items:lines(store), note:data.note.trim(), open:true});
        s.phase = 'paused';
        break;
      case 'resolve': {
        const issue = store.issues.find(i => i.id === data.id && i.open && (i.device??null)===(s?.device??null));
        assert(issue && s?.phase === 'paused', 'La incidencia ya no está abierta.');
        issue.open = false;
        if(s.sensor) reopen(s.sensor,now);
        s.phase = 'shopping';
        break;
      }
      case 'cancel':
        assert(s, 'No hay sesión.');
        store.issues.filter(i => i.open && (i.device??null)===(s.device??null)).forEach(i => {i.open=false; i.cancelled=true;});
        store.session = null;
        break;
      case 'pay': {
        assert(s?.phase === 'review', 'Revisa la cesta primero.');
        const items = lines(store);
        const amount = total(items);
        assert(amount > 0 && amount <= hold, 'Importe inválido.');
        const stock = store.products.map(p => p.stock - (s.cart[p.id] || 0));
        assert(stock.every(q => q >= 0), 'Existencias insuficientes.');
        const device=fridge(store,s.device);
        if(s.device) {
          assert(device && !device.paused && items.every(i=>
            device.trays.some(t=>t.id===i.id && t.stock>=i.qty)),'Stock insuficiente en la nevera.');
          for(const tray of device.trays) tray.stock-=s.cart[tray.id]||0;
        }
        store.products.forEach((p,i) => {p.stock = stock[i];});
        // Snapshot costs at checkout. Never put them into customer cart lines.
        for(const item of items) {
          const cost=store.products.find(p=>p.id===item.id).cost;
          if(cost!=null) item.cost=cost;
        }
        store.sales.push({id:store.sales.length+1, at:now, items, amount,
          ...(device?{device:{id:device.id,name:device.name,location:device.location}}:{})});
        store.session = null;
        break;
      }
      case 'save': {
        assert(!s, 'Finaliza la sesión antes de cambiar el catálogo.');
        assert(!data.id || p, 'Producto desconocido.');
        const {name, category, price, stock, size} = data;
        assert(typeof name === 'string' && name.trim() && name.length <= 50 && typeof size === 'string' && size.trim() && size.length <= 20, 'Comprueba el nombre y el formato.');
        assert(Number.isInteger(price) && price>0 && price<=hold, 'Precio permitido de 0,01 € a 30 €.');
        assert(Number.isInteger(stock) && stock>=0 && stock<=9999, 'Stock inválido.');
        assert(['Bebidas','Snacks','Comida','Otros'].includes(category), 'Categoría inválida.');
        assert(!p || stock>=p.stock-freeStock(store,p),'Reduce primero las unidades asignadas a las neveras.');
        const grams=data.grams ?? p?.grams ?? 0;
        assert(Number.isInteger(grams) && grams>=0 && grams<=10000,'Peso por unidad no válido.');
        const cost=Object.hasOwn(data,'cost')?data.cost:p?.cost??null;
        assert(cost===null || (Number.isSafeInteger(cost) && cost>=0 && cost<=999999),
          'El coste debe estar entre 0 y 9999,99 €.');
        const fields = {grams,cost,name:name.trim(), size:size.trim(), price, stock, category};
        if (p) Object.assign(p, fields);
        else store.products.push({...fields, id:store.products.length+1, art:'box'});
        break;
      }
      default: throw Error('Operación no disponible.');
    }
  }

  function report(store, days, now = new Date()) {
    const hours = days === 1;
    const length = hours ? 24 : days;
    const start = day(now, 1-days);
    const previous = day(start,-days);
    const series = () => Array.from({length}, () => ({amount:0, count:0, units:0}));
    const periods = [series(),series()];
    const ranking = new Map();
    const sales = [];
    const end = day(now,1);
    const key = d => Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000;
    for (const sale of store.sales) {
      if (sale.at < previous || sale.at >= end) continue;
      const i = sale.at < start ? 1 : 0;
      const date = new Date(sale.at);
      const bucket = periods[i][hours ? date.getHours() : key(date)-key(i ? previous : start)];
      bucket.amount += sale.amount;
      bucket.count++;
      if (!i) sales.push(sale);
      for (const item of sale.items) {
        bucket.units += item.qty;
        if (!i) ranking.set(item.id, (ranking.get(item.id)||0)+item.qty);
      }
    }
    return {periods, start, sales:sales.reverse(), ranking:[...ranking].sort((a,b)=>b[1]-a[1])};
  }

  return {hold, fridge, freeStock, channels, initialProducts, seed, day, lines, total, apply, report};
})();
if (typeof module !== 'undefined') module.exports = Easyco;
