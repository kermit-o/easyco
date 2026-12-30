import {readFileSync,writeFileSync,mkdirSync,existsSync,copyFileSync} from 'node:fs';

const read = file=>readFileSync(file,'utf8');
const assets = {};
for (const file of ['index.html','terminal.html','terminal.js','terminal.css','basket.svg','languages.js','app.js','operations.js','planning.js','billing.js','devices.js','sensors.js','hardware.js','cloud.js','store.js','visuals.js','style.css','logo.svg']) {
  const mime = {html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml'};
  assets['/'+file] = [mime[file.split('.').at(-1)],read('web/'+file)];
}
const gateway = read('server/payments.mjs').replace('export default Payments;','');
const billing=read('server/billing.mjs').replace('export default Billing;','');
const source = billing+'\n'+gateway+'\n'+read('server/api.mjs').replace("import Billing from './billing.mjs';",'').replace("import Payments from './payments.mjs';",'').replace("import Easyco from '../web/store.js';",'');
const model = read('web/store.js').split("if (typeof module")[0];
mkdirSync('dist/server',{recursive:true});
mkdirSync('dist/.openai',{recursive:true});
if (existsSync('.openai/hosting.json')) copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
writeFileSync('dist/server/index.js',model+'\n'+source.replace('export async function api','async function api')+
  '\nconst assets = '+JSON.stringify(assets)+';\n'+read('server/worker.mjs'));
writeFileSync('dist/server/package.json','{"type":"module"}\n');
