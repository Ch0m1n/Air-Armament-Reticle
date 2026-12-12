import test,{after} from 'node:test';
import {writeFixtureDataset} from './fixtures.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..');
const publishedCatalog=JSON.parse(fs.readFileSync(path.join(root,'GAME/catalog.json'),'utf8'));
const artifactRoot=path.join(root,'test-artifacts');fs.mkdirSync(artifactRoot,{recursive:true});
const dataRoot=fs.mkdtempSync(path.join(artifactRoot,'synthetic-core-'));
for(const folder of ['src','tools'])fs.mkdirSync(path.join(dataRoot,folder));
for(const file of ['src/viewer-source.html','tools/reindex.mjs'])fs.copyFileSync(path.join(root,file),path.join(dataRoot,file));
writeFixtureDataset(dataRoot);
fs.writeFileSync(path.join(dataRoot,'GAME/KORABLI/fixture-A/Ships/TEST_DISABLED_Carrier.json'),'invalid excluded data');
fs.writeFileSync(path.join(dataRoot,'GAME/KORABLI/fixture-A/Ships/TEST_preserved_Carrier.json'),'invalid excluded data');
for(const group of ['disabled','preserved']){
  const name='TEST_GROUP_'+(group==='disabled'?'A':'B');
  fs.writeFileSync(path.join(dataRoot,'GAME/KORABLI/fixture-A/Ships',name+'.json'),JSON.stringify({name,group,typeinfo:{type:'Ship'},planes:['MISSING']}));
}
const indexed=spawnSync(process.execPath,[path.join(dataRoot,'tools/reindex.mjs')],{encoding:'utf8'});assert.equal(indexed.status,0,indexed.stderr);
const catalog=JSON.parse(fs.readFileSync(path.join(dataRoot,'GAME/catalog.json'),'utf8'));
after(()=>{if(!dataRoot.startsWith(artifactRoot+path.sep))throw Error('Invalid fixture cleanup');fs.rmSync(dataRoot,{recursive:true,force:true});});
const defaultDataset=catalog.datasets.find(dataset=>dataset.id===catalog.defaultDataset);
const html=fs.readFileSync(path.join(root,'src/viewer-source.html'),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const core=vm.createContext({});vm.runInContext(script.split('// UI')[0],core);
core.structuredClone=structuredClone;vm.runInContext(fs.readFileSync(path.join(root,'src/modifiers.js'),'utf8'),core);
const read=file=>JSON.parse(fs.readFileSync(path.join(dataRoot,file),'utf8'));

test('zero distance and quoted nonfinite strings survive import',()=>{
  assert.equal(core.targetDistance({armingDistance:0},1000),0);
  const parsed=core.parseAircraftJson('{"string":"NaN","values":[NaN, -Infinity, Infinity]}');
  assert.equal(parsed.nonFinite,3);assert.equal(parsed.data.string,'NaN');
  assert.equal(JSON.stringify(parsed.data.values),'[null,null,null]');
});

test('published catalog supports an empty skeleton without test data',()=>{
  assert.equal(publishedCatalog.schema,2);
  if(!publishedCatalog.datasets.length){assert.equal(publishedCatalog.defaultDataset,null);assert.deepEqual(publishedCatalog.entries,[]);assert.deepEqual(publishedCatalog.hashes,{});}
  assert(publishedCatalog.entries.every(entry=>!entry.datasetId.includes('fixture-')));
});
test('automatic dataset defaults select one Essex torpedo aircraft in either game',()=>{
  const folder=fs.mkdtempSync(path.join(artifactRoot,'default-selection-'));
  try{
    for(const dir of ['src','tools'])fs.mkdirSync(path.join(folder,dir));
    for(const file of ['src/viewer-source.html','tools/reindex.mjs'])fs.copyFileSync(path.join(root,file),path.join(folder,file));
    for(const game of ['WOWS','KORABLI']){
      writeFixtureDataset(folder,game,'test-home');
      const base=path.join(folder,'GAME',game,'test-home');
      fs.writeFileSync(path.join(base,'dataset.json'),JSON.stringify({dataset:'Synthetic home defaults'}));
      fs.writeFileSync(path.join(base,'Ships/TEST999_Essex.json'),JSON.stringify({name:'TEST999_Essex',typeinfo:{type:'Ship',species:'AirCarrier'},A1_TorpedoBomber:{planes:['TEST_TORPEDO_STOCK']},A2_TorpedoBomber:{planes:['TEST_TORPEDO_TOP']}}));
    }
    const indexed=spawnSync(process.execPath,[path.join(folder,'tools/reindex.mjs')],{encoding:'utf8'});assert.equal(indexed.status,0,indexed.stderr);
    const output=JSON.parse(fs.readFileSync(path.join(folder,'GAME/catalog.json')));
    for(const dataset of output.datasets){
      assert.equal(dataset.defaults.length,1);
      const entry=output.entries.find(e=>e.id===dataset.defaults[0]);
      assert.equal(entry.datasetId,dataset.id);assert.equal(entry.ship,'Essex');assert.equal(entry.role,'torpedo');assert.equal(entry.aircraft,'TEST_TORPEDO_STOCK');
    }
  }finally{
    if(!folder.startsWith(artifactRoot+path.sep))throw Error('Invalid default test folder');
    fs.rmSync(folder,{recursive:true,force:true});
  }
});

test('catalog paths, identities, hashes and default references are complete',()=>{
  assert.equal(catalog.schema,2);assert(catalog.entries.length>0);
  assert(!catalog.entries.some(entry=>/DISABLED|PRESERVED/i.test(entry.shipId)));
  assert(!Object.keys(catalog.hashes).some(file=>/DISABLED|PRESERVED/i.test(file)));
  assert(!catalog.entries.some(entry=>entry.shipId.startsWith('TEST_GROUP_')));
  assert(['korabli','wows'].includes(defaultDataset.game));assert.match(defaultDataset.version,/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
  assert.equal(new Set(catalog.entries.map(e=>e.id)).size,catalog.entries.length);
  for(const dataset of catalog.datasets)for(const id of dataset.defaults)assert(catalog.entries.some(e=>e.id===id&&e.datasetId===dataset.id));
  for(const entry of catalog.entries) {
    assert.equal(entry.files.length,3);
    for(const file of entry.files) {
      assert.match(file,/^GAME\/(WOWS|KORABLI)\/[A-Za-z0-9][A-Za-z0-9._-]*\/(Ships|Aircraft|Projectiles)\/[A-Za-z0-9_]+\.json$/);
      assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(dataRoot,file))).digest('hex'),catalog.hashes[file]);
    }
    const [ship,plane,weapon]=entry.files.map(read);
    assert.equal(ship.typeinfo.type,'Ship');assert.equal(plane.name,entry.aircraft);
    assert(core.aircraftReferences(ship).some(r=>r.id===plane.name));
    const result=core.analyze(plane,plane.name+'.json');assert.equal(result.kind,entry.role);
    assert.equal(result.projectile,weapon.name);
    if(result.kind==='airstrike') {
      core.attachAirstrikeWeapon(result,weapon);assert(result.weaponVerified);
      assert.equal(core.simulateAirstrike(result).length,result.payload.count);
      const ranges=core.airstrikeTimingRanges(result,[core.shipManifest(ship,ship.name+'.json')],weapon);
      assert(ranges.length>0);assert(ranges.every(r=>Number.isFinite(r.min)&&r.min<=r.max));
    }
  }
});
test('omitted airstrike timing flag uses only a complete, unambiguous distance-based model',()=>{
  const raw={speedMoveWithBomb:100,throttleAcceleration:0,throttleDeceleration:0,speedMax:1.25};
  const params={minDist:500,maxDist:10000,maxPlaneFlightDist:3000,timeFromHeaven:2};
  const weapon={withParachute:true,fallTime:5};
  assert(core.inferredAirstrikeTiming(params));
  for(const distance of [0,500,1000,10000]){
    const implicit=core.airstrikeImpactTime(raw,params,weapon,distance);
    assert(Number.isFinite(implicit));assert.equal(implicit,core.airstrikeImpactTime(raw,{...params,useFixedTimeToAttackPoint:false},weapon,distance));
  }
  assert.equal(core.airstrikeImpactTime(raw,{...params,maxPlaneFlightDist:undefined},weapon,1000),null);
  assert.equal(core.airstrikeImpactTime(raw,{...params,minTimeToAttackPoint:1},weapon,1000),null);
  assert.equal(core.airstrikeImpactTime(raw,{...params,useFixedTimeToAttackPoint:null},weapon,1000),null);
  assert.equal(core.airstrikeImpactTime(raw,params,{withParachute:true},1000),null);
  const fixed={...params,useFixedTimeToAttackPoint:true,minTimeToAttackPoint:1,maxTimeToAttackPoint:4,maxTimeToAttackPointDistance:10000};
  assert.equal(core.airstrikeImpactTime(raw,fixed,weapon,10000),9);
  assert.equal(core.inferredAirstrikeTiming(fixed),false);
});

