import Billing from './billing.mjs';
import Payments from './payments.mjs';
import Easyco from '../web/store.js';

class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireThat(valid, message, status = 400) {
  if (!valid) throw new Problem(status, message);
}

function textField(value, max) {
  requireThat(typeof value === 'string' && value.trim() && value.length <= max, 'Texto no válido.');
  return value.trim();
}

function json(data, status = 200) {
  return Response.json(data, {status, headers: {'cache-control':'private, no-store'}});
}

function newState(template) {
  return JSON.stringify({
    products: template ? Easyco.initialProducts(template) : [],
    session:null, issues:[], nextSale:10001
  });
}

async function account(db, principal, provision) {
  const {sql} = db;
  const lookup = () => sql('SELECT id, company FROM accounts WHERE principal=?',principal).first();
  let me = await lookup();
  if (!me && provision) {
    const id = crypto.randomUUID();
    const now = Date.now();
    const hotels = ['Hotel Central · Bruselas','Hotel Norte · Amberes'];
    // Concurrent first visits must create exactly one company with two hotels.
    await db.batch([
      sql('INSERT INTO accounts VALUES (?,?,?,?) ON CONFLICT(principal) DO NOTHING',
        id, principal, 'Mi empresa', now),
      ...hotels.map((name,i) => sql(
        `INSERT INTO hotels (id,owner,name,template,created_at,state)
         SELECT ?,id,?,?,?,? FROM accounts WHERE id=?`,
        crypto.randomUUID(), name, i+1, now, newState(i+1), id))
    ]);
    me = await lookup();
  }
  requireThat(me, 'Vuelve a abrir Easyco.', 403);
  return me;
}

const access = `(h.owner=? OR EXISTS
  (SELECT 1 FROM operators o WHERE o.owner=h.owner AND o.member=?))`;

async function directory(db, me) {
  const [hotels,members] = await db.batch([
    db.sql(`SELECT h.id,h.name,h.owner,a.company,h.template,h.created_at AS start
            FROM hotels h JOIN accounts a ON a.id=h.owner WHERE ${access}
            ORDER BY (h.owner=?) DESC, h.created_at, h.template, h.name`, me.id,me.id,me.id),
    db.sql(`SELECT a.id,a.company FROM operators o JOIN accounts a ON a.id=o.member
            WHERE o.owner=? ORDER BY a.company`,me.id)
  ]);
  return {me, hotels:hotels.results, members:members.results};
}

async function manage(db, me, body) {
  const {sql} = db;
  switch (body.action) {
    case 'rename': {
      const company = textField(body.name,60);
      await sql('UPDATE accounts SET company=? WHERE id=?',company,me.id).run();
      me.company = company;
      break;
    }
    case 'addHotel': {
      const name = textField(body.name,60);
      const id = crypto.randomUUID();
      const result = await sql(`INSERT INTO hotels (id,owner,name,template,created_at,state)
        VALUES (?,?,?,0,?,?) ON CONFLICT(owner,name) DO NOTHING`,
        id,me.id,name,Date.now(),newState(0)).run();
      requireThat(result.meta.changes, 'Ya existe un establecimiento con ese nombre.',409);
      return {...await directory(db,me), selected:id};
    }
    case 'grant': {
      const code = textField(body.code,36);
      requireThat(code !== me.id,'Ya administras esta empresa.');
      const result = await sql(`INSERT INTO operators(owner,member)
        SELECT ?,id FROM accounts WHERE id=? ON CONFLICT(owner,member) DO NOTHING`,me.id,code).run();
      requireThat(result.meta.changes, 'Código desconocido o acceso ya concedido.');
      break;
    }
    case 'revoke':
      await sql('DELETE FROM operators WHERE owner=? AND member=?',me.id,textField(body.code,36)).run();
      break;
    default: throw new Problem(400,'Operación desconocida.');
  }
  return directory(db,me);
}

async function hotel(db, me, id) {
  const row = await db.sql(`SELECT h.name,h.owner,h.state,h.version,h.nonce FROM hotels h
    WHERE h.id=? AND ${access}`,id,me.id,me.id).first();
  requireThat(row, 'Establecimiento no disponible.',403);
  return {...row,mode:db.mode};
}

