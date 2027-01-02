import { readFileSync, statSync } from 'node:fs';
import { indices, reconcile } from './index.mjs';

const [command, input, from, through, ...extra] = process.argv.slice(2);
try {
  if (extra.length) throw Error();
  if (command === 'indices') console.log(JSON.stringify(indices({index:input,from,through})));
  else if (command === 'compare' && from === undefined) {
    const st = statSync(input);
    if (!st.isFile() || st.size > 16_000_000) throw Error();
    const data = JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(readFileSync(input)));
    console.log(JSON.stringify(reconcile(data)));
  } else throw Error();
} catch {
  console.error('Invalid comparison input. Check the file, review scope, index or dates.');
  process.exitCode = 1;
}