test('shared metric scale is identical for bomber and airstrike diagrams',()=>{
  const items=defaultDataset.defaults.map(id=>catalog.entries.find(e=>e.id===id)).map(e=>core.analyze(read(e.files[1]),e.aircraft+'.json'));
  const airstrike=items.find(r=>r.kind==='airstrike'),entry=catalog.entries.find(e=>e.aircraft===airstrike.name);
  core.attachAirstrikeWeapon(airstrike,read(entry.files[2]));
  for(const item of items)item.reference=true;
  const extent=core.commonMetricExtent(items);
  const bomb=core.bombDrawing(items.find(r=>r.kind==='bomb'),extent),air=core.airstrikeDrawing(airstrike,extent);
  assert.equal(bomb.match(/data-metric-scale="([^"]+)"/)[1],air.match(/data-metric-scale="([^"]+)"/)[1]);
});
test('viewer script parses; private imports cannot be shared as catalog entries',()=>{
  new Function(script);new Function(fs.readFileSync(path.join(root,'src/site.js'),'utf8'));
  assert(fs.readFileSync(path.join(root,'src/site.js'),'utf8').includes('selections.some(item=>!item.catalogId)'));
});

test('attack aircraft require verified rocket identity; skip geometry remains excluded',()=>{
  const entry=catalog.entries.find(entry=>entry.role==='bomb'),plane=read(entry.files[1]);
  assert.throws(()=>core.analyze({...plane,rocketName:'TEST_ROCKET'},'attack.json'),/Attack aircraft/);
  assert.throws(()=>core.analyze({...plane,typeinfo:{...plane.typeinfo,species:'Skip'}},'skip.json'),/Skip-bomber/);
  const weapon={name:'TEST_ROCKET',planeAmmoType:'rocket',typeinfo:{species:'Rocket'}};
  const attack=core.analyze({...plane,bombName:'TEST_ROCKET'},'attack.json',weapon);
  assert.equal(attack.kind,'attack');assert(attack.warnings.some(w=>w.includes('rounding remain estimates')));
  const explicit=core.analyze({...plane,bombName:null,rocketName:'TEST_ROCKET'},'attack.json',weapon);
  assert.equal(explicit.kind,'attack');
  assert.throws(()=>core.analyze({...plane,rocketName:'OTHER'},'attack.json',weapon),/matching Rocket/);
  assert(core.bombDrawing(attack).includes('Aim-centered'));
  assert(core.bombDrawing(attack).includes('ellipse-distribution'));
  const changed=core.modifiedInputs('attack',attack.raw,weapon,{'aircraft:outerSalvoSize:0':4});
  assert.equal(core.analyze(changed.aircraft,'attack.json',weapon).outer.width,480);
});

