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
  const row = await db.sql(`SELECT h.owner,h.state,h.version FROM hotels h
    WHERE h.id=? AND ${access}`,id,me.id,me.id).first();
  requireThat(row, 'Establecimiento no disponible.',403);
  return row;
}

async function snapshot(db, me, id, knownVersion) {
  const row = await hotel(db,me,id);
  if (String(row.version) === knownVersion) return json({unchanged:true});
  // Pin the history to the state version even when a new sale races this read.
  const [sales,activity] = await db.batch([
    db.sql(`SELECT receipt FROM events WHERE hotel=? AND version<=? AND receipt IS NOT NULL
            AND occurred_at>=? ORDER BY version`,id,row.version,Date.now()-62*86400000),
    db.sql(`SELECT action,occurred_at AS at,version FROM events
            WHERE hotel=? AND version<=? ORDER BY version DESC LIMIT 20`,id,row.version)
  ]);
  return json({version:row.version,state:JSON.parse(row.state),
    sales:sales.results.map(r=>JSON.parse(r.receipt)),activity:activity.results});
}

async function command(db, me, body) {
  const {action,version,requestId,data={}} = body;
  const id = textField(body.hotel,36);
  requireThat(typeof requestId==='string' && /^[a-zA-Z0-9-]{8,64}$/.test(requestId)
    && Number.isSafeInteger(version) && version>=0 && typeof action==='string'
    && data && typeof data==='object' && !Array.isArray(data), 'Solicitud no válida.');
  const row = await hotel(db,me,id);
  requireThat(action!=='save' || row.owner===me.id, 'Solo el administrador puede editar el catálogo.',403);
  const conflict = 'El estado ha cambiado. Revisa la cesta actualizada.';
  requireThat(row.version===version, conflict,409);
  const state = JSON.parse(row.state);
  const now = Date.now();
  const sales = [];
  state.sales = sales;
  try {
    Easyco.apply(state,action,data,now);
  } catch (e) {
    throw new Problem(422, e instanceof TypeError ? 'Datos no válidos.' : e.message);
  }
  delete state.sales;
  const receipt = sales[0] || null;
  if (receipt) receipt.id = state.nextSale++;
  const nonce = crypto.randomUUID();
  const encoded = JSON.stringify(state);
  requireThat(new TextEncoder().encode(encoded).length<1500000,'Se alcanzó el límite del piloto.',413);
  // D1 batch is atomic. Only the writer that won the version check can append its event.
  const [updated] = await db.batch([
    db.sql(`UPDATE hotels AS h SET state=?,version=version+1,nonce=?
      WHERE id=? AND version=? AND ${access}
      AND NOT EXISTS (SELECT 1 FROM events WHERE hotel=? AND request_id=?)`,
      encoded,nonce,id,version,me.id,me.id,id,requestId),
    db.sql(`INSERT INTO events(hotel,version,request_id,actor,action,occurred_at,receipt)
      SELECT id,version,?,?,?,?,? FROM hotels WHERE id=? AND nonce=?`,
      requestId,me.id,action,now,receipt ? JSON.stringify(receipt) : null,id,nonce)
  ]);
  requireThat(updated.meta.changes===1, conflict,409);
  return json({version:version+1,state,receipt,event:{action,at:now,version:version+1}});
}

export async function api(request, env) {
  try {
    const principal = request.headers.get('oai-authenticated-user-id');
    requireThat(principal,'Inicia sesión para acceder a Easyco.',401);
    const url = new URL(request.url);
    const db = {
      sql:(s,...values)=>env.DB.prepare(s).bind(...values),
      batch:statements=>env.DB.batch(statements)
    };
    if (request.method==='GET' && url.pathname==='/api/state') {
      return await snapshot(db,await account(db,principal,false),
        textField(url.searchParams.get('hotel'),36),url.searchParams.get('version'));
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
    const me = await account(db,principal,url.pathname==='/api/open');
    switch (url.pathname) {
      case '/api/open': return json(await directory(db,me));
      case '/api/manage': return json(await manage(db,me,body));
      case '/api/command': return await command(db,me,body);
      default: throw new Problem(404,'Ruta desconocida.');
    }
  } catch (e) {
    if (e instanceof Problem) return json({error:e.message},e.status);
    console.error('Easyco API error',e.name);
    return json({error:'No se pudo completar la operación. Actualiza el panel.'},500);
  }
}
