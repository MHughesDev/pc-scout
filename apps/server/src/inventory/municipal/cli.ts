import { readMunicipal, reviewMunicipal } from './index.js';

try {
  const paths = process.argv.slice(2);
  if (!paths.length || paths.length > 50) throw Error();
  const now = Date.now();
  console.log(JSON.stringify(reviewMunicipal(paths.map(path => readMunicipal(path, now)))));
} catch {
  console.error('Municipal review stopped. Check file size, scope, lot identities and edition conflicts.');
  process.exitCode = 1;
}