test('strike references exclude consumable fighters and spotters without excluding cruiser attack squadrons',()=>{
  const ship={name:'TEST_CRUISER',typeinfo:{type:'Ship',species:'Cruiser'},A_Fighter:{planes:['REAL_ATTACK']},A_Hull:{consumablePlaneTypes:{fighter:'FLOAT_FIGHTER',scout:'SPOTTER'},fightersName:'FIGHTER_OLD',spotterName:'SPOTTER_OLD'},A_AirSupport:{ammoList:['AIRSTRIKE']},A_FlightControl:{consumableSquadrons:[{planes:['PATROL']}]} };
  const manifest=core.shipManifest(ship,'cruiser.json');
  assert(manifest.aircraft.some(ref=>ref.id==='FLOAT_FIGHTER'));
  assert.deepEqual(Array.from(core.strikeAircraftReferences(manifest),ref=>ref.id),['REAL_ATTACK','AIRSTRIKE']);
  ship.A_Hull.consumablePlaneTypes.fighter='REAL_ATTACK';
  const shared=core.strikeAircraftReferences(core.shipManifest(ship,'cruiser.json')).find(ref=>ref.id==='REAL_ATTACK');
  assert.deepEqual(Array.from(shared.contexts),['A_Fighter / planes']);
});

test('skip records retain matching dependencies without invoking any geometry',()=>{
  const plane={name:'TEST_SKIP',typeinfo:{type:'Aircraft',species:'Skip'},bombName:'TEST_SKIP_BOMB'};
  const weapon={name:'TEST_SKIP_BOMB',ammoType:'HE',planeAmmoType:'skip',typeinfo:{type:'Projectile',species:'SkipBomb'}};
  const record=core.aircraftRecord(plane,'skip.json',weapon);
  assert.equal(record.kind,'skip');assert.equal(record.geometrySupported,false);assert.equal(record.projectile,weapon.name);assert.equal(record.outer,undefined);
  assert.throws(()=>core.analyze(plane,'skip.json',weapon),/Skip-bomber/);
  assert.throws(()=>core.aircraftRecord(plane,'skip.json',{...weapon,name:'OTHER'}),/matching/);
  assert.throws(()=>core.aircraftRecord(plane,'skip.json',{...weapon,ammoType:'DC'}),/non-ASW/);
  const alternative={...plane,bombName:undefined,skipBombName:weapon.name};
  assert.equal(core.aircraftRecord(alternative,'skip.json',weapon).projectile,weapon.name);
  assert(core.weaponReferences(alternative).includes(weapon.name));
});