// Keep a version watermark even after a basket is closed. A stale command may
// cross writes on other fridges, never a change on the same fridge or catalogue.
function hotelState(row) {
  const state=JSON.parse(row.state);
  if(!state.checkouts) {
    const {session,pending}=state;
    state.checkouts={};
    state.catalogVersion=row.version;
    if(session || pending) {
      const device=session?.device??pending?.device??null;
      state.checkouts[device??'general']={session,pending,version:row.version};
      for(const issue of state.issues) if(issue.open) issue.device=device;
    }
    delete state.session;
    delete state.pending;
  }
  return state;
}

function activeCheckouts(state) {
  return Object.entries(state.checkouts).filter(([,c])=>c.session||c.pending);
}

function selectCheckout(state,device) {
  requireThat(device==null || Easyco.fridge(state,device),'Nevera no disponible.',422);
  const c=state.checkouts[device??'general'];
  state.session=c?.session??null;
  state.pending=c?.pending;
  return state;
}

function serializeCheckout(state,device,version,pending) {
  const {session,checkouts,...shared}=state;
  delete shared.pending;
  return JSON.stringify({...shared,checkouts:{...checkouts,
    [device??'general']:{version,session,pending}}});
}

function boundElsewhere(state,key,device) {
  return activeCheckouts(state).some(([id,c])=>id!==(device??'general') &&
    (c.session?.terminal===key || c.pending?.key===key));
}

// Presence lives outside the checkout document. A heartbeat must never invalidate
// an in-flight payment or a scale reading. Only the current USB run can report.
function usbRun(state,device) {
  const checkout=state.checkouts[device];
  const session=checkout?.session;
  const sensor=session?.sensor;
  if(session?.phase==='shopping' && !checkout.pending && session.device===device &&
      sensor?.source==='usb' && !sensor.closed) return sensor.run;
}

async function linkStatus(db,me,body) {
  const id=textField(body.hotel,36);
  const device=textField(body.device,36);
  const connection=textField(body.connection,36);
  const {run,event}=body;
  const row=await hotel(db,me,id);
  requireThat(row.owner===me.id,'Solo el administrador puede comunicar el estado USB.',403);
  requireThat(/^[a-f0-9-]{36}$/.test(connection) &&
    ['open','beat','interrupted','disconnected'].includes(event),'Señal USB no válida.');
  requireThat(typeof run==='string' && usbRun(hotelState(row),device)===run,
    'El pesaje ya no está activo.',409);
  const status=event==='beat'?'open':event;
  const now=Date.now();
  // A reconnect replaces the previous connection. Delayed events from the
  // old reader can neither close the new one nor revive a disconnected port.
  const path='$.checkouts."'+device+'".session.sensor.run';
  const result=event==='open'
    ? await db.sql(`INSERT INTO usb_presence(hotel,device,run,connection,status,seen)
        SELECT id,?,?,?,?,? FROM hotels WHERE id=? AND owner=? AND json_extract(state,?)=?
        ON CONFLICT(hotel,device) DO UPDATE SET run=excluded.run,connection=excluded.connection,
          status=excluded.status,seen=excluded.seen`,
        device,run,connection,status,now,id,me.id,path,run).run()
    : await db.sql(`UPDATE usb_presence SET status=?,seen=?
        WHERE hotel=? AND device=? AND run=? AND connection=? AND status='open'
        AND EXISTS(SELECT 1 FROM hotels WHERE id=? AND owner=? AND json_extract(state,?)=?)`,
        status,now,id,device,run,connection,id,me.id,path,run).run();
  requireThat(result.meta.changes===1,'La conexión USB ha cambiado.',409);
  return json({ok:true});
}

async function monitorSnapshot(db,id,state) {
  const [rows]=await db.batch([db.sql('SELECT device,run,status,seen FROM usb_presence WHERE hotel=?',id)]);
  const links={};
  for(const row of rows.results) {
    if(usbRun(state,row.device)===row.run) links[row.device]={status:row.status,seen:row.seen};
  }
  return {now:Date.now(),links};
}

