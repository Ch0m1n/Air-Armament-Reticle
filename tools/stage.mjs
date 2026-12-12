import fs from 'node:fs';
import path from 'node:path';

// Keep the previous tree recoverable even if validation needs the final paths.
export function stageDirectory(target, prepare, validate = () => {}) {
  const parent = path.dirname(target);
  fs.mkdirSync(parent, {recursive:true});
  const original = fs.lstatSync(target, {throwIfNoEntry:false});
  if (original && !original.isDirectory()) throw Error('Expected a directory: '+target);
  const temp = fs.mkdtempSync(path.join(parent, '.staging-'));
  const next = path.join(temp, 'next'), previous = path.join(temp, 'previous');
  let installed = false, succeeded = false;
  try {
    fs.mkdirSync(next);
    prepare(next);
    if (original) fs.renameSync(target, previous);
    try {
      fs.renameSync(next, target);
      installed = true;
      validate();
      succeeded = true;
    } catch (error) {
      if (installed) fs.renameSync(target, next);
      if (original) fs.renameSync(previous, target);
      throw error;
    }
  } finally {
    if (!fs.existsSync(previous) || succeeded) {
      fs.rmSync(temp, {recursive:true, force:true, maxRetries:3});
    } else {
      console.error('Recovery directory retained:', temp);
    }
  }
}
