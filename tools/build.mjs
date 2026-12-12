import fs from 'node:fs';
import {stageDirectory} from './stage.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import {buildSkipBombers} from './build-skip-bombers.mjs';
import {createRequire} from 'node:module';
const {reconstructSkip}=createRequire(import.meta.url)('../src/skip-bombers/reconstruct.cjs');
const root=path.resolve(import.meta.dirname,'..');
const source=fs.readFileSync(path.join(root,'src/viewer-source.html'),'utf8');
let engine=source.match(/<script>([\s\S]*?)<\/script>/)[1].split('// UI')[0];
const image=engine.match(/const YAMATO_IMAGE = 'data:image\/png;base64,([^']+)'/);
if(!image)throw Error('Missing reference image');
engine=engine.replace(image[0],"const YAMATO_IMAGE = './assets/yamato.png'");
const rocketKernel=fs.readFileSync(path.join(root,'src/rockets/model.js'),'utf8');
if(engine.slice(engine.indexOf('function rocketReleasePlan('),engine.indexOf('function analyzeAttack('))!==rocketKernel)throw Error('Rocket kernel differs from canonical src/rockets/model.js');
const out=path.resolve(root,'dist');
if(path.dirname(out)!==root||path.basename(out)!=='dist')throw Error('Invalid build output');
stageDirectory(out, stage=>{
fs.mkdirSync(path.join(stage,'assets'),{recursive:true});
fs.writeFileSync(path.join(stage,'assets/yamato.png'),Buffer.from(image[1],'base64'));
fs.copyFileSync(path.join(root,'src/vendor/lucide-LICENSE'),path.join(stage,'assets/lucide-LICENSE.txt'));
const assets={};
const skipVersion=buildSkipBombers(root,stage,'data:image/png;base64,'+image[1]);
const maintenance=fs.readFileSync(path.join(root,'src/assets/maintenance.webp'));
assets.maintenance='maintenance-'+crypto.createHash('sha256').update(maintenance).digest('hex').slice(0,12)+'.webp';
fs.writeFileSync(path.join(stage,'assets',assets.maintenance),maintenance);
for(const [name,text]of Object.entries({'viewer.js':engine,'icons.js':'globalThis.RETICLE_ICONS='+fs.readFileSync(path.join(root,'src/vendor/icons.json'),'utf8')+';','site.css':fs.readFileSync(path.join(root,'src/site.css'),'utf8'),'site.js':fs.readFileSync(path.join(root,'src/site.js'),'utf8')})) {
  const bundled=name==='site.js'?'const reconstructSkip='+reconstructSkip.toString()+';\n'+fs.readFileSync(path.join(root,'src/modifiers.js'),'utf8')+'\n'+text.replaceAll('{{maintenance}}',assets.maintenance).replaceAll('{{skipVersion}}',skipVersion):text;
  const hash=crypto.createHash('sha256').update(bundled).digest('hex').slice(0,12);
  const filename=name.replace('.',`-${hash}.`);assets[name]=filename;fs.writeFileSync(path.join(stage,'assets',filename),bundled);
}
const catalog=fs.readFileSync(path.join(root,'GAME/catalog.json'),'utf8');
assets.catalog='catalog-'+crypto.createHash('sha256').update(catalog).digest('hex').slice(0,12)+'.json';
fs.writeFileSync(path.join(stage,'assets',assets.catalog),catalog);
for(const dataset of JSON.parse(catalog).datasets) {
  if(!['wows','korabli'].includes(dataset.game)||!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(dataset.version))throw Error('Invalid catalog dataset');
  const folder=dataset.game==='wows'?'WOWS':'KORABLI';
  for(const type of ['Ships','Aircraft','Projectiles']) {
    const relative=`GAME/${folder}/${dataset.version}/${type}`;
    fs.cpSync(path.join(root,relative),path.join(stage,relative),{recursive:true});
  }
}
let html=fs.readFileSync(path.join(root,'src/shell.html'),'utf8');
for(const [name,filename]of Object.entries(assets))html=html.replaceAll('{{'+name+'}}',filename);
fs.writeFileSync(path.join(stage,'index.html'),html);
fs.writeFileSync(path.join(stage,'.nojekyll'),'');
});
console.log('Built static site in dist/');