async function snapshot(db, me, id, knownVersion, operations=false) {
  const row = await hotel(db,me,id);
  const state=hotelState(row);
  const monitor=operations?await monitorSnapshot(db,id,state):undefined;
  if (!activeCheckouts(state).some(([,c])=>c.pending) && String(row.version) === knownVersion) return json({unchanged:true,monitor});
  // Pin the history to the state version even when a new sale races this read.
  const [sales,activity,payments] = await db.batch([
    db.sql(`SELECT receipt FROM events WHERE hotel=? AND version<=? AND receipt IS NOT NULL
            AND occurred_at>=? ORDER BY version`,id,row.version,Date.now()-62*86400000),
    db.sql(`SELECT action,occurred_at AS at,version FROM events
            WHERE hotel=? AND version<=? ORDER BY version DESC LIMIT 20`,id,row.version),
    db.sql(`SELECT version,occurred_at AS at,mode,reference,outcome,reason,held,captured,released,sale,device
            FROM payment_events WHERE hotel=? AND version<=? ORDER BY version DESC LIMIT 100`,id,row.version)
  ]);
  return json({monitor,mode:db.mode,payments:payments.results,version:row.version,state:staffState(state,me.id===row.owner),
    sales:sales.results.map(r=>visibleReceipt(JSON.parse(r.receipt),me.id===row.owner)),activity:activity.results});
}

// A terminal key belongs to one browser tab. Never expose it in the staff snapshot.
function staffState(state,owner,focus) {
  if(!owner) for(const product of state.products) delete product.cost;
  const active=activeCheckouts(state);
  // Older staff clients only understood a single active purchase.
  const key=focus===undefined && active.length===1 ? active[0][0] : focus??'general';
  for(const [,checkout] of active) redactCheckout(checkout);
  state.session=state.checkouts[key]?.session??null;
  state.pending=state.checkouts[key]?.pending;
  return state;
}

function redactCheckout(state) {
  if (state.pending) {
    const {id,action,at}=state.pending;
    state.pending={id,action,at};
  }
  if (state.session?.terminal) {
    state.session.terminal = true;
    delete state.session.actor;
    delete state.session.until;
  }
  return state;
}

// Cost data is reserved for the hotel owner, including after payment recovery.
function visibleReceipt(receipt,owner=false) {
  if(!receipt || owner) return receipt;
  return {...receipt,items:receipt.items.map(({cost,...line})=>line)};
}

function terminalView(row, id, state, me, key, receipt=null,reason=null,deviceId=null) {
  const {session,products} = state;
  const device=Easyco.fridge(state,deviceId);
  requireThat(deviceId==null || device,'Nevera no disponible.',404);
  const response = {mode:session?.payment?.mode||row.mode,reason,hotel:id,name:device?row.name+' · '+device.name:row.name,version:row.version,now:Date.now(),receipt:visibleReceipt(receipt)};
  response.checkoutVersion=Math.max(state.catalogVersion,state.checkouts[deviceId??'general']?.version||0);
  if (boundElsewhere(state,key,deviceId)) return json({...response,busy:true});
  if (state.pending) return json({...response,pending:true});
  if (session && (session.terminal!==key || session.actor!==me.id || (session.device??null)!==deviceId)) {
    return json({...response,busy:true});
  }
  const sensor=session?.sensor;
  const automatic=sensor ? {blocked:!!sensor.warning || !sensor.ready ||
    (sensor.source==='usb' && !sensor.closed),warning:!!sensor.warning} : device?{blocked:true,warning:false}:null;
  const stock=new Map(Easyco.channels(state,sensor?.source||'demo',deviceId).map(t=>[t.id,t.stock]));
  return json({...response,
    products:device?.paused?[]:products.filter(p=>stock.has(p.id))
      .map(({id,name,size,price,art,category})=>({id,name,size,price,art,stock:stock.get(id),category})),
    session:session ? {cart:session.cart,phase:session.phase,until:session.until,automatic} : null
  });
}

const terminalActions = new Set(['start','take','return','review','back','issue','pay','cancel','extend']);

