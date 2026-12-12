import fs from 'node:fs';
import path from 'node:path';
import {collectDataset,versionTarget} from './data-publisher.mjs';
import {stageDirectory} from './stage.mjs';
import {spawnSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..'),[input,gameInput,version,...selected]=process.argv.slice(2),game=gameInput?.toUpperCase();
if(!input||!['WOWS','KORABLI'].includes(game)||!version||!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(version)||!selected.length||selected.some(code=>!/^[A-Za-z0-9]+$/.test(code)))throw Error('Usage: node tools/import-game-data.mjs <dataset folder> WOWS|KORABLI <version> <ship-code> [ship-code...]');
const destination=versionTarget(root,game,version);
const folder=['Ships','Ship'].map(name=>path.join(input,name)).find(dir=>fs.existsSync(dir)&&fs.statSync(dir).isDirectory());
if(!folder)throw Error('Missing Ship folder');
const names=fs.readdirSync(folder,{withFileTypes:true}).filter(item=>item.isFile()).map(item=>item.name);
const shipSubset=[...new Set(selected)].map(code=>{
  const matches=names.filter(name=>name.startsWith(code+'_')&&name.endsWith('.json')&&!/DISABLED|PRESERVED/i.test(name));
  if(matches.length!==1)throw Error('Expected one ship for '+code);
  return matches[0];
});
const plan=collectDataset({source:input,game,version,shipSubset});
if(plan.summary.skippedShips)throw Error('One or more selected ships have no supported data');
stageDirectory(destination,stage=>{
  if(fs.existsSync(destination))fs.cpSync(destination,stage,{recursive:true,filter:file=>{
    if(fs.lstatSync(file).isSymbolicLink())throw Error('Unsupported link: '+file);
    return true;
  }});
  for(const [relative,bytes] of plan.files){
    const target=path.join(stage,relative);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,bytes);
  }
  const metadata=path.join(stage,'dataset.json');
  if(!fs.existsSync(metadata))fs.writeFileSync(metadata,JSON.stringify({dataset:(game==='WOWS'?'World of Warships':'Korabli')+' '+version,snapshot:null},null,2)+'\n');
},()=>{
  const result=spawnSync(process.execPath,[path.join(root,'tools/reindex.mjs')],{stdio:'inherit'});
  if(result.status!==0)throw Error('Indexing failed. Restoring previous version.');
});
