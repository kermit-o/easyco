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
  function channels(store,source) {
    return store.products.filter(p=>source==='demo'||p.grams).map(p=>({
      id:p.id,stock:p.stock,unit:source==='demo'?(p.grams||sampleGrams[p.art]||100):p.grams
    }));
  }

  function weigh(store,data,now) {
    const s=store.session, sensor=s?.sensor;
    const {run,seq,grams}=data;
    assert(s?.phase==='shopping' && sensor && !sensor.closed && run===sensor.run,
      'Lectura fuera de la sesión activa.');
    assert(Number.isSafeInteger(seq) && seq>sensor.seq,'Lectura repetida o antigua.');
    const shelves=channels(store,sensor.source);
    assert(grams && typeof grams==='object' && !Array.isArray(grams) &&
      Object.keys(grams).length===shelves.length && shelves.every(({id})=>
        Number.isSafeInteger(grams[id]) && grams[id]>=0 && grams[id]<=100000000),
      'Se necesita un peso entero en gramos por bandeja.');
    const cart={};
    let warning='';
    for(const {id,stock,unit} of shelves) {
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
    // Reject the whole frame on ambiguity. Record the warning so checkout stays locked.
    Object.assign(sensor,{seq,grams,at:now,warning});
    if(!warning) {
      s.cart=cart;
      sensor.ready=true;
    }
  }

  function apply(store, type, data = {}, now = Date.now()) {
    const s = store.session;
    const p = store.products.find(x => x.id === data.id);
    switch (type) {
      case 'start':
        assert(!s, 'Ya hay una sesión en curso.');
        store.session = {phase:'shopping', cart:{}};
        break;
      case 'arm': {
        assert(s?.phase==='shopping' && !s.sensor && !lines(store).length,'Se necesita una cesta vacía.');
        assert(['demo','usb'].includes(data.source) && channels(store,data.source).length,
          'Configura el peso por unidad en Inventario.');
        s.sensor={source:data.source,run:crypto.randomUUID(),seq:0,ready:false,closed:false};
        break;
      }
      case 'weigh':
        weigh(store,data,now);
        break;
      case 'seal': {
        const sensor=s?.sensor;
        assert(s?.phase==='shopping' && sensor?.source==='usb' && sensor.run===data.run &&
          !sensor.closed && sensor.ready && !sensor.warning && sensor.at>0 && now-sensor.at<15000 && lines(store).length,
          'Espera una lectura válida y reciente con productos.');
        sensor.closed=true;
        break;
      }
      case 'take':
      case 'return': {
        assert(s?.phase === 'shopping' && p, 'Abre una sesión de compra.');
        assert(!s.sensor,'La cesta se actualiza desde los sensores.');
        const qty = (s.cart[p.id] || 0) + (type === 'take' ? 1 : -1);
        assert(qty >= 0 && qty <= p.stock, 'Cantidad no disponible.');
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
        if(s.sensor) {s.sensor.closed=false; s.sensor.at=0;}
        break;
      case 'issue':
        assert(s?.phase === 'review', 'Revisa la cesta primero.');
        assert(typeof data.note === 'string' && data.note.trim() && data.note.length <= 240, 'Describe el problema.');
        store.issues.push({id:store.issues.length+1, at:now, items:lines(store), note:data.note.trim(), open:true});
        s.phase = 'paused';
        break;
      case 'resolve': {
        const issue = store.issues.find(i => i.id === data.id && i.open);
        assert(issue && s?.phase === 'paused', 'La incidencia ya no está abierta.');
        issue.open = false;
        if(s.sensor) {s.sensor.closed=false; s.sensor.at=0;}
        s.phase = 'shopping';
        break;
      }
      case 'cancel':
        assert(s, 'No hay sesión.');
        store.issues.filter(i => i.open).forEach(i => {i.open=false; i.cancelled=true;});
        store.session = null;
        break;
      case 'pay': {
        assert(s?.phase === 'review', 'Revisa la cesta primero.');
        const items = lines(store);
        const amount = total(items);
        assert(amount > 0 && amount <= hold, 'Importe inválido.');
        const stock = store.products.map(p => p.stock - (s.cart[p.id] || 0));
        assert(stock.every(q => q >= 0), 'Existencias insuficientes.');
        store.products.forEach((p,i) => {p.stock = stock[i];});
        store.sales.push({id:store.sales.length+1, at:now, items, amount});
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
        const grams=data.grams ?? p?.grams ?? 0;
        assert(Number.isInteger(grams) && grams>=0 && grams<=10000,'Peso por unidad no válido.');
        const fields = {grams,name:name.trim(), size:size.trim(), price, stock, category};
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

  return {hold, channels, initialProducts, seed, day, lines, total, apply, report};
})();
if (typeof module !== 'undefined') module.exports = Easyco;