async function terminal(db,me,body) {
  const key = textField(body.key,36);
  const device=body.device==null?null:textField(body.device,36);
  requireThat(/^[a-f0-9-]{36}$/.test(key),'Terminal no válido.');
  // Read back a recent, uncertain payment by its unguessable request ID. Never resubmit it.
  if (body.action==='recover') {
    const id=textField(body.hotel,36);
    await hotel(db,me,id);
    const event=await db.sql(`SELECT receipt FROM events WHERE hotel=? AND request_id=?
        AND actor=? AND action='pay' AND occurred_at>=?`,
      id,key+'.'+textField(body.requestId,64),me.id,Date.now()-60000).first();
    const receipt=event ? JSON.parse(event.receipt) : null;
    return json({receipt:(receipt?.device?.id??null)===device?visibleReceipt(receipt):null});
  }
  if (body.action!=='open') {
    requireThat(terminalActions.has(body.action),'Operación no disponible en el terminal.',403);
    return command(db,me,{...body,device,data:{...body.data,device}},key);
  }
  const id = body.hotel == null
    ? (await directory(db,me)).hotels[0].id : textField(body.hotel,36);
  const row = await hotel(db,me,id);
  const state = selectCheckout(hotelState(row),device);
  // Reclaim abandoned baskets on the next visit, with the same atomic version check.
  if (!state.pending && state.session?.terminal && state.session.until<=Date.now()) {
    await command(db,me,{action:'cancel',hotel:id,device,version:row.version,requestId:crypto.randomUUID()});
    const updated = await hotel(db,me,id);
    return terminalView(updated,id,selectCheckout(hotelState(updated),device),me,key,null,null,device);
  }
  return terminalView(row,id,state,me,key,null,null,device);
}

// Persist a reservation before contacting an external provider. All writers compare the nonce
// as well as the version, including writers that read before this reservation.
async function reserve(db, me, row, id, state, job,device) {
  const result=await db.sql(`UPDATE hotels AS h SET state=?,nonce=?
    WHERE id=? AND version=? AND nonce IS ? AND ${access}
    AND NOT EXISTS (SELECT 1 FROM events WHERE hotel=? AND request_id=?)`,
    serializeCheckout(state,device,state.checkouts[device??'general']?.version??state.catalogVersion,job),job.id,id,row.version,row.nonce,
    me.id,me.id,id,job.eventId).run();
  if(result.meta.changes!==1) throw new WriteConflict();
  row.nonce=job.id;
}

async function reconcile(db,me,body) {
  const id=textField(body.hotel,36);
  const row=await hotel(db,me,id);
  requireThat(row.owner===me.id,'Solo el administrador puede comprobar la operación.',403);
  const job=activeCheckouts(hotelState(row)).map(([,c])=>c.pending).find(p=>p?.id===body.id);
  requireThat(job && job.id===body.id,'Esta operación ya no está pendiente.',409);
  return command(db,me,{hotel:id,device:job.device??null,version:row.version,action:job.action,requestId:job.requestId,data:{device:job.device}},job.key,job.id);
}

class WriteConflict extends Error {}

// D1 commits one versioned hotel document with its immutable events. Reapply a
// conflicting write to fresh stock and receipt numbers. Never repeat a gateway
// request in this loop, even if another device committed while the provider replied.
async function command(db,me,body,key=null,resume=null) {
  const attempt={resume,payment:null,reconciling:!!resume};
  for(let n=0;n<8;n++) {
    try {return await applyCommand(db,me,body,key,attempt);}
    catch(e) {if(!(e instanceof WriteConflict)) throw e;}
  }
  throw new Problem(409,'Hay operaciones simultáneas. Actualiza la cesta.');
}

