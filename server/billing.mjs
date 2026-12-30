// Commercial subscriptions are separate from hotel checkouts. All prices are test EUR cents.
const Billing=(()=>{
  class Rejected extends Error {}
  const plans={
    basic:{name:'Esencial',unit:2900},
    plus:{name:'Plus',unit:4900},
    pro:{name:'Pro',unit:7900}
  };
  class Failure extends Error {
    constructor(message,status=422) {super(message);this.status=status;}
  }
  function check(valid,message='Datos de suscripción no válidos.',status=422) {
    if(!valid) throw new Failure(message,status);
  }
  function terms(body) {
    check(typeof body.plan==='string' && Object.hasOwn(plans,body.plan));
    check(Number.isInteger(body.units) && body.units>=1 && body.units<=1000);
    return {plan:body.plan,unit:plans[body.plan].unit,units:body.units};
  }
  function anniversary(anchor,months) {
    const d=new Date(anchor);
    const day=d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth()+months);
    const end=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0));
    d.setUTCDate(Math.min(day,end.getUTCDate()));
    return d.getTime();
  }
  function accrue(c,now) {
    if(c.mode!=='local' || c.status!=='active') return false;
    let changed=false;
    while(c.next<=now) {
      changed=true;
      if(c.ending) {
        c.status='canceled';
        c.ending=false;
        c.next=null;
        break;
      }
      const at=c.next;
      c.next=anniversary(c.anchor,++c.cycle);
      c.invoices.unshift({id:'SIM-'+c.id.slice(0,8)+'-'+c.cycle,at,end:c.next,plan:c.plan,
        units:c.units,unit:c.unit,amount:c.unit*c.units,status:'simulated'});
      c.invoices.length=Math.min(12,c.invoices.length);
    }
    return changed;
  }
  const parse=row=>({...JSON.parse(row.data),id:row.id,name:row.name,revision:row.revision});
  async function save(db,owner,c) {
    const {id,name,revision,...data}=c;
    const result=await db.sql('UPDATE billing_clients SET data=?,revision=revision+1 WHERE owner=? AND id=? AND revision=?',
      JSON.stringify(data),owner,id,revision).run();
    check(result.meta.changes===1,'La ficha ha cambiado. Actualiza la lista.',409);
    c.revision++;
  }

  // The provider only receives a random reference, never a guest, hotel or client name.
  async function stripe(db,c,now) {
    check(db.mode==='stripe_test','Stripe Test no está disponible.',409);
    const job=c.pending;
    if(job) check(now-job.at<23*3600000,'Revisa el estado en Stripe Test antes de continuar. La ventana de reintento ha caducado.',409);
    async function call(path,fields,step) {
      const headers={Authorization:'Bearer '+db.secret,'Stripe-Version':'2024-06-20'};
      if(fields) {
        headers['Idempotency-Key']='easyco-billing-'+job.id+'-'+step;
        headers['Content-Type']='application/x-www-form-urlencoded';
      }
      const res=await (db.transport||fetch)('https://api.stripe.com/v1/'+path,{
        headers,method:fields?'POST':'GET',body:fields?new URLSearchParams(fields).toString():undefined,
        redirect:'error',signal:AbortSignal.timeout(6000)
      });
      const value=await res.json();
      // Only a definitive rejection on the first attempt can release the reservation.
      if(!res.ok && [400,402,403,401].includes(res.status) && value.error &&
          ['invalid_request_error','card_error','authentication_error','permission_error'].includes(value.error.type))
        throw new Rejected();
      if(!res.ok || (value.object!=='list' && value.livemode!==false)) throw Error();
      return value;
    }
    const opening=job?.action==='activate';
    if(opening) {
      const customer=await call('customers',{source:'tok_visa','metadata[easyco]':c.id},'customer');
      if(!/^cus_[a-zA-Z0-9]+$/.test(customer.id)) throw Error();
      c.customer=customer.id;
      const product=await call('products',{name:'Easyco · Nevera mensual','metadata[easyco]':c.id},'product');
      if(!/^prod_[a-zA-Z0-9]+$/.test(product.id)) throw Error();
      c.product=product.id;
    }
    const fields=job?{'expand[]':'latest_invoice'}:null;
    if(opening) Object.assign(fields,{customer:c.customer,'metadata[easyco]':c.id,
      collection_method:'charge_automatically',payment_behavior:'error_if_incomplete'});
    if(opening || job?.action==='edit') {
      if(!opening) Object.assign(fields,{'items[0][id]':c.item,proration_behavior:'none'});
      Object.assign(fields,{'items[0][price_data][product]':c.product,
        'items[0][price_data][currency]':'eur','items[0][price_data][recurring][interval]':'month',
        'items[0][price_data][unit_amount]':job.terms.unit,'items[0][quantity]':job.terms.units});
    } else if(job) fields.cancel_at_period_end=job.action==='cancel'?'true':'false';
    const target=opening?'subscriptions':'subscriptions/'+c.subscription;
    const sub=await call(target+(job?'':'?expand[]=latest_invoice'),fields,'subscription');
    const line=sub.items?.data?.[0];
    const expected=job?.terms||c;
    if(!/^sub_[a-zA-Z0-9]+$/.test(sub.id) || (!opening && sub.id!==c.subscription) ||
       sub.customer!==c.customer || sub.metadata?.easyco!==c.id || !line || sub.items.data.length!==1 ||
       !/^si_[a-zA-Z0-9]+$/.test(line.id) || line.price.product!==c.product ||
       line.quantity!==expected.units || line.price.unit_amount!==expected.unit ||
       line.price.currency!=='eur' || line.price.recurring?.interval!=='month' ||
       !Number.isSafeInteger(sub.current_period_end) || typeof sub.cancel_at_period_end!=='boolean' ||
       (job?.action==='cancel' && !sub.cancel_at_period_end) || (job?.action==='resume' && sub.cancel_at_period_end)) throw Error();
    if(job?.terms) Object.assign(c,job.terms);
    c.subscription=sub.id;
    c.item=line.id;
    c.mode='stripe_test';
    c.ending=sub.cancel_at_period_end;
    c.status=sub.status;
    c.next=sub.status==='canceled'?null:sub.current_period_end*1000;
    const invoices=job?[sub.latest_invoice].filter(Boolean):
      (await call('invoices?subscription='+sub.id+'&limit=12')).data;
    const history=new Map(c.invoices.map(x=>[x.id,x]));
    for(const inv of invoices) {
      if(inv.livemode!==false || inv.subscription!==sub.id || inv.customer!==c.customer ||
        inv.currency!=='eur' || !/^in_[a-zA-Z0-9]+$/.test(inv.id) || !Number.isSafeInteger(inv.total) ||
        !Number.isSafeInteger(inv.created)) throw Error();
      const entry=inv.lines?.data?.[0];
      history.set(inv.id,{id:inv.id,at:inv.created*1000,amount:inv.total,status:inv.status,
        unit:entry?.price?.unit_amount,units:entry?.quantity,end:entry?.period?.end*1000||null});
    }
    c.invoices=[...history.values()].sort((a,b)=>b.at-a.at).slice(0,12);
    c.checked=now;
    delete c.pending;
  }

  async function run(db,owner,body,now=Date.now()) {
    const {action,id}=body;
    if(action==='create') {
      const name=typeof body.name==='string'?body.name.trim():'';
      check(name && name.length<=70,'Indica una empresa de hasta 70 caracteres.');
      const data={...terms(body),status:'draft',mode:null,invoices:[]};
      const result=await db.sql(`INSERT INTO billing_clients(id,owner,name,data) VALUES (?,?,?,?)
        ON CONFLICT(owner,name) DO NOTHING`,crypto.randomUUID(),owner,name,JSON.stringify(data)).run();
      check(result.meta.changes===1,'Ya tienes una empresa con ese nombre.',409);
    } else if(action!=='list') {
      check(typeof id==='string' && Number.isSafeInteger(body.revision));
      const row=await db.sql('SELECT * FROM billing_clients WHERE owner=? AND id=?',owner,id).first();
      check(row,'Empresa no disponible.',404);
      const c=parse(row);
      check(c.revision===body.revision,'La ficha ha cambiado. Actualiza la lista.',409);
      if(accrue(c,now)) {
        await save(db,owner,c);
        throw new Failure('Ha cambiado el período. Actualiza la lista.',409);
      }
      if(c.pending) check(action==='retry','Primero comprueba la operación pendiente.',409);
      else {
        const active=c.status==='active';
        switch(action) {
          case 'edit': check(c.status==='draft'||(active&&!c.ending)); break;
          case 'activate': check(c.status==='draft' && ['local','stripe_test'].includes(body.mode)); break;
          case 'cancel': check(['active','past_due','unpaid','trialing'].includes(c.status) && !c.ending); break;
          case 'resume': check(active && c.ending); break;
          case 'advance': check(active && c.mode==='local'); break;
          case 'sync': check(c.mode==='stripe_test'); break;
          default: throw new Failure('Acción no disponible.');
        }
        const quote=action==='edit'?terms(body):action==='activate'?{plan:c.plan,units:c.units,unit:c.unit}:null;
        if(c.mode==='stripe_test' || (action==='activate' && body.mode==='stripe_test')) {
          check(db.mode==='stripe_test','Stripe Test no está disponible.');
          if(action!=='sync') {
            c.pending={id:crypto.randomUUID(),action,terms:quote,at:now};
            await save(db,owner,c);
          }
        } else if(action==='activate') {
          Object.assign(c,{mode:'local',anchor:now,cycle:0,status:'active',next:now,ending:false});
          accrue(c,now);
        } else if(action==='edit') Object.assign(c,quote);
        else if(action==='advance') accrue(c,c.next);
        else c.ending=action==='cancel';
      }
      if(c.pending || action==='sync') {
        try {await stripe(db,c,now);}
        catch(e) {
          if(e instanceof Failure) throw e;
          if(e instanceof Rejected && c.pending && action!=='retry') {
            const previous=parse(row);
            previous.revision=c.revision;
            await save(db,owner,previous);
            throw new Failure('Stripe Test rechazó la operación. Revisa la configuración y los permisos de prueba.',409);
          }
          throw new Failure(c.pending?'Stripe Test no ha confirmado la operación. Usa Comprobar operación.':'No se pudo actualizar desde Stripe Test.',502);
        }
      }
      await save(db,owner,c);
    }
    const [all]=await db.batch([db.sql('SELECT * FROM billing_clients WHERE owner=? ORDER BY name',owner)]);
    const clients=all.results.map(parse);
    for(const c of clients) if(accrue(c,now)) await save(db,owner,c);
    return {plans,clients:clients.map(({customer,product,item,pending,...c})=>({...c,pending:pending?.action})),
      stripe:db.mode==='stripe_test'};
  }
  return {run,Failure};
})();
export default Billing;
