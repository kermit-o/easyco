// Opt-in sandbox check. This script never runs during build, startup or npm test.
import assert from 'node:assert/strict';
import Payments from '../server/payments.mjs';

const secret=process.env.STRIPE_TEST_SECRET_KEY;
if(Payments.mode(secret)!=='stripe_test') {
  console.error('Falta una credencial de pruebas válida. No se ha contactado con Stripe.');
  process.exit(1);
}
async function run(action,profile,reference=null,amount=0) {
  return Payments.execute({
    mode:'stripe_test',id:crypto.randomUUID(),at:Date.now(),action,profile,reference,amount
  },secret);
}
for (const profile of ['insufficient','declined']) {
  const result=await run('start',profile);
  if(result.outcome==='authorized') await run('cancel',profile,result.reference);
  assert.equal(result.outcome,'declined');
  assert.equal(result.reason,profile);
  console.log('Rechazo verificado',profile);
}
for (const action of ['cancel','pay']) {
  const hold=await run('start','approved');
  assert.equal(hold.outcome,'authorized');
  assert.equal(hold.held,3000);
  const settle=await run(action,'approved',hold.reference,action==='pay'?900:0);
  assert.equal(settle.outcome,action==='pay'?'captured':'canceled');
  assert.equal(settle.captured,action==='pay'?900:0);
  assert.equal(settle.released,action==='pay'?2100:3000);
  console.log('Resultado verificado',settle.outcome);
}