async function applyCommand(db,me,body,key,attempt) {
  const resume=attempt.resume;
  const {action,version,requestId,data={}} = body;
  const id = textField(body.hotel,36);
  requireThat(typeof requestId==='string' && /^[a-zA-Z0-9-]{8,64}$/.test(requestId)
    && Number.isSafeInteger(version) && version>=0 && typeof action==='string'
    && data && typeof data==='object' && !Array.isArray(data), 'Solicitud no válida.');
  const row = await hotel(db,me,id);
  const sensing=['arm','weigh','seal'].includes(action);
  requireThat(!(['save','device','pauseDevice','checkDevice'].includes(action)||sensing) || row.owner===me.id,
    'Solo el administrador puede gestionar el catálogo, las neveras y los sensores.',403);
  const conflict = 'El estado ha cambiado. Revisa la cesta actualizada.';
  const raw=hotelState(row);
  const active=activeCheckouts(raw);
  const config=['save','device','pauseDevice','checkDevice'].includes(action);
  const addressed=Object.hasOwn(body,'device') || action==='start' || Object.hasOwn(data,'device');
  let device=Object.hasOwn(body,'device')?body.device:data.device??null;
  if(attempt.payment) {
    device=attempt.device;
  } else if(config) {
    requireThat(!active.length,'Finaliza las compras antes de modificar el establecimiento.',422);
    device=null;
  } else if(!addressed) {
    requireThat(active.length<=1,'Selecciona una nevera.',409);
    device=active[0]?.[0]??null;
    if(device==='general') device=null;
  }
  if(action==='start') requireThat((data.device??device)===device,'Nevera incorrecta.');
  const previous=selectCheckout(raw,device);
  const current=raw.checkouts[device??'general'];
  requireThat(version<=row.version && (version===row.version || (!config && (addressed||attempt.payment) &&
    version>=Math.max(raw.catalogVersion,current?.version||0))),conflict,409);
  if(key) requireThat(!boundElsewhere(raw,key,device),'Terminal ocupado.',409);
  const pending=previous.pending;
  requireThat(resume ? (attempt.payment || row.owner===me.id) && pending?.id===resume : !pending,
    'Hay un pago pendiente de comprobación. Abre Pagos de prueba.',409);
  delete previous.pending;
  const state=structuredClone(previous);
  const now=Date.now();
  if (!resume && key && state.session) {
    requireThat((state.session.device??null)===(body.device??null),'Otra nevera está en uso.',409);
    requireThat(state.session.terminal===key && state.session.actor===me.id, 'Terminal ocupado.',409);
    requireThat(action==='cancel' || state.session.until>now,'Sesión caducada.',409);
  }
  if (!resume && !key && state.session?.terminal) {
    requireThat(action==='cancel' || state.session.until>now,'Sesión caducada. Cancela la sesión.',409);
    requireThat(sensing || ['cancel','resolve'].includes(action),'Finaliza la compra en el terminal.',409);
  }
  const sales = [];
  state.sales = sales;
  try {
    if (key && action==='extend') {
      if (!state.session) throw new Error('No hay sesión.');
    } else {
      Easyco.apply(state,action,action==='start'?{...data,device}:data,now);
    }
    if (key && action==='start') Object.assign(state.session,{terminal:key,actor:pending?.actor||me.id});
    if (state.session?.terminal && !sensing) {
      state.session.until = now + (state.session.phase==='paused' ? 600000 : 180000);
    }
  } catch (e) {
    throw new Problem(422, e instanceof TypeError ? 'Datos no válidos.' : e.message);
  }
  delete state.sales;
  let receipt = sales[0] || null;
  let eventAction=action;
  const eventId = key ? key+'.'+requestId : requestId;
  requireThat(!active.some(([,c])=>c.pending && c.pending.id!==resume && c.pending.eventId===eventId),conflict,409);
  let payment=null;
  requireThat(new TextEncoder().encode(JSON.stringify(state)).length<1498000,'Se alcanzó el límite del piloto.',413);
  if (['start','pay','cancel'].includes(action)) {
    // Pre-0.4 baskets have no bank authorization. They stay local until closed.
    const original=previous.session?.payment;
    const job=pending || {
      id:crypto.randomUUID(),actor:me.id,action,key,requestId,eventId,at:now,
      device,
      mode:action==='start'?db.mode:(original?.mode||'local'),
      reference:original?.reference||null,amount:receipt?.amount||0,
      profile:action==='start'?(data.profile??'approved'):(original?.profile||'approved')
    };
    requireThat(Payments.validProfile(job.profile),'Tarjeta de prueba desconocida.');
    requireThat(job.mode!=='blocked','Configuración de pruebas no válida.',503);
    if (Payments.external(job.mode) && !pending) await reserve(db,me,row,id,previous,job,device);
    try {
      payment=attempt.payment || await Payments.execute({...job,retry:!!pending},db.secret,db.transport);
      if(Payments.external(job.mode)) {
        attempt.device=device;
        attempt.resume=job.id;
        attempt.payment=payment;
      }
    } catch {
      throw new Problem(503,'Resultado sin confirmar. Comprueba la operación en Pagos de prueba.');
    }
    if (payment.outcome==='declined') {
      eventAction='declined';
      state.session=null;
    } else if (action==='start') {
      state.session.payment={mode:job.mode,reference:payment.reference,profile:job.profile};
    } else if (receipt && payment.outcome==='canceled') {
      Object.assign(state,previous);
      Easyco.apply(state,'cancel');
      receipt=null;
      eventAction='cancel';
    }
    if(receipt) {
      receipt.id=state.nextSale++;
      receipt.payment={mode:job.mode,released:payment.released};
    }
  }
  const nonce = crypto.randomUUID();
  const nextVersion=row.version+1;
  if(config) state.catalogVersion=nextVersion;
  const serialized=serializeCheckout(state,device,nextVersion);
  const statements=[
    db.sql(`UPDATE hotels AS h SET state=?,version=version+1,nonce=?
      WHERE id=? AND version=? AND nonce IS ? AND ${access}
      AND NOT EXISTS (SELECT 1 FROM events WHERE hotel=? AND request_id=?)`,
      serialized,nonce,id,row.version,row.nonce,me.id,me.id,id,eventId),
    db.sql(`INSERT INTO events(hotel,version,request_id,actor,action,occurred_at,receipt)
      SELECT id,version,?,?,?,?,? FROM hotels WHERE id=? AND nonce=?`,
      eventId,pending?.actor||me.id,eventAction,now,receipt ? JSON.stringify(receipt) : null,id,nonce)
  ];
  if(payment) {
    statements.push(db.sql(`INSERT INTO payment_events
      (hotel,version,occurred_at,mode,reference,outcome,reason,held,captured,released,sale,device)
      SELECT id,version,?,?,?,?,?,?,?,?,?,? FROM hotels WHERE id=? AND nonce=?`,
      now,payment.mode,payment.reference,payment.outcome,payment.reason,payment.held,
      payment.captured,payment.released,receipt?.id??null,device,id,nonce));
  }
  const [updated] = await db.batch(statements);
  if(updated.meta.changes!==1) throw new WriteConflict();
  const saved=JSON.parse(serialized);
  if(key && !attempt.reconciling) return terminalView({...row,version:nextVersion},id,
    selectCheckout(saved,device),me,key,receipt,payment?.reason,device);
  return json({version:nextVersion,state:staffState(saved,row.owner===me.id,device),receipt:visibleReceipt(receipt,row.owner===me.id),
    payment:payment?{...payment,device,version:nextVersion,at:now,sale:receipt?.id??null}:null,
    event:{action:eventAction,at:now,version:nextVersion}});
}

