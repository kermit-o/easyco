// Only predefined, non-chargeable test instruments are accepted.
const testMethods = new Map([
  ['approved','pm_card_visa'],
  ['declined','pm_card_visa_chargeDeclined'],
  ['insufficient','pm_card_visa_chargeDeclinedInsufficientFunds']
]);

function gatewayMode(secret) {
  if (secret == null || secret === '') return 'local';
  return typeof secret==='string' && /^(sk|rk)_test_[a-zA-Z0-9]+$/.test(secret)
    ? 'stripe_test' : 'blocked';
}

function summary(job, outcome, reference, reason=null) {
  const captured = outcome==='captured' ? job.amount : 0;
  const released = ['captured','canceled'].includes(outcome) ? 3000-captured : 0;
  return {mode:job.mode,reference,outcome,reason,held:outcome==='declined'?0:3000,captured,released};
}

function localPayment(job) {
  const ref = job.reference || 'demo_'+job.id;
  if (job.action==='start' && job.profile!=='approved') {
    return summary(job,'declined',ref,job.profile);
  }
  return summary(job,{start:'authorized',pay:'captured',cancel:'canceled'}[job.action],ref);
}

async function stripeTest(job, secret, transport) {
  if (gatewayMode(secret)!=='stripe_test') throw Error('Missing test credential');
  const start = job.action==='start';
  const capture = job.action==='pay';
  if (!start && !/^pi_[a-zA-Z0-9]+$/.test(job.reference)) throw Error('Unexpected reference');
  const endpoint = 'https://api.stripe.com/v1/payment_intents';
  const target = start ? endpoint : endpoint+'/'+job.reference;
  const fields = start ? {
    amount:'3000', currency:'eur', confirm:'true', capture_method:'manual',
    'payment_method_types[]':'card',payment_method:testMethods.get(job.profile)
  // Standard single capture releases the rest. final_capture requires multicapture.
  } : capture ? {amount_to_capture:String(job.amount)} : {};

  async function send(url, write) {
    const headers = {Authorization:'Bearer '+secret,'Stripe-Version':'2024-06-20'};
    if (write) {
      headers['Idempotency-Key']='easyco-'+job.id;
      headers['Content-Type']='application/x-www-form-urlencoded';
    }
    const response = await transport(url,{
      method:write?'POST':'GET',headers,redirect:'error',signal:AbortSignal.timeout(write ? 9000 : 4500),
      body:write ? new URLSearchParams(fields).toString() : undefined
    });
    const data = await response.json();
    if (start && response.status===402 && data.error?.code==='card_declined') {
      const reason=data.error.decline_code==='insufficient_funds'?'insufficient':'declined';
      return {decline:reason};
    }
    if (!response.ok || data.livemode!==false || !/^pi_[a-zA-Z0-9]+$/.test(data.id) ||
        data.currency!=='eur' || data.amount!==3000 || (!start && data.id!==job.reference)) {
      throw Error('Unconfirmed gateway response');
    }
    return data;
  }

  // A retry first reads an existing intent. Never create a replacement for a capture.
  let intent;
  if (job.retry && !start) intent=await send(target,false);
  if (!intent || intent.status==='requires_capture') {
    if (start && Date.now()-job.at>=23*3600000) throw Error('Authorization needs manual review');
    intent=await send(start?target:target+(capture?'/capture':'/cancel'),true);
  }
  if (start && intent.decline) return summary(job,'declined','attempt_'+job.id,intent.decline);
  if (start && intent.status==='requires_capture' && intent.amount_capturable===3000)
    return summary(job,'authorized',intent.id);
  if (capture && intent.status==='succeeded' && intent.amount_received===job.amount &&
      intent.amount_capturable===0) return summary(job,'captured',intent.id);
  if (!start && intent.status==='canceled' && intent.amount_received===0)
    return summary(job,'canceled',intent.id,capture?'expired':null);
  throw Error('Unexpected payment state');
}

// Only the server selects a registered provider. A terminal or serial reader
// cannot supply an adapter, an authorization reference or a capture amount.
const paymentProviders=new Map([
  ['local',{external:false,execute:localPayment}],
  ['stripe_test',{external:true,execute:stripeTest}]
]);
async function runAdapter(adapter,job) {
  const operation={start:'authorize',pay:'capture',cancel:'void'}[job.action];
  if(!['start','pay','cancel'].includes(job.action) || !testMethods.has(job.profile) ||
    (job.action==='pay' && (!Number.isInteger(job.amount)||job.amount<1||job.amount>3000)))
    throw Error('Invalid test operation');
  const request=Object.freeze({
    operation,mode:job.mode,action:job.action,id:job.id,at:job.at,device:job.device??null,
    reference:job.reference??null,profile:job.profile,retry:!!job.retry,
    amount:job.action==='pay'?job.amount:0,currency:'eur',hold:3000
  });
  const result=await adapter(request);
  const allowed={start:['authorized','declined'],pay:['captured','canceled'],cancel:['canceled']};
  if(!result || result.mode!==job.mode || !allowed[job.action].includes(result.outcome) ||
    typeof result.reference!=='string' || !result.reference || result.reference.length>160 ||
    (job.reference && result.reference!==job.reference)) throw Error('Unconfirmed provider result');
  const expected=summary(request,result.outcome,result.reference,result.reason);
  if(['held','captured','released'].some(key=>expected[key]!==result[key]))
    throw Error('Provider amount mismatch');
  return expected;
}

const Payments = {
  mode:gatewayMode,
  validProfile:profile=>testMethods.has(profile),
  external:mode=>paymentProviders.get(mode)?.external===true,
  runAdapter,
  async execute(job,secret,transport=fetch) {
    const provider=paymentProviders.get(job.mode);
    if(!provider) throw Error('Live and unknown payment modes are disabled');
    return runAdapter(request=>provider.execute(request,secret,transport),job);
  }
};
export default Payments;