test('rocket salvo geometry is independent of bomber movement and inverse maximum-spread scaling',()=>{
  const weapon={name:'TEST_ROCKET',planeAmmoType:'rocket',typeinfo:{species:'Rocket'}};
  const raw={name:'TEST_ATTACK',bombName:weapon.name,attackerSize:1,projectilesPerAttack:1,innerSalvoSize:[1,1],innerBombsPercentage:50,formations:{attack:[null,[[0,0,0]]]},outerSalvoSize:[6,4],minSpread:[1,0.7],maxSpread:[4,2.8],speedMoveWithBomb:124,attackCount:26,attackInterval:0.03};
  const first=core.analyze(raw,'attack.json',weapon);
  assert.equal(first.aimMinimum.width,360);assert.equal(first.aimMinimum.height,168);
  assert.equal(first.outer.width,1440);assert.equal(first.outer.height,672);
  const moved=core.analyze({...raw,speedMoveWithBomb:999,attackCount:50,attackInterval:1},'attack.json',weapon);
  assert.equal(moved.aimMinimum.height,first.aimMinimum.height);
  const widerMax=core.analyze({...raw,maxSpread:[8,5.6]},'attack.json',weapon);
  assert.equal(widerMax.aimMinimum.width,first.aimMinimum.width);
  assert.equal(widerMax.outer.width,first.outer.width*2);
  assert.throws(()=>core.analyze({...raw,minSpread:[5,1]},'attack.json',weapon),/valid formation/);
  assert.throws(()=>core.analyze({...raw,outerSalvoSize:[0,1]},'attack.json',weapon),/valid formation/);
  const fields=core.modifierFields('attack',raw,weapon);
  assert.equal(fields.length,6);assert(!fields.some(field=>field.key==='attackInterval'));
  first.reference=true;first.rotation=90;
  const fullScale=core.commonRocketScale([first]);
  const widthBefore=first.aimMinimum.width;
  first.aimMode='immediate';
  const maxScale=core.commonRocketScale([first]);
  assert.equal(fullScale,maxScale);
  assert(Math.abs(fullScale-260/first.outer.width)<1e-8);
  assert.equal(first.aimMinimum.width,widthBefore);
  assert(core.bombDrawing(first).includes('ellipse-maximum'));
  first.aimMode='fully';assert(core.bombDrawing(first).includes('ellipse-maximum'));
  const shared=core.commonRocketScale([first,widerMax]);
  assert.equal(core.bombDrawing(first,null,shared).match(/data-metric-scale="([^"]+)"/)[1],core.bombDrawing(widerMax,null,shared).match(/data-metric-scale="([^"]+)"/)[1]);
});