export async function api(request, env) {
  try {
    const principal = request.headers.get('oai-authenticated-user-id');
    requireThat(principal,'Inicia sesión para acceder a Easyco.',401);
    const url = new URL(request.url);
    const db = {
      mode:Payments.mode(env.STRIPE_TEST_SECRET_KEY),
      secret:env.STRIPE_TEST_SECRET_KEY,
      transport:env.testTransport,
      sql:(s,...values)=>env.DB.prepare(s).bind(...values),
      batch:statements=>env.DB.batch(statements)
    };
    if (request.method==='GET' && url.pathname==='/api/state') {
      return await snapshot(db,await account(db,principal,false),
        textField(url.searchParams.get('hotel'),36),url.searchParams.get('version'),url.searchParams.get('ops')==='1');
    }
    requireThat(request.method==='POST','Método no admitido.',405);
    requireThat(request.headers.get('origin')===url.origin
      && request.headers.get('content-type')?.split(';')[0]==='application/json',
      'Origen o formato no permitido.',403);
    const raw = await request.text();
    requireThat(raw.length<=4096,'Solicitud demasiado grande.',413);
    let body;
    try { body = JSON.parse(raw); } catch { throw new Problem(400,'JSON no válido.'); }
    requireThat(body && typeof body==='object','Datos no válidos.');
    const me = await account(db,principal,url.pathname==='/api/open' || (url.pathname==='/api/terminal' && body.action==='open'));
    switch (url.pathname) {
      case '/api/billing': {
        const scope=await hotel(db,me,textField(body.hotel,36));
        requireThat(scope.owner===me.id,'Solo el administrador puede gestionar suscripciones.',403);
        return json(await Billing.run(db,me.id,body));
      }
      case '/api/usb': return await linkStatus(db,me,body);
      case '/api/terminal': return await terminal(db,me,body);
      case '/api/open': return json(await directory(db,me));
      case '/api/reconcile': return await reconcile(db,me,body);
      case '/api/manage': return json(await manage(db,me,body));
      case '/api/command': return await command(db,me,body);
      default: throw new Problem(404,'Ruta desconocida.');
    }
  } catch (e) {
    if (e instanceof Problem || e instanceof Billing.Failure) return json({error:e.message},e.status);
    console.error('Easyco API error',e.name);
    return json({error:'No se pudo completar la operación. Actualiza el panel.'},500);
  }
}
