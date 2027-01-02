import { localCandidates } from './local.js';
try {
  const [input = '{}',...dirs] = process.argv.slice(2);
  const q = JSON.parse(input);
  if (!q || typeof q !== 'object' || Array.isArray(q) || input.length > 1024 ||
      Object.keys(q).some(k => !['source','key','offset','maker','mpn','category','revision','gtin'].includes(k))) {
    throw Error();
  }
  console.log(JSON.stringify(localCandidates(dirs)(q)));
} catch {
  console.error('Invalid crosswalk query or unavailable local evidence');
  process.exitCode = 1;
}
