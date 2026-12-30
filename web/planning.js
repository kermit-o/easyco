// Allocate shared stock once for the whole hotel before filtering by location.
const planDay=86400000;
function inventoryPlan(state,days=7,horizon=3,now=Date.now()) {
  const start=now-days*planDay;
  const products=new Map(state.products.map(p=>[p.id,p]));
  const devices=new Map((state.devices||[]).map(d=>[d.id,d]));
  const trays=new Map(), profits=new Map();
  const free=new Map(state.products.map(p=>[p.id,p.stock]));
  for(const d of devices.values()) {
    for(const t of d.trays) {
      free.set(t.id,free.get(t.id)-t.stock);
      if(d.paused) continue;
      const from=Math.max(start,t.since??start);
      trays.set(d.id+'/'+t.id,{device:d.id,name:d.name,location:d.location,product:products.get(t.id),
        stock:t.stock,sold:0,from,days:Math.max(1,(now-from)/planDay)});
    }
  }
  for(const sale of state.sales) {
    if(!sale.payment || sale.at<start || sale.at>now) continue;
    const d=devices.get(sale.device?.id);
    const location=sale.device?(sale.device.location||d?.location||'Sin ubicación'):'Terminal general';
    for(const item of sale.items) {
      const row=trays.get(sale.device?.id+'/'+item.id);
      if(row && row.location===location && sale.at>=row.from) row.sold+=item.qty;
      const key=JSON.stringify([location,item.id]);
      if(!profits.has(key)) profits.set(key,{location,product:products.get(item.id),sold:0,revenue:0,
        cost:0,estimated:false,missing:false,legacy:false});
      const line=profits.get(key);
      line.sold+=item.qty;
      line.revenue+=item.qty*item.price;
      const cost=item.cost??line.product.cost;
      if(cost==null) line.missing=true;
      else {
        line.cost+=item.qty*cost;
        if(item.cost==null) line.estimated=true;
      }
      if(sale.device && !sale.device.location) line.legacy=true;
    }
  }
  const rows=[...trays.values()];
  for(const r of rows) {
    r.rate=r.sold/r.days;
    r.coverage=!r.stock?0:r.sold?r.stock/r.rate:Infinity;
    r.target=r.sold?Math.ceil(r.sold*horizon/r.days):4;
    r.need=Math.max(0,r.target-r.stock);
  }
  rows.sort((a,b)=>a.coverage-b.coverage || b.rate-a.rate || a.stock-b.stock || a.name.localeCompare(b.name));
  for(const r of rows) {
    const id=r.product.id;
    r.move=Math.min(Math.max(0,free.get(id)),r.need);
    free.set(id,free.get(id)-r.move);
    r.buy=r.need-r.move;
  }
  const ranking=[...profits.values()];
  for(const line of ranking) line.margin=line.missing?null:line.revenue-line.cost;
  ranking.sort((a,b)=>Number(a.missing)-Number(b.missing) || b.margin-a.margin || b.revenue-a.revenue);
  return {rows,ranking};
}

if(typeof module!=='undefined') module.exports={inventoryPlan};

let planRendered=0,planDays=7,planHorizon=3,planLocation='',planExample=false;
function planningSample(now) {
  const products=Easyco.initialProducts(1);
  [75,310,140,110,175,95].forEach((cost,i)=>Object.assign(products[i],{cost,stock:[13,7,24,8,7,15][i]}));
  const devices=[],sales=[];
  for(const [name,location,items] of [
    ['Nevera 01','Vestíbulo',[[1,2,28],[2,0,14],[3,12,8]]],
    ['Nevera 02','Gimnasio',[[1,6,21],[5,4,7]]],
    ['Nevera 03','Terraza',[[4,1,6],[6,9,10]]]
  ]) {
    const device={id:name,name,location,trays:[]};
    devices.push(device);
    for(const [id,stock,weekly] of items) {
      device.trays.push({id,stock});
      const p=products[id-1];
      for(let i=0;i<30;i++) {
        const qty=Math.floor(weekly/7)+(i%7<weekly%7?1:0);
        if(qty) sales.push({device,at:now-(i+.5)*planDay,payment:{mode:'local'},
          items:[{id,qty,price:p.price,cost:p.cost}]});
      }
    }
  }
  return {products,devices,sales};
}