test('rocket reference inputs preserve per-aircraft axes without ship-specific correction factors',()=>{
  // Selected 15.10 parameter values, not independent proof of in-game dimensions.
  const cases=[
    ['Roosevelt',[6.83,4.1],[1,.7],[4,2.8],204.9,819.6,344.4],
    ['Colossus',[5.08,1.76],[1,1],[2.5,2.5],152.4,381,132],
    ['Graf Zeppelin',[3.67,1.47],[1,1],[2.5,2.5],110.1,275.25,110.25],
    ['Saipan',[3.33,1.33],[1,1],[4,4],99.9,399.6,159.6],
    ['Aquila',[3.83,3.03],[1,1],[4,4],114.9,459.6,363.6]
  ];
  const weapon={name:'TEST_ROCKET',planeAmmoType:'rocket'};
  for(const [name,outerSalvoSize,minSpread,maxSpread,minWidth,maxWidth,maxHeight]of cases){
    const raw={name,bombName:weapon.name,outerSalvoSize,minSpread,maxSpread,innerSalvoSize:[.5,.5],innerBombsPercentage:50,attackerSize:1,projectilesPerAttack:1,attackCount:1,attackInterval:0,formations:{attack:[null,[[0,0,0]]]}};
    const r=core.analyze(raw,name+'.json',weapon);
    assert(Math.abs(r.aimMinimum.width-2*minWidth)<1e-8,name);
    assert(Math.abs(r.outer.width-2*maxWidth)<1e-8,name);
    assert(Math.abs(r.outer.height-2*maxHeight)<1e-8,name);
    r.reference=true;r.rotation=90;
    const scale=core.commonRocketScale([r]);
    assert(r.outer.width*scale<=260+1e-8,name);
    assert(r.outer.height*scale<=160+1e-8,name);
    const renamed=core.analyze({...raw,name:'UNRELATED'},'other.json',weapon);
    assert.equal(renamed.outer.width,r.outer.width);assert.equal(renamed.outer.height,r.outer.height);
    const svg=core.bombDrawing(r);assert(svg.includes('ellipse-maximum'));assert(svg.includes('ellipse-outer'));
  }
});

