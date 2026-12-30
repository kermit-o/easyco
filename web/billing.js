let billingData=null,billingClient=null,billingSeq=0,billingError='';
const billDate=at=>fmt(at,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const billMode=c=>(c.pending||c.mode==='stripe_test')?'Stripe Test':c.mode==='local'?'Simulación':'Sin activar';
const billLabels={draft:'Borrador',active:'Activa',canceled:'Cancelada',past_due:'Pago atrasado',unpaid:'Impagada',
  paused:'En pausa',incomplete:'Incompleta',incomplete_expired:'Caducada',trialing:'Prueba',
  simulated:'Simulada',paid:'Pagada en prueba',open:'Abierta',void:'Anulada',uncollectible:'Incobrable'};
const billState=c=>c.pending?'Por comprobar':c.ending?'Baja programada':billLabels[c.status]||'Revisar';
const billCurrent=()=>billingData?.clients.find(c=>c.id===billingClient);
const billQuote=c=>money(c.unit*c.units);
const billCount=n=>n+(n===1?' nevera':' neveras');

async function loadBilling(action='list',fields={}) {
  if(!directory||!manager()||page!=='billing') return;
  const write=action!=='list';
  if(write && waiting) return;
  const seq=++billingSeq,hotel=selected().id;
  const ownLock=!waiting;
  if(ownLock) lock(true);
  billingError='';
  const current=()=>seq===billingSeq && page==='billing' && directory && selected().id===hotel;
  try {
    const data=await request('billing',{...fields,action,hotel});
    if(!current()) return;
    if(action==='create') billingClient=data.clients.find(c=>c.name===fields.name.trim())?.id;
    billingData=data;
    if(write) modal.close();
  } catch(e) {
    if(!current()) return;
    const message=e.status?e.message:'Conexión interrumpida. Comprueba el estado antes de reintentar.';
    if(write && e.status===422 && modal.open) {alertUser(e);return;}
    if(write) modal.close();
    billingError=message;
    billingData=null;
    if(write) {
      try {
        const data=await request('billing',{action:'list',hotel});
        if(current()) billingData=data;
      } catch {}
    }
  } finally {if(ownLock) lock(false);}
  if(current()) render();
}

function billingView() {
  const warning=billingError?`<p role="alert" class="planNotice">${esc(billingError)}</p>`:'';
  if(!billingData) return `<article>${warning||'<p role="status">Abriendo suscripciones…</p>'}
    ${warning?button('billReload','Actualizar'):''}</article>`;
  const {clients,plans}=billingData;
  if(!billCurrent()) billingClient=clients[0]?.id;
  const renewing=clients.filter(c=>c.status==='active'&&!c.ending&&!c.pending);
  const total=renewing.reduce((n,c)=>n+c.units*c.unit,0);
  const units=renewing.reduce((n,c)=>n+c.units,0);
  return `<div class="billing">
    <div class="spread opsBar">
      <div><b>${esc(directory.me.company)}</b> · Todos mis establecimientos
        <small>Entorno de prueba. Sin cargos reales ni envío de facturas.</small></div>
      <div class="row">${button('billReload','Actualizar','','link')}${button('billNew','Nueva empresa','plus','primary')}</div>
    </div>${warning}
    <article class="billSummary">
      <div><span>Ingresos mensuales previstos</span><strong>${money(total)}</strong><small>Solo renovaciones activas de prueba</small></div>
      <div><span>Suscripciones activas</span><strong>${renewing.length}</strong><small>${clients.length} ${clients.length===1?'ficha':'fichas'} en total</small></div>
      <div><span>Neveras en renovación</span><strong>${units}</strong><small>Cantidad contratada por empresa</small></div>
    </article>
    <div class="spread"><h2>Tarifas de prueba</h2><small>Por nevera y mes</small></div>
    <div class="billPlans">${Object.entries(plans).map(([id,p])=>`<article>
      <span>${esc(p.name)}</span><strong>${money(p.unit)}</strong>
      ${button('billNew','Elegir '+p.name,'','link',id)}</article>`).join('')}</div>
    <div class="billGrid"><article><h2>Empresas cliente</h2>
      ${clients.map(c=>`<button class="billPick spread" data-action="billPick" data-id="${c.id}" aria-pressed="${c.id===billingClient}">
        <span>${esc(c.name)}<small>${billState(c)} · ${billMode(c)}</small></span><b>${billQuote(c)}</b></button>`).join('')||
        '<p>Registra la primera empresa y elige cuántas neveras cubrirá su plan.</p>'}
      <small>Las fichas comerciales no conceden acceso a hoteles. La cantidad se indica manualmente.</small>
    </article>
    <article>${billCurrent()?billingDetail(billCurrent()):`<h2>Prueba un ciclo mensual</h2>
      <p>Guarda una empresa como borrador. Activa una simulación y avanza un mes para ver cómo cambia la factura al añadir neveras.</p>
      ${button('billNew','Crear borrador','plus','')}`}</article></div>
    <p class="hint">Las previsiones excluyen las bajas programadas y las operaciones pendientes. Usa Sincronizar en cada ficha de Stripe Test para consultar las renovaciones más recientes.</p>
  </div>`;
}

function billingDetail(c) {
  const active=c.status==='active',draft=c.status==='draft';
  const actions=[];
  if(c.pending) actions.push(button('billRetry','Comprobar operación','','primary'));
  else {
    if(draft) actions.push(button('billOn','Activar prueba','','primary'));
    if(draft||active&&!c.ending) actions.push(button('billEdit',draft?'Editar borrador':'Cambiar cuota','edit'));
    if(active && c.mode==='local') actions.push(button('billAdvance','Avanzar un mes','calendar'));
    if(c.mode==='stripe_test') actions.push(button('billSync','Sincronizar'));
    if(c.ending && active) actions.push(button('billResume','Mantener renovación','','link'));
    if(!c.ending && ['active','past_due','unpaid','trialing'].includes(c.status))
      actions.push(button('billCancel','Cancelar renovación','','link'));
  }
  return `<div class="spread"><h2>${esc(c.name)}</h2><span class="badge ${active&&!c.ending&&!c.pending?'':'warn'}">${billState(c)}</span></div>
    <p>${billingData.plans[c.plan].name} · ${billCount(c.units)} × ${money(c.unit)}
      <br><b>${billQuote(c)} al mes</b> · ${billMode(c)}</p>
    ${c.next?`<small>${c.ending?'Fin de servicio':'Próximo período'} · ${billDate(c.next)} (UTC)</small>`:''}
    ${c.checked?`<small>Última consulta · ${billDate(c.checked)} · ${fmt(c.checked,{hour:'2-digit',minute:'2-digit',timeZone:'UTC'})} UTC</small>`:''}
    ${c.pending?'<p class="planNotice">La operación de Stripe Test está pendiente de confirmación.</p>':''}
    <div class="row billActions">${actions.join('')}</div>
    <div class="spread"><h2>Facturas de prueba</h2><small>Últimas 12</small></div>
    ${c.invoices.map((i,n)=>`<div class="spread billInvoice"><div>${billDate(i.at)}
      <small>${billLabels[i.status]||'Revisar'}</small></div>
      <div class="row"><b>${money(i.amount)}</b>${button('billInvoice','Ver','','link',n)}</div></div>`).join('')||
    '<small>Al activar la suscripción aparecerá la primera factura.</small>'}`;
}

function billForm(c,plan='basic') {
  show(c?'Editar suscripción':'Nueva empresa',`<form id="billForm" data-operation="${c?'edit':'create'}">
    ${c?'<b>'+esc(c.name)+'</b>':'<label>Empresa cliente<input name="name" required maxlength="70" placeholder="Hotel de ejemplo"></label>'}
    <label>Plan mensual<select name="plan">${Object.entries(billingData.plans).map(([id,p])=>
      `<option value="${id}" ${(c?.plan||plan)===id?'selected':''}>${p.name} · ${money(p.unit)} por nevera</option>`).join('')}</select></label>
    <label>Neveras contratadas<input required type="number" min="1" max="1000" name="units" value="${c?.units||1}"></label>
    <div class="spread total">Cuota mensual<strong id="billQuote" aria-live="polite"></strong></div>
    <small>${c?.status==='active'?'La nueva cuota se aplica en la siguiente renovación, sin prorrateo.':'El borrador no genera facturas.'}</small>
    <button class="primary">${c?.status==='active'?'Confirmar cambio':'Guardar borrador'}</button></form>`);
  const form=$('#billForm');
  const update=()=>{
    const units=form.elements.units;
    $('#billQuote').textContent=units.validity.valid?money(billingData.plans[form.elements.plan.value].unit*Number(units.value)):'—';
  };
  form.addEventListener('input',update);
  update();
}
function submitBilling(form,data) {
  const c=billCurrent();
  const action=form.dataset.operation;
  const fields=action==='create'?{}:{id:c.id,revision:c.revision};
  if(action==='create'||action==='edit') Object.assign(fields,{...data,units:Number(data.units)});
  if(action==='activate') fields.mode=data.mode;
  return loadBilling(action,fields);
}

function billingClick(action,id) {
  const c=billCurrent();
  if(action==='billReload') return loadBilling();
  if(action==='billNew') return billForm(null,id||'basic');
  if(action==='billPick') {billingClient=id;render();return;}
  if(!c) return;
  if(action==='billEdit') return billForm(c);
  if(action==='billInvoice') {
    const i=c.invoices[+id];
    return show('Factura de prueba',`<p><b>${esc(c.name)}</b><br>${esc(i.id)}<br>${billDate(i.at)}${i.end?' – '+billDate(i.end):''} (UTC)</p>
      <p>${billMode(c)} · ${billLabels[i.status]||'Revisar'}</p>
      ${i.units&&Number.isInteger(i.unit)?`<p>${billCount(i.units)} × ${money(i.unit)}</p>`:''}
      <div class="spread total">Total<strong>${money(i.amount)}</strong></div>
      <p>Simulación sin validez fiscal.</p>${button('print','Imprimir','print')}`);
  }
  const fields={id:c.id,revision:c.revision};
  if(action==='billSync'||action==='billRetry') return loadBilling(action==='billSync'?'sync':'retry',fields);
  const [op,title,note]={
    billOn:['activate','Activar prueba','La primera factura se genera ahora y la suscripción se renueva cada mes hasta su cancelación.'],
    billAdvance:['advance','Avanzar un mes',c.ending?'Al avanzar se hará efectiva la baja.':'Se generará la siguiente factura simulada.'],
    billCancel:['cancel','Cancelar renovación','La suscripción finalizará al terminar el período. No se generará la siguiente cuota.'],
    billResume:['resume','Mantener renovación','Se anulará la baja programada y continuará la renovación mensual.']
  }[action];
  show(title,`<p><b>${esc(c.name)}</b><br>${billCount(c.units)} · ${billQuote(c)} al mes</p><p>${note}</p>
    <form id="billForm" data-operation="${op}">
    ${op==='activate'?`<label>Entorno de facturación<select name="mode">
      <option value="local">Simulación en Easyco</option>
      ${billingData.stripe?'<option value="stripe_test">Stripe Test</option>':''}</select></label>
      <small>La simulación permite avanzar meses. ${billingData.stripe?'Stripe Test crea un cliente anónimo y una suscripción con tarjeta de prueba.':''} Sin cargos reales.</small>`:''}
    <button class="primary">Confirmar</button></form>`);
}