function planningHelp() {
  show('Cómo se calcula el plan',`<p><b>Consumo diario.</b> Dividimos las unidades de las ventas confirmadas entre los días del período elegido. Para una bandeja nueva o trasladada usamos el tiempo desde el cambio, con un mínimo de un día.</p>
    <p><b>Cobertura.</b> Las existencias divididas entre el consumo diario indican cuánto podrían durar. Con pocos datos la previsión es orientativa. Sin ventas sugerimos llegar a 4 unidades para superar el aviso de stock bajo.</p>
    <p><b>Reposición.</b> Redondeamos al alza el consumo previsto para los días elegidos. Repartimos las unidades libres del hotel empezando por las bandejas con menor cobertura. El resto queda pendiente de compra. Revisa la capacidad y la caducidad antes de reponer.</p>
    <p><b>Margen bruto.</b> Restamos el coste de los productos al importe vendido, sin ajustar impuestos, comisiones ni otros gastos. Si un recibo no incluye coste, utilizamos el actual y marcamos la estimación. En recibos antiguos sin ubicación usamos la ubicación actual.</p>`);
}

function coverageText(r) {
  if(!r.stock) return 'Agotado';
  if(!r.sold) return 'Sin ventas';
  if(r.coverage<1) return 'Menos de 1 día';
  return '≈ '+r.coverage.toLocaleString('es-ES',{maximumFractionDigits:1})+(r.coverage===1?' día':' días');
}
function planUnits(n) {
  return n+(n===1?' ud.':' uds.');
}
function planRow(r) {
  const speed=r.rate.toLocaleString('es-ES',{maximumFractionDigits:2});
  const risk=!r.stock?'out':r.need?'low':'ok';
  const canEdit=manager()&&!planExample&&!purchasesOpen();
  return `<div class="planLine ${risk}">
    <div class="spread"><div class="row">${art(r.product.art)}<div><b>${esc(r.product.name)}</b>
      <small>${esc(r.location)} · ${esc(r.name)} · B${r.product.id}</small></div></div>
      <span class="badge">${coverageText(r)}</span></div>
    <div class="planRail"><span style="width:${Math.min(100,r.stock/r.target*100)}%"></span></div>
    <div class="spread"><small>${r.stock} en stock · Objetivo de ${planUnits(r.target)}</small>
      <small>${r.sold?speed+' uds./día'+(r.days<3||r.sold<3?' · Pocos datos':''):'Mínimo de referencia'}</small></div>
    ${r.need?`<div class="planActions row">
      ${r.move?(canEdit?button('planMove','Trasladar '+planUnits(r.move),'stock','',r.device+'/'+r.product.id):'<b>Trasladar '+planUnits(r.move)+'</b>'):''}
      ${r.buy?'<b class="planShort">Comprar '+planUnits(r.buy)+'</b>':''}</div>`:''}
  </div>`;
}

function profitLine(r) {
  const percent=r.missing?'':(r.margin/r.revenue).toLocaleString('es-ES',{style:'percent',maximumFractionDigits:1});
  return `<div class="planProfit spread">
    <div><b>${esc(r.product.name)}</b><small>${esc(r.location)}${r.legacy?' (actual)':''}</small>
    <small>${planUnits(r.sold)} · ${money(r.revenue)} en ventas</small></div>
    <div>${r.missing?button('edit','Añadir coste','','link',r.product.id):
      `<b class="${r.margin<0?'negative':''}">${money(r.margin)}</b><small>${percent}${r.estimated?' · Estimado':''}</small>`}</div>
    </div>`;
}