test('modifiers use a numeric allowlist and never mutate repository inputs',()=>{
  const entry=catalog.entries.find(entry=>entry.role==='bomb'),plane=read(entry.files[1]),weapon=read(entry.files[2]);
  const before=JSON.stringify({plane,weapon}),base=core.analyze(plane,plane.name+'.json');
  const modified=core.modifiedInputs('bomb',plane,weapon,{'aircraft:outerSalvoSize:0':plane.outerSalvoSize[0]*2});
  assert.equal(core.analyze(modified.aircraft,plane.name+'.json').outer.width,base.outer.width*2);
  assert.equal(JSON.stringify({plane,weapon}),before);
  assert.throws(()=>core.modifiedInputs('bomb',plane,weapon,{'aircraft:name':2}),/Unsupported/);
  assert.throws(()=>core.modifiedInputs('bomb',plane,weapon,{'aircraft:attackCount':1.5}),/Invalid/);
  assert.throws(()=>core.modifiedInputs('bomb',plane,weapon,{'aircraft:innerBombsPercentage':101}),/Invalid/);
  assert.throws(()=>core.modifiedInputs('bomb',plane,weapon,{'aircraft:outerSalvoSize:0':Infinity}),/Invalid/);
  assert.throws(()=>core.modifiedInputs('bomb',plane,weapon,{'aircraft:minSpread:0':plane.maxSpread[0]+1}),/Minimum spread/);
  const reset=core.modifiedInputs('bomb',plane,weapon,{});assert.deepEqual(JSON.parse(JSON.stringify(reset.aircraft)),plane);
  const torpedo=catalog.entries.find(entry=>entry.role==='torpedo'),p=read(torpedo.files[1]),w=read(torpedo.files[2]);
  const torp=core.modifiedInputs('torpedo',p,w,{'projectile:armingTime':w.armingTime*2}),result=core.analyze(torp.aircraft,p.name+'.json');
  core.attachTorpedoWeapon(result,torp.projectile);assert.equal(result.armingDistance,w.speed*w.armingTime*2*2.686);
  const air=catalog.entries.find(entry=>entry.role==='airstrike'),ap=read(air.files[1]),aw=read(air.files[2]);
  const changed=core.modifiedInputs('airstrike',ap,aw,{'aircraft:outerSalvoSize:0':ap.outerSalvoSize[0]*2});
  assert.equal(core.analyze(changed.aircraft,ap.name+'.json').outer.width,core.analyze(ap,ap.name+'.json').outer.width*2);
  for(const entry of catalog.entries){
    const aircraft=read(entry.files[1]),projectile=read(entry.files[2]);
    assert(core.modifierFields(entry.role,aircraft,projectile).every(field=>field.value>=field.min&&field.value<=field.max));
    for(const field of core.modifierFields(entry.role,aircraft,projectile))assert(core.modifierHelp(entry.role,field).length>30,entry.role+' / '+field.key);
  }
  assert.match(core.modifierHelp('torpedo',{key:'maxSpread'}),/does not draw/);
  assert.match(core.modifierHelp('airstrike',{key:'flightHeight'}),/Does not change the drawn drop area/);
});
test('torpedo sectors use metric widths, equal axes and no heuristic direction threshold',()=>{
  const raw={name:'TEST_SECTOR',typeinfo:{type:'Aircraft'},torpedoName:'TEST_WEAPON',attackerSize:3,projectilesPerAttack:2,attackCount:1,minSpread:7,maxSpread:100,torpedoAimDist:100,formations:{attack:[0.1,[[0,0,-2.5],[-3.5,0,0],[3.5,0,0]]]}};
  const result=core.analyze(raw,'test.json');
  assert.equal(result.direction,'parallel');
  assert.equal(core.torpedoSector(result).startWidth,210);
  assert.equal(core.torpedoSector(result).aimWidth,210);
  assert.equal(core.torpedoSector(result).edgeSlope,0);
  core.attachTorpedoWeapon(result,{ammoType:'torpedo',maxDist:133,speed:35,armingTime:5.5});
  result.reference=true;
  const scale=core.commonScale([result]),svg=core.torpedoDrawing(result,scale);
  assert.equal(core.torpedoViewDistance(result),3990);
  assert(svg.includes('data-view-distance="3990"'));
  const nearScale=core.commonScale([result],1000),nearSvg=core.torpedoDrawing(result,nearScale,result.rangeDistance,1000);
  assert(nearScale>scale);assert(nearSvg.includes('data-view-distance="1000"'));
  assert.equal(result.rangeDistance,3990);
  assert(core.torpedoDrawing({...result,rangeDistance:900},nearScale,900,1000).includes('data-view-distance="900"'));
  const moved={...result,targetDistance:3500};
  assert.equal(core.commonScale([moved]),scale);
  assert(core.torpedoDrawing(moved,scale).includes('data-view-distance="3990"'));
  assert(svg.includes(`data-reference-scale="${scale}"`));assert(svg.includes(`data-metric-scale="${scale}"`));
  assert(!svg.includes('NaN'));assert(!svg.includes('Infinity'));
  const wows={...result,game:'wows'};
  assert.equal(core.torpedoReferenceFactor(wows),2);
  assert.equal(core.torpedoReferenceFactor({...result,game:'korabli'}),2);
  assert.equal(core.torpedoReferenceFactor({...result,game:'unknown'}),1);
  assert(core.torpedoDrawing({...result,game:'korabli'},scale).includes(`data-reference-scale="${scale*2}"`));
  assert(core.torpedoDrawing(wows,scale).includes(`data-reference-scale="${scale*2}"`));
  assert.equal(core.torpedoSector(wows).aimWidth,core.torpedoSector(result).aimWidth);
  const changed=core.analyze({...raw,minSpread:25},'test.json'),sector=core.torpedoSector(changed);
  assert.equal(changed.direction,'diverging');assert.equal(sector.aimWidth,750);assert.equal(sector.aimDistance,3000);assert.equal(sector.edgeSlope,0.09);
  const converging=core.analyze({...raw,minSpread:2},'test.json');assert.equal(converging.direction,'converging');
  const scaleOther=core.commonScale([result,changed]);
  assert(core.torpedoDrawing(result,scaleOther).includes(`data-metric-scale="${scaleOther}"`));
  assert(core.torpedoDrawing(changed,scaleOther).includes(`data-metric-scale="${scaleOther}"`));
});

