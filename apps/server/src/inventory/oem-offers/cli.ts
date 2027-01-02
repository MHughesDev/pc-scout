import { readRetailFile } from '../retail-file.js';
import { compareOem } from './history.js';
import { computerReferences } from './manufacturers.js';

function read(file: string) {
  if (/^(?:[a-z][\w+.-]*:\/\/|[\\/]{2})/i.test(file)) throw new Error();
  return JSON.parse(readRetailFile(file));
}
try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--references') console.log(JSON.stringify(computerReferences()));
  else if (args.length === 2) console.log(JSON.stringify(compareOem(read(args[0]!),read(args[1]!))));
  else throw new Error();
} catch {
  console.error('Expected --references or two approved US configuration files.');
  process.exitCode = 1;
}