function planningView() {
  const now=Date.now();
  planRendered=now;
  const data=inventoryPlan(planExample?planningSample(now):store,planDays,planHorizon,now);
  const locations=Object.assign(Object.create(null),{'':'Todas las ubicaciones'});
  for(const r of [...data.rows,...data.ranking]) locations[encodeURIComponent(r.location)]=r.location;
  if(!Object.hasOwn(locations,planLocation)) planLocation='';
  const matches=r=>!planLocation || encodeURIComponent(r.location)===planLocation;
  const rows=data.rows.filter(matches), ranking=data.ranking.filter(matches);
  const total=field=>rows.reduce((n,r)=>n+r[field],0);
  const buy=new Map();
  for(const r of rows) if(r.buy) buy.set(r.product,(buy.get(r.product)||0)+r.buy);
  const metrics=[
    ['devices','Bandejas activas',rows.length,'Sin las neveras en pausa'],
    ['clock','Por reponer',rows.filter(r=>r.need).length,'Bajo el objetivo'],
    ['stock','Para trasladar',total('move'),'Unidades del hotel'],
    ['bag','Por comprar',total('buy'),'Unidades que faltan']
  ];
  return `<div class="planning">
    <div class="spread opsBar">
      <div class="row">${select('planLocation',locations,planLocation,'pin','Ubicación')}
      ${select('planDays',{7:'Ventas de 7 días',30:'Ventas de 30 días'},planDays,'calendar','Historial de ventas')}
      ${select('planHorizon',{3:'Cubrir 3 días',7:'Cubrir 7 días',14:'Cubrir 14 días'},planHorizon,'clock','Objetivo de cobertura')}</div>
      <div class="row">${button('planHelp','Cómo se calcula','help','link')}
      ${button('planExample',planExample?'Volver a mis datos':'Ver ejemplo','','link')}</div>
    </div>
    ${planExample?'<p class="opsSync sample">Ejemplo ficticio · Los cambios no se guardan</p>':''}
    <div class="metrics">${metrics.map(([symbol,label,value,caption],i)=>`<article class="metric m${[0,2,3,1][i]}">
      <div class="row"><i>${icon(symbol,18)}</i>${label}</div><strong>${value}</strong><small>${caption}</small></article>`).join('')}</div>
    <div class="planGrid"><article>
      <h2>Cobertura por bandeja</h2>
      <p class="hint">Las primeras bandejas son las que antes podrían agotarse.</p>
      ${!planExample&&purchasesOpen()?'<p class="planNotice">Finaliza las compras y pagos pendientes antes de trasladar productos o editar costes.</p>':''}
      ${rows.map(planRow).join('')||empty('No hay bandejas activas en esta selección.')}
      ${!rows.length&&!planExample?button('go','Ir a Neveras','devices','link','devices'):''}
      <small>El stock libre se comparte con el terminal general. La previsión usa ventas confirmadas y no descuenta cestas abiertas.</small>
    </article>
    <div class="planSide"><article>
      <h2>Lista de compra</h2>
      <p class="hint">Unidades adicionales tras repartir el stock libre del hotel.</p>
      ${[...buy].map(([p,n])=>`<div class="planBuy spread"><div>${esc(p.name)}<small>${esc(p.size)}</small></div><b>${planUnits(n)}</b></div>`).join('')||empty('Sin compras sugeridas.')}
      ${planExample?'':button('go','Abrir inventario','stock','link','stock')}
    </article>
    ${manager()?`<article><h2>Margen por ubicación</h2>
      <p class="hint">Productos ordenados por margen bruto en los últimos ${planDays} días.</p>
      ${ranking.map(profitLine).join('')||empty('Aún no hay ventas confirmadas en este período.')}
      <small>Importe vendido menos coste del producto. Las estimaciones usan el coste actual.</small>
    </article>`:''}</div></div></div>`;
}

function moveRow(key) {
  return inventoryPlan(store,planDays,planHorizon).rows.find(r=>r.device+'/'+r.product.id===key);
}
function planMove(key) {
  if(planExample||!manager()||purchasesOpen()) return;
  const r=moveRow(key);
  if(!r?.move) return render();
  show('Registrar reposición',`<p><b>${esc(r.product.name)} · B${r.product.id}</b><br>${esc(r.name)} · ${esc(r.location)}</p>
    <p>La bandeja tiene ${planUnits(r.stock)} Confirma solo las que hayas colocado. El stock total del hotel se mantiene y se actualiza la cantidad libre.</p>
    <form id="moveStock" data-key="${key}">
      <label>Unidades añadidas<input name="quantity" type="number" min="1" max="${r.move}" value="${r.move}" required></label>
      <button class="primary">Confirmar reposición</button>
    </form>`);
}
async function confirmMove(form) {
  if(planExample||!manager()||purchasesOpen()) return;
  const r=moveRow(form.dataset.key);
  const qty=Number(new FormData(form).get('quantity'));
  if(!r || !Number.isInteger(qty) || qty<1 || qty>r.move) {
    $('.modal-error').textContent='Revisa el plan de reposición y la cantidad.';
    return;
  }
  const {id,name,location,trays}=Easyco.fridge(store,r.device);
  const next=trays.map(t=>({...t,stock:t.stock+(t.id===r.product.id?qty:0)}));
  if(await commit('device',{id,name,location,trays:next})) notify('Reposición registrada.');
}