test('single-plane torpedo formations retain their estimated aiming envelope at zero formation width',()=>{
  const raw={name:'TEST_SINGLE_TORPEDO',typeinfo:{type:'Aircraft'},torpedoName:'TEST_WEAPON',attackerSize:1,projectilesPerAttack:1,attackCount:1,minSpread:10,maxSpread:20,torpedoAimDist:100,formations:{attack:[0.1,[[0,0,0]]]}};
  const result=core.analyze(raw,'single.json');
  core.attachTorpedoWeapon(result,{ammoType:'torpedo',maxDist:80,speed:35,armingTime:3});
  assert.equal(result.spanX,0);assert.equal(result.direction,'diverging');
  assert.equal(core.torpedoSector(result).aimWidth,300);
  for(const limit of [1000,2400]){
    const svg=core.torpedoDrawing(result,core.commonScale([result],limit),result.rangeDistance,limit);
    assert(svg.includes('torpedo-single-envelope'));assert(svg.includes('<polygon'));
    assert(!/NaN|Infinity/.test(svg));
  }
  const parallel=core.analyze({...raw,minSpread:0},'parallel.json');
  core.attachTorpedoWeapon(parallel,{ammoType:'torpedo',maxDist:80,speed:35,armingTime:3});
  assert.equal(parallel.direction,'parallel');
  const svg=core.torpedoDrawing(parallel,core.commonScale([parallel]));
  assert(!svg.includes('torpedo-single-envelope'));assert(!/NaN|Infinity/.test(svg));
  assert.equal(core.estimatedDirection({...result,raw:{...raw,torpedoAimDist:0}}),'unknown');
});

test('bomber drop previews use selected aiming regions, payload and inner allocation',()=>{
  const entry=catalog.entries.find(entry=>entry.role==='bomb'),plane=read(entry.files[1]);
  const result=core.analyze(plane,plane.name+'.json');
  let seed=17;const random=()=>((seed=(seed*1664525+1013904223)>>>0)/4294967296);
  const count=plane.attackerSize*plane.projectilesPerAttack*plane.attackCount;
  const fully=core.simulateBomber(result,random);assert.equal(fully.length,count);
  const inside=(p,d)=>(p.x/(d.width/2))**2+(p.y/(d.height/2))**2<=1+1e-9;
  assert(fully.every(p=>inside(p,result.aimMinimum)));
  result.aimMode='immediate';const immediate=core.simulateBomber(result,random);
  assert.equal(immediate.length,count);assert(immediate.every(p=>inside(p,result.outer)));
  result.innerPercentage=100;assert(core.simulateBomber(result,random).every(p=>inside(p,result.inner)));
  result.innerPercentage=0;assert(core.simulateBomber(result,random).every(p=>!inside(p,result.inner)));
  result.attack={points:immediate};assert(core.bombDrawing(result).includes('class="bomber-drop"'));
  assert.equal(core.bomberPayload({...result,raw:{...plane,attackerSize:0}}),null);
  assert.equal(core.simulateBomber({...result,raw:{...plane,attackerSize:0}},random).length,0);
});

test('web application shell is separate from the offline file viewer UI',()=>{
  const shell=fs.readFileSync(path.join(root,'src/shell.html'),'utf8');
  assert(shell.includes('class="workbench"'));assert(shell.includes('id="ship-editors"'));assert(shell.includes('id="add-ship"'));
  assert(!shell.includes('{{viewer.css}}'));
  assert(fs.readFileSync(path.join(root,'tools/build.mjs'),'utf8').includes("split('// UI')[0]"));
});
test('default light theme and original animated maintenance asset are included',()=>{
  const shell=fs.readFileSync(path.join(root,'src/shell.html'),'utf8');
  assert(shell.includes('data-theme="light"'));assert(shell.includes('id="theme-toggle"'));
  const animation=fs.readFileSync(path.join(root,'src/assets/maintenance.webp'));
  assert.equal(animation.toString('ascii',0,4),'RIFF');assert(animation.includes(Buffer.from('ANIM')));
  assert(animation.toString('latin1').split('ANMF').length>2);
});

test('ship filters and module stages come from ship metadata and research links',()=>{
  const midway=catalog.entries.filter(entry=>entry.shipId==='TST001_Synthetic_Carrier'&&entry.role==='torpedo');
  assert.equal(midway.length,2);
  assert(midway.every(entry=>entry.nation==='TestNation'&&entry.shipClass==='AirCarrier'&&entry.tier===1));
  assert.equal(midway.find(entry=>entry.aircraft==='TEST_TORPEDO_STOCK').modules[0].upgrades[0].stage,'Stock');
  assert.equal(midway.find(entry=>entry.aircraft==='TEST_TORPEDO_TOP').modules[0].upgrades[0].stage,'Research 1');
});
test('GAME discovery isolates identical IDs by game and version',()=>{
  const parent=path.join(root,'test-artifacts');fs.mkdirSync(parent,{recursive:true});
  const fixture=fs.mkdtempSync(path.join(parent,'version-fixture-'));
  try {
    fs.mkdirSync(path.join(fixture,'tools'));fs.mkdirSync(path.join(fixture,'src'));
    fs.copyFileSync(path.join(root,'tools/reindex.mjs'),path.join(fixture,'tools/reindex.mjs'));
    fs.copyFileSync(path.join(root,'src/viewer-source.html'),path.join(fixture,'src/viewer-source.html'));
    const entry=catalog.entries.find(entry=>entry.role==='airstrike');
    for(const [game,version]of [['KORABLI','fixture-A'],['KORABLI','fixture-B'],['WOWS','fixture-A']]) {
      const base=path.join(fixture,'GAME',game,version);
      for(const [i,type]of ['Ships','Aircraft','Projectiles'].entries()) {
        const folder=path.join(base,type);fs.mkdirSync(folder,{recursive:true});
        fs.copyFileSync(path.join(dataRoot,entry.files[i]),path.join(folder,path.basename(entry.files[i])));
      }
    }
    const result=spawnSync(process.execPath,[path.join(fixture,'tools/reindex.mjs')],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    const generated=JSON.parse(fs.readFileSync(path.join(fixture,'GAME/catalog.json'),'utf8'));
    assert.equal(generated.datasets.length,3);assert.equal(generated.entries.length,3);
    assert.equal(new Set(generated.entries.map(e=>e.id)).size,3);
    for(const e of generated.entries) {
      const dataset=generated.datasets.find(d=>d.id===e.datasetId);
      assert(e.files.every(file=>file.startsWith(`GAME/${dataset.game==='wows'?'WOWS':'KORABLI'}/${dataset.version}/`)));
    }
  }finally {
    if(!fixture.startsWith(path.resolve(parent)+path.sep))throw Error('Invalid fixture cleanup path');
    fs.rmSync(fixture,{recursive:true,force:true});
  }
});
